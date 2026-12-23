import { and, eq, inArray } from 'drizzle-orm';
import type { DbExecutor } from '../../db/drizzle.js';
import { documentItems, documents, items, warehouses } from '../../db/schema.js';
import { isReservingDocument } from '../../lib/documents/reservingDocuments.js';
import { documentStockDirection } from '../../lib/documents/documentDirection.js';
import type { DocumentLineStock } from '../../lib/documents/documentLineStock.js';
import { fin, type DecimalValue, type FinancialDecimal } from '../../lib/financialDecimal.js';
import { InsufficientStockError, NotFoundError } from '../../errors/customErrors.js';
import { consumesProjectReservation } from '../../lib/transactions/projectIssueTypes.js';
import { reservedQuantityText } from '../../lib/inventory/warehouseSellable.js';
import { deletedItemError } from '../../lib/items/deletedItem.js';
import { formatPersianNumber } from '../../utils/persianNumber.js';
import { createWarehouseResolver } from '../inventory/warehouseResolver.js';
import { ItemWarehouseStockService } from '../inventory/itemWarehouseStock.service.js';
import { ItemStockReservationService, othersReservations, type OthersReservationContext, type SellableStock } from '../items/itemStockReservation.service.js';

/**
 * v9.0.239 (TD-775، یافته B08-06): گیت «قابل فروش» (AGENTS §4.6؛ v12: موجودی انبار منهای رزروهایی که از همان انبار
 * برمی‌دارند، و حداکثر موجودی کل منهای رزرو دیگران) برای هر سند خروجی که قطعی ثبت یا نهایی می‌شود، یک تابع برای
 * `createDocumentWithDetails` و `finalizeDocument`.
 *
 * مقدار درخواستی هر (کالا، انبار) جمع زده و یک بار سنجیده می‌شود، موجودی و رزرو همه کالاهای سند یک‌جا و فقط برای همان
 * کالاها خوانده می‌شود، و خطای ساختن گزارش رزرو ثبت را رد می‌کند (fail-closed). پیش‌تر ثبت فقط وقتی گیت را اجرا می‌کرد که
 * `inOut: out` در بدنه آمده بود و هر دو مسیر هر ردیف را جدا با موجودی پیش از حلقه می‌سنجیدند: با قابل فروش ۴، فاکتور ۵ عددی
 * بی `inOut` و دو ردیف ۴ عددی یک کالا (در ثبت و در نهایی‌سازی) پذیرفته شدند و پیش‌فاکتور مشتری دیگر دیگر نهایی نشد.
 *
 * کالاها پیش از این تابع قفل شده‌اند (`lockStockItems` یا `withOrderedLocks`).
 */

export interface OutflowLine {
  itemId: number | string;
  quantity: unknown;
  location?: string | null;
}

/** `excludeDocumentId`: پیش‌فاکتوری که خودش نهایی می‌شود؛ `projectId`: رزرو همین پروژه برای حواله خروج همین پروژه آزاد است */
export interface OutflowContext extends OthersReservationContext {
  /** انبار سربرگ سند، برای ردیفی که انبار ندارد */
  docLocation?: string | null;
}

interface Shortage extends SellableStock {
  itemId: number;
  code: string;
  name: string;
  location: string;
  /** v10.0.114 (TD-1199): نام انبار برای پیام؛ کد انبار در `location` می‌ماند */
  locationName: string;
  requested: number;
  /** v12: مقداری که همین سند از انبارهای دیگر می‌برد، فقط وقتی قابل فروش را کم کرده است */
  takenElsewhere: number;
  /** رزروهای دیگری که قابل فروش را کم کرده‌اند */
  holders: string[];
}

const fa = (n: number) => formatPersianNumber(n, 4);
const reservedText = (s: SellableStock) => reservedQuantityText(s.reservedForOthers, s.reservedElsewhere);
const takenText = (s: Shortage, unit: string) => (s.takenElsewhere > 0 ? ` (پس از ${fa(s.takenElsewhere)} ${unit} که همین سند از انبارهای دیگر می‌برد)` : '');

