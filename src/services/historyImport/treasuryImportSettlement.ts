import { and, eq, inArray, sql } from 'drizzle-orm';
import type { DbExecutor } from '../../db/drizzle.js';
import { documents, historyImportRefs } from '../../db/schema.js';
import { ValidationError } from '../../errors/customErrors.js';
import { historyImportAmount } from '../../lib/historyImport/historyImportAmount.js';
import { excelInvoiceNumber } from '../../lib/historyImport/stockHistoryImport.js';
import type { TreasuryImportRow, TreasuryImportRowOutcome } from '../../lib/historyImport/treasuryHistoryImport.js';
import { foreignSettlementAmount, isSettlementCurrency, isSettlementRate } from '../../lib/treasury/foreignSettlement.js';
import { fin } from '../../lib/financialDecimal.js';
import { SETTLEABLE_DOCUMENT_STATUSES, type SettlementAllocationInput } from '../../lib/treasury/settlementAllocation.js';
import { formatCurrencyLabel, formatPersianDate, formatPersianPrice } from '../../utils.js';
import { SALES_INVOICE_REF_KIND } from './historyImportSalesLinks.js';

/**
 * The Excel invoice number a treasury row's reference names, or null: only a cell that is the number itself («61») or names
 * an invoice («فاکتور 61»), so «چک 50» or a longer tracking number in the same column picks no invoice; a bare number of up
 * to eight digits is read as one
 */
function excelInvoiceOfCell(invoiceRef: string | undefined): string | null {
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

/**
 * The past sales invoice a customer's row names by its Excel number. `runningAccount`: a colleague's or partner's, settled
 * from their running account when it was issued. `missing`: this customer has no such live invoice here
 */
export type NamedInvoice =
  | { id: number; date: string; runningAccount: boolean; missing?: undefined }
  | { id: null; missing: 'not_here' | 'other_customer'; runningAccount?: undefined };

/** The invoice the stock import recorded under the number of the row's cell (`history_import_refs`); null for a cell that names none */
export async function namedInvoice(tx: DbExecutor, row: Pick<TreasuryImportRow, 'invoiceRef' | 'partyId'>): Promise<NamedInvoice | null> {
  const ref = excelInvoiceOfCell(row.invoiceRef);
  if (!ref) return null;
  const [found] = await tx.select({ id: documents.id, partyId: documents.partyId, runningAccount: documents.runningAccount, date: sql<string>`to_char(${documents.date}::date, 'YYYY-MM-DD')` })
    .from(historyImportRefs)
    .innerJoin(documents, eq(documents.id, historyImportRefs.documentId))
    .where(and(
      eq(historyImportRefs.kind, SALES_INVOICE_REF_KIND),
      eq(historyImportRefs.excelRef, ref),
      eq(documents.isDeleted, 0),
      inArray(documents.status, [...SETTLEABLE_DOCUMENT_STATUSES]),
    ));
  if (!found) return { id: null, missing: 'not_here' };
  return found.partyId === row.partyId ? { id: found.id, date: found.date, runningAccount: Boolean(found.runningAccount) } : { id: null, missing: 'other_customer' };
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
 * What the user should know about a customer's money before it is posted, or undefined. Request 15: the named invoice is
 * dated after the money (settled all the same, so a mistyped number is seen), no invoice of this customer here can take it
 * (it stays on account), or the invoice had nothing left. Foreign money also says how much of it stays on account.
 */
export function customerMoneyNotice(row: TreasuryImportRow, isoDate: string, settling: { currency: string; amount: string }, invoice: NamedInvoice | null, parts: SettlementAllocationInput[]): string | undefined {
  if (row.kind !== 'receipt') return undefined;
  const foreign = settling.currency !== 'IRR';
  const left = parts.reduce((sum, part) => sum.subtract(part.amount), fin(settling.amount)).round(4);
  // a rial amount is shown by the window in the app's rial unit, so the text names only foreign ones
  const onAccount = foreign ? `${formatPersianPrice(left.toString(), settling.currency, 4)} علی‌الحساب می‌ماند` : 'همهٔ این پول علی‌الحساب می‌ماند';
  const label = `«${(row.invoiceRef ?? '').trim()}»`;
  if (invoice?.runningAccount) {
    return `فاکتور ${label} از حساب جاری همکار تسویه شده است؛ ${onAccount}. اگر این پول برای همان فاکتور است، نام این ردیف را به خود همکار وصل کنید و کاربرد «حساب جاری همکار» را بگذارید.`;
  }
  if (invoice?.missing) {
    const [why, next] = invoice.missing === 'other_customer'
      ? ['مال مشتری دیگری است', 'شمارهٔ فاکتور یا مشتری ردیف را درست کنید']
      : ['در برنامه نیست (هنوز وارد نشده یا باطل شده است)', foreign
        ? 'بعد از ورود فاکتور می‌توانید آن را با «نشاندن روی فاکتورها» وصل کنید'
        : 'بعد از ورود فاکتور می‌توانید آن را با «نشاندن روی فاکتورها» وصل کنید؛ ولی اگر آن فاکتور یورویی است، اول فاکتور را وارد کنید و بعد این ردیف را با «نرخ تسعیر»'];
    return `فاکتور ${label} ${why}؛ ${onAccount}. ${next}. اگر این عدد شمارهٔ فاکتور نیست، آن را از ردیف پاک کنید تا پول از قدیمی‌ترین فاکتور باز کم شود.`;
  }
  const foreignLeft = foreign && left.greaterThan(0);
  if (invoice && parts[0]?.documentId === invoice.id) {
    const said = [invoice.date > isoDate && `تاریخ فاکتور ${label} (${formatPersianDate(invoice.date)}) بعد از دریافت است`, foreignLeft && onAccount].filter(Boolean);
    return said.length > 0 ? `${said.join('؛ ')}.` : undefined;
  }
  if (invoice) return `فاکتور ${label} مانده‌ای ندارد و از این پول چیزی نگرفت؛ ${parts.length === 0 ? onAccount : 'پول از قدیمی‌ترین فاکتور باز کم می‌شود'}.`;
  return foreignLeft ? `${onAccount}.` : undefined;
}
