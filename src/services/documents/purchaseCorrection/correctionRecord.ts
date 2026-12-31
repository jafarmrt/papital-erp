import { eq, sql } from 'drizzle-orm';
import type { DbTransaction } from '../../../db/drizzle.js';
import { documentItems, documents, items, purchaseCorrectionLines, purchaseCorrections, purchaseCorrectionShares, transactions } from '../../../db/schema.js';
import { businessNowIsoDateTime, businessTodayIsoDate } from '../../../lib/businessClock.js';
import { priceShareTitle } from '../../../lib/accounting/priceShare.js';
import { PRICE_CORRECTION_KARDEX_TYPE, type PurchaseCorrectionPreview } from '../../../lib/documents/purchaseCorrection.js';
import { PURCHASE_COST_KARDEX_TYPE, type PurchaseCostBasis } from '../../../lib/documents/purchaseCost.js';
import { fin, type FinancialDecimal } from '../../../lib/financialDecimal.js';
import { OPENING_CORRECTION_KARDEX_REF, OPENING_CORRECTION_KARDEX_TYPE } from '../../../lib/transactions/correctedRowTypes.js';
import { money } from '../../../lib/money.js';
import { nextVersion } from '../../../lib/occHelper.js';
import { normalizeDateToDbTimestamp } from '../../../utils.js';
import { issuePurchaseCorrectionVoucher, type StockPart } from '../../accounting/priceShareVoucher.js';
import { KARDEX_VALUE_TYPE } from '../../inventory/kardexReplay.js';
import type { CorrectionPlan } from './purchaseCorrectionPlan.js';
import type { CorrectedGoods, CorrectionState } from './purchaseCorrectionState.js';
import { usesOfPlan } from './purchaseCorrectionUses.js';

export interface CorrectionActor { userId: number | null; username: string; fullName: string; ipAddress?: string }

const SHARE_ROWS_PER_INSERT = 500;

/** A cost beside the price: who it is owed to, in its own currency; with a minus when it takes back `cancelsId` */
export interface CostOwed {
  title: string;
  basis: PurchaseCostBasis;
  partyId: number;
  partyName: string;
  amount: FinancialDecimal;
  currency: string;
  exchangeRate: FinancialDecimal;
  cancelsId: number | null;
}

export interface CorrectionWrite {
  day: string;
  reason: string;
  /** the supplier of the document; none for a stock count and for opening stock */
  partyId: number | null;
  cost?: CostOwed;
}

/** The opening stock of one item, which no document names */
export interface OpeningState extends CorrectedGoods {
  item: { id: number; code: string; name: string };
}

/** What the correction is, for its voucher, and the number and kind it is found by */
function namesOf(state: CorrectionState | OpeningState, cost: CostOwed | undefined) {
  if ('item' in state) {
    const { code, name } = state.item;
    return { kind: 'opening', title: `اصلاح بهای موجودی اولیهٔ «${name}» (${code})`, refNumber: code, rowType: OPENING_CORRECTION_KARDEX_TYPE, rowRef: OPENING_CORRECTION_KARDEX_REF } as const;
  }
  const { refNumber } = state.doc;
  if (cost) {
    return { kind: 'cost', title: `${cost.cancelsId === null ? 'هزینهٔ خرید' : 'لغو هزینهٔ خرید'} سند ${refNumber}، ${cost.title}`, refNumber, rowType: PURCHASE_COST_KARDEX_TYPE, rowRef: refNumber } as const;
  }
  return { kind: 'price', title: `${state.count ? 'بهای کالای پیداشده در شمارش' : 'اصلاح بهای خرید سند'} ${refNumber}`, refNumber, rowType: PRICE_CORRECTION_KARDEX_TYPE, rowRef: refNumber } as const;
}

/**
 * Writes a planned correction: its record, the Kardex rows and average costs, its voucher and the next version of what the user
 * saw (the document, or the item of the opening stock)
 */
