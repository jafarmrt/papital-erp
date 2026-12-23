import { eq, inArray, sql } from 'drizzle-orm';
import { orm, type DbExecutor, type DbTransaction } from '../../../db/drizzle.js';
import {
  documentItems, documents, items, productionProjects, purchaseCorrectionLines, purchaseCorrections, purchaseCorrectionShares, transactions,
} from '../../../db/schema.js';
import { AppError, ValidationError } from '../../../errors/customErrors.js';
import { projectOfUse, priceShareTitle } from '../../../lib/accounting/priceShare.js';
import { logActivity } from '../../../lib/auditLogger.js';
import { businessNowIsoDateTime, businessTodayIsoDate } from '../../../lib/businessClock.js';
import {
  PRICE_CORRECTION_KARDEX_TYPE, type PurchaseCorrectionInput, type PurchaseCorrectionPreview, type PurchaseCorrectionSheet,
} from '../../../lib/documents/purchaseCorrection.js';
import { fin, type FinancialDecimal } from '../../../lib/financialDecimal.js';
import { sortIdsForLocking } from '../../../lib/lockOrder.js';
import { money } from '../../../lib/money.js';
import { checkOccVersion, nextVersion } from '../../../lib/occHelper.js';
import { idempotentTransaction } from '../../../middleware/idempotency.js';
import { normalizeDateToDbTimestamp } from '../../../utils.js';
import { isoToJalaliDate } from '../../../utils/calendarDate.js';
import { toPersianDigits } from '../../../utils/persianNumber.js';
import { FiscalPeriodService } from '../../accounting/fiscalPeriod.service.js';
import { issuePurchaseCorrectionVoucher, type StockPart } from '../../accounting/priceShareVoucher.js';
import { ItemWarehouseStockService } from '../../inventory/itemWarehouseStock.service.js';
import { KARDEX_VALUE_TYPE } from '../../inventory/kardexReplay.js';
import { loadPriceFlowRows } from '../../inventory/priceFlowRows.js';
import { lockStockItems } from '../../inventory/stockItemLocks.js';
import { lastStockMovementDay } from '../../inventory/stockMovementDate.js';
import { documentVoucherPartyId } from '../documentParty.js';
import { assertLinkedOrderCorrectedPrice, lockLinkedRequisition } from '../linkedOrderHooks.js';
import { planCorrection, type CorrectionPlan, type ItemBooks } from './purchaseCorrectionPlan.js';
import { correctionDocument, listCorrections, readCorrectionState, type CorrectionState } from './purchaseCorrectionState.js';
import { usesOfPlan } from './purchaseCorrectionUses.js';

/**
 * v12: the price of a receipt or purchase put right after its goods entered the stock, also when a part of them already left.
 * The document keeps the price it was issued with. The correction adds, on its own day: the supplier's part, the share of the
 * goods still in stock (a `value` row of the Kardex and the new average cost), and the share of the goods that left to the
 * account their cost went to. A wrong correction is put right by the next one; nothing is changed or deleted.
 */
export interface CorrectionActor { userId: number | null; username: string; fullName: string; ipAddress?: string }

const SHARE_ROWS_PER_INSERT = 500;

const dayOf = (value: string) => value.slice(0, 10);

/** The first day a correction of these goods may take: neither the document nor a movement of the goods stands after it */
async function earliestDay(tx: DbExecutor, documentDate: string, itemId: number): Promise<string> {
  const [own, last] = [dayOf(normalizeDateToDbTimestamp(documentDate) || documentDate), await lastStockMovementDay(tx, itemId)];
  return last !== null && last > own ? last : own;
}

async function booksOf(tx: DbExecutor, itemIds: readonly number[]): Promise<Map<number, ItemBooks>> {
  const books = new Map<number, ItemBooks>();
  if (itemIds.length === 0) return books;
  const stocks = await ItemWarehouseStockService.getStocksForItems(tx, [...itemIds]);
  const costs = await tx.select({ id: items.id, average: items.weightedAverageCost }).from(items).where(inArray(items.id, [...itemIds]));
  for (const { id, average } of costs) {
    books.set(id, { stock: fin(stocks.get(id)?.total ?? 0), average: fin(average), flow: await loadPriceFlowRows(tx, id) });
  }
  return books;
}

