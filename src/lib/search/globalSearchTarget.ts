import { voucherListAddress } from '../accounting/voucherList.js';
import { treasuryAddress } from '../treasury/treasuryAddress.js';

/**
 * TD-1155: where a global search result leads. Each record opens its own list searched by its own key (item code,
 * customer name, document number, project code), so the list shows that record, not every match of the typed text.
 * The documents list also reads the number from its address (`?search=`, TD-828).
 */

/** OBS-R2-99: the longest global search text the server accepts (and the header input allows) */
export const GLOBAL_SEARCH_MAX_LENGTH = 100;

export type GlobalSearchHit =
  | { kind: 'item'; code: string; type: 'product' | 'raw_material' }
  | { kind: 'customer'; name: string }
  | { kind: 'document'; refNumber: string }
  | { kind: 'project'; code: string }
  | { kind: 'personnel'; name: string }
  | { kind: 'voucher'; number: number; date: string }
  | { kind: 'treasury'; number: string }
  | { kind: 'payslip'; id: number }
  | { kind: 'bankAccount'; id: number };

export function globalSearchTarget(hit: GlobalSearchHit): { path: string; search: string } {
  switch (hit.kind) {
    case 'item':
      return { path: hit.type === 'raw_material' ? '/products?type=raw_material' : '/products', search: hit.code.trim() };
    case 'customer':
      return { path: '/customers', search: hit.name.trim() };
    case 'document': {
      const ref = hit.refNumber.trim();
      return { path: `/invoices?search=${encodeURIComponent(ref)}`, search: ref };
    }
    case 'project':
      return { path: '/projects', search: hit.code.trim() };
    case 'personnel':
      return { path: '/personnel', search: hit.name.trim() };
    // these pages read their address, not the shared page filter; a short voucher number is also part of others, so its day too
    case 'voucher':
      return { path: voucherListAddress({ search: String(hit.number), startDate: hit.date, endDate: hit.date }), search: '' };
    case 'treasury':
      return { path: treasuryAddress({ search: hit.number }), search: '' };
    case 'bankAccount':
      return { path: treasuryAddress({ accountId: hit.id }), search: '' };
    case 'payslip':
      return { path: `/piecework?payslip=${hit.id}`, search: '' };
  }
}
