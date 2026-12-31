import type { DbExecutor } from '../../db/drizzle.js';
import { fin, type DecimalValue } from '../../lib/financialDecimal.js';
import { itemHasMovements } from './itemUnitUse.js';

/**
 * v12: the average cost of an item that has moved changes only with goods that come in and with the correction of a
 * purchase price or of the price of opening stock, also while its stock is zero. An item that has no cost yet still takes its first one from its card or Excel.
 */
export async function averageCostKept(tx: DbExecutor, item: { id: number; weightedAverageCost: DecimalValue | null }, stock: number): Promise<boolean> {
  if (stock > 0) return true;
  return fin(item.weightedAverageCost ?? 0).isPositive() && await itemHasMovements(tx, item.id);
}

export const AVERAGE_COST_KEPT_HINT = 'میانگین موزون بها فقط با ورود کالا عوض می‌شود؛ اگر قیمت یک رسید اشتباه بوده، در صفحهٔ همان رسید «اصلاح بهای خرید» را بزنید و اگر قیمت موجودی اولیه اشتباه بوده، در کاردکس کالا «اصلاح بهای موجودی اولیه» را.';