/** The plan of an input over the stored state, refused where the correction may not be recorded */
async function planOf(tx: DbExecutor, state: CorrectionState, input: PurchaseCorrectionInput, books: ReadonlyMap<number, ItemBooks>, actor: CorrectionActor) {
  const { doc } = state;
  if (state.currency !== 'IRR' && !state.exchangeRate.isPositive()) {
    throw new AppError(`سند «${doc.refNumber}» ارزی است و نرخ ارز ندارد، پس بهای ریالی کالاهایش معلوم نیست.`, 422, 'PURCHASE_CORRECTION_NO_RATE');
  }
  const plan = planCorrection(state, input.lines, books);
  const today = await businessTodayIsoDate();
  const day = input.date ? dayOf(normalizeDateToDbTimestamp(input.date) || '') : today;
  if (!day) throw new ValidationError('تاریخ اصلاح معتبر نیست.');
  if (day > today) throw new AppError('تاریخ اصلاح بعد از امروز نمی‌شود.', 422, 'PURCHASE_CORRECTION_FUTURE_DATE');
  for (const { line } of plan.lines) {
    const earliest = await earliestDay(tx, doc.date, line.itemId);
    if (day < earliest) {
      throw new AppError(
        `تاریخ اصلاح نمی‌تواند پیش از ${toPersianDigits(isoToJalaliDate(earliest))} باشد، چون آخرین گردش «${line.itemName}» در این روز است.`,
        422, 'PURCHASE_CORRECTION_BACKDATED',
      );
    }
  }
  await FiscalPeriodService.assertOpen(day, tx);
  await assertLinkedOrderCorrectedPrice(tx, {
    documentId: doc.id, refNumber: doc.refNumber, requisitionId: doc.procurementRequisitionId, approval: doc.orderPriceApproval, issuedBy: doc.user, actorId: actor.userId,
    prices: {
      currency: doc.currency, exchangeRate: doc.exchangeRate ?? 1,
      items: plan.lines.map(p => ({ itemId: p.line.itemId, quantity: p.line.quantity.toString(), unitPrice: p.unitPrice.toString(), discount: p.discount.toString() })),
    },
  });
  return { plan, day };
}

export async function correctionSheet(documentId: number): Promise<PurchaseCorrectionSheet> {
  const doc = await correctionDocument(orm, documentId);
  const state = await readCorrectionState(orm, doc);
  const earliest = new Map<number, string>();
  for (const itemId of new Set(state.lines.map(l => l.itemId))) earliest.set(itemId, await earliestDay(orm, doc.date, itemId));
  return {
    documentId, refNumber: doc.refNumber, date: doc.date, partyName: doc.buyerName ?? '', currency: state.currency, exchangeRate: state.exchangeRate.toNumber(), version: Number(doc.version ?? 1),
    lines: state.lines.map(line => ({
      documentItemId: line.id, itemId: line.itemId, itemCode: line.itemCode, itemName: line.itemName, unit: line.unit, quantity: line.quantity.toNumber(),
      issuedUnitPrice: line.issued.unitPrice.toNumber(), issuedDiscount: line.issued.discount.toNumber(),
      unitPrice: line.now.unitPrice.toNumber(), discount: line.now.discount.toNumber(), donated: line.donated, earliestDate: earliest.get(line.itemId) ?? dayOf(doc.date),
    })),
    corrections: await listCorrections(orm, documentId),
  };
}

