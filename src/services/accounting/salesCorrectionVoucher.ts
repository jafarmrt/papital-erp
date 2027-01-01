import { and, eq, sql, type SQL } from 'drizzle-orm';
import type { DbExecutor } from '../../db/drizzle.js';
import { accounts, documents, journalVoucherItems, journalVouchers } from '../../db/schema.js';
import { ValidationError } from '../../errors/customErrors.js';
import { fin, type FinancialDecimal } from '../../lib/financialDecimal.js';
import type { Account, JournalVoucher } from '../../types.js';
import { AccountMappingService } from './accountMapping.service.js';
import { withExchangeDifference } from './documentExchangeDifference.js';
import { partyDetailedRowsCondition, personnelDetailedRowsCondition } from './partyDetailedRows.js';
import { permanentAccountCondition } from './partyTemporaryRows.js';
import { runningAccountVoucherSide } from './runningAccountVoucher.js';
import { voucherItemCurrencyCondition } from './voucherItemAmount.js';
import { VoucherService } from './voucher.service.js';

/**
 * v12 request 9: the voucher of a corrected sales price. Only the difference: what the customer (or the running account the
 * invoice was stamped with) owes more or less, against sales, the discount and the VAT, at the rate of the invoice. The stock and
 * the cost of what was sold are not touched. The voucher of the invoice itself stays as it was issued.
 */
export const SALES_CORRECTION_MODULE = 'sales_correction';

type VoucherLine = Parameters<typeof VoucherService.createJournalVoucher>[0]['items'][number];

export interface SalesCorrectionVoucherInput {
  correctionId: number;
  invoice: Pick<typeof documents.$inferSelect, 'refNumber' | 'buyerName' | 'currency' | 'runningAccount' | 'runningAccountPersonnelId'>;
  partyId: number | null;
  exchangeRate: FinancialDecimal;
  date: string;
  reason: string;
  gross: FinancialDecimal;
  discount: FinancialDecimal;
  vat: FinancialDecimal;
  /** what the customer owes more, or less with a minus */
  amount: FinancialDecimal;
  userId?: number;
  username?: string;
}

async function mapped(found: Promise<Account | null>, title: string): Promise<Account> {
  const account = await found;
  if (!account) throw new ValidationError(`سرفصل «${title}» برای سند اصلاح قیمت فروش پیدا نشد؛ آن را در نگاشت حساب‌ها تعیین کنید.`, undefined, 'SALES_CORRECTION_ACCOUNT_MISSING');
  return account;
}

/** The draft voucher of a correction */
export async function issueSalesCorrectionVoucher(tx: DbExecutor, input: SalesCorrectionVoucherInput): Promise<JournalVoucher> {
  const { invoice } = input;
  const title = `اصلاح قیمت فاکتور فروش شماره ${invoice.refNumber}`;
  const currency = invoice.currency || 'IRR';
  /** a positive amount is a debit, a negative one a credit */
  const row = (accountId: number, amount: FinancialDecimal, detail: Pick<VoucherLine, 'detailedType' | 'detailedId' | 'detailedName'>, description: string): VoucherLine => ({
    accountId, ...detail, currency, exchangeRate: input.exchangeRate.toString(), description,
    debit: amount.isPositive() ? amount : 0, credit: amount.isNegative() ? amount.negate() : 0,
  });
  const change = (amount: FinancialDecimal) => (amount.isPositive() ? 'افزایش' : 'کاهش');
  const rows: VoucherLine[] = [];
  const side = await runningAccountVoucherSide(tx, invoice);
  const account = side?.account ?? await mapped(AccountMappingService.getTradeReceivablesAccount(tx), 'حساب‌های دریافتنی');
  if (!input.amount.isZero()) {
    rows.push(side
      ? row(account.id, input.amount, { detailedType: 'personnel', detailedId: side.personnelId, detailedName: side.personnelName }, `${title}، ${change(input.amount)} ${side.label} ${side.personnelName}`)
      : row(account.id, input.amount, { detailedType: 'customer', detailedId: input.partyId ?? undefined, detailedName: invoice.buyerName || 'مشتری فاکتور' }, `${title}، ${change(input.amount)} بدهی مشتری`));
  }
  if (!input.discount.isZero()) {
    const { id } = await mapped(AccountMappingService.getSalesDiscountAccount(tx), 'تخفیفات اعطایی');
    rows.push(row(id, input.discount, { detailedType: 'other', detailedName: 'تخفیفات اعطایی' }, `${title}، ${change(input.discount)} تخفیف`));
  }
  if (!input.gross.isZero()) {
    const { id } = await mapped(AccountMappingService.getSalesRevenueAccount(tx), 'درآمد فروش');
    rows.push(row(id, input.gross.negate(), { detailedType: 'other', detailedName: 'درآمد فروش محصولات' }, `${title}، ${change(input.gross)} فروش`));
  }
  if (!input.vat.isZero()) {
    const { id } = await mapped(AccountMappingService.getSalesVatPayableAccount(tx), 'مالیات بر ارزش افزوده');
    rows.push(row(id, input.vat.negate(), { detailedType: 'other', detailedName: 'مالیات بر ارزش افزوده' }, `${title}، ${change(input.vat)} مالیات`));
  }
  const items = input.amount.isZero() ? rows : await withExchangeDifference(tx, rows, {
    accountId: account.id, detailedType: side ? 'personnel' : 'customer', partyId: side ? null : input.partyId, keepsRate: input.amount.isNegative(), of: title,
  });
  return VoucherService.createJournalVoucher({
    date: input.date,
    voucherType: 'sales',
    status: 'draft',
    description: `${title}: ${input.reason}`,
    referenceModule: SALES_CORRECTION_MODULE,
    referenceId: input.correctionId,
    referenceNumber: invoice.refNumber,
    currency,
    userId: input.userId,
    username: input.username,
    items,
  }, tx);
}

/**
 * What the customer of an invoice owes in its currency on all their vouchers, drafts included, as their account card shows it;
 * of a stamped invoice, what the running account of the colleague or partner stands at. Null when the invoice names nobody.
 */
export async function debtOfInvoiceParty(tx: DbExecutor, invoice: SalesCorrectionVoucherInput['invoice'], partyId: number | null): Promise<FinancialDecimal | null> {
  const side = await runningAccountVoucherSide(tx, invoice);
  if (!side && !partyId) return null;
  const owned: SQL | undefined = side
    ? and(personnelDetailedRowsCondition({ id: side.personnelId, legacyName: '' }), eq(journalVoucherItems.accountId, side.account.id))
    : and(partyDetailedRowsCondition({ id: Number(partyId), legacyName: invoice.buyerName ?? '' }), permanentAccountCondition());
  const [sum] = await tx.select({ net: sql<string>`COALESCE(SUM(${journalVoucherItems.debit} - ${journalVoucherItems.credit}), 0)::text` })
    .from(journalVoucherItems)
    .innerJoin(journalVouchers, eq(journalVouchers.id, journalVoucherItems.voucherId))
    .innerJoin(accounts, eq(accounts.id, journalVoucherItems.accountId))
    .where(and(eq(journalVouchers.isDeleted, 0), eq(journalVoucherItems.isDeleted, 0), voucherItemCurrencyCondition(invoice.currency || 'IRR'), owned));
  return fin(sum?.net ?? 0).round(4);
}
