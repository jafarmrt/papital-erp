import type { Item, ProjectInventoryControlItemResult, ProjectInventoryControlSectionData, ProjectProductItem, PurchaseListItem } from '../../types';
import { fin } from '../../lib/financialDecimal';
import { materialFiguresOf, rowIsShort, type MaterialAvailabilityView, type MaterialRowState } from '../../lib/projects/materialAvailability';
import { MATERIAL_QTY_PLACES, perItemRowRequiredQty, productOrderQuantity } from '../../lib/projects/materialQuantity';
import { findProjectItemMatch } from '../../lib/projects/projectItemMatch';
import { rowQtyInItemUnit } from '../../lib/projects/projectReservation';
import { quantityInUnit, standardUnitRate, unitNameKey } from '../../lib/units/standardUnits';

/**
 * v12 full review, package 5: the project's final purchase list and the order of one section group the material rows with one
 * rule (`groupNeeds`), so both buttons ask for the same quantity. Before, the final list added the first converted row of a
 * material twice, rounded each quantity to one decimal (40 grams became 0 kilograms) and lost a row in the item's own unit
 * beside a converted one.
 */

const DEFAULT_UNIT = 'عدد';

/** v9.0.414 (TD-750، B11-16): ردیف‌های بخش‌ها با یک کد، وگرنه یک نام، یک ماده‌اند */
const materialKey = (code: string | undefined, name: string | undefined): string =>
  code ? `code_${code}` : `name_${(name || '').trim().toLowerCase()}`;

type UnitRow = Pick<ProjectInventoryControlItemResult, 'itemCode' | 'name' | 'unit' | 'conversionRate' | 'convertedUnit'>;

/** The rows that always share one line of the final list: one material, written in one unit with one conversion */
export const purchaseRowId = (row: Partial<UnitRow>): string => JSON.stringify([
  row.itemCode || '', (row.name || '').trim().toLowerCase(), unitNameKey(row.unit || DEFAULT_UNIT), row.conversionRate ?? '', unitNameKey(row.convertedUnit),
]);

type ProcurementStatus = NonNullable<PurchaseListItem['procurementStatus']>;

/** وضعیت تدارکات ردیف‌های یک قلم فهرست خرید (`PurchaseListItem.rowIds`) در همه بخش‌ها؛ بخش‌ها و ردیف‌ها کپی می‌شوند، نه تغییر درجا */
export const withProcurementStatus = (
  sections: ProjectInventoryControlSectionData[],
  rowIds: readonly string[],
  status: ProcurementStatus
): ProjectInventoryControlSectionData[] => sections.map(sec => {
  const isOfLine = (row: Partial<UnitRow>) => rowIds.includes(purchaseRowId(row));
  if (sec.checkType === 'per_item' && sec.perItemResults) {
    let changed = false;
    const perItemResults = Object.fromEntries(Object.entries(sec.perItemResults).map(([productId, rows]) => [
      productId,
      Object.fromEntries(Object.entries(rows || {}).map(([rowId, row]) => {
        if (!row || !isOfLine(row)) return [rowId, row];
        changed = true;
        return [rowId, { ...row, procurementStatus: status }];
      })),
    ]));
    return changed ? { ...sec, perItemResults } : sec;
  }
  if (sec.checkType === 'global' && sec.globalItems) {
    if (!sec.globalItems.some(isOfLine)) return sec;
    return { ...sec, globalItems: sec.globalItems.map(g => (isOfLine(g) ? { ...g, procurementStatus: status } : g)) };
  }
  return sec;
});

/** What is left to buy of a line, in the unit it is bought in */
export const purchaseQtyOf = (line: PurchaseListItem): { qty: number; unit: string } =>
  line.convertedToPurchaseQty === undefined
    ? { qty: line.toPurchaseQty || 0, unit: line.unit }
    : { qty: line.convertedToPurchaseQty, unit: line.convertedUnit || line.unit };

/** What is left to buy of a line in the unit of a stock item, or null when the line's units say nothing about that unit */
export function purchaseQtyInUnit(line: PurchaseListItem, itemUnit: string | null | undefined): number | null {
  const bought = purchaseQtyOf(line);
  if (!String(itemUnit ?? '').trim()) return bought.qty;
  return quantityInUnit(bought.qty, bought.unit, itemUnit) ?? quantityInUnit(line.toPurchaseQty || 0, line.unit, itemUnit);
}

/** One material row of a section and what it asks for, in its own unit */
interface NeedRow {
  row: ProjectInventoryControlItemResult;
  section: string;
  /** a row of a whole-order section is listed under the section, not under its item's category */
  underSection: boolean;
  need: number;
  /** the same by the form's earlier rule, where the section order reads an empty quantity as one */
  legacyNeed: number;
  /** its place in the section, for the section order */
  gIdx: number;
}

