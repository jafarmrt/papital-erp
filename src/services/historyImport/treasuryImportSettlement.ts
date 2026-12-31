import { and, eq } from 'drizzle-orm';
import type { DbExecutor } from '../../db/drizzle.js';
import { documents } from '../../db/schema.js';
import { ValidationError } from '../../errors/customErrors.js';
import { historyImportAmount } from '../../lib/historyImport/historyImportAmount.js';
import { excelInvoiceNumber } from '../../lib/historyImport/stockHistoryImport.js';
import type { TreasuryImportRow, TreasuryImportRowOutcome } from '../../lib/historyImport/treasuryHistoryImport.js';
import { foreignSettlementAmount, isSettlementCurrency, isSettlementRate } from '../../lib/treasury/foreignSettlement.js';
import { fin } from '../../lib/financialDecimal.js';
import type { SettlementAllocationInput } from '../../lib/treasury/settlementAllocation.js';
import { formatCurrencyLabel, formatPersianPrice } from '../../utils.js';

/**
 * The Excel invoice number a treasury row's reference names, or null: only a cell that is the number itself («61») or names
 * an invoice («فاکتور 61»), so a cheque or tracking number in the same column never picks an invoice
 */
export function excelInvoiceOfCell(invoiceRef: string | undefined): string | null {
  const cell = (invoiceRef ?? '').trim().replace(/ك/g, 'ک');
  if (!/^[\d۰-۹٠-٩]{1,8}$/.test(cell) && !cell.includes('فاکتور')) return null;
  const ref = excelInvoiceNumber(cell);
  return ref && /^\d{1,12}$/.test(ref) ? ref : null;
}

/** The cell seems to name an invoice, in a form `excelInvoiceOfCell` reads or not («103/104», «فاکتور 103 و 104») */
function seemsToNameInvoice(invoiceRef: string | undefined): boolean {
  const cell = (invoiceRef ?? '').trim().replace(/ك/g, 'ک');
  return cell.includes('فاکتور') || (excelInvoiceNumber(cell).match(/\d+/g) ?? []).some(n => n.length <= 8);
}

/** The rate cell holds a number, readable as a rate or not, that is not 0 or 1 (a rial for a rial); a remark is no rate */
const hasRateCell = (rate: string | null | undefined): boolean => /[\d۰-۹٠-٩]/.test(rate ?? '') && !(Number(rate) <= 1);

/** The customer has a euro invoice, open or paid, whatever its day: a rate with no invoice number may be meant for it */
async function hasEuroInvoice(tx: DbExecutor, partyId: number): Promise<boolean> {
  const [found] = await tx.select({ id: documents.id }).from(documents)
    .where(and(eq(documents.partyId, partyId), eq(documents.type, 'invoice'), eq(documents.currency, 'EUR'), eq(documents.runningAccount, ''), eq(documents.isDeleted, 0)))
    .limit(1);
  return Boolean(found);
}

/**
 * Request 21 (owner's decision of 10 Dey 1405: an ordinary customer's past invoice may be in euros): a customer's row of the
 * history import that names an invoice of another currency. Rials that name a euro invoice count in euros at the «نرخ تسعیر»
 * of their own row, as «پول ریالی روی ماندهٔ ارزی» does in the treasury form (`foreignSettlement.ts`): the bank row stays in
 * rials, the customer's account moves in euros and the voucher posts the exchange difference; a receipt settles the invoice,
 * money paid back to the customer moves their euro account. Every other mismatch is refused, and a rate with no
 * invoice number is asked about, not dropped, when the customer has a euro invoice.
 */
