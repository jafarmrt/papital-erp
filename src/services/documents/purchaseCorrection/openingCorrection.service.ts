import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { orm, type DbExecutor } from '../../../db/drizzle.js';
import { items, journalVouchers, purchaseCorrectionLines, purchaseCorrections, transactions, workflowInstances } from '../../../db/schema.js';
import { ConflictError, NotFoundError } from '../../../errors/customErrors.js';
import { logActivity } from '../../../lib/auditLogger.js';
import type { OpeningCorrectionInput, OpeningCorrectionPreview, OpeningCorrectionRecord, OpeningCorrectionSheet } from '../../../lib/documents/openingCorrection.js';
import { fin } from '../../../lib/financialDecimal.js';
import { checkOccVersion } from '../../../lib/occHelper.js';
import { idempotentTransaction } from '../../../middleware/idempotency.js';
import { formatPersianNumber } from '../../../utils/persianNumber.js';
import { FiscalPeriodService } from '../../accounting/fiscalPeriod.service.js';
import { KARDEX_WAC_TOLERANCE, replayKardexWac, wacDiffersFromReplay } from '../../inventory/kardexReplay.js';
import { OPENING_KARDEX_ROW } from '../../inventory/itemOpeningValue.js';
import { correctedShares } from '../../inventory/priceCorrectionShares.js';
import { booksOf, correctionDay, earliestDay, lockedBooksOf } from './correctionBooks.js';
import { averagesOf, previewOf, writeCorrection, type CorrectionActor, type OpeningState } from './correctionRecord.js';
import { planCorrection, type CorrectionPlan, type ItemBooks } from './purchaseCorrectionPlan.js';

/**
 * v12: the unit price of an item's opening stock put right, also after a part of the goods left. It goes the way of a purchase
 * price correction (`purchaseCorrection.service.ts`): the opening rows of the Kardex and the opening voucher, which may hold
 * many items, stay as they were entered, and the correction adds on its own day the share of the goods in stock, the share of
 * those that left, and a draft voucher of its own against the opening capital. A wrong one is put right by the next one.
 */
interface OpeningRow { id: number; date: string; location: string; state: OpeningState['lines'][number] }

interface OpeningGoods {
  item: { id: number; code: string; name: string; unit: string; version: number };
  state: OpeningState;
  rows: OpeningRow[];
  /** the day of the last opening row */
  day: string;
}

async function readOpening(tx: DbExecutor, itemId: number): Promise<OpeningGoods> {
  const [found] = await tx.select({ id: items.id, code: items.code, name: items.name, unit: items.unit, type: items.type, version: items.version })
    .from(items).where(and(eq(items.id, itemId), eq(items.isDeleted, 0)));
  if (!found) throw new NotFoundError('کالا یافت نشد یا حذف شده است.');
  const item = { id: found.id, code: found.code, name: found.name, unit: found.unit ?? '', version: Number(found.version ?? 1) };

  // `OPENING_KARDEX_ROW` names the table `t`
  const t = alias(transactions, 't');
  const entered = await tx.select({ id: t.id, quantity: t.quantity, unitPrice: t.unitPrice, total: t.totalPrice, date: t.date, location: t.location })
    .from(t).where(and(eq(t.itemId, itemId), OPENING_KARDEX_ROW)).orderBy(asc(t.id));
  if (entered.length === 0) throw new NotFoundError(`«${item.name}» موجودی اولیه ندارد.`, undefined, 'OPENING_CORRECTION_NO_OPENING');
  const ids = entered.map(row => row.id);
  const given = await tx.select({ rowId: purchaseCorrectionLines.openingTransactionId, unitPrice: purchaseCorrectionLines.newUnitPrice }).from(purchaseCorrectionLines)
    .where(inArray(purchaseCorrectionLines.openingTransactionId, ids)).orderBy(asc(purchaseCorrectionLines.id));
  const lastPrice = new Map(given.map(line => [line.rowId, line.unitPrice]));
  const shares = await correctedShares(tx, ids);

  const rows = entered.map((row): OpeningRow => {
    const issued = { unitPrice: fin(row.unitPrice ?? 0), discount: fin(0) };
    const last = lastPrice.get(row.id);
    return {
      id: row.id, date: String(row.date ?? '').slice(0, 10), location: row.location ?? '',
      state: {
        id: row.id, itemId, itemName: item.name, itemCode: item.code, itemType: found.type, unit: item.unit, location: row.location, quantity: fin(row.quantity),
        issued, entered: null, now: last === undefined ? issued : { unitPrice: fin(last), discount: fin(0) }, donated: false, found: false, opening: true, costs: fin(0),
        received: { id: row.id, total: fin(row.total ?? 0).add(shares.get(row.id)?.amount ?? 0) },
      },
    };
  });
  return {
    item, rows, state: { item, currency: 'IRR', exchangeRate: fin(1), lines: rows.map(row => row.state) },
    day: rows.reduce((last, row) => (row.date > last ? row.date : last), rows[0].date),
  };
}