interface GroupedRow extends NeedRow {
  state: MaterialRowState;
  ownNeed: number;
}

interface NeedGroup {
  key: string;
  first: NeedRow;
  match: Item | undefined;
  /** the unit of every quantity of the group: the item's unit, else the unit the user converts to, else the rows' own */
  unit: string;
  /** the stock is in the same unit, so it can be taken off the need */
  comparable: boolean;
  /** `need` and `legacyNeed` are in the group's unit, `ownNeed` in the row's */
  rows: GroupedRow[];
  /** موجودی کل کالا (وگرنه موجودی ذخیره‌شدهٔ نخستین ردیف) برای قاعدهٔ پیشین */
  totalStock: number;
  /** ردیفی با وضعیت ذخیره‌شدهٔ «نیاز به خرید» */
  storedNeeds: boolean;
}

const sumOf = (values: number[]): number => values.reduce((sum, v) => fin(sum).add(v), fin(0)).round(MATERIAL_QTY_PLACES).toNumber();
const rowUnitOf = (row: Partial<UnitRow>): string => String(row.unit || '').trim() || DEFAULT_UNIT;

/** The unit a row is bought in, and its quantities there: the finalize's rule, then the fixed relations («گرم» in «کیلوگرم») */
function inPurchaseUnit(row: ProjectInventoryControlItemResult, match: Item | undefined): { unit: string; of: (qty: number) => number; comparable: boolean } {
  const own = rowUnitOf(row);
  const target = String((match ? match.unit : row.convertedUnit) || '').trim() || own;
  const of = (qty: number) => rowQtyInItemUnit(row, qty, target) ?? quantityInUnit(qty, own, target);
  return of(1) === null ? { unit: own, of: qty => qty, comparable: false } : { unit: target, of: qty => of(qty) ?? qty, comparable: true };
}

/**
 * v10.2.3 (TD-1290، بررسی بستهٔ ۳): ردیف‌ها به ازای کالای انبار (وگرنه کد یا نام) و واحد خرید یکی می‌شوند، پس ردیف‌های
 * تکراری یک کالا هر کدام همهٔ موجودی آزاد را جدا نمی‌شمارند و مقدار دو واحد ناهمسان جمع نمی‌شود.
 */
function groupNeeds(needs: readonly NeedRow[], warehouseItems: Item[], availability: MaterialAvailabilityView | undefined): NeedGroup[] {
  const groups = new Map<string, NeedGroup>();
  for (const need of needs) {
    const { row } = need;
    const match = findProjectItemMatch({ code: row.itemCode, name: row.name }, warehouseItems);
    const { unit, of, comparable } = inPurchaseUnit(row, match);
    const key = `${match ? `item_${match.id}` : materialKey(row.itemCode, row.name)}_u_${unitNameKey(unit)}`;
    const group: NeedGroup = groups.get(key) ?? {
      key, first: need, match, unit, comparable, rows: [], totalStock: Number(match ? match.current_stock : row.stockQty) || 0, storedNeeds: false,
    };
    group.rows.push({
      ...need, ownNeed: need.need, need: Math.max(0, of(need.need)), legacyNeed: of(need.legacyNeed),
      state: availability ? availability.rowState(row) : { kind: 'unknown' },
    });
    if (row.status === 'needs_procurement') group.storedNeeds = true;
    groups.set(key, group);
  }
  return [...groups.values()];
}

interface GroupStock {
  /** «آزاد برای این پروژه» با ارقام کارساز، وگرنه موجودی کل */
  stock: number;
  /** داده‌شده به پروژه؛ بی ارقام کارساز خالی */
  issued?: number;
  short: boolean;
  /** what is left of the group's need after the stock and what the project has received */
  left: number;
}

/**
 * v10.2.3 (TD-1290، یافتهٔ D1): گروه با وضعیت خودکار ثبت نهایی در فهرست می‌آید؛ بی ارقام کارساز (در حال خواندن، خطا یا تبدیل
 * واحد لازم) قاعدهٔ پیشین: نیاز بیش از موجودی، یا وضعیت ذخیره‌شده. A stock in another unit is never taken off the need.
 */
function groupStock(g: NeedGroup): GroupStock {
  const figures = materialFiguresOf(g.rows[0].state);
  const stock = figures ? figures.free : g.totalStock;
  const need = sumOf(g.rows.map(r => r.legacyNeed));
  const left = g.comparable ? Math.max(0, fin(need).subtract(stock).subtract(figures?.issued ?? 0).toNumber()) : need;
  const legacyShort = g.comparable && figures ? left > 0 : g.storedNeeds || need - g.totalStock > 0;
  return { stock, issued: figures?.issued, short: g.rows.some(r => rowIsShort(r.state, legacyShort)), left };
}