export async function settlementOfNamedInvoice(
  tx: DbExecutor,
  row: TreasuryImportRow,
  amount: string,
  invoiceId: number | null,
  accountCurrency: string,
): Promise<NonNullable<TreasuryImportRowOutcome['settlement']> | null> {
  const cell = (row.invoiceRef ?? '').trim();
  const rate = historyImportAmount(row.rate);
  const [invoice] = invoiceId === null ? [] : await tx.select({ currency: documents.currency, runningAccount: documents.runningAccount }).from(documents)
    .where(and(eq(documents.id, invoiceId), eq(documents.partyId, Number(row.partyId)), eq(documents.isDeleted, 0)));
  if (!invoice) {
    // a rate beside an invoice means a euro invoice: without it the rials would stand in rials and the rate be lost unseen
    if (accountCurrency !== 'IRR' || !hasRateCell(row.rate)) return null;
    const clear = 'اگر این پول برای فاکتور ارزی نیست، نرخ ردیف را پاک کنید.';
    if (excelInvoiceOfCell(row.invoiceRef)) {
      throw new ValidationError(
        `این ردیف ریالی «نرخ تسعیر» دارد ولی فاکتور «${cell}» این مشتری در برنامه نیست؛ اول فاکتورهای فروش را وارد کنید یا شمارهٔ فاکتور را درست کنید. ${clear}`,
        { rowNo: row.rowNo },
        'HISTORY_IMPORT_SETTLED_INVOICE_MISSING',
      );
    }
    if (seemsToNameInvoice(row.invoiceRef) || await hasEuroInvoice(tx, Number(row.partyId))) {
      throw new ValidationError(
        `این ردیف ریالی «نرخ تسعیر» دارد ولی ${cell ? `از «${cell}» شمارهٔ یک فاکتور خوانده نشد` : 'شمارهٔ فاکتور ندارد'}؛ در «شماره مرجع-فاکتور» فقط شمارهٔ همان یک فاکتور یورویی را بنویسید (پول چند فاکتور، چند ردیف). ${clear}`,
        { rowNo: row.rowNo },
        'HISTORY_IMPORT_SETTLED_INVOICE_UNREAD',
      );
    }
    return null;
  }
  const currency = (invoice.currency ?? '').trim().toUpperCase() || 'IRR';
  const label = formatCurrencyLabel(currency);
  // a partner's invoice is settled from their running account; their money moves that account, never trade receivables
  if (invoice.runningAccount && currency !== 'IRR') {
    throw new ValidationError(
      `ارز فاکتور «${cell}» ${label} است و از حساب جاری شریک تسویه شده است؛ پول شریک را با وصل کردن نام این ردیف به خود همکار و کاربرد «حساب جاری شریک» وارد کنید.`,
      { rowNo: row.rowNo },
      'HISTORY_IMPORT_PARTNER_INVOICE',
    );
  }
  if (currency === accountCurrency) return null;
  if (accountCurrency !== 'IRR' || !isSettlementCurrency(currency)) {
    throw new ValidationError(
      `ارز فاکتور «${cell}» ${label} است و ارز حساب این ردیف ${formatCurrencyLabel(accountCurrency)}؛ شمارهٔ فاکتور یا حساب ردیف را درست کنید. اگر هر دو درست است، شمارهٔ فاکتور را از ردیف بردارید تا مبلغ به ${row.kind === 'receipt' ? 'فاکتورهای باز همان ارز' : 'حساب این مشتری با همان ارز'} برود.`,
      { rowNo: row.rowNo },
      'HISTORY_IMPORT_INVOICE_CURRENCY',
    );
  }
  if (!rate || !isSettlementRate(rate)) {
    throw new ValidationError(
      `ارز فاکتور «${cell}» ${label} است و پول این ردیف ریالی؛ نرخ توافقی را در ستون «نرخ تسعیر» همین ردیف بنویسید (ریال برای هر ${label}، حداکثر چهار رقم اعشار) تا مبلغ با همان نرخ به ${label} حساب شود.`,
      { rowNo: row.rowNo },
      'HISTORY_IMPORT_SETTLEMENT_RATE',
    );
  }
  return { currency, rate, amount: foreignSettlementAmount(amount, rate).toString() };
}

/**
 * What the user should know about a customer's foreign money that did not all go to invoices, or undefined: how much stays
 * on account and, when the named invoice took none of it, that it did not
 */
export function onAccountNotice(row: TreasuryImportRow, settling: { currency: string; amount: string }, named: number | null, parts: SettlementAllocationInput[]): string | undefined {
  const left = parts.reduce((sum, part) => sum.subtract(part.amount), fin(settling.amount)).round(4);
  if (row.kind !== 'receipt' || settling.currency === 'IRR' || !left.greaterThan(0)) return undefined;
  const text = `${formatPersianPrice(left.toString(), settling.currency, 4)} علی‌الحساب می‌ماند`;
  if (named === null || parts.length > 0) return `${text}.`;
  return `فاکتور «${(row.invoiceRef ?? '').trim()}» از این پول چیزی نگرفت (تاریخش بعد از این دریافت است، مانده‌ای ندارد یا فاکتور باز این مشتری نیست)؛ ${text} و در برنامه با «نشاندن روی فاکتورها» به فاکتور می‌رسد.`;
}
