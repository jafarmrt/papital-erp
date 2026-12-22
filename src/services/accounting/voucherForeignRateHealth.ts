import { sql } from 'drizzle-orm';
import { orm } from '../../db/drizzle.js';
import { isoToJalaliDate } from '../../utils/calendarDate.js';
import { toPersianDigits } from '../../utils/persianNumber.js';
import type { HealthCheckTestResult } from '../../types.js';

/**
 * v9.0.190 (TD-551، B03-09، تصمیم ت۷ الف): سند فعالی که ردیف غیرریالی بی نرخ واقعی دارد (نرخ خالی، صفر یا ۱).
 * تا این نسخه سند دستی ارز بی نرخ را با نرخ ۱ ذخیره می‌کرد و گزارش‌های ریالی ۱۰۰ دلار را ۱۰۰ ریال می‌شمردند.
 * ردیف‌ها خودکار بازنویسی نمی‌شوند؛ فهرست می‌شوند تا حسابدار سند را اصلاح کند.
 *
 * v12: the opening voucher of a foreign treasury account is corrected from the account («نرخ روز آغاز» in its edit form,
 * `applyOpeningRate`), not from the voucher. It leaves the list once the rows without a rate of that account's opening
 * vouchers come to zero, on its day or altogether, counting for an approved voucher only the approved ones: a waiting
 * correction is not in the books. A correction moves rows out of rate 1, so it is never listed itself.
 */

export interface VoucherWithoutForeignRate {
  id: number;
  voucherNumber: number;
  date: string;
  status: string;
  description: string;
  /** شماره ردیف‌های بی نرخ در سند */
  rows: number[];
  currencies: string[];
  /** v12: the treasury account whose opening balance the voucher holds (title null once the account is deleted), or null for any other voucher */
  openingBank: { title: string | null } | null;
  /** v12: a draft correction of that account's rate waits for its approval */
  correctionWaits: boolean;
}

export async function findVouchersWithoutForeignRate(): Promise<VoucherWithoutForeignRate[]> {
  const res = await orm.execute(sql`
    WITH rated AS (
      SELECT v.id, v.voucher_number, v.date, v.status, v.reference_module, v.voucher_type, COALESCE(v.description, '') AS description,
             vi.row_order, vi.detailed_type, vi.detailed_id, COALESCE(vi.debit, 0) - COALESCE(vi.credit, 0) AS net,
             UPPER(COALESCE(NULLIF(vi.currency, ''), NULLIF(v.currency, ''), 'IRR')) AS cur
        FROM journal_vouchers v
        JOIN journal_voucher_items vi ON vi.voucher_id = v.id AND vi.is_deleted = 0
       WHERE v.is_deleted = 0
         AND UPPER(COALESCE(NULLIF(vi.currency, ''), NULLIF(v.currency, ''), 'IRR')) <> 'IRR'
         AND COALESCE(vi.exchange_rate, 0) IN (0, 1)
    ), opening AS (
      SELECT detailed_id AS bank_id, SUM(net) AS all_net, SUM(net) FILTER (WHERE status <> 'draft') AS approved_net
        FROM rated WHERE reference_module = 'treasury_opening' AND detailed_type = 'bank_account' GROUP BY detailed_id
    ), opening_day AS (
      SELECT detailed_id AS bank_id, date, SUM(net) AS approved_net
        FROM rated WHERE reference_module = 'treasury_opening' AND detailed_type = 'bank_account' AND status <> 'draft' GROUP BY detailed_id, date
    ), listed AS (
      SELECT r.id, r.voucher_number, r.date, r.status, r.description,
             ARRAY_AGG(r.row_order ORDER BY r.row_order) AS row_orders,
             ARRAY_AGG(DISTINCT r.cur) AS currencies,
             MAX(r.detailed_id) FILTER (WHERE r.reference_module = 'treasury_opening' AND r.detailed_type = 'bank_account') AS bank_id
        FROM rated r
       WHERE NOT (r.reference_module = 'treasury_opening' AND r.voucher_type = 'adjustment' AND EXISTS (
               SELECT 1 FROM journal_voucher_items c WHERE c.voucher_id = r.id AND c.is_deleted = 0 AND c.exchange_rate > 1))
       GROUP BY r.id, r.voucher_number, r.date, r.status, r.description
    )
    SELECT l.*, b.title AS bank_title, (l.bank_id IS NOT NULL AND l.status <> 'draft' AND COALESCE(o.all_net, 0) = 0) AS correction_waits
      FROM listed l
      LEFT JOIN opening o ON o.bank_id = l.bank_id
      LEFT JOIN opening_day d ON d.bank_id = l.bank_id AND d.date = l.date
      LEFT JOIN bank_accounts b ON b.id = l.bank_id AND COALESCE(b.is_deleted, 0) = 0
     WHERE l.bank_id IS NULL
        OR (l.status = 'draft' AND COALESCE(o.all_net, 0) <> 0)
        OR (l.status <> 'draft' AND COALESCE(o.approved_net, 0) <> 0 AND COALESCE(d.approved_net, 0) <> 0)
     ORDER BY l.date, l.voucher_number
     LIMIT 200`);
  return (res.rows as Array<Record<string, unknown>>).map(r => ({
    id: Number(r.id),
    voucherNumber: Number(r.voucher_number),
    date: String(r.date ?? '').slice(0, 10),
    status: String(r.status ?? ''),
    description: String(r.description ?? ''),
    rows: (Array.isArray(r.row_orders) ? r.row_orders : []).map(Number),
    currencies: (Array.isArray(r.currencies) ? r.currencies : []).map(String),
    openingBank: r.bank_id === null || r.bank_id === undefined ? null : { title: typeof r.bank_title === 'string' ? r.bank_title : null },
    correctionWaits: r.correction_waits === true,
  }));
}

