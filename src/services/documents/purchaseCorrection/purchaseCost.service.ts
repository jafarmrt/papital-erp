import { and, desc, eq } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { orm, type DbExecutor, type DbTransaction } from '../../../db/drizzle.js';
import { documentItems, journalVouchers, purchaseCorrectionLines, purchaseCorrections } from '../../../db/schema.js';
import { AppError, ConflictError, NotFoundError } from '../../../errors/customErrors.js';
import { logActivity } from '../../../lib/auditLogger.js';
import { PURCHASE_CORRECTION_TYPES } from '../../../lib/documents/purchaseCorrection.js';
import type { PurchaseCostCancelInput, PurchaseCostInput, PurchaseCostPreview, PurchaseCostRecord, PurchaseCostSheet } from '../../../lib/documents/purchaseCost.js';
import { fin, type FinancialDecimal } from '../../../lib/financialDecimal.js';
import { checkOccVersion } from '../../../lib/occHelper.js';
import { normalizeCurrency } from '../../../lib/transactions/stockUnitPrice.js';
import { idempotentTransaction } from '../../../middleware/idempotency.js';
import { lineCostInRials } from '../../inventory/priceFlowRows.js';
import { resolveDocumentParty } from '../documentParty.js';
import { booksOf, correctionDay, earliestDayOfAll, lockedBooksOf } from './correctionBooks.js';
import { averagesOf, previewOf, writeCorrection, type CorrectionActor, type CostOwed } from './correctionRecord.js';
import { spreadCost } from './costSpread.js';
import { assertRateOf } from './purchaseCorrection.service.js';
import { planCostParts, type CorrectionPlan, type ItemBooks } from './purchaseCorrectionPlan.js';
import { correctionDocument, readCorrectionState, type CorrectionDocument, type CorrectionLineState, type CorrectionState } from './purchaseCorrectionState.js';

/**
 * v12: what a purchase costs beside its price, such as freight or unloading, recorded on its receipt when the bill comes, also
 * after a part of the goods left. The whole amount is owed to its own party and belongs to the cost of the goods, spread over
 * the lines that have a price. It goes to the stock and to where the goods went exactly as a corrected price does; the price of
 * the lines and what the supplier is owed stay as they are. A wrong cost is taken back whole, by a record of its own.
 */

/** What a line cost by its price now, in whole rials; zero for a line without a price */
const priceCostOf = (state: CorrectionState, line: CorrectionLineState): FinancialDecimal =>
  (lineCostInRials(line.quantity.multiply(line.now.unitPrice).subtract(line.now.discount).round(4), state.currency, state.exchangeRate) ?? fin(0)).round(0);

const pricedLinesOf = (state: CorrectionState) => state.lines.filter(line => priceCostOf(state, line).isPositive());

/** The unit all the lines share, else null */
function commonUnitOf(lines: readonly CorrectionLineState[]): string | null {
  const units = new Set(lines.map(line => line.unit.trim()));
  return units.size === 1 ? [...units][0] : null;
}

function partsOf(state: CorrectionState, input: PurchaseCostInput, goods: FinancialDecimal): Map<number, FinancialDecimal> {
  const lines = pricedLinesOf(state);
  if (lines.length === 0) {
    throw new AppError('هیچ ردیف این سند قیمت ندارد، پس هزینه روی کالایی نمی‌نشیند. اول قیمت ردیف‌ها را در «اصلاح بهای خرید» بنویسید.', 422, 'PURCHASE_COST_NO_PRICED_LINE');
  }
  if (input.basis === 'quantity' && commonUnitOf(lines) === null) {
    throw new AppError('واحد شمارش ردیف‌های این سند یکی نیست، پس هزینه به نسبت مقدار پخش نمی‌شود. «به نسبت مبلغ» را انتخاب کنید.', 422, 'PURCHASE_COST_MIXED_UNITS');
  }
  const parts = spreadCost(goods, lines.map(line => (input.basis === 'quantity' ? line.quantity : priceCostOf(state, line))));
  return new Map(lines.map((line, place) => [line.id, parts[place]]));
}

/** The cost as it is owed, and its rials for the goods */
function owedOf(input: PurchaseCostInput, party: { partyId: number; partyName: string }): CostOwed & { goods: FinancialDecimal } {
  const currency = normalizeCurrency(input.currency);
  const [amount, exchangeRate] = [fin(input.amount), currency === 'IRR' ? fin(1) : fin(input.exchangeRate ?? 0)];
  const goods = amount.multiply(exchangeRate).round(0);
  if (!goods.isPositive()) throw new AppError('مبلغ هزینه کمتر از یک ریال است.', 422, 'PURCHASE_COST_TOO_SMALL');
  return { title: input.title.trim(), basis: input.basis, ...party, amount, currency, exchangeRate, cancelsId: null, goods };
}

