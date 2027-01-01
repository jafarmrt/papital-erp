import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { fetchJson } from '../../api';
import type {
  DepreciationOverview, FixedAssetDetail, FixedAssetList, FixedAssetOpenVoucher, FixedAssetSetup, FixedAssetStatus, FixedAssetVoucherKind, FixedAssetVoucherPart,
} from '../../lib/accounting/fixedAssets';
import { QUERY_KEYS } from '../../lib/queryKeys';
import { invalidateAfterVoucherChange } from './accountingInvalidation';
import { ACCOUNTING_LIST_QUERY_OPTIONS, silentMutationError } from './accountingQueryConfig';

/** v12 evaluation: the fixed assets, their groups and the monthly depreciation */
const BASE = '/accounting/fixed-assets';
const KEYS = QUERY_KEYS.accounting;
const read = <T>(url: string, signal: AbortSignal) => fetchJson<{ data: T }>(url, { signal }).then(r => r.data);

export function useFixedAssetSetup() {
  return useQuery<FixedAssetSetup>({ queryKey: KEYS.fixedAssets('setup'), queryFn: ({ signal }) => read(`${BASE}/setup`, signal), ...ACCOUNTING_LIST_QUERY_OPTIONS });
}

export interface FixedAssetFilter { status: FixedAssetStatus | ''; groupId: number | null; search: string; page: number; limit: number }

export function useFixedAssets(filter: FixedAssetFilter) {
  const params = new URLSearchParams({ page: String(filter.page), limit: String(filter.limit) });
  if (filter.status) params.set('status', filter.status);
  if (filter.groupId) params.set('groupId', String(filter.groupId));
  if (filter.search.trim()) params.set('search', filter.search.trim());
  return useQuery<FixedAssetList>({
    queryKey: KEYS.fixedAssets('list', filter), queryFn: ({ signal }) => read(`${BASE}?${params.toString()}`, signal), placeholderData: keepPreviousData, ...ACCOUNTING_LIST_QUERY_OPTIONS,
  });
}

export function useFixedAsset(id: number) {
  return useQuery<FixedAssetDetail>({ queryKey: KEYS.fixedAssets('detail', { id }), queryFn: ({ signal }) => read(`${BASE}/${id}`, signal), ...ACCOUNTING_LIST_QUERY_OPTIONS });
}

/** The payments (or the receipts of a sale) on the asset accounts that no asset took yet */
export function useOpenAssetVouchers(kind: FixedAssetVoucherKind, groupId?: number) {
  return useQuery<FixedAssetOpenVoucher[]>({
    queryKey: KEYS.fixedAssets('vouchers', { kind, groupId: groupId ?? null }),
    queryFn: ({ signal }) => read(`${BASE}/vouchers?kind=${kind}${groupId ? `&groupId=${groupId}` : ''}`, signal),
    ...ACCOUNTING_LIST_QUERY_OPTIONS,
  });
}

export function useDepreciation(paging: { page: number; limit: number }) {
  return useQuery<DepreciationOverview>({
    queryKey: KEYS.fixedAssets('depreciation', paging), queryFn: ({ signal }) => read(`${BASE}/depreciation?page=${paging.page}&limit=${paging.limit}`, signal),
    placeholderData: keepPreviousData, ...ACCOUNTING_LIST_QUERY_OPTIONS,
  });
}

function useWrite<V, R>(request: (values: V) => { url: string; method?: 'POST' | 'PUT'; body?: object }) {
  const queryClient = useQueryClient();
  return useMutation<R, unknown, V>({
    mutationFn: values => {
      const { url, method = 'POST', body = {} } = request(values);
      return fetchJson<{ data: R }>(url, { method, body: JSON.stringify(body) }).then(r => r.data);
    },
    // also after a refusal: what stands on the screen may be older than what refused it
    onSettled: () => { void queryClient.invalidateQueries({ queryKey: KEYS.fixedAssets() }); },
    onSuccess: () => { void invalidateAfterVoucherChange(queryClient); },
    onError: silentMutationError,
  });
}

export interface NewFixedAssetPayload {
  name: string;
  note: string;
  groupId: number;
  purchaseDate: string;
  usefulLifeMonths: number;
  vouchers?: FixedAssetVoucherPart[];
  opening?: { cost: string; accumulated: string };
}
export const useRegisterFixedAsset = () => useWrite<NewFixedAssetPayload, { id: number; voucherNumber: number | null }>(body => ({ url: BASE, body }));

export const useUpdateFixedAsset = () =>
  useWrite<{ id: number; name: string; note: string; usefulLifeMonths: number; version: number }, { id: number }>(({ id, ...body }) => ({ url: `${BASE}/${id}`, method: 'PUT', body }));

/** «لغو ثبت» or «برگرداندن به دفتر» */
export const useUndoFixedAsset = () =>
  useWrite<{ id: number; what: 'unregister' | 'undo-disposal'; reason: string; version: number }, { id: number }>(({ id, what, ...body }) => ({ url: `${BASE}/${id}/${what}`, body }));

export const useDisposeFixedAsset = () =>
  useWrite<{ id: number; kind: 'sale' | 'retired'; date: string; reason: string; vouchers?: FixedAssetVoucherPart[]; version: number }, { id: number; result: number; voucherNumber: number | null }>(
    ({ id, ...body }) => ({ url: `${BASE}/${id}/dispose`, body }));

export const useMakeDepreciation = () => useWrite<void, { vouchers: Array<{ month: string; voucherNumber: number }> }>(() => ({ url: `${BASE}/depreciation` }));

export const useVoidDepreciation = () => useWrite<{ id: number; reason: string; includeLater: boolean }, { months: string[] }>(({ id, ...body }) => ({ url: `${BASE}/depreciation/${id}/void`, body }));

export interface FixedAssetGroupPayload { id?: number; version?: number; name: string; assetAccountId: number; accumulatedAccountId: number; usefulLifeMonths: number; minCost: string; isActive: boolean }
export const useSaveFixedAssetGroup = () =>
  useWrite<FixedAssetGroupPayload, { id: number }>(({ id, ...body }) => (id ? { url: `/accounting/fixed-asset-groups/${id}`, method: 'PUT', body } : { url: '/accounting/fixed-asset-groups', body }));
