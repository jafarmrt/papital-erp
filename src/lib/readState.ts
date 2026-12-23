/**
 * The state of a read a screen shows (full review, package 9): a list with no row is «empty» only after the server
 * answered. A screen passes this to `ListState` / `ListStateRow` / `ReadNotice` (`components/common/ListState.tsx`), so a
 * read that failed is never shown as «nothing is recorded», and a number that was not read is «—», never zero.
 */
import { formatPersianNumber } from '../utils/persianNumber';

export interface ReadState {
  /** the first answer has not come yet */
  loading: boolean;
  /** the last read failed; rows of an earlier answer may still be on screen */
  error: unknown;
  /** an answer is on hand, of this read or of an earlier one */
  known: boolean;
  /** reads again; the button waits for it */
  retry: () => unknown;
}

/** what a React Query read has of it; a part of the result, so a hook may pass its own */
export interface QueryRead {
  data: unknown;
  error: unknown;
  isPending: boolean;
  fetchStatus: 'fetching' | 'paused' | 'idle';
  refetch: () => unknown;
}

export function readStateOf(query: QueryRead): ReadState {
  return {
    // a read that is switched off (no permission, no choice yet) is not on its way
    loading: query.isPending && query.fetchStatus !== 'idle',
    error: query.error ?? null,
    known: query.data !== undefined,
    retry: () => query.refetch(),
  };
}

/** several reads shown as one: loading while one is, failed when one is, and the retry repeats only the failed ones */
export function readsTogether(...reads: ReadState[]): ReadState {
  const failed = reads.filter(read => read.error);
  return {
    loading: reads.some(read => read.loading),
    error: failed[0]?.error ?? null,
    known: reads.every(read => read.known),
    retry: () => Promise.all(failed.map(read => read.retry())),
  };
}

export const UNKNOWN_NUMBER = '—';

/** a count of a read: «—» until there is an answer */
export function knownCount(read: Pick<ReadState, 'known'>, value: number): string {
  return read.known ? formatPersianNumber(value) : UNKNOWN_NUMBER;
}

/** beside a limit that depends on reservations, while these are not known: the limit may be lower than the stock */
export const RESERVATIONS_NOT_READ = 'رزروها خوانده نشده است';
/** why a quantity above the stock is refused meanwhile: the stock is no exit limit, since part of it may be reserved */
export const aboveStockUnread = (item: { name: string; unit?: string | null }, stock: number) =>
  `مقدار کالا «${item.name}» بیش از موجودی انبار (${formatPersianNumber(stock)} ${item.unit ?? ''}) است. ${RESERVATIONS_NOT_READ}؛ سقف خروج شاید از این هم کمتر باشد.`;

/** a form that needs a warehouse says this, not «no warehouse is defined», while the list of warehouses is not known */
export const WAREHOUSES_NOT_READ = 'فهرست انبارها از سرور خوانده نشده است. کمی بعد دوباره تلاش کنید.';
