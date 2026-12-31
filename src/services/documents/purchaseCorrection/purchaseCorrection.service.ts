import { inArray } from 'drizzle-orm';
import { orm, type DbExecutor } from '../../../db/drizzle.js';
import { documentItems } from '../../../db/schema.js';
import { AppError } from '../../../errors/customErrors.js';
import { logActivity } from '../../../lib/auditLogger.js';
import type { PurchaseCorrectionInput, PurchaseCorrectionPreview, PurchaseCorrectionSheet } from '../../../lib/documents/purchaseCorrection.js';
import { fin, type DecimalValue } from '../../../lib/financialDecimal.js';
import { checkOccVersion } from '../../../lib/occHelper.js';
import { idempotentTransaction } from '../../../middleware/idempotency.js';
import { documentVoucherPartyId } from '../documentParty.js';
import { assertLinkedOrderCorrectedPrice, lockLinkedRequisition } from '../linkedOrderHooks.js';
import { booksOf, correctionDay, earliestDay, lockedBooksOf } from './correctionBooks.js';
import { averagesOf, previewOf, writeCorrection, type CorrectionActor } from './correctionRecord.js';
import { assertNoReturnBeforePriceCorrection } from '../purchaseReturn/purchaseReturnTerms.js';
import { planCorrection, type ItemBooks } from './purchaseCorrectionPlan.js';
import { correctionDocument, listCorrections, readCorrectionState, type CorrectionLineState, type CorrectionState } from './purchaseCorrectionState.js';

/**
 * v12: the price of a receipt or purchase put right after its goods entered the stock, also when a part of them already left.
 * The document keeps the price it was issued with. The correction adds, on its own day: the supplier's part, the share of the
 * goods still in stock (a `value` row of the Kardex and the new average cost), and the share of the goods that left to the
 * account their cost went to. A wrong correction is put right by the next one; nothing is changed or deleted.
 *
 * Goods a stock count found without a cost get their first cost the same way, against the difference account of the count.
 */

/** A rate is needed to know what the goods of a foreign document cost in rials */
export function assertRateOf({ doc, currency, exchangeRate }: CorrectionState): void {
  if (currency !== 'IRR' && !exchangeRate.isPositive()) {
    throw new AppError(`سند «${doc.refNumber}» ارزی است و نرخ ارز ندارد، پس بهای ریالی کالاهایش معلوم نیست.`, 422, 'PURCHASE_CORRECTION_NO_RATE');
  }
}

/** The plan of an input over the stored state, refused where the correction may not be recorded */
async function planOf(tx: DbExecutor, state: CorrectionState, input: PurchaseCorrectionInput, books: ReadonlyMap<number, ItemBooks>, actor: CorrectionActor) {
  const { doc } = state;
  assertRateOf(state);
  if (!state.count) await assertNoReturnBeforePriceCorrection(tx, doc);
  const plan = planCorrection(state, input.lines, books);
  const day = await correctionDay(tx, doc.date, input.date, plan.lines.map(p => p.line));
  await assertLinkedOrderCorrectedPrice(tx, {
    documentId: doc.id, refNumber: doc.refNumber, requisitionId: doc.procurementRequisitionId, approval: doc.orderPriceApproval, issuedBy: doc.user, actorId: actor.userId,
    prices: {
      currency: doc.currency, exchangeRate: doc.exchangeRate ?? 1,
      items: plan.lines.map(p => ({ itemId: p.line.itemId, quantity: p.line.quantity.toString(), unitPrice: p.unitPrice.toString(), discount: p.discount.toString() })),
    },
  });
  return { plan, day };
}

/** The price of a line as the user reads and writes it: of the unit the line was written in */
const shownPrice = (line: CorrectionLineState, price: DecimalValue): number => (
  line.entered ? fin(price).multiply(line.quantity).divide(line.entered.quantity, 4) : fin(price)
).toNumber();

