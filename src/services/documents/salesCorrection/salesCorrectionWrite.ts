import { eq } from 'drizzle-orm';
import type { DbExecutor } from '../../../db/drizzle.js';
import { documents, salesCorrectionLines, salesCorrections } from '../../../db/schema.js';
import { AppError, NotFoundError } from '../../../errors/customErrors.js';
import { logActivity } from '../../../lib/auditLogger.js';
import { SALES_CORRECTION_LABEL } from '../../../lib/documents/salesCorrection.js';
import { fin, type FinancialDecimal } from '../../../lib/financialDecimal.js';
import { money } from '../../../lib/money.js';
import { nextVersion } from '../../../lib/occHelper.js';
import { normalizeCurrency } from '../../../lib/transactions/stockUnitPrice.js';
import { toPersianDigits } from '../../../utils/persianNumber.js';
import { issueSalesCorrectionVoucher } from '../../accounting/salesCorrectionVoucher.js';
import { lockSettlingReceipts, releaseSettlementExcess } from '../../accounting/treasury/settlementExcess.js';
import { documentVoucherPartyId } from '../documentParty.js';
import { readDocumentPayableAndSettled } from '../documentRemainingAmount.js';
import { documentRunningAccountOf, syncRunningAccountSettlement } from '../documentRunningAccount.js';
import type { InvoiceVat, SalesCorrectionPlan } from './salesCorrectionPlan.js';

/**
 * v12 request 9: writes a planned correction: its record and lines, its voucher, and the settlement of the invoice at its new
 * amount. The caller holds the invoice and, before it, the cheques of `lockSettlingCheques`.
 */
export interface SalesCorrectionActor { userId: number | null; username: string; fullName: string; ipAddress?: string }
export type InvoiceRow = typeof documents.$inferSelect;

export const invoiceVatOf = (doc: InvoiceRow): InvoiceVat => ({ percent: Number(doc.vatPercent) || 0, issued: fin(doc.vatAmount), currency: normalizeCurrency(doc.currency) });

export function rateOfInvoice(doc: InvoiceRow): FinancialDecimal {
  if (normalizeCurrency(doc.currency) === 'IRR') return fin(1);
  const rate = fin(doc.exchangeRate ?? 0);
  if (!rate.isPositive()) throw new AppError(`فاکتور «${toPersianDigits(doc.refNumber)}» ارزی است و نرخ ارز ندارد، پس سند تفاوتش ساخته نمی‌شود.`, 422, 'SALES_CORRECTION_NO_RATE');
  return rate;
}

/** What a change of `amount` frees of the money on the invoice: what is over the new amount, and never more than the amount fell by */
export async function freedMoney(tx: DbExecutor, documentId: number, amount: FinancialDecimal, { recorded = false } = {}): Promise<{ before: FinancialDecimal; excess: FinancialDecimal }> {
  const amounts = await readDocumentPayableAndSettled(tx, documentId);
  if (!amounts) throw new NotFoundError('فاکتور پیدا نشد یا ابطال شده است.');
  const before = recorded ? amounts.payable.subtract(amount) : amounts.payable;
  const over = amounts.settled.subtract(before.add(amount).subtract(amounts.returned));
  const fell = amount.negate();
  const excess = over.lessThan(fell) ? over : fell;
  return { before, excess: excess.isPositive() ? excess : fin(0) };
}

const priceText = (price: { unitPrice: FinancialDecimal; discount: FinancialDecimal }) => ({ unitPrice: price.unitPrice.toString(), discount: price.discount.toString() });

export async function writeSalesCorrection(
  tx: DbExecutor,
  { doc, plan, day, reason, lockedCheques, actor }: { doc: InvoiceRow; plan: SalesCorrectionPlan; day: string; reason: string; lockedCheques: ReadonlySet<number>; actor: SalesCorrectionActor },
): Promise<{ correctionId: number; voucherId: number; onAccount: FinancialDecimal }> {
  const rate = rateOfInvoice(doc);
  const [correction] = await tx.insert(salesCorrections).values({
    documentId: doc.id, date: day, reason, currency: normalizeCurrency(doc.currency), exchangeRate: money(rate),
    grossAmount: money(plan.gross), discountAmount: money(plan.discount), vatAmount: money(plan.vat), amount: money(plan.amount),
    createdById: actor.userId, createdByName: actor.fullName,
  }).returning({ id: salesCorrections.id });
  await tx.insert(salesCorrectionLines).values(plan.lines.map(p => ({
    correctionId: correction.id, documentItemId: p.line.id, itemId: p.line.itemId,
    oldUnitPrice: money(p.line.now.unitPrice), oldDiscount: money(p.line.now.discount), newUnitPrice: money(p.price.unitPrice), newDiscount: money(p.price.discount),
    grossAmount: money(p.gross), discountAmount: money(p.discount),
  })));
  const voucher = await issueSalesCorrectionVoucher(tx, {
    correctionId: correction.id, invoice: doc, partyId: await documentVoucherPartyId(tx, doc), exchangeRate: rate, date: day, reason,
    gross: plan.gross, discount: plan.discount, vat: plan.vat, amount: plan.amount, userId: actor.userId ?? undefined, username: actor.username,
  });
  const voucherId = Number(voucher.id);
  await tx.update(salesCorrections).set({ voucherId }).where(eq(salesCorrections.id, correction.id));
  await tx.update(documents).set({ version: nextVersion(doc.version) }).where(eq(documents.id, doc.id));

  let onAccount = fin(0);
  if (await documentRunningAccountOf(tx, doc.id)) await syncRunningAccountSettlement(tx, doc.id, { userId: actor.userId, username: actor.username });
  else if (plan.amount.isNegative()) {
    // the receipts first: one that is voided or moved meanwhile no longer counts as paid, and nothing is freed for it
    const lockedReceipts = await lockSettlingReceipts(tx, doc.id);
    const { excess } = await freedMoney(tx, doc.id, plan.amount, { recorded: true });
    ({ released: onAccount } = await releaseSettlementExcess(tx, {
      documentId: doc.id, refNumber: doc.refNumber, excess, lockedCheques, lockedReceipts, reason: SALES_CORRECTION_LABEL, userId: actor.userId, username: actor.username, userFullName: actor.fullName,
    }));
  }
  await logActivity({
    tx, userId: actor.userId ?? undefined, username: actor.username, userFullName: actor.fullName, ipAddress: actor.ipAddress,
    action: 'CREATE', entity: 'sales_correction', entityId: correction.id,
    description: `${SALES_CORRECTION_LABEL} فاکتور «${doc.refNumber}»: ${reason}`,
    details: {
      documentId: doc.id, date: day, voucherId, currency: normalizeCurrency(doc.currency), amount: plan.amount.toString(), vat: plan.vat.toString(), onAccount: onAccount.toString(),
      before: plan.lines.map(p => ({ item: p.line.itemName, ...priceText(p.line.now) })),
      after: plan.lines.map(p => ({ item: p.line.itemName, ...priceText(p.price) })),
    },
  });
  return { correctionId: correction.id, voucherId, onAccount };
}