interface RequestedStock { itemId: number; location: string; qty: FinancialDecimal }

/** What a document asks of each (item, warehouse), in the order of its lines */
async function requestedStocks(tx: DbExecutor, lines: readonly OutflowLine[], docLocation?: string | null): Promise<RequestedStock[]> {
  const resolveWh = await createWarehouseResolver(tx);
  const requested = new Map<string, RequestedStock>();
  for (const line of lines) {
    const itemId = Number(line.itemId);
    const qty = fin((line.quantity ?? 0) as DecimalValue);
    if (!Number.isInteger(itemId) || itemId <= 0 || !qty.isPositive()) continue;
    const raw = line.location ? String(line.location).trim() : '';
    const location = resolveWh(raw || (docLocation ? String(docLocation).trim() : ''));
    const key = `${itemId}|${location}`;
    const prev = requested.get(key);
    requested.set(key, { itemId, location, qty: prev ? prev.qty.add(qty) : qty });
  }
  return Array.from(requested.values());
}

const itemIdsOf = (requested: readonly RequestedStock[]) => Array.from(new Set(requested.map(r => r.itemId))).sort((a, b) => a - b);

/**
 * The stock and the sellable quantity of each request by the sellable gate's rule (`computeSellable`). v12: a document may
 * take an item from several warehouses; what its earlier requests take is not free in the item's total for the next one, so
 * together they never take what others reserved. Before, each warehouse was judged alone.
 * v10.1.34 (TD-1279): one query at a time; `tx` may be a transaction's single connection (pg 9 refuses overlap).
 */
async function sellableOfRequests(tx: DbExecutor, requested: readonly RequestedStock[], ctx: OthersReservationContext) {
  const itemIds = itemIdsOf(requested);
  const stocks = await ItemWarehouseStockService.getStocksForItems(tx, itemIds);
  const report = await ItemStockReservationService.getReservedStockDetails(tx, true, { itemIds });
  const summaryById = new Map(report.itemSummaries.map(s => [Number(s.itemId), s]));
  const taken = new Map<number, number>();
  return requested.map((request) => {
    const { itemId, location, qty } = request;
    const before = taken.get(itemId) ?? 0;
    const summary = summaryById.get(itemId);
    const sellableAfter = (takenElsewhere: number) => ItemStockReservationService.computeSellable(summary, stocks.get(itemId)?.byCode ?? {}, {
      location, excludeDocumentId: ctx.excludeDocumentId ?? undefined, projectId: ctx.projectId ?? null, takenElsewhere,
    });
    const info = sellableAfter(before);
    taken.set(itemId, fin(before).add(qty.lessThan(info.sellable) ? qty : info.sellable).toNumber());
    return { request, info, takenElsewhere: before > 0 && info.sellable < sellableAfter(0).sellable ? before : 0, others: othersReservations(summary?.reservations ?? [], ctx) };
  });
}

interface ShortageReport {
  shortages: Shortage[];
  units: Map<number, string>;
}

