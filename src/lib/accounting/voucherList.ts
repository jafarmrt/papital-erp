import type { JournalVoucher } from '../../types/accounting.types';
import type { UncountedDrafts } from './uncountedDrafts';
import { isVoucherTypeCode } from './voucherTypes';
import { VOUCHER_CURRENCIES } from './voucherFormCurrency';
import { toStorageDate } from '../../utils/calendarDate';

/**
 * v9.0.115 (TD-565، B03-23): قرارداد مشترک سرور و مرورگر برای فهرست اسناد حسابداری.
 * `GET /accounting/vouchers` یک صفحه از اسناد منطبق با صافی‌ها را با `total` و شمار هر وضعیت برمی‌گرداند
 * (`VoucherService.getJournalVouchers`)؛ برگه «اسناد حسابداری» صفحه، جست‌وجو، نوع، وضعیت و تاریخ را به سرور می‌فرستد.
 * پیش‌تر صفحه بی `page` و `limit` فقط ۲۰ سند آخر را می‌گرفت و شمارنده‌ها، جست‌وجو و صافی‌ها روی همان ۲۰ کار می‌کردند.
 */

export interface VoucherStatusCounts {
  draft: number;
  approved: number;
  permanent: number;
}

export interface JournalVoucherPage {
  data: JournalVoucher[];
  /** شمار اسناد منطبق با همه صافی‌ها (وضعیت هم) */
  total: number;
  page: number;
  limit: number;
  /** شمار هر وضعیت با همه صافی‌ها جز وضعیت */
  statusCounts: VoucherStatusCounts;
}

export interface VoucherListFilters {
  /** `all` یا یکی از وضعیت‌ها */
  status: string;
  /** `all` یا نوع سند (`voucherType`) */
  voucherType: string;
  search: string;
  /** تاریخ ISO یا خالی */
  startDate: string;
  endDate: string;
  /** v12: `all` or a currency: the vouchers with a row in it */
  currency: string;
}

export const VOUCHER_PAGE_SIZE = 20;
/** v10.1.45 (OBS-R1-43): the largest page `GET /accounting/vouchers` reads; a larger `limit` is 400 */
export const VOUCHER_PAGE_MAX = 100;

export const EMPTY_VOUCHER_STATUS_COUNTS: VoucherStatusCounts = { draft: 0, approved: 0, permanent: 0 };

/** پارامترهای درخواست یک صفحه (همان نام‌هایی که `vouchersQuerySchema` می‌خواند) */
export function voucherListParams(filters: VoucherListFilters, page: number, limit: number): URLSearchParams {
  const params = new URLSearchParams();
  if (filters.status && filters.status !== 'all') params.set('status', filters.status);
  if (filters.voucherType && filters.voucherType !== 'all') params.set('voucherType', filters.voucherType);
  if (filters.search.trim()) params.set('search', filters.search.trim());
  if (filters.startDate) params.set('startDate', filters.startDate);
  if (filters.endDate) params.set('endDate', filters.endDate);
  if (filters.currency && filters.currency !== 'all') params.set('currency', filters.currency);
  params.set('page', String(page));
  params.set('limit', String(limit));
  return params;
}

export const EMPTY_VOUCHER_FILTERS: VoucherListFilters = { status: 'all', voucherType: 'all', search: '', startDate: '', endDate: '', currency: 'all' };

/** v12: the page address of the voucher list with these filters on; `voucherFiltersFromAddress` reads it back */
export function voucherListAddress(filters: Partial<VoucherListFilters>): string {
  const params = new URLSearchParams();
  for (const key of ['status', 'voucherType', 'search', 'startDate', 'endDate', 'currency'] as const) {
    const value = filters[key];
    if (value && value !== 'all') params.set(key, value);
  }
  const query = params.toString();
  return query ? `/accounting/vouchers?${query}` : '/accounting/vouchers';
}

/** v12: the list of the drafts a notice counted; the notice of one currency has its `onlyCurrency` */
export function draftVouchersAddress(drafts: Pick<UncountedDrafts, 'startDate' | 'endDate' | 'onlyCurrency'>): string {
  return voucherListAddress({ status: 'draft', startDate: drafts.startDate, endDate: drafts.endDate, currency: drafts.onlyCurrency });
}

const VOUCHER_STATUSES: readonly string[] = ['draft', 'approved', 'permanent'];
const isoDayOrEmpty = (value: string | null): string => (value && /^\d{4}-\d{2}-\d{2}$/.test(value) && toStorageDate(value) === value ? value : '');

/** v12: the filters the list opens with; a value the list does not know is left out */
export function voucherFiltersFromAddress(params: URLSearchParams): VoucherListFilters {
  const status = params.get('status') ?? '';
  const voucherType = params.get('voucherType') ?? '';
  const currency = params.get('currency') ?? '';
  return {
    status: VOUCHER_STATUSES.includes(status) ? status : 'all',
    voucherType: isVoucherTypeCode(voucherType) ? voucherType : 'all',
    search: params.get('search') ?? '',
    startDate: isoDayOrEmpty(params.get('startDate')),
    endDate: isoDayOrEmpty(params.get('endDate')),
    currency: VOUCHER_CURRENCIES.some(known => known === currency) ? currency : 'all',
  };
}

/** پاسخ سرور به شکل صفحه (پاسخ ناقص صفحه خالی است، نه خطا) */
export function toVoucherPage(res: unknown, page: number, limit: number): JournalVoucherPage {
  const body = (res && typeof res === 'object' ? res : {}) as Partial<JournalVoucherPage>;
  const data = Array.isArray(body.data) ? body.data : [];
  const counts = body.statusCounts;
  return {
    data,
    total: Number(body.total ?? data.length) || 0,
    page,
    limit,
    statusCounts: {
      draft: Number(counts?.draft) || 0,
      approved: Number(counts?.approved) || 0,
      permanent: Number(counts?.permanent) || 0,
    },
  };
}
