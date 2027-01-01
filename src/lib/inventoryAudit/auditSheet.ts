import type { User } from '../../types';
import { getTodayIsoDate, parseCleanNumber } from '../../utils';
import { enteredUnitFields, mainQuantityOf, type EnteredUnitInput } from '../units/secondUnit';
import { DECIMAL_PATTERN, normalizeDecimalString } from '../numericInput';
import { searchMatches } from '../search/searchText';

/**
 * صفحه انبارگردانی: انواع داده و محاسبات خالص برگه شمارش و گزارش سلامت موجودی.
 * همان محاسبات و همان بدنه درخواست InventoryAuditPage پیش از انتقال به React Query.
 */

/** ردیف اقلام شمارش (GET /documents/audit-items) پس از نرمال‌سازی موجودی سیستمی */
export interface AuditItemRow {
  id: number;
  code: string;
  name: string;
  category: string;
  unit: string;
  /** v12 (request 7): the second unit of the item, a count can be typed in it */
  secondUnit?: string | null;
  secondUnitRatio?: number | null;
  system_stock_computed: number;
  [key: string]: unknown;
}

/** ردیف برگه شمارش با مقدار شمارش‌شده (رشته ورودی کاربر) */
export interface AuditSheetItem extends AuditItemRow {
  physical_stock: string;
  /** the unit of `physical_stock` when it is the second one of the item */
  enteredUnit?: string;
}

export type AuditedItemsMap = Record<number, AuditSheetItem>;

export interface AuditSummary {
  list: AuditSheetItem[];
  counted: number;
  matched: number;
  surplus: number;
  shortage: number;
  surplusQty: number;
  shortageQty: number;
}

export interface AuditSavePayload {
  docType: 'audit';
  refNumber: string;
  date: string;
  location: string;
  user: string;
  notes: string;
  status: 'final';
  items: Array<{ itemId: number; system_stock: number; physical_stock: number; quantity: number; location: string } & EnteredUnitInput>;
}


type RawAuditItem = Partial<AuditItemRow> & {
  id: number;
  system_stock?: unknown;
  current_stock?: unknown;
  currentStock?: unknown;
};

/** موجودی سیستمی هر ردیف: system_stock_computed، system_stock، current_stock یا currentStock */
export function normalizeAuditItems(raw: unknown[]): AuditItemRow[] {
  return (raw as RawAuditItem[]).map(i => ({
    ...i,
    system_stock_computed: Number(i.system_stock_computed ?? i.system_stock ?? i.current_stock ?? i.currentStock ?? 0),
  }) as AuditItemRow);
}

/** ردیف‌های برگه با مقدار شمارش‌شده‌ای که کاربر وارد کرده است */
export function withPhysicalStock(items: AuditItemRow[], audited: AuditedItemsMap): AuditSheetItem[] {
  return items.map(i => ({ ...i, physical_stock: audited[i.id]?.physical_stock || '', enteredUnit: audited[i.id]?.enteredUnit }));
}

/**
 * v10.0.19 (D-11): شمار واردشده برای یک کالا روی گوشی یا رایانه؛ رقم فارسی و عربی، «٫» و جداکننده هزارگان پذیرفته‌اند.
 * خالی یعنی کالا شمرده نشده؛ متنی که عدد نیست یا عدد منفی هرگز صفر شمرده نمی‌شود و جلوی ثبت را می‌گیرد.
 */
export function auditCountError(raw: string | null | undefined): string | null {
  const text = String(raw ?? '').trim();
  if (text === '') return null;
  const normalized = normalizeDecimalString(text);
  if (!DECIMAL_PATTERN.test(normalized)) return 'شمار باید عدد باشد.';
  if (normalized.startsWith('-')) return 'شمار منفی پذیرفته نیست.';
  return null;
}

/** کالاهای شمرده‌شده‌ای که شمارشان عدد معتبر نیست */
export function invalidAuditCounts(list: AuditSheetItem[]): AuditSheetItem[] {
  return list.filter(i => auditCountError(i.physical_stock) !== null);
}