const previewOf = (state: CorrectionState, plan: CorrectionPlan): PurchaseCorrectionPreview => {
  const titled = new Map<string, FinancialDecimal>();
  for (const [use, amount] of plan.uses) {
    if (use === 'donated') continue;
    const title = priceShareTitle(use);
    titled.set(title, (titled.get(title) ?? fin(0)).add(amount));
  }
  return {
    amount: plan.amount.toNumber(), currency: state.currency, goodsRial: plan.goods.toNumber(), stockRial: plan.stock.toNumber(), donatedRial: plan.donatedIncome.subtract(plan.uses.get('donated') ?? 0).toNumber(),
    used: [...titled].map(([title, amount]) => ({ title, amount: amount.toNumber() })).sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount)),
    items: plan.items.map(i => ({
      itemId: i.itemId, itemName: i.itemName, unit: i.unit, stockQuantity: i.stockQuantity.toNumber(), averageBefore: i.averageBefore.toNumber(), averageAfter: i.averageAfter.toNumber(),
    })),
  };
};

/** What a correction would do, with every refusal of the record itself; nothing is written or locked */
export async function previewCorrection(documentId: number, input: PurchaseCorrectionInput, actor: CorrectionActor): Promise<PurchaseCorrectionPreview> {
  const doc = await correctionDocument(orm, documentId);
  checkOccVersion(doc, { entityType: 'Document', entityId: documentId, expectedVersion: input.version });
  const state = await readCorrectionState(orm, doc);
  const wanted = new Set(input.lines.map(l => l.documentItemId));
  const books = await booksOf(orm, [...new Set(state.lines.filter(l => wanted.has(l.id)).map(l => l.itemId))]);
  return previewOf(state, (await planOf(orm, state, input, books, actor)).plan);
}

export async function recordCorrection(documentId: number, input: PurchaseCorrectionInput, actor: CorrectionActor) {
  return idempotentTransaction(async tx => {
    // requisition, goods, projects, document: the lock order of the finalize and the void
    await lockLinkedRequisition(tx, documentId);
    const wanted = input.lines.map(l => l.documentItemId);
    const goods = wanted.length === 0 ? [] : await tx.selectDistinct({ itemId: documentItems.itemId }).from(documentItems).where(inArray(documentItems.id, wanted));
    const itemIds = goods.map(g => g.itemId);
    await lockStockItems(tx, itemIds);
    const books = await booksOf(tx, itemIds);
    const projects = [...books.values()].flatMap(b => b.flow).map(row => projectOfUse(row.use)).filter((id): id is number => id !== null);
    for (const id of sortIdsForLocking([...new Set(projects)])) {
      await tx.select({ id: productionProjects.id }).from(productionProjects).where(eq(productionProjects.id, id)).for('no key update');
    }
    const doc = await correctionDocument(tx, documentId, true);
    checkOccVersion(doc, { entityType: 'Document', entityId: documentId, expectedVersion: input.version });
    const state = await readCorrectionState(tx, doc);
    const { plan, day } = await planOf(tx, state, input, books, actor);
    const correctionId = await writeCorrection(tx, state, plan, { ...input, day }, actor);
    return { correctionId, refNumber: doc.refNumber, ...previewOf(state, plan) };
  });
}

