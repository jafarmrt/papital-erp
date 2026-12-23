import type { DbExecutor } from '../../db/drizzle.js';
import { transactions } from '../../db/schema.js';
import { fin } from '../../lib/financialDecimal.js';
import { money } from '../../lib/money.js';
import { withCorrectedShare, type correctedShares } from './priceCorrectionShares.js';
import { resolveWarehouseCode } from './warehouseResolver.js';

/**
 * The reversing Kardex rows of a voided document (DB-009), one for each of its rows, linked to it by `reversal_of_id`. A row
 * whose goods got a share of a purchase price correction (`shares`) is reversed at its corrected cost.
 */
export async function insertVoidKardexRows(
  tx: DbExecutor,
  doc: { id: number; type: string; refNumber: string | null },
  rows: ReadonlyArray<typeof transactions.$inferSelect>,
  shares: Awaited<ReturnType<typeof correctedShares>>,
  event: { date: string; username: string },
): Promise<void> {
  // v9.0.110 (TD-482): a reversal of a row without a warehouse names the warehouse its stock comes back to (the default
  // one), never the ledger alias 'default' that a warehouse code could also be
  const defaultWarehouse = rows.some(row => !(row.location || '').trim()) ? await resolveWarehouseCode(tx, '') : '';
  for (const row of rows) {
    const quantity = Number(row.quantity) || 0;
    if (quantity <= 0) continue;
    const share = shares.get(row.id);
    await tx.insert(transactions).values({
      itemId: row.itemId,
      documentId: doc.id,
      type: row.type === 'in' ? 'out' : 'in',
      quantity,
      unitPrice: money(withCorrectedShare(row.unitPrice, share)),
      totalPrice: money(fin(row.totalPrice ?? 0).add(share?.amount ?? 0)),
      date: event.date,
      documentType: row.documentType || doc.type,
      documentRef: `REV-${row.documentRef || doc.refNumber || doc.id}`,
      createdBy: event.username,
      notes: `تراکنش معکوس حذف سند ${doc.refNumber || doc.id} (معکوس تراکنش #${row.id})`,
      location: (row.location || '').trim() ? row.location : defaultWarehouse,
      reversalOfId: row.id,
      isDeleted: 0,
    });
  }
}