/** While the item's definition waits for its approval, a rejection takes the opening back whole; a correction would stand in its way */
async function assertDefined(tx: DbExecutor, item: OpeningGoods['item']): Promise<void> {
  const [waiting] = await tx.select({ id: workflowInstances.id }).from(workflowInstances)
    .where(and(eq(workflowInstances.entityType, 'item'), eq(workflowInstances.entityId, String(item.id)), eq(workflowInstances.status, 'IN_PROGRESS'))).limit(1);
  if (waiting) throw new ConflictError(`تعریف «${item.name}» هنوز در گردش کار است. اول آن را تأیید یا رد کنید.`, { itemId: item.id }, 'OPENING_CORRECTION_ITEM_PENDING');
}

/**
 * The difference is shared by the cost the Kardex says each row had. Where the average on the card is another one (an opening
 * row an older version wrote again, for example), the correction would carry that error on to a price that looks right.
 */
function assertAverageOfKardex(item: OpeningGoods['item'], books: ItemBooks | undefined): void {
  if (!books) return;
  const replay = replayKardexWac([...books.flow], 0).wac.round(4);
  // an opening entered at zero whose average was given on the card, also while none was in stock: no row of the Kardex holds it
  if (!replay.isPositive() && books.average.greaterThan(KARDEX_WAC_TOLERANCE)) {
    throw new ConflictError(
      `میانگین بهای «${item.name}» (${formatPersianNumber(books.average.toNumber())}) از هیچ ردیف کاردکس آن نیامده است و اصلاح بهای موجودی اولیه آن را دو بار حساب می‌کند، پس ثبت نمی‌شود. اگر همین میانگین درست است، اصلاحی لازم نیست.`,
      { itemId: item.id }, 'OPENING_CORRECTION_AVERAGE_NOT_IN_KARDEX',
    );
  }
  if (!wacDiffersFromReplay(books.average, replay, books.stock)) return;
  throw new ConflictError(
    `میانگین بهای «${item.name}» (${formatPersianNumber(books.average.toNumber())}) با کاردکس آن (${formatPersianNumber(replay.toNumber())}) نمی‌خواند. اول آن را در «بررسی سلامت و تطبیق موجودی» درست کنید، بعد بهای موجودی اولیه را اصلاح کنید.`,
    { itemId: item.id }, 'OPENING_CORRECTION_AVERAGE_MISMATCH',
  );
}

/** The plan of an input over the stored opening, refused where the correction may not be recorded */
async function planOf(tx: DbExecutor, { item, state, day: openingDay }: OpeningGoods, input: OpeningCorrectionInput, books: ReadonlyMap<number, ItemBooks>): Promise<{ plan: CorrectionPlan; day: string }> {
  checkOccVersion(item, { entityType: 'Item', entityId: item.id, expectedVersion: input.version });
  await assertDefined(tx, item);
  assertAverageOfKardex(item, books.get(item.id));
  const plan = planCorrection(state, input.lines.map(({ transactionId, unitPrice }) => ({ documentItemId: transactionId, unitPrice, discount: 0 })), books);
  return { plan, day: await correctionDay(tx, openingDay, input.date, [{ itemId: item.id, itemName: item.name }]) };
}

function openingPreviewOf(plan: CorrectionPlan): OpeningCorrectionPreview {
  const { goodsRial, stockRial, used, items: [item] } = previewOf(plan, { amount: plan.amount, currency: 'IRR' });
  return { goodsRial, stockRial, used, stockQuantity: item.stockQuantity, averageBefore: item.averageBefore, averageAfter: item.averageAfter };
}

