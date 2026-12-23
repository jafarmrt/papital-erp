import { eq, inArray } from 'drizzle-orm';
import type { DbExecutor, DbTransaction } from '../../../db/drizzle.js';
import { items, productionProjects } from '../../../db/schema.js';
import { AppError, ValidationError } from '../../../errors/customErrors.js';
import { projectOfUse } from '../../../lib/accounting/priceShare.js';
import { businessTodayIsoDate } from '../../../lib/businessClock.js';
import { fin } from '../../../lib/financialDecimal.js';
import { sortIdsForLocking } from '../../../lib/lockOrder.js';
import { normalizeDateToDbTimestamp } from '../../../utils.js';
import { isoToJalaliDate } from '../../../utils/calendarDate.js';
import { toPersianDigits } from '../../../utils/persianNumber.js';
import { FiscalPeriodService } from '../../accounting/fiscalPeriod.service.js';
import { ItemWarehouseStockService } from '../../inventory/itemWarehouseStock.service.js';
import { correctedShares } from '../../inventory/priceCorrectionShares.js';
import { loadPriceFlowRows } from '../../inventory/priceFlowRows.js';
import { lockStockItems } from '../../inventory/stockItemLocks.js';
import { lastStockMovementDay } from '../../inventory/stockMovementDate.js';
import type { ItemBooks } from './purchaseCorrectionPlan.js';

/** v12: what a correction of a purchase price and a cost beside it share before their plan: the books of the goods and the day */
const dayOf = (value: string) => value.slice(0, 10);

/** The first day a correction of these goods may take: neither the document nor a movement of the goods stands after it */
export async function earliestDay(tx: DbExecutor, documentDate: string, itemId: number): Promise<string> {
  const [own, last] = [dayOf(normalizeDateToDbTimestamp(documentDate) || documentDate), await lastStockMovementDay(tx, itemId)];
  return last !== null && last > own ? last : own;
}

/** The first day a cost of all these goods may take */
export async function earliestDayOfAll(tx: DbExecutor, documentDate: string, itemIds: readonly number[]): Promise<string> {
  let earliest = dayOf(normalizeDateToDbTimestamp(documentDate) || documentDate);
  for (const itemId of new Set(itemIds)) {
    const day = await earliestDay(tx, documentDate, itemId);
    if (day > earliest) earliest = day;
  }
  return earliest;
}

/** The day of the correction, today when none is asked for; refused after today, before the last movement of the goods and in a closed year */
export async function correctionDay(tx: DbExecutor, documentDate: string, asked: string | undefined, goods: ReadonlyArray<{ itemId: number; itemName: string }>): Promise<string> {
  const today = await businessTodayIsoDate();
  const day = asked ? dayOf(normalizeDateToDbTimestamp(asked) || '') : today;
  if (!day) throw new ValidationError('تاریخ معتبر نیست.');
  if (day > today) throw new AppError('تاریخ نمی‌تواند بعد از امروز باشد.', 422, 'PURCHASE_CORRECTION_FUTURE_DATE');
  for (const { itemId, itemName } of goods) {
    const earliest = await earliestDay(tx, documentDate, itemId);
    if (day < earliest) {
      throw new AppError(
        `تاریخ نمی‌تواند پیش از ${toPersianDigits(isoToJalaliDate(earliest))} باشد، چون آخرین گردش «${itemName}» در این روز است.`,
        422, 'PURCHASE_CORRECTION_BACKDATED',
      );
    }
  }
  await FiscalPeriodService.assertOpen(day, tx);
  return day;
}

export async function booksOf(tx: DbExecutor, itemIds: readonly number[]): Promise<Map<number, ItemBooks>> {
  const books = new Map<number, ItemBooks>();
  if (itemIds.length === 0) return books;
  const stocks = await ItemWarehouseStockService.getStocksForItems(tx, [...itemIds]);
  const costs = await tx.select({ id: items.id, average: items.weightedAverageCost }).from(items).where(inArray(items.id, [...itemIds]));
  for (const { id, average } of costs) {
    const flow = await loadPriceFlowRows(tx, id);
    books.set(id, { stock: fin(stocks.get(id)?.total ?? 0), average: fin(average), flow, shares: await correctedShares(tx, flow.map(row => row.id)) });
  }
  return books;
}

/** The books under the locks of the goods and of the projects they went to, in the lock order of the finalize and the void */
export async function lockedBooksOf(tx: DbTransaction, itemIds: number[]): Promise<Map<number, ItemBooks>> {
  await lockStockItems(tx, itemIds);
  const books = await booksOf(tx, itemIds);
  const projects = [...books.values()].flatMap(b => b.flow).map(row => projectOfUse(row.use)).filter((id): id is number => id !== null);
  for (const id of sortIdsForLocking([...new Set(projects)])) {
    await tx.select({ id: productionProjects.id }).from(productionProjects).where(eq(productionProjects.id, id)).for('no key update');
  }
  return books;
}
