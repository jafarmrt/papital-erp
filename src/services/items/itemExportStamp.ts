import { createHash } from 'node:crypto';
import { fin } from '../../lib/financialDecimal.js';
import { getStrategyCanonicalKey } from '../../utils.js';
import { ITEM_EXPORT_STAMP_COLUMN } from '../../lib/items/itemExcelColumns.js';
import { parsePriceAmount, priceCurrencyOf } from '../../lib/items/priceInput.js';

/**
 * v12 full review, package 5: the mark an item export leaves on each row, and how the import reads it back.
 *
 * An Excel file is a copy of the moment it was taken. Before, the import compared the file with the app as it is now and
 * took every difference for the user's edit, so a file taken before a sale put the sold stock back and one taken before a
 * price change put the old price back, with no word to the user. The mark holds a short hash of each exported value, so
 * the import can tell three cases apart for each cell:
 *  - the cell still holds what was exported: the user did not touch it, and the app keeps its own value;
 *  - the user changed it and the app did not: the change is applied;
 *  - both changed it: the row is refused and the user takes a fresh file.
 */

/** The item columns a file can change, in the order the mark holds their hashes: a new key goes at the end, with a new version */
export const ITEM_FIELD_KEYS = [
  'name', 'type', 'unit', 'category', 'reorderPoint', 'weightedAverageCost', 'color', 'size', 'weight', 'material', 'image',
  'collections', 'designYear', 'transferCode', 'productDescription', 'technicalNotes',
] as const;
export type ItemFieldKey = (typeof ITEM_FIELD_KEYS)[number];

const NUMBER_FIELDS: ReadonlySet<ItemFieldKey> = new Set(['reorderPoint', 'weightedAverageCost', 'weight', 'designYear']);

const VERSION = 'v1';
const HASH_LENGTH = 6;
const NO_STOCK = '0';
const NO_PRICE = '';

const hashOf = (text: string): string => createHash('sha256').update(text).digest('hex').slice(0, HASH_LENGTH);

/** One text for one value, whether it comes from the item or from a cell of the file */
export function itemFieldText(key: ItemFieldKey, value: unknown): string {
  // the export writes 0 for a missing one of these
  if (value === null || value === undefined) return key === 'reorderPoint' || key === 'weightedAverageCost' ? '0' : '';
  if (Array.isArray(value)) return value.map(v => String(v).trim()).filter(Boolean).join('، ');
  if (NUMBER_FIELDS.has(key)) return String(value).trim() === '' ? '' : fin(String(value)).round(4).toString();
  return String(value).replace(/\r\n?/g, '\n').trim();
}

export const quantityText = (quantity: number | null | undefined): string => fin(quantity ?? 0).round(4).toString();

export interface PricedRow {
  title: string;
  price: { toString(): string };
  currency: string | null;
}

/** One text for one price; a price or currency the app does not accept (an old row) keeps its own text */
export function priceText(price: unknown, currency: string | null | undefined): string {
  const amount = parsePriceAmount(typeof price === 'number' ? price : String(price));
  const code = priceCurrencyOf(currency || 'IRR') ?? String(currency).trim();
  return `${amount === null ? String(price).trim() : fin(amount).round(4).toString()}|${code}`;
}

/** The price the export shows for one list: the newest active row (older data has lists with several), or nothing */
export function shownPrice<P extends PricedRow>(rows: readonly P[]): P | undefined {
  const newest = rows.at(-1);
  return newest && fin(newest.price.toString()).isPositive() ? newest : undefined;
}

export function shownPriceText(rows: readonly PricedRow[]): string {
  const shown = shownPrice(rows);
  return shown ? priceText(shown.price.toString(), shown.currency) : NO_PRICE;
}

/** The active prices of an item, in the order of their ids, by the canonical key of their list */
export function pricesByList<P extends PricedRow>(rows: readonly P[]): Map<string, P[]> {
  const byList = new Map<string, P[]>();
  for (const row of rows) {
    const key = getStrategyCanonicalKey(row.title);
    if (!key) continue;
    byList.set(key, [...(byList.get(key) ?? []), row]);
  }
  return byList;
}

export interface ItemExportState {
  item: { id: number; code: string } & Partial<Record<ItemFieldKey, unknown>>;
  /** the «موجودی کل» the row shows */
  total: number;
  /** every warehouse column of the row */
  stock: ReadonlyArray<{ code: string; column: string; quantity: number }>;
  prices: readonly PricedRow[];
}

/**
 * `v1|<item id>|<time>|<code hash><field hashes>|<total hash>…|…`; then for each warehouse column the hashes of its code, its
 * header and its quantity, and for each price list the hashes of its name and its price
 */