/** The corrections of these opening rows, the newest first */
async function correctionsOf(tx: DbExecutor, rowIds: number[]): Promise<OpeningCorrectionRecord[]> {
  const lines = await tx.select({
    correctionId: purchaseCorrectionLines.correctionId, transactionId: purchaseCorrectionLines.openingTransactionId,
    oldUnitPrice: purchaseCorrectionLines.oldUnitPrice, newUnitPrice: purchaseCorrectionLines.newUnitPrice,
  }).from(purchaseCorrectionLines).where(inArray(purchaseCorrectionLines.openingTransactionId, rowIds)).orderBy(asc(purchaseCorrectionLines.id));
  if (lines.length === 0) return [];
  const records = await tx.select({
    id: purchaseCorrections.id, date: purchaseCorrections.date, reason: purchaseCorrections.reason, goodsRial: purchaseCorrections.goodsRial, stockRial: purchaseCorrections.stockRial,
    voucherNumber: journalVouchers.voucherNumber, voucherStatus: journalVouchers.status, createdByName: purchaseCorrections.createdByName, createdAt: purchaseCorrections.createdAt,
  }).from(purchaseCorrections)
    .leftJoin(journalVouchers, eq(journalVouchers.id, purchaseCorrections.voucherId))
    .where(inArray(purchaseCorrections.id, [...new Set(lines.map(line => line.correctionId))]))
    .orderBy(desc(purchaseCorrections.id));
  return records.map(record => ({
    ...record, goodsRial: fin(record.goodsRial).toNumber(), stockRial: fin(record.stockRial).toNumber(), voucherNumber: record.voucherNumber === null ? null : Number(record.voucherNumber),
    lines: lines.filter(line => line.correctionId === record.id).map(line => ({
      transactionId: Number(line.transactionId), oldUnitPrice: fin(line.oldUnitPrice).toNumber(), newUnitPrice: fin(line.newUnitPrice).toNumber(),
    })),
  }));
}

export async function openingCorrectionSheet(itemId: number): Promise<OpeningCorrectionSheet> {
  const { item, rows, day } = await readOpening(orm, itemId);
  const earliestDate = await earliestDay(orm, day, itemId);
  return {
    itemId, itemCode: item.code, itemName: item.name, unit: item.unit, version: item.version, earliestDate, startDate: await FiscalPeriodService.firstOpenDay(earliestDate),
    lines: rows.map(({ id, date, location, state }) => ({
      transactionId: id, date, location, quantity: state.quantity.toNumber(), enteredUnitPrice: state.issued.unitPrice.toNumber(), unitPrice: state.now.unitPrice.toNumber(),
    })),
    corrections: await correctionsOf(orm, rows.map(row => row.id)),
  };
}

/** What a correction would do, with every refusal of the record itself; nothing is written or locked */
export async function previewOpeningCorrection(itemId: number, input: OpeningCorrectionInput): Promise<OpeningCorrectionPreview> {
  const goods = await readOpening(orm, itemId);
  const { plan } = await planOf(orm, goods, input, await booksOf(orm, [itemId]));
  return openingPreviewOf(plan);
}

export async function recordOpeningCorrection(itemId: number, input: OpeningCorrectionInput, actor: CorrectionActor) {
  return idempotentTransaction(async tx => {
    const books = await lockedBooksOf(tx, [itemId]);
    const goods = await readOpening(tx, itemId);
    const { plan, day } = await planOf(tx, goods, input, books);
    const { item } = goods;
    const reason = input.reason.trim();
    const { id, voucherId } = await writeCorrection(tx, goods.state, plan, { day, reason, partyId: null }, actor);
    const prices = (which: 'before' | 'after') => plan.lines.map(p => ({ row: p.line.id, warehouse: p.line.location, unitPrice: (which === 'before' ? p.line.now.unitPrice : p.unitPrice).toString() }));
    await logActivity({
      tx, userId: actor.userId ?? undefined, username: actor.username, userFullName: actor.fullName, ipAddress: actor.ipAddress,
      action: 'CREATE', entity: 'opening_correction', entityId: id,
      description: `اصلاح بهای موجودی اولیهٔ «${item.name}» (${item.code}): ${reason}`,
      details: {
        itemId, date: day, voucherId, goodsRial: plan.goods.toString(), stockRial: plan.stock.toString(),
        before: prices('before'), after: prices('after'), averages: averagesOf(plan),
      },
    });
    return { correctionId: id, ...openingPreviewOf(plan) };
  });
}
