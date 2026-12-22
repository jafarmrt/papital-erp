import { inArray, sql } from 'drizzle-orm';
import { orm } from '../../db/drizzle.js';
import { bankAccounts } from '../../db/schema.js';
import { isoToJalaliDate } from '../../utils/calendarDate.js';
import { toPersianDigits } from '../../utils/persianNumber.js';
import type { HealthCheckTestResult } from '../../types.js';
import { isRateCorrection, openingHoldings, reportedRate, type OpeningHoldings } from '../../lib/treasury/openingHoldings.js';

/**
 * v9.0.190 (TD-551، B03-09، تصمیم ت۷ الف): سند فعالی که ردیف غیرریالی بی نرخ واقعی دارد (نرخ خالی، صفر یا ۱).
 * تا این نسخه سند دستی ارز بی نرخ را با نرخ ۱ ذخیره می‌کرد و گزارش‌های ریالی ۱۰۰ دلار را ۱۰۰ ریال می‌شمردند.
 * ردیف‌ها خودکار بازنویسی نمی‌شوند؛ فهرست می‌شوند تا حسابدار سند را اصلاح کند.
 *
 * v12: the opening voucher of a foreign treasury account is corrected from the account («نرخ روز آغاز» in its edit form,
 * `applyOpeningRate`), not from the voucher. It leaves the list once what its correction day (`openingHoldings`) holds at
 * rate 1 in the approved vouchers comes to zero: a waiting correction is not in the books. A correction moves rows out of
 * rate 1, so it is never listed itself. A voucher in a currency the account no longer has is corrected like any other
 * voucher, with «سند اصلاحی»: the account's rate is of its new currency.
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

interface ListedOpening { bankTitle: string | null; correctionWaits: boolean }

/** The vouchers of one opening balance still at rate 1 in the books, each with whether a waiting correction covers it */
function atRateOne(opening: OpeningHoldings): Array<{ id: number; correctionWaits: boolean }> {
  const waiting = opening.vouchers.filter(v => v.voucher.status === 'draft' && isRateCorrection(v.voucher, v.own)).map(v => v.voucher.date);
  return opening.vouchers.flatMap(({ voucher, own }) => {
    if (isRateCorrection(voucher, own) || !own.some(r => reportedRate(r).equals(1))) return [];
    if (voucher.status === 'draft') return [{ id: voucher.id, correctionWaits: false }];
    const day = opening.dayOf(voucher.date);
    const amount = opening.held.get(day)?.get('1');
    if (!amount || amount.isZero()) return [];
    // the correction of a closed year's day waits on the day it was written
    return [{ id: voucher.id, correctionWaits: waiting.some(date => date === day || (day !== voucher.date && date > voucher.date)) }];
  });
}

/** The opening vouchers of treasury accounts still at rate 1 in the books; null for one that the account's rate does not correct */
async function openingVouchersAtRateOne(bankIds: number[]): Promise<Map<number, ListedOpening | null>> {
  const listed = new Map<number, ListedOpening | null>();
  if (bankIds.length === 0) return listed;
  const banks = await orm.select({ id: bankAccounts.id, title: bankAccounts.title, currency: bankAccounts.currency, isDeleted: bankAccounts.isDeleted })
    .from(bankAccounts).where(inArray(bankAccounts.id, bankIds));
  const holdings = await openingHoldings(orm, banks);
  for (const bank of banks) {
    const opening = holdings.get(bank.id);
    if (!opening) continue;
    for (const currency of opening.formerCurrencies) {
      const former = (await openingHoldings(orm, [{ id: bank.id, currency }])).get(bank.id);
      for (const { id } of former ? atRateOne(former) : []) listed.set(id, null);
    }
    for (const { id, correctionWaits } of atRateOne(opening)) listed.set(id, { bankTitle: bank.isDeleted === 1 ? null : bank.title, correctionWaits });
  }
  return listed;
}

export async function findVouchersWithoutForeignRate(): Promise<VoucherWithoutForeignRate[]> {
  const res = await orm.execute(sql`
    SELECT v.id, v.voucher_number, v.date, v.status, COALESCE(v.description, '') AS description,
           ARRAY_AGG(vi.row_order ORDER BY vi.row_order) AS row_orders,
           ARRAY_AGG(DISTINCT UPPER(COALESCE(NULLIF(vi.currency, ''), NULLIF(v.currency, ''), 'IRR'))) AS currencies,
           MAX(vi.detailed_id) FILTER (WHERE v.reference_module = 'treasury_opening' AND vi.detailed_type = 'bank_account') AS bank_id
      FROM journal_vouchers v
      JOIN journal_voucher_items vi ON vi.voucher_id = v.id AND vi.is_deleted = 0
     WHERE v.is_deleted = 0
       AND UPPER(COALESCE(NULLIF(vi.currency, ''), NULLIF(v.currency, ''), 'IRR')) <> 'IRR'
       AND COALESCE(vi.exchange_rate, 0) IN (0, 1)
     GROUP BY v.id, v.voucher_number, v.date, v.status, v.description
     ORDER BY v.date, v.voucher_number`);
  const rows = res.rows as Array<Record<string, unknown>>;
  const bankIdOf = (r: Record<string, unknown>) => (r.bank_id === null || r.bank_id === undefined ? null : Number(r.bank_id));
  const opening = await openingVouchersAtRateOne([...new Set(rows.map(bankIdOf).filter((id): id is number => id !== null))]);
  return rows.filter(r => bankIdOf(r) === null || opening.has(Number(r.id))).slice(0, 200).map(r => {
    const held = opening.get(Number(r.id));
    return {
      id: Number(r.id),
      voucherNumber: Number(r.voucher_number),
      date: String(r.date ?? '').slice(0, 10),
      status: String(r.status ?? ''),
      description: String(r.description ?? ''),
      rows: (Array.isArray(r.row_orders) ? r.row_orders : []).map(Number),
      currencies: (Array.isArray(r.currencies) ? r.currencies : []).map(String),
      openingBank: held ? { title: held.bankTitle } : null,
      correctionWaits: held?.correctionWaits ?? false,
    };
  });
}

function adviceOf(entry: VoucherWithoutForeignRate): string {
  if (entry.openingBank === null) return '';
  if (entry.openingBank.title === null) return ' حساب خزانهٔ این سند حذف شده است؛ ارزش ریالی آن را با سند دستی اصلاح کنید.';
  return entry.correctionWaits
    ? ' سند اصلاح نرخ این حساب پیش‌نویس است؛ با تأیید آن این سند از فهرست می‌رود.'
    : ` نرخ روز آغاز حساب «${entry.openingBank.title}» را در ویرایش همان حساب خزانه وارد و ذخیره کنید.`;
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
