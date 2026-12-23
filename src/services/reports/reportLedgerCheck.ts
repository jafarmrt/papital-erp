import { and, eq, inArray, or, sql, type SQL } from 'drizzle-orm';
import { orm } from '../../db/drizzle.js';
import { accounts, journalVoucherItems, journalVouchers } from '../../db/schema.js';
import { getDisplayTimezone } from '../../lib/businessClock.js';
import { fin } from '../../lib/financialDecimal.js';
import type { LedgerCheckVoucher, ReportLedgerCheck, VoidedLedgerDocument } from '../../lib/reports/ledgerCheck.js';
import type { ReportRange } from '../../lib/reports/reportPeriods.js';
import { VOUCHER_BALANCE_TOLERANCE } from '../../lib/voucherBalance.js';
import { AccountMappingService } from '../accounting/accountMapping.service.js';
import { PURCHASE_CORRECTION_MODULE } from '../accounting/priceShareVoucher.js';
import { isAllCurrenciesView, voucherItemCurrencyCondition, voucherItemCurrencySql, voucherItemRateSql, voucherItemReportAmountSql } from '../accounting/voucherItemAmount.js';
import { yearEndClosingVoucherSql } from '../accounting/yearEndClosingVouchers.js';
import { voucherChainCte } from './voucherChain.js';

/**
 * v10.1.8 (D-03، طرح گزارش‌های مدیریتی §۲.۴): سطر هم‌خوانی گزارش فروش و گزارش خرید با دفتر کل. مبلغ ردیف به قاعده TD-260
 * (نمای همه ارزها: ردیف ارزی با نرخ خودش به ریال؛ نمای یک ارز: فقط ردیف‌های همان ارز). سند پیش‌نویس (سند خودکار تا تأیید
 * حسابدار) جدا جمع می‌شود و تفاوت گزارش با همه سندها سنجیده می‌شود؛ سند بستن سال (`yearEndClosingVoucherSql`) و ردیف و سند
 * حذف‌شده شمرده نمی‌شوند.
 *
 * - v12: the ledger keeps a voided document on its own day and its reversal on the day of the void, while the report leaves
 *   the document out, so the voided documents that still have an amount in the ledger of the range are listed with it; but not
 *   those a report counts on both days itself (`countsLockedVoids`, `countedDocuments.ts`).
 */

const SALES_RETURN_ACCOUNT_CODE = '5101';
const PURCHASE_TYPES = ['receipt', 'purchase', 'purchase_return'];

export interface LedgerCheckRequest {
  /** without a start: the balance at the end of the last day, from the beginning of the books */
  range: ReportRange | { from: null; to: string };
  currency: string;
  /** the figure of the report */
  reportNet: string;
  voidedLimit: number;
}

export interface LedgerRows {
  /** the accounts of the vouchers that hold the figure */
  onAccounts: SQL;
  /** the side the report counts as plus */
  side: 'credit' | 'debit';
  /** only the vouchers of documents of these types, and their reversals */
  ofDocumentTypes?: readonly string[];
  /** v12: of these types the figure is what their voucher adds to the supplier's account, not the rows of `onAccounts` */
  bySupplierRow?: readonly string[];
  /** v12: with the vouchers of corrected purchase prices, by what they add to the supplier's account */
  withPriceCorrections?: boolean;
  /** v12: the report keeps a document voided after its day was locked, so it makes no difference */
  countsLockedVoids?: boolean;
}

type Row = Record<string, unknown>;

const str = (value: unknown): string => fin(String(value ?? '0')).round(4).toString();

/**
 * v12: a corrected purchase price moves the stock, the cost of what was sold, a project and more, so its voucher is read by
 * the one row the report counts: what it adds to the supplier's account. No void takes it back (`voucherSourceHint`).
 */