async function findSellableShortages(tx: DbExecutor, lines: OutflowLine[], ctx: OutflowContext): Promise<ShortageReport> {
  const requested = await requestedStocks(tx, lines, ctx.docLocation);
  if (requested.length === 0) return { shortages: [], units: new Map() };

  const itemIds = itemIdsOf(requested);
  const itemRows = await tx
    .select({ id: items.id, code: items.code, name: items.name, unit: items.unit, isDeleted: items.isDeleted })
    .from(items)
    .where(inArray(items.id, itemIds));
  const itemById = new Map(itemRows.map(row => [row.id, row]));
  const missing = itemIds.find(id => !itemById.has(id));
  if (missing !== undefined) throw new NotFoundError(`کالا با شناسه ${formatPersianNumber(missing, 0)} یافت نشد.`);
  const deleted = itemRows.find(row => row.isDeleted === 1);
  if (deleted) throw deletedItemError(deleted); // v11 phase 6.1j (N3)

  const shortages: Shortage[] = [];
  const units = new Map<number, string>();
  for (const { request: { itemId, location, qty }, info, takenElsewhere, others } of await sellableOfRequests(tx, requested, ctx)) {
    if (!qty.greaterThan(info.sellable)) continue;
    const row = itemById.get(itemId)!;
    units.set(itemId, row.unit || 'عدد');
    const holders = others.map(r => `«${r.sourceRef || r.sourceTitle}» (${fa(Number(r.reservedQty) || 0)})`);
    shortages.push({ itemId, code: row.code, name: row.name, location, locationName: location, requested: qty.toNumber(), takenElsewhere, holders, ...info });
  }
  if (shortages.length > 0) {
    const names = new Map((await tx.select({ code: warehouses.code, name: warehouses.name }).from(warehouses))
      .map(w => [w.code, w.name] as const));
    for (const s of shortages) s.locationName = names.get(s.location)?.trim() || s.location;
  }
  return { shortages, units };
}

/** One warning sentence of a proforma's shortage (the save's warning and the refused resend) */
function proformaShortageSentence(s: Shortage, unit: string): string {
  return `کالای «${s.name}» (${s.code}) در انبار «${s.locationName}»: این پیش‌فاکتور ${fa(s.requested)} ${unit} می‌خواهد و قابل فروش `
    + `${fa(s.sellable)} ${unit}${takenText(s, unit)} است (موجودی انبار: ${fa(s.locationStock)}، رزرو سایر مصارف: ${reservedText(s)}`
    + `${s.holders.length > 0 ? `؛ ${s.holders.join('، ')}` : ''}).`;
}

export async function assertOutflowWithinSellable(tx: DbExecutor, lines: OutflowLine[], ctx: OutflowContext = {}): Promise<void> {
  const { shortages, units } = await findSellableShortages(tx, lines, ctx);
  if (shortages.length === 0) return;

  const sentences = shortages.map(s => {
    const unit = units.get(s.itemId) ?? 'عدد';
    return `امکان خروج بیش از ${fa(s.sellable)} ${unit} برای کالا «${s.name}» (${s.code}) از انبار «${s.locationName}» وجود ندارد؛ `
      + `این سند ${fa(s.requested)} ${unit} می‌خواهد. موجودی انبار: ${fa(s.locationStock)}، رزرو سایر مصارف: ${reservedText(s)}`
      + `${s.holders.length > 0 ? ` (${s.holders.join('، ')})` : ''}، قابل فروش: ${fa(s.sellable)}${takenText(s, unit)}.`;
  });
  throw new InsufficientStockError(sentences.join(' '), { shortages });
}

/**
 * v10.0.86 (TD-1138، تصمیم مالک محصول ت۱۴ «هشدار»): پیش‌فاکتور فروش ذخیره‌شده با همان قاعده قابل فروش سنجیده می‌شود، ولی
 * کمبود ذخیره را رد نمی‌کند: هر کالایی که بیش از قابل فروش انبارش خواسته شده یک جمله هشدار می‌گیرد و پاسخ ثبت و ویرایش آن
 * را به فرم می‌رساند. رزرو خود همین پیش‌فاکتور از رزرو دیگران کم می‌شود. سند دیگری (پیش‌نویس، قطعی، خرید) هشداری ندارد.
 * پیش‌تر پیش‌فاکتور بی هیچ سنجشی ذخیره می‌شد و کمبود فقط هنگام قطعی شدن دیده می‌شد.
 */
