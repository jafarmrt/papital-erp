import { useQuery } from '@tanstack/react-query';
import { fetchJson } from '../../api';
import { useHasAnyPermission } from '../../contexts/AuthContext';
import type { InvoiceDocItem } from '../../lib/invoices/invoiceForm';
import { underListLine, type LowestListPrice, type UnderListLine, type UnderListNotice } from '../../lib/invoices/underListPrice';
import { PICK_LIST_IDS_MAX } from '../../lib/permissions/pickListCap';
import { QUERY_KEYS } from '../../lib/queryKeys';
import { READ_PERMISSIONS } from '../../lib/recordReadPermissions';
import { READ_ON_EVERY_OPENING } from '../queries/readOnEveryOpening';

async function readLowestPrices(ids: readonly number[], day: string, currency: string, signal: AbortSignal): Promise<LowestListPrice[]> {
  const parts = Array.from({ length: Math.ceil(ids.length / PICK_LIST_IDS_MAX) }, (_, i) => ids.slice(i * PICK_LIST_IDS_MAX, (i + 1) * PICK_LIST_IDS_MAX));
  const answers = await Promise.all(parts.map(part => {
    const query = new URLSearchParams({ ids: part.join(','), currency, ...(day ? { date: day } : {}) });
    return fetchJson<LowestListPrice[] | null>(`/items/prices/lowest?${query.toString()}`, { signal });
  }));
  return answers.flatMap(answer => (Array.isArray(answer) ? answer : []));
}

/**
 * v12 evaluation: for each line of the invoice form, what «زیر قیمت فهرست» says of it, or null. Until the prices of the day are
 * read, and when they cannot be, no line is marked: the notice stops nothing.
 */
export function useFormUnderListPrice(lines: readonly InvoiceDocItem[], { day, currency, customerPercent }: { day: string; currency: string; customerPercent: number | null }): Array<UnderListLine | null> {
  const ids = [...new Set(lines.map(line => Number(line.item.id)))].sort((a, b) => a - b);
  const { data } = useQuery({
    queryKey: QUERY_KEYS.prices.lowest(ids, day, currency),
    queryFn: ({ signal }) => readLowestPrices(ids, day, currency, signal),
    enabled: ids.length > 0,
    staleTime: 60 * 1000,
    retry: false,
  });
  const lowest = new Map((data ?? []).map(row => [row.itemId, row.price]));
  return lines.map(line => underListLine({ itemName: line.item.name, quantity: line.quantity, unitPrice: line.unitPrice, discount: line.discount }, lowest.get(Number(line.item.id)), customerPercent, currency));
}

/** v12 evaluation: the lines of a recorded sales document under the list price of its day; its error only hides the notice */
export function useDocumentUnderListPrice(documentId: number | null) {
  const mayRead = useHasAnyPermission(READ_PERMISSIONS.documentUnderList);
  return useQuery({
    queryKey: [...QUERY_KEYS.documents.detail(documentId ?? 0), 'under-list-price'],
    queryFn: async ({ signal }) => (await fetchJson<UnderListNotice | null>(`/documents/${documentId}/under-list-price`, { signal })) ?? null,
    enabled: documentId !== null && mayRead,
    ...READ_ON_EVERY_OPENING,
    retry: false,
  });
}
