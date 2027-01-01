import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import { orm, type DbExecutor } from '../../../db/drizzle.js';
import { customers, documents, items, journalVouchers, salesCorrectionLines, salesCorrections, storefrontOrders, woocommerceOrderLogs } from '../../../db/schema.js';
import { AppError, NotFoundError } from '../../../errors/customErrors.js';
import { RUNNING_ACCOUNT_LABELS } from '../../../lib/accounting/runningAccount.js';
import { businessTodayIsoDate } from '../../../lib/businessClock.js';
import {
  SALES_CORRECTION_LABEL, takesSalesCorrection, type CorrectedLinePrice, type DocumentSalesCorrection, type SalesCorrectionInput, type SalesCorrectionPreview, type SalesCorrectionRecord, type SalesCorrectionSheet,
} from '../../../lib/documents/salesCorrection.js';
import { fin, type DecimalValue } from '../../../lib/financialDecimal.js';
import { checkOccVersion } from '../../../lib/occHelper.js';
import { serverTimestampToUtcIso } from '../../../lib/serverTimestamp.js';
import { normalizeCurrency } from '../../../lib/transactions/stockUnitPrice.js';
import { idempotentTransaction } from '../../../middleware/idempotency.js';
import { normalizeDateToDbTimestamp } from '../../../utils.js';
import { isoToJalaliDate } from '../../../utils/calendarDate.js';
import { toPersianDigits } from '../../../utils/persianNumber.js';
import { FiscalPeriodService } from '../../accounting/fiscalPeriod.service.js';
import { debtOfInvoiceParty } from '../../accounting/salesCorrectionVoucher.js';
import { lockSettlingCheques, planSettlementExcess } from '../../accounting/treasury/settlementExcess.js';
import { documentVoucherPartyId } from '../documentParty.js';
import { documentRunningAccountOf } from '../documentRunningAccount.js';
import { shownPrice } from '../writtenUnitPrice.js';
import { planSalesCorrection } from './salesCorrectionPlan.js';
import { readSalesInvoice, salesReturnTerms, type SalesInvoiceState } from './salesCorrectionState.js';
import { freedMoney, invoiceVatOf, rateOfInvoice, writeSalesCorrection, type InvoiceRow, type SalesCorrectionActor } from './salesCorrectionWrite.js';

/**
 * v12 request 9: «اصلاح قیمت فروش» of a final sales invoice, a record of its own. The invoice keeps its number, day, goods and
 * issue price; the correction adds, on its own day, one draft voucher for the difference, and nothing moves in the stock or its
 * cost. A wrong correction is put back by the next one; nothing is changed or deleted. What the customer had paid beyond the new
 * amount leaves the invoice and stays on account; the «تسویه از حساب جاری» of a colleague's or partner's invoice follows it.
 */
const dayOf = (value: string): string => value.slice(0, 10);

/** A deleted customer keeps no balance, so nothing is posted on them; the lock holds off a deletion that runs meanwhile */
async function assertLiveCustomer(tx: DbExecutor, documentId: number, { lock = false } = {}): Promise<void> {
  const [invoice] = await tx.select({ refNumber: documents.refNumber, partyId: documents.partyId }).from(documents).where(eq(documents.id, documentId));
  if (!invoice?.partyId) return;
  const query = tx.select({ id: customers.id }).from(customers).where(and(eq(customers.id, invoice.partyId), eq(customers.isDeleted, 0)));
  const [party] = lock ? await query.for('key share') : await query;
  if (!party) throw new AppError(`مشتری فاکتور «${toPersianDigits(invoice.refNumber)}» حذف شده است و قیمت آن اصلاح نمی‌شود.`, 422, 'SALES_CORRECTION_PARTY_DELETED');
}

async function correctableInvoice(tx: DbExecutor, documentId: number, { lock = false } = {}): Promise<InvoiceRow> {
  const query = tx.select().from(documents).where(and(eq(documents.id, documentId), eq(documents.isDeleted, 0)));
  const [doc] = lock ? await query.for('no key update') : await query;
  if (!doc) throw new NotFoundError('فاکتور پیدا نشد یا ابطال شده است.');
  if (!takesSalesCorrection(doc)) {
    throw new AppError(`«${SALES_CORRECTION_LABEL}» فقط برای فاکتور فروش نهایی است؛ قیمت پیش‌نویس و پیش‌فاکتور در ویرایش خود سند عوض می‌شود.`, 422, 'SALES_CORRECTION_NOT_FINAL_INVOICE');
  }
  const [wooOrder] = await tx.select({ id: woocommerceOrderLogs.id }).from(woocommerceOrderLogs).where(eq(woocommerceOrderLogs.erpDocumentId, documentId)).limit(1);
  const [siteOrder] = await tx.select({ id: storefrontOrders.id }).from(storefrontOrders).where(eq(storefrontOrders.documentId, documentId)).limit(1);
  if (wooOrder || siteOrder) throw new AppError(`فاکتور «${toPersianDigits(doc.refNumber)}» از سفارش سایت است و قیمتش از این‌جا اصلاح نمی‌شود.`, 422, 'SALES_CORRECTION_SITE_ORDER');
  return doc;
}

