import { useQuery, useQueryClient } from '@tanstack/react-query';
import { fetchJson } from '../../api';
import { QUERY_KEYS } from '../../lib/queryKeys';
import { warehouseGoodsUrl, type WarehouseGoodsAnswer } from '../../lib/inventory/warehouseTransfer';
import { itemSalePricesUrl, type ItemSalePrices } from '../../lib/items/pricingPage';
import { PICK_LIST_IDS_MAX, pickListIds, pickListIdsUrl } from '../../lib/permissions/pickListCap';
import { PICK_LIST_URLS } from '../../lib/permissions/pickLists';
import { READ_ON_EVERY_OPENING } from './readOnEveryOpening';

/**
 * 10.3 (ARCH review finding 3): the stock windows and reports (reserved items, transfer between warehouses, item code
 * history, warehouse stock reconciliation) read through the shared cache. Their keys sit under `inventory`, `items` or
 * `documents`, which every stock document, transfer, item save and stock adjustment invalidates, so a window that is
 * open shows the stock as it is now instead of as it was when the window opened.
 */

const listOf = <T,>(res: unknown): T[] => {
  if (Array.isArray(res)) return res as T[];
  const data = (res as { data?: unknown } | null)?.data;
  return Array.isArray(data) ? (data as T[]) : [];
};

/** the reserved items report (`GET /inventory/reserved-items`); the stock document form reads the same key */
export function useReservedItemsReportQuery<T>() {
  return useQuery<T | null>({
    queryKey: QUERY_KEYS.inventory.reservedItems(),
    queryFn: async ({ signal }) => (await fetchJson<T | null>('/inventory/reserved-items', { signal })) ?? null,
    ...READ_ON_EVERY_OPENING,
  });
}

/** the warehouse stock against the stock ledger (`GET /inventory/warehouse-stock-reconciliation`) */
export function useWarehouseReconciliationQuery<T>() {
  return useQuery<T>({
    queryKey: QUERY_KEYS.inventory.warehouseReconciliation(),
    queryFn: ({ signal }) => fetchJson<T>('/inventory/warehouse-stock-reconciliation', { signal }),
    ...READ_ON_EVERY_OPENING,
  });
}

export interface ItemCodeHistoryRow {
  oldCode: string;
  newCode: string;
  reason: string;
  username: string;
  createdAt: string;
}

/** an item's earlier codes, under the item's key so its code change refreshes them */
export function useItemCodeHistoryQuery(itemId: number) {
  return useQuery<ItemCodeHistoryRow[]>({
    queryKey: QUERY_KEYS.items.codeHistory(itemId),
    queryFn: async ({ signal }) => listOf<ItemCodeHistoryRow>(await fetchJson(`/items/${itemId}/code-history`, { signal })),
    ...READ_ON_EVERY_OPENING,
  });
}

/** the next number of a document type (`GET /documents/next-ref`), read again on every opening */
export function useNextDocumentRefQuery(type: string, enabled: boolean) {
  return useQuery<string>({
    queryKey: QUERY_KEYS.documents.nextRef(type),
    queryFn: async ({ signal }) => {
      const res = await fetchJson<{ nextRef?: unknown } | null>(`/documents/next-ref?type=${type}`, { signal });
      return res?.nextRef ? String(res.nextRef) : '';
    },
    ...READ_ON_EVERY_OPENING,
    enabled,
  });
}

/** one row of the item pick list (`GET /items/options`), with the item's stock in each warehouse */
export interface StockPickItem {
  id: number;
  name: string;
  code: string;
  unit: string;
  secondUnit?: string | null;
  secondUnitRatio?: number | null;
  current_stock?: number;
  currentStock?: number;
  stocks?: Record<string, number>;
}

/**
 * The stock of the picked items as it is now: their own rows of the item pick list (`GET /items/options?ids=`). A stock
 * document, transfer or item save elsewhere invalidates `items`, so the stock a window checks against follows. A row whose
 * item is gone is left out; the window then keeps the row it picked, as before 10.3.
 */
export function usePickedItemsStockQuery(itemIds: readonly number[], enabled: boolean) {
  const ids = pickListIds(itemIds);
  return useQuery<StockPickItem[]>({
    queryKey: QUERY_KEYS.items.pickedStocks(ids),
    queryFn: async ({ signal }) => listOf<StockPickItem>(await fetchJson(pickListIdsUrl(PICK_LIST_URLS.items, ids), { signal })),
    ...READ_ON_EVERY_OPENING,
    enabled: enabled && ids.length > 0,
  });
}

/** v12 (request 10): reads what a warehouse holds now, when the user asks for all of it on a transfer */
export function useReadWarehouseGoods() {
  const client = useQueryClient();
  return (warehouse: string) => client.fetchQuery<WarehouseGoodsAnswer>({
    queryKey: QUERY_KEYS.inventory.transferGoods(warehouse),
    queryFn: ({ signal }) => fetchJson<WarehouseGoodsAnswer>(warehouseGoodsUrl(warehouse), { signal }),
    staleTime: 0,
    retry: false,
    networkMode: 'always',
  });
}

/** v12 (request 10): the sale prices of the goods of a printed transfer; an Excel transfer may have more goods than one read takes */
export function useItemSalePricesQuery(itemIds: readonly number[], enabled: boolean) {
  const ids = [...new Set(itemIds)].sort((a, b) => a - b);
  return useQuery<ItemSalePrices>({
    queryKey: QUERY_KEYS.prices.forItems(ids),
    queryFn: async ({ signal }) => {
      const parts: number[][] = [];
      for (let from = 0; from < ids.length; from += PICK_LIST_IDS_MAX) parts.push(ids.slice(from, from + PICK_LIST_IDS_MAX));
      const answers = await Promise.all(parts.map(part => fetchJson<ItemSalePrices>(itemSalePricesUrl(part), { signal })));
      return { strategies: answers[0].strategies, prices: Object.assign({}, ...answers.map(a => a.prices)) as ItemSalePrices['prices'] };
    },
    ...READ_ON_EVERY_OPENING,
    enabled: enabled && ids.length > 0,
  });
}
