import { PICK_LIST_IDS_MAX } from '../permissions/pickListCap';

/** v12: the stock count sheet comes one page at a time, filtered on the server; both sides read the answer by these types */
export const AUDIT_SHEET_PAGE_SIZE = 50;

export interface AuditSheetPage<T> {
  data: T[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  /** every category of the items, for the filter */
  categories: string[];
}

export interface AuditSheetQuery {
  location: string;
  page: number;
  search: string;
  /** empty is every category */
  category: string;
}

export function auditSheetPageUrl(q: AuditSheetQuery): string {
  const params = new URLSearchParams({ location: q.location, page: String(q.page) });
  if (q.search.trim()) params.set('search', q.search.trim());
  if (q.category) params.set('category', q.category);
  return `/documents/audit-items?${params.toString()}`;
}

/** The book stock of the counted items, in as many requests as the length of one address allows */
export function auditSheetRowsUrls(location: string, ids: readonly number[]): string[] {
  const urls: string[] = [];
  for (let i = 0; i < ids.length; i += PICK_LIST_IDS_MAX) {
    const params = new URLSearchParams({ location, ids: ids.slice(i, i + PICK_LIST_IDS_MAX).join(',') });
    urls.push(`/documents/audit-items?${params.toString()}`);
  }
  return urls;
}