const invoiceDay = (doc: InvoiceRow): string => dayOf(normalizeDateToDbTimestamp(doc.date) || doc.date);

/** The first day a correction may take: neither the invoice nor its last correction stands after it */
function earliestDay(doc: InvoiceRow, { corrections }: SalesInvoiceState): string {
  return corrections.reduce((day, c) => (c.date > day ? c.date : day), invoiceDay(doc));
}

async function correctionDay(tx: DbExecutor, doc: InvoiceRow, state: SalesInvoiceState, asked: string): Promise<string> {
  const day = dayOf(normalizeDateToDbTimestamp(asked) || '');
  if (!day) throw new AppError('تاریخ اصلاح معتبر نیست.', 422, 'SALES_CORRECTION_DATE');
  if (day > await businessTodayIsoDate()) throw new AppError('تاریخ اصلاح نمی‌تواند بعد از امروز باشد.', 422, 'SALES_CORRECTION_FUTURE_DATE');
  const earliest = earliestDay(doc, state);
  if (day < earliest) {
    throw new AppError(
      `تاریخ اصلاح نمی‌تواند پیش از ${toPersianDigits(isoToJalaliDate(earliest))} باشد؛ این روزِ ${earliest === invoiceDay(doc) ? 'خود فاکتور' : 'آخرین اصلاح آن'} است.`,
      422, 'SALES_CORRECTION_BACKDATED',
    );
  }
  await FiscalPeriodService.assertOpen(day, tx);
  return day;
}

async function planOf(tx: DbExecutor, doc: InvoiceRow, state: SalesInvoiceState, input: SalesCorrectionInput) {
  const plan = planSalesCorrection(state, input.lines, invoiceVatOf(doc));
  rateOfInvoice(doc);
  return { plan, day: await correctionDay(tx, doc, state, input.date) };
}

/** Prices are of the unit each line was written in, as on the sheet */
async function listCorrections(tx: DbExecutor, documentId: number, own: SalesInvoiceState['lines']): Promise<SalesCorrectionRecord[]> {
  const rows = await tx.select({
    id: salesCorrections.id, date: salesCorrections.date, reason: salesCorrections.reason, amount: salesCorrections.amount, vatAmount: salesCorrections.vatAmount,
    voucherId: salesCorrections.voucherId, voucherNumber: journalVouchers.voucherNumber, voucherStatus: journalVouchers.status,
    createdByName: salesCorrections.createdByName, createdAt: salesCorrections.createdAt,
  }).from(salesCorrections)
    .leftJoin(journalVouchers, eq(journalVouchers.id, salesCorrections.voucherId))
    .where(eq(salesCorrections.documentId, documentId))
    .orderBy(desc(salesCorrections.id));
  if (rows.length === 0) return [];
  const lines = await tx.select({
    correctionId: salesCorrectionLines.correctionId, documentItemId: salesCorrectionLines.documentItemId, itemName: items.name,
    oldUnitPrice: salesCorrectionLines.oldUnitPrice, oldDiscount: salesCorrectionLines.oldDiscount, newUnitPrice: salesCorrectionLines.newUnitPrice, newDiscount: salesCorrectionLines.newDiscount,
  }).from(salesCorrectionLines)
    .innerJoin(items, eq(items.id, salesCorrectionLines.itemId))
    .where(inArray(salesCorrectionLines.correctionId, rows.map(r => r.id)))
    .orderBy(asc(salesCorrectionLines.id));
  const shown = (lineId: number, price: DecimalValue) => {
    const line = own.find(l => l.id === lineId);
    return line ? shownPrice(line, price) : fin(price).toNumber();
  };
  return rows.map(row => ({
    ...row, amount: fin(row.amount).toNumber(), vatAmount: fin(row.vatAmount).toNumber(), createdAt: serverTimestampToUtcIso(row.createdAt) ?? row.createdAt,
    voucherNumber: row.voucherNumber === null ? null : Number(row.voucherNumber),
    lines: lines.filter(l => l.correctionId === row.id).map(l => ({
      documentItemId: l.documentItemId, itemName: l.itemName, oldUnitPrice: shown(l.documentItemId, l.oldUnitPrice), oldDiscount: fin(l.oldDiscount).toNumber(),
      newUnitPrice: shown(l.documentItemId, l.newUnitPrice), newDiscount: fin(l.newDiscount).toNumber(),
    })),
  }));
}