export async function proformaStockWarnings(tx: DbExecutor, documentId: number): Promise<string[]> {
  const [doc] = await tx.select({ type: documents.type, status: documents.status }).from(documents)
    .where(and(eq(documents.id, documentId), eq(documents.isDeleted, 0)));
  if (!doc || !isReservingDocument(doc.type, doc.status)) return [];
  const lines = await tx.select({ itemId: documentItems.itemId, quantity: documentItems.quantity, location: documentItems.location })
    .from(documentItems)
    .where(and(eq(documentItems.documentId, documentId), eq(documentItems.isDeleted, 0)));
  const { shortages, units } = await findSellableShortages(tx, lines, { excludeDocumentId: documentId });
  return shortages.map(s => proformaShortageSentence(s, units.get(s.itemId) ?? 'عدد'));
}

/**
 * TD-1204 (product-owner decision t19 «خودکار»): a sales proforma that a rejection turned into a draft (TD-1137) becomes a
 * proforma again when it is resent for review, so it reserves its lines again. The resend is refused when a line asks
 * more than the sellable stock, with one sentence per item; the document's own lines are never counted against it.
 */
export async function assertProformaResendWithinSellable(tx: DbExecutor, documentId: number): Promise<void> {
  const lines = await tx.select({ itemId: documentItems.itemId, quantity: documentItems.quantity, location: documentItems.location })
    .from(documentItems)
    .where(and(eq(documentItems.documentId, documentId), eq(documentItems.isDeleted, 0)));
  const { shortages, units } = await findSellableShortages(tx, lines, { excludeDocumentId: documentId });
  if (shortages.length === 0) return;
  const sentences = shortages.map(s => proformaShortageSentence(s, units.get(s.itemId) ?? 'عدد'));
  throw new InsufficientStockError(
    `پیش‌فاکتور دوباره ارسال نشد، چون موجودی برای رزرو دوباره آن کافی نیست. ${sentences.join(' ')} مقدار را کم کنید یا پس از تأمین موجودی دوباره بفرستید.`,
    { shortages },
  );
}

/**
 * v10.0.151 (TD-1175, fresh-eyes guide finding B8 / roles-b R2 #4): what the warehouse approver needs to decide on an
 * outgoing document. Each (item, warehouse) of its live lines with the quantity asked, the warehouse stock, the
 * reservations of others and the sellable quantity, by the sellable gate's rule (`computeSellable`; the document's own
 * proforma reservation and its project's reservation are not counted against it). Read only; an incoming document has
 * none. The task window showed only names and quantities, so the keeper approved without seeing the source warehouse.
 */
export async function documentLineStock(tx: DbExecutor, documentId: number): Promise<DocumentLineStock[]> {
  const [doc] = await tx.select({ type: documents.type, projectId: documents.projectId }).from(documents)
    .where(and(eq(documents.id, documentId), eq(documents.isDeleted, 0)));
  if (!doc || documentStockDirection(doc.type) !== 'out') return [];
  const lines = await tx.select({ itemId: documentItems.itemId, quantity: documentItems.quantity, location: documentItems.location })
    .from(documentItems)
    .where(and(eq(documentItems.documentId, documentId), eq(documentItems.isDeleted, 0)));

  const requested = await requestedStocks(tx, lines);
  if (requested.length === 0) return [];
  const rows = await sellableOfRequests(tx, requested, {
    excludeDocumentId: documentId,
    // v12: the invoice of a project sells free stock like any other; only its remittance and waste use the project's reservation
    projectId: consumesProjectReservation(doc.type) ? doc.projectId ?? null : null,
  });
  const codes = Array.from(new Set(requested.map(r => r.location)));
  const whRows = await tx.select({ code: warehouses.code, name: warehouses.name }).from(warehouses).where(inArray(warehouses.code, codes));
  const nameByCode = new Map(whRows.map(w => [w.code, w.name]));
  return rows.map(({ request: { itemId, location, qty }, info }) =>
    ({ itemId, location, warehouseName: nameByCode.get(location) ?? location, requested: qty.toNumber(), ...info }));
}
