import { toStorageDate } from '../../utils/calendarDate.js';
import { normalizePersianText } from '../../utils/formatters.js';

/**
 * v12 (request 25): a sale price has a start day. The live rows of one price list of an item are its timeline: the price in
 * force on a day is the row with the latest start day not after it, and of two rows of one day the last recorded one. A
 * removal row says that the list has no price from its day on. Shared by the server and the screens.
 */
export const PRICE_CLOSED_AS = ['replaced', 'corrected', 'withdrawn'] as const;
/** Why a row left the timeline: another price for the same day, a corrected start day, or withdrawn by the user */
export type PriceClosedAs = (typeof PRICE_CLOSED_AS)[number];

export const PRICE_REASON_MAX = 300;

/** The optional start day column of the price imports, one for all prices of its row */
export const PRICE_START_COLUMN = 'از تاریخ';

export interface PriceTimelineEntry {
  id: number;
  effectiveFrom: string;
  isRemoval: number;
}

export function comparePriceEntries(a: PriceTimelineEntry, b: PriceTimelineEntry): number {
  if (a.effectiveFrom !== b.effectiveFrom) return a.effectiveFrom < b.effectiveFrom ? -1 : 1;
  return a.id - b.id;
}

/** The row of one list that holds on a day: a price, a removal, or undefined before the first one */
export function entryInForce<T extends PriceTimelineEntry>(rows: readonly T[], day: string): T | undefined {
  let latest: T | undefined;
  for (const row of rows) {
    if (row.effectiveFrom <= day && (!latest || comparePriceEntries(row, latest) > 0)) latest = row;
  }
  return latest;
}

/** The price of one list on a day, or undefined: nothing started yet, or it was removed */
export function priceInForce<T extends PriceTimelineEntry>(rows: readonly T[], day: string): T | undefined {
  const entry = entryInForce(rows, day);
  return entry && entry.isRemoval !== 1 ? entry : undefined;
}

/** What a price of the history is today */
export type PriceHistoryStatus = 'current' | 'upcoming' | 'past' | PriceClosedAs | 'deleted';

/** A row of `GET /items/:id/prices/history`, newest start day first */
export interface PriceHistoryRow {
  id: number;
  title: string;
  price: number | string;
  currency: string | null;
  effectiveFrom: string;
  isRemoval: number;
  reason: string | null;
  createdAt: string | null;
  status: PriceHistoryStatus;
}

/** A price of `GET /items/:id/prices`: the one of the asked day, or today's when the list had none on that day */
export interface SalePriceOption {
  id: number;
  itemId: number;
  title: string;
  price: number | string;
  currency: string | null;
  effectiveFrom: string;
  /** false: the list has no price for the asked day; this is today's price */
  forDay: boolean;
}

/** «تاریخ شروع» is read too: ignored, it would save an old price as today's */
const START_COLUMNS = [PRICE_START_COLUMN, 'تاریخ شروع'];
const isStartColumn = (header: string) => START_COLUMNS.includes(normalizePersianText(header));

/** Date columns with another name: they date nothing, and the user is told so */
export function otherDateColumns(row: Record<string, unknown>): string[] {
  return Object.keys(row).filter(header => normalizePersianText(header).includes('تاریخ') && !isStartColumn(header));
}

/** The filled start cells of a row: one, unless the file has the column under both names */
const startCells = (row: Record<string, unknown>): unknown[] =>
  Object.keys(row).filter(isStartColumn).map(key => row[key]).filter(value => String(value ?? '').trim() !== '');

export const rowPriceStartText = (row: Record<string, unknown>): string => startCells(row).map(value => String(value).trim()).join('، ');

function cellDay(value: unknown): string | null {
  if (typeof value === 'number') return excelSerialDay(value);
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString().slice(0, 10);
  return toStorageDate(value);
}

/**
 * The start day written in an Excel row, as an ISO day: '' when the row has none, null when a cell is no day or two cells
 * hold different days. A cell that Excel keeps as a date reads as a serial number.
 */
export function rowPriceStart(row: Record<string, unknown>): string | null {
  const days = new Set(startCells(row).map(cellDay));
  if (days.size === 0) return '';
  return days.size === 1 ? [...days][0] : null;
}

/** 1 January 2000 to 31 December 2099, so that a number such as 1405 is no day */
const SERIAL_MIN = 36526;
const SERIAL_MAX = 73050;

function excelSerialDay(serial: number): string | null {
  if (!Number.isFinite(serial) || serial < SERIAL_MIN || serial > SERIAL_MAX) return null;
  return new Date(Date.UTC(1899, 11, 30) + Math.floor(serial) * 86_400_000).toISOString().slice(0, 10);
}

export const PRICE_START_MESSAGE = `«${PRICE_START_COLUMN}» یک تاریخ شمسی مانند ۱۴۰۵/۰۷/۰۱ است؛ برای شروع از امروز خالی بگذارید`;
