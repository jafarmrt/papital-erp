import { sql, type SQL } from 'drizzle-orm';
import { journalVoucherItems, journalVouchers } from '../../db/schema.js';

/**
 * v8.0.16 (TD-260): ارز و مبلغ گزارشی ردیف سند حسابداری — یک قاعده برای تراز آزمایشی، کارت حساب و صورت‌حساب طرف‌حساب.
 *
 * - ارز ردیف: ارز خود ردیف، وگرنه ارز سند، وگرنه ریال.
 * - نمای «همه ارزها» (ارز خالی یا 'all'): ردیف ریالی با مبلغ خودش و ردیف ارزی با نرخ همان ردیف به ریال، گرد به ریال
 *   (V6.0.21 تراز آزمایشی). پیش‌تر کارت حساب و صورت‌حساب طرف‌حساب مبلغ خام ردیف ارزی را با ریال جمع می‌زدند (۲ دلار = ۲ ریال).
 * - نمای یک ارز: فقط ردیف‌های همان ارز، با مبلغ خودشان.
 */
export const voucherItemCurrencySql = sql<string>`UPPER(COALESCE(NULLIF(${journalVoucherItems.currency}, ''), NULLIF(${journalVouchers.currency}, ''), 'IRR'))`;

export const voucherItemRateSql = sql<string>`COALESCE(NULLIF(${journalVoucherItems.exchangeRate}, 0), 1)`;

export function isAllCurrenciesView(currency?: string | null): boolean {
  return !currency || currency === 'all';
}

/** مبلغ گزارشی ستون بدهکار یا بستانکار ردیف در نمای داده‌شده */
export function voucherItemReportAmountSql(
  column: typeof journalVoucherItems.debit | typeof journalVoucherItems.credit,
  currency?: string | null,
): SQL<string> {
  if (!isAllCurrenciesView(currency)) return sql<string>`${column}`;
  return sql<string>`(CASE WHEN ${voucherItemCurrencySql} = 'IRR' THEN ${column} ELSE ROUND(${column} * ${voucherItemRateSql}, 0) END)`;
}

/**
 * v12: the amount of one voucher over its joined rows (a query grouped by voucher): the larger of its two sides, the same in a balanced
 * voucher, and in the view of one currency the side that currency is on
 */
export function voucherReportAmountSql(currency?: string | null): SQL<string> {
  const sideOf = (column: typeof journalVoucherItems.debit | typeof journalVoucherItems.credit) => sql`COALESCE(SUM(${voucherItemReportAmountSql(column, currency)}), 0)`;
  return sql<string>`GREATEST(${sideOf(journalVoucherItems.debit)}, ${sideOf(journalVoucherItems.credit)})`;
}

/** شرط ارز نمای یک ارز (ارز ردیف)؛ در نمای همه ارزها شرطی نیست */
export function voucherItemCurrencyCondition(currency?: string | null): SQL | undefined {
  return isAllCurrenciesView(currency) ? undefined : sql`${voucherItemCurrencySql} = ${String(currency).toUpperCase()}`;
}

/**
 * v12: a voucher with a live row in this currency: the vouchers the report of one currency would count. The drafts notice
 * and the voucher list filter by the same condition; no condition in the view of all currencies.
 */
export function voucherHasCurrencyCondition(currency?: string | null): SQL | undefined {
  const ofCurrency = voucherItemCurrencyCondition(currency);
  return ofCurrency && voucherHasRowCondition(ofCurrency);
}

/** a voucher with a live row of this condition */
export function voucherHasRowCondition(rows: SQL): SQL {
  return sql`EXISTS (SELECT 1 FROM ${journalVoucherItems}
    WHERE ${journalVoucherItems.voucherId} = ${journalVouchers.id} AND ${journalVoucherItems.isDeleted} = 0 AND ${rows})`;
}

/** v10.0.251 (TD-966): the voucher statuses a report counts, as the trial balance does: approved and permanent, never drafts */
export const reportedVoucherStatusSql = sql`${journalVouchers.status} IN ('approved', 'permanent')`;

/** v12: the same rule, or with the drafts too for a preview the reader asked for («با پیش‌نویس‌ها») */
export function countedVoucherStatusSql(includeDrafts: boolean | undefined): SQL {
  return includeDrafts ? sql`${journalVouchers.status} IN ('draft', 'approved', 'permanent')` : reportedVoucherStatusSql;
}

/** the rows that name a project: the rows of the project reports */
export const projectRowSql = sql`${journalVoucherItems.detailedType} = 'project'`;
