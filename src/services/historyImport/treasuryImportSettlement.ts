import { and, eq } from 'drizzle-orm';
import type { DbExecutor } from '../../db/drizzle.js';
import { documents } from '../../db/schema.js';
import { ValidationError } from '../../errors/customErrors.js';
import { historyImportAmount } from '../../lib/historyImport/historyImportAmount.js';
import { excelInvoiceNumber } from '../../lib/historyImport/stockHistoryImport.js';
import type { TreasuryImportRow, TreasuryImportRowOutcome } from '../../lib/historyImport/treasuryHistoryImport.js';
import { foreignSettlementAmount, isSettlementCurrency, isSettlementRate } from '../../lib/treasury/foreignSettlement.js';
import { formatCurrencyLabel } from '../../utils.js';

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

/**
 * Request 21 (owner's decision of 10 Dey 1405: an ordinary customer's past invoice may be in euros): a customer's receipt of
 * the history import that names an invoice of another currency. Rials that name a euro invoice settle it at the «نرخ تسعیر»
 * of their own row, as «پول ریالی روی ماندهٔ ارزی» does in the treasury form (`foreignSettlement.ts`): the bank row stays in
 * rials, the invoice counts euros and the voucher posts the exchange difference. Every other mismatch is refused, so money
 * never goes to another invoice without a word.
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
    // a number with a rate means a euro invoice: without it the rials would stand on account in rials and the rate be lost unseen
    if (accountCurrency === 'IRR' && excelInvoiceOfCell(row.invoiceRef) && isSettlementRate(rate)) {
      throw new ValidationError(
        `این ردیف ریالی «نرخ تسعیر» دارد ولی فاکتور «${cell}» این مشتری در برنامه نیست؛ اول فاکتورهای فروش را وارد کنید یا شمارهٔ فاکتور را درست کنید. اگر این پول برای فاکتور ارزی نیست، نرخ ردیف را پاک کنید.`,
        { rowNo: row.rowNo },
        'HISTORY_IMPORT_SETTLED_INVOICE_MISSING',
      );
    }
    return null;
  }
  const currency = (invoice.currency ?? '').trim().toUpperCase() || 'IRR';
  if (currency === accountCurrency) return null;
  const label = formatCurrencyLabel(currency);
  if (accountCurrency !== 'IRR' || !isSettlementCurrency(currency)) {
    throw new ValidationError(
      `ارز فاکتور «${cell}» ${label} است و ارز حساب این ردیف ${formatCurrencyLabel(accountCurrency)}؛ شمارهٔ فاکتور یا حساب ردیف را درست کنید. اگر هر دو درست است، شمارهٔ فاکتور را از ردیف بردارید تا مبلغ به فاکتورهای باز همان ارز برود.`,
      { rowNo: row.rowNo },
      'HISTORY_IMPORT_INVOICE_CURRENCY',
    );
  }
  // a partner's invoice is settled from their running account; their money moves that account, never trade receivables
  if (invoice.runningAccount) {
    throw new ValidationError(
      `ارز فاکتور «${cell}» ${label} است و از حساب جاری شریک تسویه شده است؛ پول شریک را با وصل کردن نام این ردیف به خود همکار و کاربرد «حساب جاری شریک» وارد کنید.`,
      { rowNo: row.rowNo },
      'HISTORY_IMPORT_PARTNER_INVOICE',
    );
  }
  if (!rate || !isSettlementRate(rate)) {
    throw new ValidationError(
      `ارز فاکتور «${cell}» ${label} است و پول این ردیف ریالی؛ نرخ توافقی را در ستون «نرخ تسعیر» همین ردیف بنویسید (ریال برای هر ${label}، حداکثر چهار رقم اعشار) تا مبلغ با همان نرخ از فاکتور کم شود.`,
      { rowNo: row.rowNo },
      'HISTORY_IMPORT_SETTLEMENT_RATE',
    );
  }
  return { currency, rate, amount: foreignSettlementAmount(amount, rate).toString() };
}
