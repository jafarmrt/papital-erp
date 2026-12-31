import { eq } from 'drizzle-orm';
import type { DbExecutor } from '../../db/drizzle.js';
import { customers, documents } from '../../db/schema.js';
import { ValidationError } from '../../errors/customErrors.js';
import { historyImportAmount } from '../../lib/historyImport/historyImportAmount.js';
import { SALE_MIN_UNIT_PRICE_RIAL, SALE_PRICE_TOO_LOW_MESSAGE, euroSaleRefusal, type StockImportEuroInvoice, type StockImportRow } from '../../lib/historyImport/stockHistoryImport.js';
import type { FinancialDecimal } from '../../lib/financialDecimal.js';
import { toPersianDigits } from '../../utils/persianNumber.js';

/**
 * v12 colleague sales part B3 (docs/roadmap/V12_COLLEAGUE_SALES_START_PLAN.md): a past sales invoice of the sheet «اقلام
 * فاکتور» may be in euros when its lines carry «قیمت ارزی» and «نرخ تسعیر» (a partner's always is).
 */

/** Why a row's currency or sale price cannot be taken, or null: a euro line needs its rate, a rial one the rial floor */
export function saleLineRefusal(row: StockImportRow, unitPrice: string | null): string | null {
  if (row.currency && row.kind !== 'sale') return 'ارز فقط برای فاکتور فروش است.';
  if (row.currency) return euroSaleRefusal(row.unitPrice, row.exchangeRate);
  if (row.kind === 'sale' && !row.currency && Number(unitPrice) < SALE_MIN_UNIT_PRICE_RIAL) return SALE_PRICE_TOO_LOW_MESSAGE(toPersianDigits(String(unitPrice)));
  return null;
}

/** Every line of one Excel invoice shares its currency and rate */
function assertOneInvoiceMoney(rows: StockImportRow[]): void {
  const money = new Set(rows.map(r => `${r.currency ?? 'IRR'}|${r.currency ? historyImportAmount(r.exchangeRate) : ''}`));
  if (money.size > 1) {
    throw new ValidationError(`ردیف‌های فاکتور ${toPersianDigits(String(rows[0]?.invoiceRef ?? ''))} اکسل ارز یا نرخ تسعیر یکسان ندارند؛ همهٔ ردیف‌های یک فاکتور یک ارز و یک نرخ دارند.`);
  }
}

/** The currency and rate of the invoice a sale's first line opens (rials for anything else) */
export function invoiceMoneyOf(first: StockImportRow | null): { currency: string; exchangeRate?: string } {
  if (first?.currency !== 'EUR') return { currency: 'IRR' };
  return { currency: 'EUR', exchangeRate: historyImportAmount(first.exchangeRate) ?? undefined };
}

/**
 * Who may have a euro invoice: a partner (their debt is fixed in euros, so only euros) and, since the owner's decision of 10
 * Dey 1405 (request 21), an ordinary customer, whose debt then stands in euros in trade receivables. A colleague's running
 * account is in rials; the invoice's running-account stamp refuses that too, but names no Excel number.
 */
export async function assertInvoiceMoney(tx: DbExecutor, rows: StockImportRow[]): Promise<void> {
  assertOneInvoiceMoney(rows);
  const first = rows[0];
  if (!first || first.kind !== 'sale' || first.currency !== 'EUR' || !first.customerId) return;
  const [party] = await tx.select({ runningAccount: customers.runningAccount }).from(customers).where(eq(customers.id, first.customerId));
  if (party?.runningAccount === 'colleague') {
    throw new ValidationError(`فاکتور ${toPersianDigits(String(first.invoiceRef ?? ''))} اکسل یورویی است ولی طرف حسابش به «حساب جاری همکار» وصل است که ریالی است؛ قیمت ریالی را در ستون «قیمت» بنویسید و «قیمت ارزی» و «نرخ تسعیر» را خالی بگذارید.`, undefined, 'HISTORY_IMPORT_EURO_COLLEAGUE');
  }
}

/** What a euro invoice came to: `payable` is read back from the document itself, so the preview shows the amount the books hold */
export function euroInvoiceSummary(rows: StockImportRow[], payable: FinancialDecimal): StockImportEuroInvoice | null {
  const first = rows[0];
  const rate = historyImportAmount(first?.exchangeRate);
  if (!first || !rate) return null;
  return {
    invoiceRef: String(first.invoiceRef ?? ''), lines: rows.length, total: payable.toString(), exchangeRate: rate,
    rialTotal: payable.multiply(rate).round(0).toString(),
  };
}

/** A return goes back on a rial invoice only (its id); a euro invoice's return is recorded on it in the app */
export async function rialInvoiceForReturn(tx: DbExecutor, invoiceId: number, excelRef: string): Promise<number> {
  const [original] = await tx.select({ currency: documents.currency }).from(documents).where(eq(documents.id, invoiceId));
  if ((original?.currency || 'IRR').toUpperCase() !== 'IRR') {
    throw new ValidationError(`فاکتور ${toPersianDigits(excelRef)} اکسل یورویی است و برگشت آن از ورود سابقه (که ریالی است) ثبت نمی‌شود؛ برگشت را در برنامه از روی همان فاکتور ثبت کنید.`, undefined, 'HISTORY_IMPORT_RETURN_FOREIGN_INVOICE');
  }
  return invoiceId;
}