/** The count in the main unit of the item; a count in the second one that agrees with the book stock but for rounding is the book stock */
export function countedStock(item: Pick<AuditSheetItem, 'physical_stock' | 'enteredUnit' | 'secondUnit' | 'secondUnitRatio' | 'system_stock_computed'>): number {
  // v10.0.19 (D-11): شمار با رقم فارسی («۱۲») همان ۱۲ است، نه صفر
  return mainQuantityOf(item, parseCleanNumber(item.physical_stock, 0), item.enteredUnit, item.system_stock_computed, 'count');
}

/** خلاصه شمارش برای مودال تأیید پیش از ثبت نهایی (V10-3.4) */
export function summarizeAudit(list: AuditSheetItem[]): AuditSummary {
  let matched = 0;
  let surplus = 0;
  let shortage = 0;
  let surplusQty = 0;
  let shortageQty = 0;
  for (const it of list) {
    const phys = countedStock(it);
    const sys = Number(it.system_stock_computed) || 0;
    const variance = phys - sys;
    if (Math.abs(variance) < 1e-9) {
      matched += 1;
    } else if (variance > 0) {
      surplus += 1;
      surplusQty += variance;
    } else {
      shortage += 1;
      shortageQty += Math.abs(variance);
    }
  }
  return { list, counted: list.length, matched, surplus, shortage, surplusQty, shortageQty };
}

/** بدنه POST /documents برای سند انبارگردانی نهایی */
export function buildAuditPayload(
  list: AuditSheetItem[],
  opts: { location: string; locationLabel?: string; notes: string; user: User | null | undefined },
): AuditSavePayload {
  // location کد انبار است (TD-480)؛ نام انبار فقط در توضیح پیش‌فرض سند
  const { location, locationLabel, notes, user } = opts;
  return {
    docType: 'audit',
    // v9.0.327 (TD-783): شماره برگه فقط نمایشی است؛ سرور شماره آزاد بعدی سری را می‌دهد تا دو برگه هم‌زمان ۴۰۹ شماره تکراری نگیرند
    refNumber: 'auto',
    date: getTodayIsoDate(), // v8.0.49 (TD-312): روز تهران، نه روز UTC
    location,
    user: user?.full_name || user?.username || 'انباردار',
    notes: notes || `ثبت انبارگردانی در موقعیت ${locationLabel || location}`,
    status: 'final',
    items: list.map(i => {
      const phys = parseCleanNumber(i.physical_stock, 0);
      return {
        itemId: i.id,
        system_stock: i.system_stock_computed,
        physical_stock: phys,
        quantity: phys,
        location,
        ...enteredUnitFields(i, i.enteredUnit),
      };
    }),
  };
}

/** The counted items of the review, by the same search and category as the sheet (an empty category is every one) */
export function filterAuditItems(items: AuditSheetItem[], categoryFilter: string, searchQuery: string): AuditSheetItem[] {
  return items.filter(i => (!categoryFilter || i.category === categoryFilter) && searchMatches(searchQuery, i.name, i.code));
}

/** A count on the row the server has now */
export function countOnRow(counted: AuditSheetItem, row: AuditItemRow): AuditSheetItem {
  return { ...row, physical_stock: counted.physical_stock, enteredUnit: counted.enteredUnit };
}

/** The book stock a count was typed beside is not the one of now: something moved in between, so the count is looked at again */
export function bookStockMoved(counted: AuditItemRow, now: AuditItemRow): boolean {
  return counted.system_stock_computed !== now.system_stock_computed;
}

/**
 * v12: the rows of the review when the count ends: every counted item with the book stock read now; the ones to look at
 * (moved since the count, or different from it) come first. An item the server no longer has keeps the row it was counted on.
 */
export function reviewRowsOf(counted: AuditedItemsMap, fresh: readonly AuditItemRow[]): AuditItemRow[] {
  const byId = new Map(fresh.map(row => [row.id, row]));
  const toLookAt = (row: AuditItemRow) => bookStockMoved(counted[row.id], row) || countedStock(countOnRow(counted[row.id], row)) !== row.system_stock_computed;
  return Object.values(counted)
    .map(c => byId.get(c.id) ?? c)
    .map(row => ({ row, rank: toLookAt(row) ? 0 : 1 }))
    .sort((a, b) => a.rank - b.rank || String(a.row.code).localeCompare(String(b.row.code)))
    .map(({ row }) => row);
}

export function auditCategories(items: AuditSheetItem[]): string[] {
  return Array.from(new Set(items.map(i => i.category).filter(Boolean)));
}