async function planOf(tx: DbExecutor, state: CorrectionState, books: ReadonlyMap<number, ItemBooks>, parts: ReadonlyMap<number, FinancialDecimal>, date: string | undefined) {
  assertRateOf(state);
  const plan = planCostParts(state, parts, books);
  return { plan, day: await correctionDay(tx, state.doc.date, date, plan.lines.map(p => p.line)) };
}

/** The party under a lock that waits for its deletion; only one that may sell to us */
async function partyOf(tx: DbExecutor, partyId: number): Promise<{ partyId: number; partyName: string }> {
  const { buyerName } = await resolveDocumentParty(tx, { docType: 'purchase', partyId, buyerName: '' });
  return { partyId, partyName: buyerName };
}

async function costsOf(tx: DbExecutor, documentId: number): Promise<PurchaseCostRecord[]> {
  const canceledBy = alias(purchaseCorrections, 'canceled_by');
  const cancelVoucher = alias(journalVouchers, 'cancel_voucher');
  const rows = await tx.select({
    cost: purchaseCorrections, voucherNumber: journalVouchers.voucherNumber, voucherStatus: journalVouchers.status,
    canceledDate: canceledBy.date, canceledReason: canceledBy.reason, canceledByName: canceledBy.createdByName, cancelVoucherNumber: cancelVoucher.voucherNumber,
  }).from(purchaseCorrections)
    .leftJoin(journalVouchers, eq(journalVouchers.id, purchaseCorrections.voucherId))
    .leftJoin(canceledBy, eq(canceledBy.cancelsId, purchaseCorrections.id))
    .leftJoin(cancelVoucher, eq(cancelVoucher.id, canceledBy.voucherId))
    .where(and(eq(purchaseCorrections.documentId, documentId), eq(purchaseCorrections.kind, 'cost')))
    .orderBy(desc(purchaseCorrections.id));
  return rows.filter(({ cost }) => cost.cancelsId === null).map(({ cost, voucherNumber, voucherStatus, canceledDate, canceledReason, canceledByName, cancelVoucherNumber }) => ({
    id: cost.id, title: cost.title, partyId: cost.partyId ?? 0, partyName: cost.partyName, amount: fin(cost.amount).toNumber(), currency: cost.currency,
    exchangeRate: fin(cost.exchangeRate).toNumber(), goodsRial: fin(cost.goodsRial).toNumber(), basis: cost.basis ?? 'value', date: cost.date,
    note: cost.reason === cost.title ? '' : cost.reason, voucherNumber: voucherNumber === null ? null : Number(voucherNumber), voucherStatus, createdByName: cost.createdByName,
    canceled: canceledDate !== null, canceledDate, canceledReason, canceledByName,
    cancelVoucherNumber: cancelVoucherNumber === null ? null : Number(cancelVoucherNumber),
  }));
}

export async function costSheet(documentId: number): Promise<PurchaseCostSheet> {
  const doc = await correctionDocument(orm, documentId, { types: PURCHASE_CORRECTION_TYPES });
  const lines = pricedLinesOf(await readCorrectionState(orm, doc));
  return {
    documentId, refNumber: doc.refNumber, version: Number(doc.version ?? 1), commonUnit: commonUnitOf(lines), pricedLines: lines.length,
    earliestDate: await earliestDayOfAll(orm, doc.date, lines.map(l => l.itemId)),
    costs: await costsOf(orm, documentId),
  };
}

/** What a cost would do, with every refusal of the record itself; nothing is written or locked */
export async function previewCost(documentId: number, input: PurchaseCostInput): Promise<PurchaseCostPreview> {
  const doc = await correctionDocument(orm, documentId, { types: PURCHASE_CORRECTION_TYPES });
  checkOccVersion(doc, { entityType: 'Document', entityId: documentId, expectedVersion: input.version });
  const { goods, ...owed } = owedOf(input, await partyOf(orm, input.partyId));
  const state = await readCorrectionState(orm, doc);
  const parts = partsOf(state, input, goods);
  const { plan } = await planOf(orm, state, await booksOf(orm, [...new Set(pricedLinesOf(state).map(l => l.itemId))]), parts, input.date);
  return previewOf(plan, owed);
}