export async function correctionSheet(documentId: number): Promise<PurchaseCorrectionSheet> {
  const doc = await correctionDocument(orm, documentId);
  const state = await readCorrectionState(orm, doc);
  const earliest = new Map<number, string>();
  for (const itemId of new Set(state.lines.map(l => l.itemId))) earliest.set(itemId, await earliestDay(orm, doc.date, itemId));
  return {
    documentId, refNumber: doc.refNumber, isCount: state.count, date: doc.date, partyName: doc.buyerName ?? '',
    currency: state.currency, exchangeRate: state.exchangeRate.toNumber(), version: Number(doc.version ?? 1),
    lines: state.lines.map(line => ({
      ...(line.entered ? { enteredUnit: line.entered.unit, enteredQuantity: line.entered.quantity.toNumber() } : {}),
      documentItemId: line.id, itemId: line.itemId, itemCode: line.itemCode, itemName: line.itemName, unit: line.unit, quantity: line.quantity.toNumber(),
      issuedUnitPrice: shownPrice(line, line.issued.unitPrice), issuedDiscount: line.issued.discount.toNumber(),
      unitPrice: shownPrice(line, line.now.unitPrice), discount: line.now.discount.toNumber(), donated: line.donated, earliestDate: earliest.get(line.itemId) ?? doc.date.slice(0, 10),
    })),
    corrections: (await listCorrections(orm, documentId)).map(correction => ({
      ...correction,
      lines: correction.lines.map(l => {
        const own = state.lines.find(line => line.id === l.documentItemId);
        return own ? { ...l, oldUnitPrice: shownPrice(own, l.oldUnitPrice), newUnitPrice: shownPrice(own, l.newUnitPrice) } : l;
      }),
    })),
  };
}

/** What a correction would do, with every refusal of the record itself; nothing is written or locked */
export async function previewCorrection(documentId: number, input: PurchaseCorrectionInput, actor: CorrectionActor): Promise<PurchaseCorrectionPreview> {
  const doc = await correctionDocument(orm, documentId);
  checkOccVersion(doc, { entityType: 'Document', entityId: documentId, expectedVersion: input.version });
  const state = await readCorrectionState(orm, doc);
  const wanted = new Set(input.lines.map(l => l.documentItemId));
  const books = await booksOf(orm, [...new Set(state.lines.filter(l => wanted.has(l.id)).map(l => l.itemId))]);
  const { plan } = await planOf(orm, state, input, books, actor);
  return previewOf(plan, { amount: plan.amount, currency: state.currency });
}

export async function recordCorrection(documentId: number, input: PurchaseCorrectionInput, actor: CorrectionActor) {
  return idempotentTransaction(async tx => {
    // requisition, goods, projects, document: the lock order of the finalize and the void
    await lockLinkedRequisition(tx, documentId);
    const wanted = input.lines.map(l => l.documentItemId);
    const goods = wanted.length === 0 ? [] : await tx.selectDistinct({ itemId: documentItems.itemId }).from(documentItems).where(inArray(documentItems.id, wanted));
    const books = await lockedBooksOf(tx, goods.map(g => g.itemId));
    const doc = await correctionDocument(tx, documentId, { lock: true });
    checkOccVersion(doc, { entityType: 'Document', entityId: documentId, expectedVersion: input.version });
    const state = await readCorrectionState(tx, doc);
    const { plan, day } = await planOf(tx, state, input, books, actor);
    const reason = input.reason.trim();
    const { id, voucherId } = await writeCorrection(tx, state, plan, { day, reason, partyId: state.count ? null : await documentVoucherPartyId(tx, doc) }, actor);
    await logActivity({
      tx, userId: actor.userId ?? undefined, username: actor.username, userFullName: actor.fullName, ipAddress: actor.ipAddress,
      action: 'CREATE', entity: 'purchase_correction', entityId: id,
      description: `${state.count ? 'بهای کالای پیداشده در شمارش' : 'اصلاح بهای خرید سند'} «${doc.refNumber}»: ${reason}`,
      details: {
        documentId: doc.id, date: day, voucherId, amount: plan.amount.toString(), currency: state.currency, goodsRial: plan.goods.toString(), stockRial: plan.stock.toString(),
        before: plan.lines.map(p => ({ item: p.line.itemName, unitPrice: p.line.now.unitPrice.toString(), discount: p.line.now.discount.toString(), donated: p.line.donated })),
        after: plan.lines.map(p => ({ item: p.line.itemName, unitPrice: p.unitPrice.toString(), discount: p.discount.toString(), donated: p.donated })),
        averages: averagesOf(plan),
      },
    });
    return { correctionId: id, refNumber: doc.refNumber, ...previewOf(plan, { amount: plan.amount, currency: state.currency }) };
  });
}