export async function writeCorrection(tx: DbTransaction, state: CorrectionState | OpeningState, plan: CorrectionPlan, input: CorrectionWrite, actor: CorrectionActor): Promise<{ id: number; voucherId: number | null }> {
  const doc = 'doc' in state ? state.doc : null;
  const { cost, day, reason } = input;
  const { kind, title, refNumber, rowType, rowRef } = namesOf(state, cost);
  const owed = cost ?? { partyId: input.partyId, partyName: doc?.buyerName ?? '', amount: plan.amount, currency: state.currency, exchangeRate: state.exchangeRate };
  const [correction] = await tx.insert(purchaseCorrections).values({
    documentId: doc?.id ?? null, kind, title: cost?.title ?? '', basis: cost?.basis ?? null, cancelsId: cost?.cancelsId ?? null,
    date: day, reason, partyId: owed.partyId, partyName: owed.partyName, currency: owed.currency, exchangeRate: money(owed.exchangeRate),
    amount: money(owed.amount), goodsRial: money(plan.goods), stockRial: money(plan.stock), createdById: actor.userId, createdByName: actor.fullName,
  }).returning({ id: purchaseCorrections.id });

  // a cost without a note has its title as the reason
  const description = reason === cost?.title ? title : `${title}: ${reason}`;

  // the day's own time of a correction made today, so it stands after the movements of the day in every list
  const moment = day === await businessTodayIsoDate() ? await businessNowIsoDateTime() : day;
  const { uses, variance } = await usesOfPlan(tx, plan);
  for (const planned of plan.lines) {
    let transactionId: number | null = null;
    if (!planned.stock.isZero() || planned.averageOfFew !== null) {
      const [row] = await tx.insert(transactions).values({
        itemId: planned.line.itemId, type: KARDEX_VALUE_TYPE, quantity: 0, unitPrice: money(planned.averageOfFew ?? 0), totalPrice: money(planned.stock),
        date: normalizeDateToDbTimestamp(moment), documentType: rowType, documentRef: rowRef, location: null,
        createdBy: actor.fullName, notes: description, isDeleted: 0,
      }).returning({ id: transactions.id });
      transactionId = row.id;
    }
    const [line] = await tx.insert(purchaseCorrectionLines).values({
      correctionId: correction.id, ...(planned.line.opening ? { openingTransactionId: planned.line.id } : { documentItemId: planned.line.id }), itemId: planned.line.itemId,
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
    if (planned.donated !== planned.line.donated) {
      await tx.update(documentItems).set({ donated: planned.donated ? 1 : 0 }).where(eq(documentItems.id, planned.line.id));
    }
  }
  for (const item of plan.items) {
    if (doc && item.averageAfter.equals(item.averageBefore)) continue;
    await tx.update(items).set({ weightedAverageCost: money(item.averageAfter), version: sql`COALESCE(${items.version}, 1) + 1` }).where(eq(items.id, item.itemId));
  }

  const stock: StockPart[] = plan.lines.map(p => ({ itemType: p.line.itemType, amount: p.stock }));
  const voucher = await issuePurchaseCorrectionVoucher(tx, {
    correctionId: correction.id, kind, title, refNumber, date: day, description,
    supplier: { partyId: owed.partyId, name: owed.partyName, amount: owed.amount, currency: owed.currency, exchangeRate: owed.exchangeRate.toString() },
    donated: plan.donatedIncome, found: plan.found, opening: plan.opening, stock, uses, userId: actor.userId ?? undefined, username: actor.username,
  });
  if (voucher) await tx.update(purchaseCorrections).set({ voucherId: Number(voucher.id) }).where(eq(purchaseCorrections.id, correction.id));
  if (doc) await tx.update(documents).set({ version: nextVersion(doc.version) }).where(eq(documents.id, doc.id));
  return { id: correction.id, voucherId: voucher ? Number(voucher.id) : null };
}

/** What a plan does, for the user; `owed` is what the supplier or the party of the cost is owed more */
export function previewOf(plan: CorrectionPlan, owed: { amount: FinancialDecimal; currency: string }): PurchaseCorrectionPreview {
  // the goods' own income and the difference of their own count stand on the other side of the correction, not among what left
  const own = plan.found.isZero() ? null : 'count';
  const titled = new Map<string, FinancialDecimal>();
  for (const [use, amount] of plan.uses) {
    if (use === 'donated' || use === own) continue;
    const title = priceShareTitle(use);
    titled.set(title, (titled.get(title) ?? fin(0)).add(amount));
  }
  return {
    amount: owed.amount.toNumber(), currency: owed.currency, goodsRial: plan.goods.toNumber(), stockRial: plan.stock.toNumber(),
    donatedRial: plan.donatedIncome.subtract(plan.uses.get('donated') ?? 0).toNumber(), foundRial: own ? plan.found.subtract(plan.uses.get(own) ?? 0).toNumber() : 0,
    used: [...titled].map(([title, amount]) => ({ title, amount: amount.toNumber() })).sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount)),
    items: plan.items.map(i => ({
      itemId: i.itemId, itemName: i.itemName, unit: i.unit, stockQuantity: i.stockQuantity.toNumber(), averageBefore: i.averageBefore.toNumber(), averageAfter: i.averageAfter.toNumber(),
    })),
  };
}

/** The averages of a plan for the audit log */
export const averagesOf = (plan: CorrectionPlan) => plan.items.map(i => ({ item: i.itemName, before: i.averageBefore.toString(), after: i.averageAfter.toString() }));
