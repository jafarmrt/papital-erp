import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { fetchJson } from '../../api';
import type { NoticeCreateInput, NoticeDetail, NoticeList, NoticeSaveInput, NoticeSwitchInput } from '../../lib/storefront/storefrontNoticeContracts';
import { STOREFRONT_KEY } from './useStorefrontQueries';

/** v12 phase 10g: «اعلان‌های سایت» of the sidebar's «فروشگاه سایت» */
export const NOTICES_KEY = [...STOREFRONT_KEY, 'notices'] as const;

export function useNoticeListQuery() {
  return useQuery<NoticeList>({
    queryKey: [...NOTICES_KEY, 'list'],
    queryFn: async () => (await fetchJson('/storefront/notices')) as NoticeList,
    staleTime: 0,
  });
}

export function useNoticeQuery(id: number | null) {
  return useQuery<NoticeDetail>({
    queryKey: [...NOTICES_KEY, 'detail', id],
    queryFn: async () => ((await fetchJson(`/storefront/notices/${id}`)) as { data: NoticeDetail }).data,
    enabled: id !== null,
    staleTime: 0,
  });
}

export function useCreateNoticeMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: NoticeCreateInput) => ((await fetchJson('/storefront/notices', { method: 'POST', body: JSON.stringify(input) })) as { data: NoticeDetail }).data,
    onSettled: () => { void queryClient.invalidateQueries({ queryKey: NOTICES_KEY }); },
  });
}

export function useSaveNoticeMutation(id: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: NoticeSaveInput) => ((await fetchJson(`/storefront/notices/${id}`, { method: 'PUT', body: JSON.stringify(input) })) as { data: NoticeDetail }).data,
    onSuccess: (detail) => { queryClient.setQueryData([...NOTICES_KEY, 'detail', id], detail); },
    onSettled: () => { void queryClient.invalidateQueries({ queryKey: NOTICES_KEY }); },
  });
}

/** «این اعلان روشن باشد»: the switch is sent the state it should take, under the notice's version */
export function useNoticeEnabledMutation(id: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: NoticeSwitchInput) => ((await fetchJson(`/storefront/notices/${id}/enabled`, { method: 'PUT', body: JSON.stringify(input) })) as { data: NoticeDetail }).data,
    onSuccess: (detail) => { queryClient.setQueryData([...NOTICES_KEY, 'detail', id], detail); },
    onSettled: () => { void queryClient.invalidateQueries({ queryKey: NOTICES_KEY }); },
  });
}

export function useDeleteNoticeMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, version }: { id: number; version: number }) => fetchJson(`/storefront/notices/${id}?version=${version}`, { method: 'DELETE' }),
    onSettled: () => { void queryClient.invalidateQueries({ queryKey: NOTICES_KEY }); },
  });
}
