import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { fetchJson } from '../../api';
import type { CollectionMembersResult, CollectionProductList, CollectionRenamePlan, CollectionRenameResult, CollectionTextList, CollectionTextRow, CollectionTextSaveInput } from '../../lib/storefront/storefrontCollectionContracts';
import { STOREFRONT_KEY } from './useStorefrontQueries';

/** v12 phase 10e: «کالکشن‌های سایت» of the sidebar's «فروشگاه سایت» */
export const COLLECTIONS_KEY = [...STOREFRONT_KEY, 'collections'] as const;
/** collections in bulk (§12): the products of one collection, and the search among the others */
const productsKey = (name: string) => [...COLLECTIONS_KEY, 'products', name] as const;
const searchKey = (name: string, q: string) => [...COLLECTIONS_KEY, 'search', name, q] as const;

export function useCollectionTextsQuery() {
  return useQuery<CollectionTextList>({
    queryKey: COLLECTIONS_KEY,
    queryFn: async () => (await fetchJson('/storefront/collections')) as CollectionTextList,
    staleTime: 0,
  });
}

/** The words of one collection, saved under the version the screen read */
export function useSaveCollectionTextMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: CollectionTextSaveInput) => ((await fetchJson('/storefront/collections', { method: 'PUT', body: JSON.stringify(input) })) as { data: CollectionTextRow }).data,
    // only the list: the products of a collection do not change with its words
    onSettled: () => { void queryClient.invalidateQueries({ queryKey: COLLECTIONS_KEY, exact: true }); },
  });
}

/** §12: the products of one collection (read only while its list is open) */
export function useCollectionProductsQuery(name: string, enabled: boolean) {
  return useQuery<CollectionProductList>({
    queryKey: productsKey(name),
    queryFn: async () => (await fetchJson(`/storefront/collections/products?name=${encodeURIComponent(name)}`)) as CollectionProductList,
    enabled,
    staleTime: 0,
  });
}

/** §12: products not in the collection yet whose code or name holds the words searched */
export function useCollectionProductSearchQuery(name: string, q: string, enabled: boolean) {
  return useQuery<CollectionProductList>({
    queryKey: searchKey(name, q),
    queryFn: async () => (await fetchJson(`/storefront/collections/product-search?name=${encodeURIComponent(name)}&q=${encodeURIComponent(q)}`)) as CollectionProductList,
    enabled,
    staleTime: 0,
  });
}

/** §12: several products into one collection, or out of it (the product card's keys: products.edit or media.manage) */
export function useChangeCollectionMembersMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: { name: string; add: number[]; remove: number[] }) => (
      (await fetchJson('/media/collections/members', { method: 'POST', body: JSON.stringify(input) })) as { data: CollectionMembersResult }).data,
    // the list's counts, every collection's products (a product's count of collections changes) and the searches
    onSettled: () => { void queryClient.invalidateQueries({ queryKey: COLLECTIONS_KEY }); },
  });
}

/** piece 12-2: what renaming a collection would change (read on demand, when the owner asks for it) */
export function useCollectionRenamePlanMutation() {
  return useMutation({
    mutationFn: async (input: { from: string; to: string }) => (
      (await fetchJson(`/storefront/collections/rename-plan?from=${encodeURIComponent(input.from)}&to=${encodeURIComponent(input.to)}`)) as { data: CollectionRenamePlan }).data,
  });
}

/** piece 12-2: the rename itself (`site_content.manage` and a product card key) */
export function useRenameCollectionMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: { from: string; to: string }) => (
      (await fetchJson('/storefront/collections/rename', { method: 'POST', body: JSON.stringify(input) })) as { data: CollectionRenameResult }).data,
    onSettled: () => { void queryClient.invalidateQueries({ queryKey: COLLECTIONS_KEY }); },
  });
}