function correctionRowsSql(range: LedgerCheckRequest['range'], currency: string): SQL {
  return sql`
    SELECT ${journalVouchers.id}, ${journalVouchers.voucherNumber}, ${journalVouchers.status}, ${journalVouchers.date}, NULL::text, NULL::text, ${accounts.accountType}, ${voucherItemCurrencySql},
           CASE WHEN ${voucherItemCurrencySql} = 'IRR' THEN 0 ELSE 0.5 + 0.00005 * ${voucherItemRateSql} END,
           (${voucherItemReportAmountSql(journalVoucherItems.credit, currency)} - ${voucherItemReportAmountSql(journalVoucherItems.debit, currency)}),
           NULL::int, false
      FROM ${journalVoucherItems}
      JOIN ${journalVouchers} ON ${journalVouchers.id} = ${journalVoucherItems.voucherId}
      JOIN ${accounts} ON ${accounts.id} = ${journalVoucherItems.accountId}
     WHERE ${and(
    eq(journalVoucherItems.isDeleted, 0),
    eq(journalVouchers.isDeleted, 0),
    eq(journalVouchers.referenceModule, PURCHASE_CORRECTION_MODULE),
    eq(accounts.accountType, 'liability'),
    range.from === null ? sql`${journalVouchers.date} <= ${range.to}` : sql`${journalVouchers.date} >= ${range.from} AND ${journalVouchers.date} <= ${range.to}`,
    voucherItemCurrencyCondition(currency),
  )}`;
}

/** voucher rows of the range with the document behind each voucher (`ledger_rows`) */
function ledgerRowsCte({ range, currency }: LedgerCheckRequest, rows: LedgerRows): SQL {
  const [plus, minus] = rows.side === 'credit' ? [journalVoucherItems.credit, journalVoucherItems.debit] : [journalVoucherItems.debit, journalVoucherItems.credit];
  const types = rows.ofDocumentTypes;
  const list = (values: readonly string[]) => sql.join(values.map(t => sql`${t}`), sql`, `);
  const bySupplier = rows.bySupplierRow ? sql`d.type IN (${list(rows.bySupplierRow)})` : sql`false`;
  const isSupplierRow = sql`${journalVoucherItems.detailedType} = 'supplier'`;
  return sql`voucher_rows AS (
    SELECT ${journalVouchers.id} AS voucher_id, ${journalVouchers.voucherNumber} AS vno, ${journalVouchers.status} AS status, ${journalVouchers.date} AS day,
           ${accounts.code} AS account_code, ${accounts.name} AS account_name, ${accounts.accountType} AS account_type, ${voucherItemCurrencySql} AS row_currency,
           -- the amount is rounded to four decimals and its rials to the rial
           CASE WHEN ${voucherItemCurrencySql} = 'IRR' THEN 0 ELSE 0.5 + 0.00005 * ${voucherItemRateSql} END AS rounding,
           (${voucherItemReportAmountSql(plus, currency)} - ${voucherItemReportAmountSql(minus, currency)}) AS amount,
           COALESCE(${rows.onAccounts}, false) AS on_accounts, COALESCE(${isSupplierRow}, false) AS of_supplier
      FROM ${journalVoucherItems}
      JOIN ${journalVouchers} ON ${journalVouchers.id} = ${journalVoucherItems.voucherId}
      JOIN ${accounts} ON ${accounts.id} = ${journalVoucherItems.accountId}
     WHERE ${and(
    eq(journalVoucherItems.isDeleted, 0),
    eq(journalVouchers.isDeleted, 0),
    inArray(journalVouchers.status, ['draft', 'approved', 'permanent']),
    range.from === null ? sql`${journalVouchers.date} <= ${range.to}` : sql`${journalVouchers.date} >= ${range.from} AND ${journalVouchers.date} <= ${range.to}`,
    // a balance keeps the closing vouchers of earlier years, which the opening voucher after them brings back (`yearEndClosingCutoff`)
    range.from === null ? sql`NOT (${yearEndClosingVoucherSql} AND ${journalVouchers.date} >= ${range.to})` : sql`NOT ${yearEndClosingVoucherSql}`,
    voucherItemCurrencyCondition(currency),
    rows.bySupplierRow ? or(rows.onAccounts, isSupplierRow) : rows.onAccounts,
  )}
  ),
  ${voucherChainCte(sql`voucher_chain`, sql`SELECT DISTINCT r.voucher_id FROM voucher_rows r`)},
  voucher_document AS (
    SELECT DISTINCT ON (c.voucher_id) c.voucher_id, x.source_document_id AS doc_id
      FROM voucher_chain c
      JOIN journal_vouchers x ON x.id = c.cur_id
     WHERE x.source_document_id IS NOT NULL
     ORDER BY c.voucher_id, c.depth
  ),
  ledger_rows AS (
    SELECT r.voucher_id, r.vno, r.status, r.day, CASE WHEN r.on_accounts THEN r.account_code END AS account_code, CASE WHEN r.on_accounts THEN r.account_name END AS account_name,
           r.account_type, r.row_currency, r.rounding, CASE WHEN ${bySupplier} THEN -r.amount ELSE r.amount END AS amount, d.id AS doc_id, (d.is_deleted = 1${rows.countsLockedVoids ? sql` AND d.void_counted_on IS NULL` : sql``}) AS is_voided
      FROM voucher_rows r
      LEFT JOIN voucher_document vd ON vd.voucher_id = r.voucher_id
      LEFT JOIN documents d ON d.id = vd.doc_id
     ${types ? sql`WHERE d.type IN (${list(types)})
       AND CASE WHEN ${bySupplier} THEN r.of_supplier${isAllCurrenciesView(currency) ? sql`` : sql` AND r.row_currency = UPPER(COALESCE(NULLIF(d.currency, ''), 'IRR'))`} ELSE r.on_accounts END
       -- a rial income row of a foreign document is its exchange difference; its donated goods are in the document's own currency
       AND NOT (r.account_type = 'revenue' AND NOT ${bySupplier} AND r.row_currency = 'IRR' AND UPPER(COALESCE(NULLIF(d.currency, ''), 'IRR')) <> 'IRR')` : sql``}
    ${rows.withPriceCorrections ? sql`UNION ALL ${correctionRowsSql(range, currency)}` : sql``}
  )`;
}

