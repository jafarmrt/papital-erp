import { orm, type DbExecutor } from '../../../db/drizzle.js';
import { businessTodayIsoDate } from '../../../lib/businessClock.js';
import { FIXED_ASSET_BOOKS_START, addMonths, monthFirstDay, monthLastDay, monthOfDay } from '../../../lib/accounting/fixedAssets.js';
import { FiscalPeriodService } from '../fiscalPeriod.service.js';

/**
 * v12 evaluation: where a month of depreciation can still be recorded. Its voucher is dated the last day of the month; when that
 * day is locked or in a closed year, the amount goes into the voucher of the first month after it that is still open.
 */
const isShut = async (day: string, db: DbExecutor): Promise<boolean> =>
  (await FiscalPeriodService.isLocked(day, db, { hold: db !== orm })) || FiscalPeriodService.isClosed(day, db);

/** The months of a list, each with the month whose voucher takes it; null for one that waits for a month that has not ended */
export async function voucherMonthsOf(months: Iterable<string>, lastFinished: string, db: DbExecutor): Promise<Map<string, string | null>> {
  const shut = new Map<string, boolean>();
  const result = new Map<string, string | null>();
  for (const month of new Set(months)) {
    let target: string | null = month;
    while (target && target <= lastFinished) {
      if (!shut.has(target)) shut.set(target, await isShut(monthLastDay(target), db));
      if (!shut.get(target)) break;
      target = addMonths(target, 1);
    }
    result.set(month, target && target <= lastFinished ? target : null);
  }
  return result;
}

/** The month before the present one: the last whose depreciation is due */
export async function lastFinishedMonth(today?: string): Promise<string> {
  return addMonths(monthOfDay(today ?? await businessTodayIsoDate()), -1);
}

/** The first month of the books, from Farvardin 1405 on, whose first day still takes an opening voucher */
export async function openingMonthOfBooks(db: DbExecutor, today: string): Promise<string> {
  let month = FIXED_ASSET_BOOKS_START;
  const present = monthOfDay(today);
  while (month < present && await isShut(monthFirstDay(month), db)) month = addMonths(month, 1);
  return month;
}