async function writeCorrection(tx: DbTransaction, state: CorrectionState, plan: CorrectionPlan, input: PurchaseCorrectionInput & { day: string }, actor: CorrectionActor): Promise<number> {
  const { doc } = state;
  const reason = input.reason.trim();
  const partyId = await documentVoucherPartyId(tx, doc);
  const [correction] = await tx.insert(purchaseCorrections).values({
    documentId: doc.id, date: input.day, reason, partyId, partyName: doc.buyerName ?? '', currency: state.currency, exchangeRate: money(state.exchangeRate),
    amount: money(plan.amount), goodsRial: money(plan.goods), stockRial: money(plan.stock), createdById: actor.userId, createdByName: actor.fullName,
  }).returning({ id: purchaseCorrections.id });

  // the day's own time of a correction made today, so it stands after the movements of the day in every list
  const moment = input.day === await businessTodayIsoDate() ? await businessNowIsoDateTime() : input.day;
  const { uses, variance } = await usesOfPlan(tx, plan);
  for (const planned of plan.lines) {
    let transactionId: number | null = null;
    if (!planned.stock.isZero() || planned.averageOfFew !== null) {
      const [row] = await tx.insert(transactions).values({
        itemId: planned.line.itemId, type: KARDEX_VALUE_TYPE, quantity: 0, unitPrice: money(planned.averageOfFew ?? 0), totalPrice: money(planned.stock),
        date: normalizeDateToDbTimestamp(moment), documentType: PRICE_CORRECTION_KARDEX_TYPE, documentRef: doc.refNumber, location: null,
        createdBy: actor.fullName, notes: `اصلاح بهای خرید: ${reason}`, isDeleted: 0,
      }).returning({ id: transactions.id });
      transactionId = row.id;
    }
    const [line] = await tx.insert(purchaseCorrectionLines).values({
      correctionId: correction.id, documentItemId: planned.line.id, itemId: planned.line.itemId,
      oldUnitPrice: money(planned.line.now.unitPrice), oldDiscount: money(planned.line.now.discount),
      newUnitPrice: money(planned.unitPrice), newDiscount: money(planned.discount), donated: planned.donated ? 1 : 0,
      amount: money(planned.amount), goodsRial: money(planned.goods), stockRial: money(planned.stock), transactionId,
    }).returning({ id: purchaseCorrectionLines.id });
    // in parts, as the lines of a document: PostgreSQL takes a limited number of values in one statement
    for (let i = 0; i < planned.shares.length; i += SHARE_ROWS_PER_INSERT) {
      await tx.insert(purchaseCorrectionShares).values(planned.shares.slice(i, i + SHARE_ROWS_PER_INSERT).map(s => ({
        lineId: line.id, transactionId: s.rowId, use: s.use, quantity: s.quantity.toNumber(), amount: money(s.share), variance: money(variance.get(s) ?? 0),
      })));
    }
    if (planned.donated !== (planned.line.donated)) {
      await tx.update(documentItems).set({ donated: planned.donated ? 1 : 0 }).where(eq(documentItems.id, planned.line.id));
    }
  }
  for (const item of plan.items) {
    if (item.averageAfter.equals(item.averageBefore)) continue;
    await tx.update(items).set({ weightedAverageCost: money(item.averageAfter), version: sql`COALESCE(${items.version}, 1) + 1` }).where(eq(items.id, item.itemId));
  }

  const stock: StockPart[] = plan.lines.map(p => ({ itemType: p.line.itemType, amount: p.stock }));
  const voucher = await issuePurchaseCorrectionVoucher(tx, {
    correctionId: correction.id, refNumber: doc.refNumber, date: input.day, reason,
    supplier: { partyId, name: doc.buyerName ?? '', amount: plan.amount, currency: state.currency, exchangeRate: state.exchangeRate.toString() },
    donated: plan.donatedIncome, stock, uses, userId: actor.userId ?? undefined, username: actor.username,
  });
  if (voucher) await tx.update(purchaseCorrections).set({ voucherId: Number(voucher.id) }).where(eq(purchaseCorrections.id, correction.id));
  await tx.update(documents).set({ version: nextVersion(doc.version) }).where(eq(documents.id, doc.id));

  await logActivity({
    tx, userId: actor.userId ?? undefined, username: actor.username, userFullName: actor.fullName, ipAddress: actor.ipAddress,
    action: 'CREATE', entity: 'purchase_correction', entityId: correction.id,
    description: `اصلاح بهای خرید سند «${doc.refNumber}»: ${reason}`,
    details: {
      documentId: doc.id, date: input.day, voucherId: voucher?.id ?? null, amount: plan.amount.toString(), currency: state.currency, goodsRial: plan.goods.toString(), stockRial: plan.stock.toString(),
      before: plan.lines.map(p => ({ item: p.line.itemName, unitPrice: p.line.now.unitPrice.toString(), discount: p.line.now.discount.toString(), donated: p.line.donated })),
      after: plan.lines.map(p => ({ item: p.line.itemName, unitPrice: p.unitPrice.toString(), discount: p.discount.toString(), donated: p.donated })),
      averages: plan.items.map(i => ({ item: i.itemName, before: i.averageBefore.toString(), after: i.averageAfter.toString() })),
    },
  });
  return correction.id;
}
