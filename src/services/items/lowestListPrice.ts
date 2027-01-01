import type { DbExecutor } from '../../db/drizzle.js';
import { fin } from '../../lib/financialDecimal.js';
import { normalizePriceCurrency } from '../../lib/items/priceInput.js';
import { ItemPricingService, type PriceItemRecord } from './itemPricing.service.js';
import { pricesInForce } from './itemPriceTimeline.js';

/**
 * v12 evaluation: the lowest price of the configured price lists per item on a day, in one currency; an item with no such
 * price is not in the answer. It is what «زیر قیمت فهرست» is judged by (`src/lib/invoices/underListPrice.ts`).
 */
export async function lowestListPrices(executor: DbExecutor, itemIds: number[], day: string | undefined, currency: string): Promise<Map<number, string>> {
  const lowest = new Map<number, string>();
  if (itemIds.length === 0) return lowest;
  const strategies = await ItemPricingService.getPricingStrategies(executor);
  const asked = normalizePriceCurrency(currency);
  const rows: PriceItemRecord[] = await pricesInForce(executor, itemIds, day);
  for (const row of ItemPricingService.filterActivePrices(rows, strategies)) {
    const itemId = Number(row.itemId);
    const price = fin(row.price ?? 0);
    if (normalizePriceCurrency(row.currency) !== asked || !price.isPositive()) continue;
    const known = lowest.get(itemId);
    if (known === undefined || price.lessThan(known)) lowest.set(itemId, price.toString());
  }
  return lowest;
}