async function voidedDocuments(request: LedgerCheckRequest, rows: LedgerRows): Promise<ReportLedgerCheck['voided']> {
  const res = await orm.execute(sql`WITH RECURSIVE ${ledgerRowsCte(request, rows)},
    voided AS (
      SELECT l.doc_id, SUM(l.amount) AS amount, jsonb_agg(DISTINCT jsonb_build_object('number', l.vno, 'status', l.status, 'date', l.day)) AS vouchers
        FROM ledger_rows l
       WHERE l.is_voided
       GROUP BY l.doc_id
      HAVING ABS(SUM(l.amount)) > ${String(VOUCHER_BALANCE_TOLERANCE)}::numeric
    )
    SELECT d.id, d.type, d.ref_number, d.date::date::text AS day, COALESCE(c.name, NULLIF(btrim(COALESCE(d.buyer_name, '')), '')) AS party,
           to_char(d.deleted_at AT TIME ZONE ${await getDisplayTimezone()}::text, 'YYYY-MM-DD') AS voided_on,
           v.amount::text AS amount, v.vouchers, COUNT(*) OVER () AS total_rows, (SUM(v.amount) OVER ())::text AS total_amount
      FROM voided v
      JOIN documents d ON d.id = v.doc_id
      LEFT JOIN customers c ON c.id = d.party_id
     ORDER BY ABS(v.amount) DESC, d.id ASC
     LIMIT ${request.voidedLimit}`);
  const found = res.rows as Row[];
  return {
    rows: found.map((r): VoidedLedgerDocument => ({
      id: Number(r.id),
      type: String(r.type),
      refNumber: String(r.ref_number ?? ''),
      party: r.party === null ? null : String(r.party),
      date: String(r.day),
      voidedOn: r.voided_on === null ? null : String(r.voided_on),
      ledger: str(r.amount),
      vouchers: r.vouchers as LedgerCheckVoucher[],
    })),
    rowCount: Number(found[0]?.total_rows ?? 0),
    difference: fin(String(found[0]?.total_amount ?? '0')).negate().round(4).toString(),
  };
}

