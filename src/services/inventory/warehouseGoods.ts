import { and, asc, eq, gt } from 'drizzle-orm';
import { orm } from '../../db/drizzle.js';
import { itemWarehouseStocks, items } from '../../db/schema.js';
import { fin } from '../../lib/financialDecimal.js';
import { TRANSFER_MAX_LINES, type WarehouseGoodsAnswer } from '../../lib/inventory/warehouseTransfer.js';
import { ItemWarehouseStockService } from './itemWarehouseStock.service.js';
import { reservationsInWarehouse, reservedTotal } from './transferReservations.js';

/**
 * v12 (request 10): every item a warehouse holds, for a transfer of all that is left there (the return of an event). What an
 * open sales proforma holds in the warehouse stays, as a transfer that took it would be refused (`TRANSFER_BREAKS_RESERVATION`).
 */
export async function warehouseGoods(warehouse: string): Promise<WarehouseGoodsAnswer> {
  const { id, code } = await ItemWarehouseStockService.resolveWarehouse(orm, warehouse);
  const rows = await orm
    .select({
      id: items.id, name: items.name, code: items.code, unit: items.unit, secondUnit: items.secondUnit, secondUnitRatio: items.secondUnitRatio,
      stock: itemWarehouseStocks.currentStock,
    })
    .from(itemWarehouseStocks)
    .innerJoin(items, eq(items.id, itemWarehouseStocks.itemId))
    .where(and(eq(itemWarehouseStocks.warehouseId, id), gt(itemWarehouseStocks.currentStock, 0), eq(items.isDeleted, 0)))
    .orderBy(asc(items.code), asc(items.id));
  const listed = rows.slice(0, TRANSFER_MAX_LINES);
  const reservations = await reservationsInWarehouse(orm, listed.map(row => row.id), code);
  return {
    total: rows.length,
    data: listed.map(row => {
      const stock = fin(row.stock ?? 0).round(4);
      const reserved = reservedTotal(reservations.get(row.id));
      const left = stock.subtract(reserved);
      return { ...row, unit: row.unit || 'عدد', stock: stock.toNumber(), reserved: reserved.toNumber(), movable: left.isPositive() ? left.toNumber() : 0 };
    }),
  };
}
