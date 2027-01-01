import { useCallback, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { fetchJson } from '../../api';
import { QUERY_KEYS } from '../../lib/queryKeys';
import { listFromResponse } from '../../lib/invoices/invoiceForm';
import { normalizeAuditItems, type AuditItemRow } from '../../lib/inventoryAudit/auditSheet';
import { AUDIT_SHEET_PAGE_SIZE, auditSheetPageUrl, auditSheetRowsUrls, type AuditSheetPage } from '../../lib/inventoryAudit/auditSheetPage';
import { readStateOf } from '../../lib/readState';
import { useDebounce } from '../useDebounce';

const NO_ROWS: AuditItemRow[] = [];
const NO_CATEGORIES: string[] = [];

/**
 * v12: the stock count sheet a page at a time; the server searches, filters and pages it. A page is read again on every
 * visit, so a count is typed beside the newest book stock the browser can know.
 */
export function useAuditSheetPage(location: string, enabled: boolean) {
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('');
  const debouncedSearch = useDebounce(search.trim());
  // another warehouse, search or category starts at its first page, in the same render
  const filterKey = JSON.stringify([location, debouncedSearch, category]);
  const [pageState, setPageState] = useState({ key: filterKey, page: 1 });
  const wanted = pageState.key === filterKey ? pageState.page : 1;

  const query = useQuery<AuditSheetPage<AuditItemRow>>({
    queryKey: QUERY_KEYS.inventory.auditItems(location, { page: wanted, search: debouncedSearch, category }),
    // location is the code of the warehouse (TD-480); until the warehouses are read there is nothing to ask for
    enabled: enabled && location !== '',
    queryFn: async ({ signal }) => {
      try {
        const res = await fetchJson<AuditSheetPage<unknown>>(auditSheetPageUrl({ location, page: wanted, search: debouncedSearch, category }), { signal });
        return { ...res, data: normalizeAuditItems(listFromResponse<unknown>(res)) };
      } catch (err: unknown) {
        if (!signal.aborted) console.error('Error loading audit items:', err);
        throw err;
      }
    },
    // the rows of the last page stay until the next one arrives, but never those of another warehouse: their book stock is
    // not on the screen, so nobody would see that a count is measured with the wrong one
    placeholderData: (previous, previousQuery) => (previousQuery?.queryKey[2] === location ? previous : undefined),
    staleTime: 0,
    refetchOnWindowFocus: false,
  });

  /** The counted items as the server has them now, read past the cache when the count ends */
  const readRows = useCallback(async (ids: number[]): Promise<AuditItemRow[]> => {
    const parts = await Promise.all(auditSheetRowsUrls(location, ids).map(url => fetchJson<unknown>(url)));
    return parts.flatMap(part => normalizeAuditItems(listFromResponse<unknown>(part)));
  }, [location]);

  const { data } = query;
  return {
    search, setSearch, category, setCategory, readRows,
    rows: data?.data ?? NO_ROWS,
    // while the first page of another warehouse loads, the filter still names its chosen category
    categories: data?.categories ?? (category ? [category] : NO_CATEGORIES),
    read: readStateOf(query),
    pager: {
      page: data?.page ?? 1, totalPages: data?.totalPages ?? 1, total: data?.total ?? 0, limit: AUDIT_SHEET_PAGE_SIZE,
      onPage: (page: number) => setPageState({ key: filterKey, page }),
    },
  };
}

export type AuditSheetSource = ReturnType<typeof useAuditSheetPage>;
