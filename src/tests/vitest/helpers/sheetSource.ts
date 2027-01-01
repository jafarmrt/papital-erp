import { vi } from 'vitest';
import type { AuditSheetSource } from '../../../hooks/inventoryAudit/useAuditSheetPage';
import type { AuditItemRow } from '../../../lib/inventoryAudit/auditSheet';
import { READ_OK } from './readStates';

/** The page of the stock count sheet as `useAuditSheetPage` gives it, for a test of the sheet alone */
export function sheetSource(rows: AuditItemRow[], now: AuditItemRow[] = rows): AuditSheetSource {
  return {
    search: '', setSearch: vi.fn(), category: '', setCategory: vi.fn(), rows, categories: [], read: READ_OK,
    readRows: (ids: number[]) => Promise.resolve(now.filter(r => ids.includes(r.id))),
    pager: { page: 1, totalPages: 1, total: rows.length, limit: 50, onPage: vi.fn() },
  };
}