/** The need in the unit the rows are written in beside the unit it is bought in, when all of them share another unit */
function quantityFields(g: NeedGroup, toPurchase: number): Pick<PurchaseListItem, 'unit' | 'totalRequiredQty' | 'toPurchaseQty' | 'convertedRequiredQty' | 'convertedToPurchaseQty' | 'convertedUnit' | 'conversionRate'> {
  const need = sumOf(g.rows.map(r => r.need));
  const ownUnit = rowUnitOf(g.first.row);
  const oneOwnUnit = g.rows.every(r => unitNameKey(rowUnitOf(r.row)) === unitNameKey(ownUnit));
  if (!oneOwnUnit || unitNameKey(ownUnit) === unitNameKey(g.unit)) return { unit: g.unit, totalRequiredQty: need, toPurchaseQty: toPurchase };
  const ownNeed = sumOf(g.rows.map(r => r.ownNeed));
  const rates = new Set(g.rows.map(r => Number(r.row.conversionRate) || standardUnitRate(ownUnit, g.unit)));
  const [rate] = rates;
  return {
    unit: ownUnit,
    totalRequiredQty: ownNeed,
    toPurchaseQty: need > 0 ? fin(toPurchase).multiply(ownNeed).divide(need, MATERIAL_QTY_PLACES).toNumber() : 0,
    convertedRequiredQty: need,
    convertedToPurchaseQty: toPurchase,
    convertedUnit: g.unit,
    conversionRate: rates.size === 1 && rate ? rate : undefined,
  };
}

/** همهٔ ردیف‌های مادهٔ یک بخش با نیاز امروزشان */
function sectionNeeds(sec: ProjectInventoryControlSectionData, products: ProjectProductItem[]): NeedRow[] {
  if (sec.checkType === 'per_item' && sec.perItemResults) {
    return products.flatMap(prod => {
      const orderQty = productOrderQuantity(prod);
      const stored = Object.values(sec.perItemResults?.[prod.id] ?? {});
      const rows: ProjectInventoryControlItemResult[] = stored.length > 0 ? stored : (sec.itemsSchema ?? []).map(s => ({
        itemId: s.id, itemCode: s.itemCode, name: s.name, unit: s.unit || DEFAULT_UNIT, requiredQty: 1, status: 'available',
      }));
      return rows.filter(row => row.name || row.itemCode).map((row, gIdx) => {
        // TD-1343: ردیف «برای هر عدد» × تعداد سفارش محصول
        const need = perItemRowRequiredQty(row, orderQty);
        return { row, section: sec.title, underSection: false, need, legacyNeed: need, gIdx };
      });
    });
  }
  if (sec.checkType === 'global' && sec.globalItems) {
    return sec.globalItems.map((row, gIdx) => {
      const need = Number(row.requiredQty) || 0;
      return { row, section: sec.title, underSection: true, need, legacyNeed: need, gIdx };
    });
  }
  return [];
}

/** What the whole project still lacks of each material, by the key of its group */
export type ProjectShortages = ReadonlyMap<string, number>;

export function projectShortages(
  sections: ProjectInventoryControlSectionData[], products: ProjectProductItem[], warehouseItems: Item[], availability: MaterialAvailabilityView
): ProjectShortages {
  const needs = sections.flatMap(sec => sectionNeeds(sec, products));
  return new Map(groupNeeds(needs, warehouseItems, availability).map(g => [g.key, groupStock(g)] as const)
    .filter(([, stock]) => stock.short).map(([key, stock]) => [key, stock.left]));
}

/** «لیست نهایی خرید و تامین»: every short material of the project once per unit, then the rows added by hand */
export const buildConsolidatedPurchaseList = (
  sections: ProjectInventoryControlSectionData[],
  products: ProjectProductItem[],
  warehouseItems: Item[],
  manualPurchaseItems: PurchaseListItem[],
  availability?: MaterialAvailabilityView
): PurchaseListItem[] => {
  const needs = sections.flatMap(sec => sectionNeeds(sec, products));
  const usedIds = new Set<string>();
  const listFromSections = groupNeeds(needs, warehouseItems, availability).flatMap((g): PurchaseListItem[] => {
    const { stock, issued, short, left } = groupStock(g);
    if (!short) return [];
    const { row, section, underSection } = g.first;
    const base = materialKey(row.itemCode, row.name);
    const id = usedIds.has(base) ? `${base}_${g.key}` : base;
    usedIds.add(id);
    return [{
      id,
      rowIds: [...new Set(g.rows.map(r => purchaseRowId(r.row)))],
      itemCode: row.itemCode || '',
      itemName: row.name || '',
      category: (underSection ? '' : row.category || g.match?.category) || section,
      ...quantityFields(g, left),
      warehouseStockQty: stock,
      issuedQty: issued,
      warehouseUnit: g.match?.unit || row.warehouseUnit || g.unit,
      procurementStatus: row.procurementStatus || 'pending',
      notes: row.notes || '',
    }];
  });

  const manualProcessed = (manualPurchaseItems || []).map(mItem => ({
    ...mItem,
    toPurchaseQty: Math.max(0, (mItem.totalRequiredQty || 0) - (mItem.warehouseStockQty || 0))
  }));

  return [...listFromSections, ...manualProcessed];
};