export async function salesCorrectionSheet(documentId: number): Promise<SalesCorrectionSheet> {
  const doc = await correctableInvoice(orm, documentId);
  await assertLiveCustomer(orm, documentId);
  const state = await readSalesInvoice(orm, documentId);
  const sold = (itemId: number) => state.lines.filter(l => l.itemId === itemId).reduce((sum, l) => sum.add(l.quantity), fin(0));
  return {
    documentId, refNumber: doc.refNumber, date: doc.date, partyName: doc.buyerName ?? '', currency: normalizeCurrency(doc.currency), version: Number(doc.version ?? 1),
    earliestDate: earliestDay(doc, state),
    lines: state.lines.map(l => ({
      documentItemId: l.id, itemId: l.itemId, itemCode: l.itemCode, itemName: l.itemName, unit: l.unit, quantity: l.quantity.toNumber(),
      ...(l.entered ? { enteredUnit: l.entered.unit, enteredQuantity: l.entered.quantity.toNumber() } : {}),
      returned: (state.returned.get(l.itemId)?.quantity ?? fin(0)).toNumber(), sold: sold(l.itemId).toNumber(),
      issuedUnitPrice: shownPrice(l, l.issued.unitPrice), issuedDiscount: l.issued.discount.toNumber(), unitPrice: shownPrice(l, l.now.unitPrice), discount: l.now.discount.toNumber(),
      discountPercent: l.discountPercent,
    })),
    corrections: await listCorrections(orm, documentId, state.lines),
  };
}

/** What a correction would do, with every refusal of the record itself; nothing is written or locked */
export async function previewSalesCorrection(documentId: number, input: SalesCorrectionInput): Promise<SalesCorrectionPreview> {
  const doc = await correctableInvoice(orm, documentId);
  await assertLiveCustomer(orm, documentId);
  checkOccVersion(doc, { entityType: 'Document', entityId: documentId, expectedVersion: input.version });
  const { plan } = await planOf(orm, doc, await readSalesInvoice(orm, documentId), input);
  const { before, excess } = await freedMoney(orm, documentId, plan.amount);
  const account = await documentRunningAccountOf(orm, documentId);
  const freed = account ? null : await planSettlementExcess(orm, documentId, excess);
  const debt = await debtOfInvoiceParty(orm, doc, await documentVoucherPartyId(orm, doc));
  return {
    currency: normalizeCurrency(doc.currency), invoiceBefore: before.toNumber(), invoiceAfter: before.add(plan.amount).toNumber(),
    debtBefore: debt?.toNumber() ?? null, debtAfter: debt?.add(plan.amount).toNumber() ?? null, vatChange: plan.vat.toNumber(),
    onAccount: freed?.released.toNumber() ?? 0, keptOnInvoice: freed?.kept.toNumber() ?? 0,
    runningAccount: account ? `${RUNNING_ACCOUNT_LABELS[account.kind]} ${account.personnelName}` : null,
  };
}

export async function recordSalesCorrection(documentId: number, input: SalesCorrectionInput, actor: SalesCorrectionActor): Promise<{ correctionId: number; voucherId: number; amount: number; onAccount: number }> {
  return idempotentTransaction(async tx => {
    // cheques, the customer, the invoice, its voucher, the receipts: the lock order of a settlement
    const lockedCheques = await lockSettlingCheques(tx, documentId);
    await assertLiveCustomer(tx, documentId, { lock: true });
    const doc = await correctableInvoice(tx, documentId, { lock: true });
    checkOccVersion(doc, { entityType: 'Document', entityId: documentId, expectedVersion: input.version });
    const { plan, day } = await planOf(tx, doc, await readSalesInvoice(tx, documentId), input);
    const made = await writeSalesCorrection(tx, { doc, plan, day, reason: input.reason.trim(), lockedCheques, actor });
    return { correctionId: made.correctionId, voucherId: made.voucherId, amount: plan.amount.toNumber(), onAccount: made.onAccount.toNumber() };
  });
}

/** The prices of an invoice as its corrections left them, by line, for its page, its print and the form of a return; null without one */
export async function salesCorrectionOf(tx: DbExecutor, documentId: number): Promise<{ summary: DocumentSalesCorrection; lines: Map<number, CorrectedLinePrice> } | null> {
  const [corrected] = await tx.select({ id: salesCorrections.id }).from(salesCorrections).where(eq(salesCorrections.documentId, documentId)).limit(1);
  if (!corrected) return null;
  const state = await readSalesInvoice(tx, documentId);
  const terms = salesReturnTerms(state);
  return {
    summary: { date: state.corrections[state.corrections.length - 1].date, vatAmount: state.vatCorrected.toNumber() },
    lines: new Map(state.lines.map(l => [l.id, {
      unitPrice: l.now.unitPrice.toNumber(), discount: l.now.discount.toNumber(), returnUnitPrice: terms.get(l.itemId)?.netUnitPrice.toNumber() ?? 0,
    }])),
  };
}