function adviceOf(entry: VoucherWithoutForeignRate): string {
  if (entry.openingBank === null) return '';
  if (entry.openingBank.title === null) return ' حساب خزانهٔ این سند حذف شده است؛ ارزش ریالی آن را با سند دستی اصلاح کنید.';
  return entry.correctionWaits
    ? ' سند اصلاح نرخ این حساب پیش‌نویس است؛ با تأیید آن این سند از فهرست می‌رود.'
    : ` نرخ روز آغاز حساب «${entry.openingBank.title}» را در ویرایش همان حساب خزانه وارد کنید.`;
}

export function buildForeignRateHealthTest(entries: VoucherWithoutForeignRate[]): HealthCheckTestResult {
  return {
    id: 'voucher_foreign_rows_without_rate',
    category: 'vouchers',
    title: 'ردیف ارزی بی نرخ تبدیل در اسناد حسابداری',
    description: 'هر ردیف غیرریالی سند نرخ تبدیل مثبت لازم دارد. پیش از نسخه ۹.۰.۱۹۰ سند دستی ارز بی نرخ را با نرخ ۱ ذخیره می‌کرد و گزارش‌های ریالی مبلغ ارزی را همان مبلغ به ریال می‌شمردند؛ این ردیف‌ها خودکار عوض نمی‌شوند',
    status: entries.length > 0 ? 'warning' : 'healthy',
    scoreImpact: 0,
    count: entries.length,
    message: entries.length === 0
      ? 'همه ردیف‌های ارزی اسناد نرخ تبدیل دارند.'
      : `${toPersianDigits(String(entries.length))} سند ردیف ارزی با نرخ خالی، صفر یا ۱ دارد؛ گزارش‌های ریالی این ردیف‌ها را با نرخ ۱ می‌شمرند. سند را با «سند اصلاحی» و نرخ درست اصلاح کنید؛ نرخ سند افتتاحیهٔ حساب خزانه در ویرایش همان حساب («نرخ روز آغاز») وارد می‌شود.`,
    quickFixAction: entries.length > 0 ? 'open_vouchers' : undefined,
    items: entries.map(e => ({
      id: e.id,
      code: `سند حسابداری #${e.voucherNumber}`,
      title: e.description || `سند شماره ${e.voucherNumber}`,
      subtitle: `تاریخ: ${isoToJalaliDate(e.date) || e.date} | ارز: ${e.currencies.join('، ')}`,
      date: e.date,
      linkType: 'voucher' as const,
      linkId: e.id,
      details: `ردیف ${toPersianDigits(e.rows.join('، '))} نرخ تبدیل ندارد (TD-551).${adviceOf(e)}`,
    })),
    metrics: { vouchersWithoutForeignRate: entries.length },
  };
}
