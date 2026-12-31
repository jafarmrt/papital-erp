import { and, eq, isNull } from 'drizzle-orm';
import type { DbExecutor } from '../../db/drizzle.js';
import { transactions, warehouses } from '../../db/schema.js';
import { stockCountVariances } from '../inventory/stockCountSheet.js';
import { createLedgerLocationResolver } from '../inventory/warehouseResolver.js';

/** v9.0.324 (TD-777): انحراف ردیف انبارگردانی با کلید (کالا، انبار) از ردیف‌های فعال و غیرمعکوس کاردکس همین سند */
export async function auditLineVariances(tx: DbExecutor, documentId: number): Promise<(itemId: number, location: unknown) => number> {
  const ledgerRows = await tx.select({ itemId: transactions.itemId, type: transactions.type, quantity: transactions.quantity, location: transactions.location })
    .from(transactions)
    .where(and(eq(transactions.documentId, documentId), eq(transactions.isDeleted, 0), isNull(transactions.reversalOfId)));
  const resolveLocation = createLedgerLocationResolver(
    await tx.select({ id: warehouses.id, code: warehouses.code, name: warehouses.name, isActive: warehouses.isActive }).from(warehouses),
  );
  const keyOf = (location: unknown) => {
    const wh = resolveLocation(location);
    return wh ? `wh:${wh.id}` : `raw:${String(location ?? '').trim().toLowerCase()}`;
  };
  const variances = stockCountVariances(ledgerRows.map(r => ({ ...r, itemId: Number(r.itemId) })), keyOf);
  return (itemId, location) => variances.get(`${itemId}|${keyOf(location)}`) ?? 0;
}
