import type { Item } from '../../types';
import { getSellableStock } from '../stockAvailability';
import { reservedByWarehouse, reservedHereAndElsewhere, warehouseSellable } from '../inventory/warehouseSellable';
import { reservingProjectRows } from '../projects/projectReservationState';

/**
 * TD-080 (بخش ۳): منطق خالص رزرو کالا در فرم رسید/حواله انبار — منتقل‌شده بدون تغییر رفتار از DocumentsPage.
 * هر قاعده تطبیق کالا با رزرو دقیقاً همان معنای جای اصلی خود را دارد؛ به همین دلیل دو تابع جدا وجود دارد (کسر رزرو از v7.0.102 در سرور است).
 */

/** یک ردیف رزرو سراسری (پروژه یا پیش‌فاکتور) — هم‌شکل GlobalReservationRow در GlobalReservationsPanel */
export interface GlobalReservation {
  sourceType?: 'proforma' | 'project';
  sourceLabel?: string;
  projectId?: string | number;
  projectCode: string;
  projectTitle: string;
  itemId?: number | string;
  itemCode: string;
  itemName: string;
  reservedQty: number;
  /** انباری که ردیف پیش‌فاکتور فروش از آن برمی‌دارد؛ رزرو پروژه انبار ندارد */
  warehouseCode?: string | null;
  unit: string;
  reservedAt?: string;
}

/** یک ردیف از پاسخ GET /inventory/reserved-items (allReservationEntries) */
export interface ReservedItemsEntry {
  sourceType?: 'proforma' | 'project';
  sourceLabel?: string;
  sourceId?: string | number;
  sourceRef?: string;
  sourceTitle?: string;
  itemId?: number | string;
  itemCode?: string;
  itemName?: string;
  reservedQty?: number | string;
  warehouseCode?: string | null;
  unit?: string;
  date?: string;
}

export interface ReservedItemsResponse {
  allReservationEntries?: ReservedItemsEntry[];
}

/** رزرو ذخیره‌شده در inventory_control.reservedItems یک پروژه */
export interface StoredReservedItem {
  itemId?: number | string;
  itemCode?: string;
  itemName?: string;
  reservedQty?: number | string;
  unit?: string;
  reservedAt?: string;
  [key: string]: unknown;
}

export interface StockDocProjectInventoryControl {
  reservedItems?: unknown;
  [key: string]: unknown;
}

/** پروژه در لیست /projects و پاسخ /projects/:id (فقط فیلدهایی که فرم انبار می‌خواند) */
export interface StockDocProject {
  id: number | string;
  project_code?: string;
  title?: string;
  inventory_control?: StockDocProjectInventoryControl | null;
  inventoryControl?: StockDocProjectInventoryControl | null;
}

type MatchableItem = Pick<Item, 'id' | 'code' | 'name'>;

/**
 * همه رزروهای سراسری: ردیف‌های /inventory/reserved-items، و اگر آن پاسخ هنوز آماده/خالی است
 * رزروهای inventory_control.reservedItems پروژه‌های ثبت نهایی‌شده.
 */
export function buildGlobalReservations(
  reservedItemsResponse: ReservedItemsResponse | null | undefined,
  projectsList: StockDocProject[],
): GlobalReservation[] {
  const list: GlobalReservation[] = [];

  const entries = reservedItemsResponse?.allReservationEntries;
  if (Array.isArray(entries) && entries.length > 0) {
    entries.forEach((r: ReservedItemsEntry) => {
      list.push({
        sourceType: r.sourceType,
        sourceLabel: r.sourceLabel || (r.sourceType === 'proforma' ? 'پیش‌فاکتور' : 'پروژه'),
        projectId: r.sourceType === 'project' ? r.sourceId : undefined,
        projectCode: r.sourceRef || '',
        projectTitle: r.sourceTitle || '',
        itemId: r.itemId,
        itemCode: r.itemCode || '',
        itemName: r.itemName || '',
        reservedQty: Number(r.reservedQty || 0),
        warehouseCode: r.warehouseCode ?? null,
        unit: r.unit || 'عدد',
        reservedAt: r.date
      });
    });
    return list;
  }

  // Fallback if reserved-items endpoint not ready yet.
  // v9.0.371 (TD-817): only the stored reservation of a finalized project reserves, the server's own rule
  projectsList.forEach(p => {
    const reservedItems = reservingProjectRows<StoredReservedItem>(p.inventory_control ?? p.inventoryControl);
    if (reservedItems.length > 0) {
      reservedItems.forEach((rItem: StoredReservedItem) => {
        list.push({
          sourceType: 'project',
          sourceLabel: 'پروژه',
          projectId: p.id,
          projectCode: p.project_code || `PRJ-${p.id}`,
          projectTitle: p.title || 'بدون عنوان',
          itemId: rItem.itemId,
          itemCode: rItem.itemCode || '',
          itemName: rItem.itemName || '',
          reservedQty: Number(rItem.reservedQty || 0),
          unit: rItem.unit || 'عدد',
          reservedAt: rItem.reservedAt
        });
      });
    }
  });

  return list;
}