export async function ledgerCheck(request: LedgerCheckRequest, rows: LedgerRows): Promise<ReportLedgerCheck> {
  const [summary, voided] = await Promise.all([
    orm.execute(sql`WITH RECURSIVE ${ledgerRowsCte(request, rows)}
      SELECT COALESCE(SUM(l.amount) FILTER (WHERE l.status <> 'draft'), 0)::text AS approved,
             COALESCE(SUM(l.amount) FILTER (WHERE l.status = 'draft'), 0)::text AS draft,
             COALESCE(SUM(l.rounding), 0)::float8 AS rounding,
             COALESCE(jsonb_agg(DISTINCT jsonb_build_object('code', l.account_code, 'name', l.account_name)) FILTER (WHERE l.account_code IS NOT NULL), '[]'::jsonb) AS accounts
        FROM ${rows.ofDocumentTypes ? sql`ledger_rows` : sql`voucher_rows`} l`),
    voidedDocuments(request, rows),
  ]);
  const row = (summary.rows as Row[])[0] ?? {};
  const approved = fin(String(row.approved ?? '0'));
  const draft = fin(String(row.draft ?? '0'));
  const ledgerTotal = approved.add(draft);
  const difference = fin(request.reportNet).subtract(ledgerTotal);
  const inRials = request.currency === 'all' || request.currency === 'IRR';
  return {
    reportNet: request.reportNet,
    approved: approved.round(4).toString(),
    draft: draft.round(4).toString(),
    ledgerTotal: ledgerTotal.round(4).toString(),
    difference: difference.round(4).toString(),
    accounts: row.accounts as ReportLedgerCheck['accounts'],
    voided,
    unexplained: difference.subtract(voided.difference).round(4).toString(),
    tolerance: inRials ? Math.max(1, Number(row.rounding ?? 0)) : 0.01,
  };
}

/**
 * حساب‌ها همان‌اند که سند فروش و برگشت می‌زنند: درآمد فروش و تخفیف فروش از نگاشت حساب‌ها و «برگشت از فروش» 5101؛ مانده
 * (بستانکار − بدهکار) آن‌ها در همان بازه برابر فروش منهای تخفیف و برگشت است.
 */
export async function salesLedgerCheck(request: LedgerCheckRequest): Promise<ReportLedgerCheck> {
  const [revenue, discount, returns] = await Promise.all([
    AccountMappingService.getSalesRevenueAccount(),
    AccountMappingService.getSalesDiscountAccount(),
    orm.select({ id: accounts.id, code: accounts.code, name: accounts.name }).from(accounts)
      .where(and(eq(accounts.code, SALES_RETURN_ACCOUNT_CODE), eq(accounts.isDeleted, 0))),
  ]);
  const used = new Map([revenue, discount, returns[0]].flatMap(a => (a ? [[a.id, { code: a.code, name: a.name }] as const] : [])));
  const check = await ledgerCheck(request, { onAccounts: used.size > 0 ? inArray(journalVoucherItems.accountId, [...used.keys()]) : sql`false`, side: 'credit', countsLockedVoids: true });
  return { ...check, accounts: [...used.values()] };
}

/**
 * v12: what the vouchers of the purchase documents put in the stock accounts, less the donated goods (their income row), which
 * the report counts at no price. The stock accounts also move with sales and production, so only the vouchers of receipts and
 * purchases count. The rows are taken by the type of their account, because an old voucher keeps the account that was mapped
 * then. v12: a price corrected later counts with its own voucher on its own day (`correctionRowsSql`). Goods that went back to the
 * supplier leave the stock at their cost there, freight included, so their voucher is read by the supplier's rows, with the
 * exchange difference beside them where all currencies are read in rials.
 */
export async function purchaseLedgerCheck(request: LedgerCheckRequest): Promise<ReportLedgerCheck> {
  return ledgerCheck(request, {
    onAccounts: inArray(accounts.accountType, ['asset', 'revenue']), side: 'debit', ofDocumentTypes: PURCHASE_TYPES, bySupplierRow: ['purchase_return'], withPriceCorrections: true, countsLockedVoids: true,
  });
}
