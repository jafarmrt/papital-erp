import { inArray } from 'drizzle-orm';
import { orm, type DbExecutor } from '../../../db/drizzle.js';
import { warehouses } from '../../../db/schema.js';
import type { PurchaseReturnGoods, PurchaseReturnSheet } from '../../../lib/documents/purchaseReturn.js';
import { fin } from '../../../lib/financialDecimal.js';
import { ItemWarehouseStockService } from '../../inventory/itemWarehouseStock.service.js';
import { remainingOfDocuments } from '../documentRemainingAmount.js';
import { purchaseReturnsOf, readPurchaseReturnState, type ReturnableGoods } from './purchaseReturnTerms.js';

/** Where the goods are now: the warehouse they came into first, then the ones that hold most of them */
async function placesOf(db: DbExecutor, goods: readonly ReturnableGoods[]): Promise<Map<number, PurchaseReturnGoods['places']>> {
  const stocks = await ItemWarehouseStockService.getStocksForItems(db, goods.map(g => g.itemId));
  const codes = [...new Set([...stocks.values()].flatMap(stock => Object.keys(stock.byCode)))];
  const names = new Map(codes.length === 0 ? [] : (await db.select({ code: warehouses.code, name: warehouses.name }).from(warehouses).where(inArray(warehouses.code, codes))).map(w => [w.code, w.name]));
  return new Map(goods.map(own => [own.itemId, Object.entries(stocks.get(own.itemId)?.byCode ?? {})
    .filter(([, quantity]) => quantity > 0)
    .map(([code, quantity]) => ({ code, name: names.get(code) || code, quantity }))
    .sort((a, b) => Number(b.code === own.location) - Number(a.code === own.location) || b.quantity - a.quantity)]));
}

/** What can still go back to the supplier of a receipt, where it is and what went back before */
export async function purchaseReturnSheet(receiptId: number): Promise<PurchaseReturnSheet> {
  const { receipt, currency, exchangeRate, goods, unpriced } = await readPurchaseReturnState(orm, receiptId);
  const own = [...goods.values()];
  const places = await placesOf(orm, own);
  return {
    documentId: receiptId, refNumber: receipt.refNumber, date: receipt.date.slice(0, 10), partyName: receipt.buyerName ?? '',
    currency, exchangeRate: exchangeRate.toNumber(), hasSupplier: Boolean(receipt.partyId || receipt.buyerName?.trim()),
    payable: ((await remainingOfDocuments(orm, [receiptId])).get(receiptId) ?? fin(0)).toNumber(),
    goods: own.map(g => ({
      itemId: g.itemId, itemCode: g.itemCode, itemName: g.itemName, unit: g.unit,
      received: g.terms.quantity.toNumber(), returned: g.returned.toNumber(), unitPrice: g.terms.netUnitPrice.toNumber(), places: places.get(g.itemId) ?? [],
    })),
    unpriced: [...unpriced.values()],
    returns: await purchaseReturnsOf(orm, receiptId),
  };
}