/**
 * v10.2.3 (TD-1290، بررسی بستهٔ ۳): «ثبت سفارش خرید» یک بخش کنترل کلی. با ارقام کارساز مقدار خرید کالای کسری کمینهٔ کسری کل
 * پروژهٔ آن کالا (`shortQty` ثبت نهایی) و نیاز همین بخش است، به واحد کالا، پس بخش بیش از کسری پروژه سفارش نمی‌دهد. بی ارقام
 * کارساز قاعدهٔ پیشین روی همان گروه: نیاز − موجودی − داده‌شده. هر قلم فقط ردیف‌هایی را می‌برد که مقدارشان در آن سفارش داده می‌شود.
 */
export function buildSectionPurchaseList(
  sec: ProjectInventoryControlSectionData | undefined,
  secIdx: number,
  warehouseItems: Item[],
  availability: MaterialAvailabilityView,
  lacking?: ProjectShortages
): PurchaseListItem[] {
  const title = sec?.title || 'بخش کنترل';
  const needs = (sec?.globalItems || []).map((row, gIdx): NeedRow => (
    { row, section: title, underSection: true, need: Number(row.requiredQty) || 0, legacyNeed: Number(row.requiredQty || 1), gIdx }
  ));

  const lines: PurchaseListItem[] = [];
  for (const g of groupNeeds(needs, warehouseItems, availability)) {
    const { row: first } = g.first;
    const add = (rows: GroupedRow[], need: number, qty: number, stock: number, issued: number | undefined) => {
      if (!(qty > 0)) return;
      const quantities = quantityFields({ ...g, rows }, qty);
      lines.push({
        id: `sec${secIdx}_g${rows.map(r => r.gIdx).join('-')}_${g.key}`,
        itemCode: first.itemCode || g.match?.code || '',
        itemName: first.name || g.match?.name || '',
        category: title,
        procurementStatus: first.procurementStatus || 'pending',
        notes: first.notes,
        totalRequiredQty: need, unit: g.unit, warehouseStockQty: stock, issuedQty: issued, warehouseUnit: g.match?.unit || first.unit, toPurchaseQty: qty,
        // the unit the rows are written in stays beside the item's own, as on the final list
        ...(quantities.convertedUnit && quantities.toPurchaseQty > 0 ? quantities : {}),
      });
    };
    const short = g.rows.map(r => r.state).find((s): s is Extract<MaterialRowState, { kind: 'short' }> => s.kind === 'short');
    if (short) {
      const ordered = g.rows.filter(r => r.need > 0);
      const need = sumOf(ordered.map(r => r.need));
      // the project's shortage does not count a row the finalize still wants a conversion for («گرم» of an item in «کیلوگرم»)
      const uncounted = ordered.filter(r => r.state.kind === 'unit_mismatch').map(r => r.need);
      add(ordered, need, Math.min(sumOf([short.shortQty, ...uncounted]), need), short.free, short.issued);
      continue;
    }
    const stock = groupStock(g);
    const need = sumOf(g.rows.map(r => r.legacyNeed));
    // rows the finalize does not count yet: another section may have taken the free stock this one was measured against
    const shared = g.rows.some(r => r.state.kind === 'unit_mismatch') ? Math.min(lacking?.get(g.key) ?? 0, need) : 0;
    if (stock.short || shared > 0) add(g.rows, need, Math.max(stock.left, shared), stock.stock, stock.issued);
  }
  return lines;
}

/** ردیف‌های بخش یک قلم «ثبت سفارش خرید» بخش، از شناسهٔ آن */
export function sectionPurchaseRows(lineId: string): { secIdx: number; rows: number[] } | null {
  const m = /^sec(\d+)_g(\d+(?:-\d+)*)_/.exec(lineId);
  return m ? { secIdx: Number(m[1]), rows: m[2].split('-').map(Number) } : null;
}