/**
 * قاعده تطبیق خلاصه رزرو کالا: شناسه (هر دو طرف باید مقدار داشته باشند)، وگرنه کد (بی‌توجه به حروف
 * بزرگ/کوچک با toUpperCase)، وگرنه نام (toLowerCase).
 */
export function reservationMatchesItem(r: GlobalReservation, it: MatchableItem): boolean {
  return Boolean(
    (r.itemId && it.id && Number(r.itemId) === Number(it.id)) ||
    (r.itemCode && it.code && r.itemCode.trim().toUpperCase() === it.code.trim().toUpperCase()) ||
    (r.itemName && it.name && r.itemName.trim().toLowerCase() === it.name.trim().toLowerCase())
  );
}

/**
 * قاعده تطبیق رزرو پروژه با کالای لیست/سند (افزودن همه، افزودن تکی، «در سند»): شناسه بدون شرط
 * مقدار داشتن شناسه کالا، وگرنه کد (toUpperCase)، وگرنه نام (toLowerCase).
 */
export function reservationMatchesListItem(rItem: GlobalReservation, i: MatchableItem): boolean {
  return Boolean(
    (rItem.itemId && Number(i.id) === Number(rItem.itemId)) ||
    (rItem.itemCode && i.code && i.code.trim().toUpperCase() === rItem.itemCode.trim().toUpperCase()) ||
    (rItem.itemName && i.name && i.name.trim().toLowerCase() === rItem.itemName.trim().toLowerCase())
  );
}

export interface ItemReservationSummary {
  matchingReservations: GlobalReservation[];
  totalReservedQty: number;
  reservedForSelectedProject: number;
  reservedForOtherProjects: number;
  /** بخشی از رزرو دیگران که از انبارهای دیگر برمی‌دارد (بی انبار انتخاب‌شده: صفر) */
  reservedElsewhere: number;
  /** موجودی کالا در انبار انتخاب‌شده (بی انبار: موجودی کل) */
  locationStock: number;
  maxAllowedForExit: number;
}

/**
 * معیارهای رزرو یک کالا برای پروژه انتخاب‌شده (getItemReservationSummary صفحه).
 *
 * v9.0.242 (TD-799، یافته B08-30): سقف خروج همان قاعده `computeSellable` سرور و `getSellableStock` فرم فاکتور است
 * (`warehouseSellable`، AGENTS.md §4.6؛ v12: موجودی انبار انتخاب‌شده منهای رزروهایی که از همان انبار برمی‌دارند، و حداکثر
 * موجودی کل منهای رزرو دیگران). پیش‌تر فقط موجودی کل منهای رزرو بود: با انبار ۱ صفر و انبار ۲ ده عدد،
 * حواله ۱۰ عددی از انبار ۱ در فرم پذیرفته و در سرور رد می‌شد.
 */
export function itemReservationSummary(
  reservations: GlobalReservation[],
  it: Pick<Item, 'id' | 'code' | 'name' | 'current_stock'> & Partial<Pick<Item, 'stocks'>>,
  selectedProjectId: string,
  location = '',
): ItemReservationSummary {
  const matchingReservations = reservations.filter(r => reservationMatchesItem(r, it));

  const totalReservedQty = matchingReservations.reduce((acc, r) => acc + r.reservedQty, 0);

  const reservedForSelectedProject = selectedProjectId
    ? matchingReservations.filter(r => r.sourceType === 'project' && String(r.projectId) === String(selectedProjectId)).reduce((acc, r) => acc + r.reservedQty, 0)
    : 0;

  const reservedForOtherProjects = totalReservedQty - reservedForSelectedProject;

  // Max allowed exit for this document selection
  const locationStock = getSellableStock(it, location).loc;
  const held = location ? reservedHereAndElsewhere(reservedByWarehouse(matchingReservations), location) : { here: 0, elsewhere: 0 };
  const maxAllowedForExit = warehouseSellable({
    locationStock, totalStock: it.current_stock, reservedHere: held.here, reservedTotal: reservedForOtherProjects,
  });

  return {
    matchingReservations,
    totalReservedQty,
    reservedForSelectedProject,
    reservedForOtherProjects,
    reservedElsewhere: held.elsewhere,
    locationStock,
    maxAllowedForExit
  };
}
