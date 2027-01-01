import { formatCurrencyLabel, formatPersianDate } from '../../utils';
import { voucherListParams, type VoucherListFilters } from './voucherList';
import { voucherTypeLabel } from './voucherTypes';

/** the preview's address: the list's own filters, without its status and page */
export function approvalPreviewUrl(filters: VoucherListFilters): string {
  const params = voucherListParams({ ...filters, status: 'all' }, 1, 1);
  params.delete('page');
  params.delete('limit');
  const query = params.toString();
  return `/accounting/vouchers/approval-preview${query ? `?${query}` : ''}`;
}

/** the filters in words, so the user sees which vouchers are meant; empty when the list has none */
export function voucherFiltersText(filters: VoucherListFilters): string {
  return [
    filters.startDate && `از ${formatPersianDate(filters.startDate)}`,
    filters.endDate && `تا ${formatPersianDate(filters.endDate)}`,
    filters.voucherType !== 'all' && `نوع «${voucherTypeLabel(filters.voucherType)}»`,
    filters.currency !== 'all' && `ارز «${formatCurrencyLabel(filters.currency)}»`,
    filters.search.trim() && `جست‌وجوی «${filters.search.trim()}»`,
  ].filter(Boolean).join('، ');
}
