import { ForbiddenError } from '../../errors/customErrors.js';
import { READ_PERMISSIONS } from '../../lib/recordReadPermissions.js';
import { can } from '../../middleware/authorize.js';

/**
 * v11 phase 6.1t (review of M11): putting a receipt or cheque on invoices reads and settles documents, so it needs the
 * documents section as well, as the list of open documents does. Before, a holder of the cheque book alone settled any
 * invoice by its id and read its number, buyer and remaining amount from the errors.
 */
export async function assertSettlementDocumentsReadable(user: { role?: string } | undefined): Promise<void> {
  if (await can(user, ...READ_PERMISSIONS.documentRecord)) return;
  throw new ForbiddenError('نشاندن دریافت و چک روی فاکتورها مجوز بخش اسناد را هم می‌خواهد.', undefined, 'SETTLEMENT_DOCUMENTS_NOT_READABLE');
}