export function itemExportStamp(state: ItemExportState, exportedAt: string): string {
  const fields = hashOf(state.item.code.trim()) + ITEM_FIELD_KEYS.map(key => hashOf(itemFieldText(key, state.item[key]))).join('');
  const stock = state.stock.map(s => hashOf(s.code) + hashOf(s.column) + hashOf(quantityText(s.quantity))).join('');
  const prices = [...pricesByList(state.prices)].map(([key, rows]) => hashOf(key) + hashOf(shownPriceText(rows))).join('');
  return [VERSION, state.item.id, exportedAt, fields, hashOf(quantityText(state.total)) + stock, prices].join('|');
}

/** A stock column of the file as it was exported, whatever its warehouse is called now */
export interface ExportedStockColumn {
  isOf(warehouseCode: string): boolean;
  holds(quantity: number): boolean;
}

/** What an exported row held; `field`, `total`, `stock` and `price` answer the hash of one value */
export interface ItemExportBase {
  itemId: number;
  exportedAt: string;
  hasCode(code: string): boolean;
  field(key: ItemFieldKey): string;
  total: string;
  /** a warehouse the file does not know held nothing when it was taken */
  stock(warehouseCode: string): string;
  knowsWarehouse(warehouseCode: string): boolean;
  stockColumn(header: string): ExportedStockColumn | null;
  /** a price list the file does not know had no price when it was taken */
  price(listTitle: string): string;
}

const STAMP_PATTERN = new RegExp(
  `^${VERSION}\\|(\\d+)\\|([^|]+)\\|([0-9a-f]{${(ITEM_FIELD_KEYS.length + 1) * HASH_LENGTH}})`
  + `\\|([0-9a-f]{${HASH_LENGTH}})((?:[0-9a-f]{${HASH_LENGTH * 3}})*)\\|((?:[0-9a-f]{${HASH_LENGTH * 2}})*)$`,
);

const hashesOf = (text: string): string[] => text.match(new RegExp(`.{${HASH_LENGTH}}`, 'g')) ?? [];

/** The mark of a row: `null` without one, `broken` when the cell was changed by hand */
export function readItemExportStamp(row: Record<string, unknown>): ItemExportBase | null | 'broken' {
  const text = String(row[ITEM_EXPORT_STAMP_COLUMN] ?? '').trim();
  if (!text) return null;
  const parts = STAMP_PATTERN.exec(text);
  if (!parts) return 'broken';
  const [, itemId, exportedAt, fieldText, total, stockText, priceHashes] = parts;
  const [code, ...fields] = hashesOf(fieldText);
  const stockHashes = hashesOf(stockText);
  const stock = stockHashes.flatMap((warehouse, i) => (i % 3 === 0 ? [{ warehouse, column: stockHashes[i + 1], quantity: stockHashes[i + 2] }] : []));
  const prices = hashesOf(priceHashes);
  const priceOf = new Map(prices.flatMap((list, i) => (i % 2 === 0 ? [[list, prices[i + 1]] as const] : [])));
  const ofWarehouse = (warehouseCode: string) => stock.find(s => s.warehouse === hashOf(warehouseCode));
  return {
    itemId: Number(itemId),
    exportedAt,
    hasCode: value => hashOf(value.trim()) === code,
    field: key => fields[ITEM_FIELD_KEYS.indexOf(key)],
    total,
    stock: warehouseCode => ofWarehouse(warehouseCode)?.quantity ?? hashOf(NO_STOCK),
    knowsWarehouse: warehouseCode => ofWarehouse(warehouseCode) !== undefined,
    stockColumn: (header) => {
      const found = stock.find(s => s.column === hashOf(header));
      return found ? { isOf: warehouseCode => found.warehouse === hashOf(warehouseCode), holds: quantity => found.quantity === hashOf(quantityText(quantity)) } : null;
    },
    price: title => priceOf.get(hashOf(getStrategyCanonicalKey(title))) ?? hashOf(NO_PRICE),
  };
}

/**
 * - `same`: the file and the app agree
 * - `kept`: the user did not touch the cell and the app changed the value since; the app's value stays
 * - `set`: the user's change is applied (without a mark every difference is the user's)
 * - `conflict`: both changed it
 */
export type CellDecision = 'same' | 'kept' | 'set' | 'conflict';

export function cellDecision(file: string, current: string, base: string | null): CellDecision {
  if (file === current) return 'same';
  if (base === null) return 'set';
  if (hashOf(file) === base) return 'kept';
  return hashOf(current) === base ? 'set' : 'conflict';
}
