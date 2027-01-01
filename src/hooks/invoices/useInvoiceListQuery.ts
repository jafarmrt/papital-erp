import { useCallback, useEffect, useMemo, useState, type SetStateAction } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { extractDateString } from '../../utils';
import { readStateOf } from '../../lib/readState';
import { useSearch } from '../../SearchContext';
import { useDocumentsQuery, useDocumentsSummaryQuery } from '../queries';
import { QUERY_KEYS } from '../../lib/queryKeys';
import { NO_DOCUMENTS_SUMMARY } from '../../lib/documents/documentListSummary';
import { invoiceListSearchFromAddress, invoiceListTypeFilter, type InvoiceListDocument, type InvoiceListResponse } from '../../lib/invoices/invoiceListDocuments';

/**
 * TD-080 (بخش ۳): جستجو، فیلترها، صفحه‌بندی و کوئری لیست اسناد — منتقل‌شده بدون تغییر از InvoicesListPage.
 * V9 Phase 5.1: React Query (کش، dedupe و حذف loadData/AbortController دستی).
 */
export function useInvoiceListQuery() {
  const { searchQuery: search, debouncedSearchQuery, setSearchQuery: setSearch, clearSearch } = useSearch();
  const [startDate, setStartDate] = useState<string>('');
  const [endDate, setEndDate] = useState<string>('');
  const [filterType, setFilterType] = useState<string>('all');
  const [filterStatus, setFilterStatus] = useState<string>('all');
  const [filterSeller, setFilterSeller] = useState<string>('');
  const [pageSize, setPageSize] = useState(50);

  // v9.0.402 (TD-828): a link may open the list searched by a document number (`/invoices?search=1001`, the reserved items
  // report); the address is read once when the list opens, and an address without a number opens it unsearched
  useEffect(() => {
    const fromAddress = invoiceListSearchFromAddress(window.location.search);
    if (fromAddress) setSearch(fromAddress);
    else clearSearch();
  }, [setSearch, clearSearch]);

  // TD-235 (بند ۵): صفحه به کلید فیلترها گره خورده است؛ با تغییر فیلتر یا جستجو همان رندر صفحه ۱ را می‌خواهد
  // (پیش‌تر یک effect پس از رندر صفحه را ۱ می‌کرد و در این فاصله یک درخواست اضافه با صفحه قبلی می‌رفت).
  const filterKey = JSON.stringify([debouncedSearchQuery, filterType, filterStatus, filterSeller, startDate, endDate, pageSize]);
  const [pageState, setPageState] = useState({ key: filterKey, page: 1 });
  const page = pageState.key === filterKey ? pageState.page : 1;
  const setPage = useCallback((next: SetStateAction<number>) => {
    setPageState(prev => {
      const current = prev.key === filterKey ? prev.page : 1;
      return { key: filterKey, page: typeof next === 'function' ? next(current) : next };
    });
  }, [filterKey]);

  const queryClient = useQueryClient();

  // V4 Phase 6.2 (یافته U-1): تغذیه کوئری سرور با debouncedSearchQuery به جای کی‌استروک‌های خام
  // v9.0.344 (TD-800): «پیش‌فاکتور فروش» = وضعیت پیش‌فاکتور روی نوع‌های فاکتور و پیش‌فاکتور
  const typeFilter = invoiceListTypeFilter(filterType, filterStatus);
  const filters = {
    search: debouncedSearchQuery,
    type: typeFilter.type,
    types: typeFilter.types,
    status: typeFilter.status,
    overdue: typeFilter.overdue,
    awaitingApproval: typeFilter.awaitingApproval,
    sellerId: filterSeller || undefined,
    startDate: extractDateString(startDate) || undefined,
    endDate: extractDateString(endDate) || undefined,
  };
  const docsQuery = useDocumentsQuery({ page, limit: pageSize, ...filters });
  // v12: the cards add up every document of the filter, not the rows of this page
  const summaryQuery = useDocumentsSummaryQuery(filters);

  const result = docsQuery.data as InvoiceListResponse | null | undefined;
  const totalPages = result?.totalPages || 1;
  const loading = docsQuery.isFetching;

  const loadData = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.documents.all });
  }, [queryClient]);

  const safeDocs = useMemo<InvoiceListDocument[]>(() => {
    const docs = result?.data ?? [];
    return Array.isArray(docs) ? docs : [];
  }, [result]);
  const totalItems = result?.total || safeDocs.length;

  const hasActiveFilters = Boolean(startDate || endDate || search || filterType !== 'all' || filterStatus !== 'all' || filterSeller);
  const clearFilters = () => {
    setStartDate('');
    setEndDate('');
    clearSearch();
    setFilterType('all');
    setFilterStatus('all');
    setFilterSeller('');
  };

  return {
    search, setSearch,
    startDate, setStartDate,
    endDate, setEndDate,
    filterType, setFilterType,
    filterStatus, setFilterStatus,
    filterSeller, setFilterSeller,
    page, setPage,
    pageSize, setPageSize,
    safeDocs, totalItems, totalPages, loading,
    /** v9.0.342 (TD-797): a list the server did not answer for says so, never «no document»; full review, package 9: its counts too */
    read: readStateOf(docsQuery),
    summaryMetrics: { ...NO_DOCUMENTS_SUMMARY, ...summaryQuery.data },
    summaryRead: readStateOf(summaryQuery),
    hasActiveFilters, clearFilters,
    loadData,
  };
}

export type InvoiceListQueryState = ReturnType<typeof useInvoiceListQuery>;