/** The document and the books of all its goods under their locks: the goods, the projects they went to, then the document */
async function lockedState(tx: DbTransaction, documentId: number, version: number): Promise<{ doc: CorrectionDocument; state: CorrectionState; books: Map<number, ItemBooks> }> {
  const goods = await tx.selectDistinct({ itemId: documentItems.itemId }).from(documentItems).where(and(eq(documentItems.documentId, documentId), eq(documentItems.isDeleted, 0)));
  const books = await lockedBooksOf(tx, goods.map(g => g.itemId));
  const doc = await correctionDocument(tx, documentId, { lock: true, types: PURCHASE_CORRECTION_TYPES });
  checkOccVersion(doc, { entityType: 'Document', entityId: documentId, expectedVersion: version });
  return { doc, state: await readCorrectionState(tx, doc), books };
}

async function record(tx: DbTransaction, state: CorrectionState, plan: CorrectionPlan, day: string, reason: string, cost: CostOwed, actor: CorrectionActor) {
  const { doc } = state;
  const { id, voucherId } = await writeCorrection(tx, state, plan, { day, reason, partyId: null, cost }, actor);
  await logActivity({
    tx, userId: actor.userId ?? undefined, username: actor.username, userFullName: actor.fullName, ipAddress: actor.ipAddress,
    action: 'CREATE', entity: 'purchase_correction', entityId: id,
    description: `${cost.cancelsId === null ? 'هزینهٔ خرید' : 'لغو هزینهٔ خرید'} سند «${doc.refNumber}»، ${cost.title} برای «${cost.partyName}»${reason === cost.title ? '' : `: ${reason}`}`,
    details: {
      documentId: doc.id, date: day, voucherId, cancelsId: cost.cancelsId, partyId: cost.partyId, amount: cost.amount.toString(), currency: cost.currency,
      exchangeRate: cost.exchangeRate.toString(), basis: cost.basis, goodsRial: plan.goods.toString(), stockRial: plan.stock.toString(),
      parts: plan.lines.map(p => ({ item: p.line.itemName, rial: p.goods.toString() })), averages: averagesOf(plan),
    },
  });
  return { costId: id, refNumber: doc.refNumber, ...previewOf(plan, cost) };
}

export async function recordCost(documentId: number, input: PurchaseCostInput, actor: CorrectionActor) {
  return idempotentTransaction(async tx => {
    const { goods, ...owed } = owedOf(input, await partyOf(tx, input.partyId));
    const { state, books } = await lockedState(tx, documentId, input.version);
    const { plan, day } = await planOf(tx, state, books, partsOf(state, input, goods), input.date);
    return record(tx, state, plan, day, input.note?.trim() || owed.title, owed, actor);
  });
}

/** Takes a cost back whole: each line gives back the part it took, whatever became of its price since */
export async function cancelCost(documentId: number, costId: number, input: PurchaseCostCancelInput, actor: CorrectionActor) {
  return idempotentTransaction(async tx => {
    const { state, books } = await lockedState(tx, documentId, input.version);
    const [cost] = await tx.select().from(purchaseCorrections).where(and(eq(purchaseCorrections.id, costId), eq(purchaseCorrections.documentId, documentId)));
    if (!cost || cost.kind !== 'cost' || cost.cancelsId !== null || cost.partyId === null) throw new NotFoundError('این هزینه روی این سند نیست. صفحه را تازه کنید.', undefined, 'PURCHASE_COST_NOT_FOUND');
    const [canceled] = await tx.select({ id: purchaseCorrections.id }).from(purchaseCorrections).where(eq(purchaseCorrections.cancelsId, costId));
    if (canceled) throw new ConflictError('این هزینه پیش‌تر لغو شده است.', { costId }, 'PURCHASE_COST_CANCELED');
    const taken = await tx.select({ line: purchaseCorrectionLines.documentItemId, goods: purchaseCorrectionLines.goodsRial }).from(purchaseCorrectionLines).where(eq(purchaseCorrectionLines.correctionId, costId));
    const { plan, day } = await planOf(tx, state, books, new Map(taken.map(t => [Number(t.line), fin(t.goods).negate()])), input.date);
    return record(tx, state, plan, day, input.reason.trim(), {
      title: cost.title, basis: cost.basis ?? 'value', partyId: cost.partyId, partyName: cost.partyName, amount: fin(cost.amount).negate(), currency: cost.currency,
      exchangeRate: fin(cost.exchangeRate), cancelsId: costId,
    }, actor);
  });
}
