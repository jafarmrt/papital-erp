import { createHash } from 'node:crypto';
import { fin } from '../../lib/financialDecimal.js';
import { getStrategyCanonicalKey } from '../../utils.js';
import { ITEM_EXPORT_STAMP_COLUMN } from '../../lib/items/itemExcelColumns.js';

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
  if (value === null || value === undefined) return '';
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

export const priceText = (price: string, currency: string | null | undefined): string => `${fin(price).round(4).toString()}|${currency || 'IRR'}`;

/** The active prices of one list (`rows`) as one text: normally one row; empty without a price */
export function activePriceText(rows: readonly PricedRow[]): string {
  return rows.map(r => priceText(r.price.toString(), r.currency)).sort().join(';');
}

/** The active prices of an item by the canonical key of their list */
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
  item: { id: number } & Partial<Record<ItemFieldKey, unknown>>;
  /** the «موجودی کل» the row shows */
  total: number;
  /** quantity of every warehouse column of the row, by warehouse code */
  stock: Record<string, number>;
  prices: readonly PricedRow[];
}

/** `v1|<item id>|<time>|<field hashes>|<total hash><warehouse hash><quantity hash>…|<list hash><price hash>…` */
export function itemExportStamp(state: ItemExportState, exportedAt: string): string {
  const fields = ITEM_FIELD_KEYS.map(key => hashOf(itemFieldText(key, state.item[key]))).join('');
  const stock = Object.entries(state.stock).map(([code, quantity]) => hashOf(code) + hashOf(quantityText(quantity))).join('');
  const prices = [...pricesByList(state.prices)].map(([key, rows]) => hashOf(key) + hashOf(activePriceText(rows))).join('');
  return [VERSION, state.item.id, exportedAt, fields, hashOf(quantityText(state.total)) + stock, prices].join('|');
}

/** What an exported row held; each reader answers the hash of one value */
export interface ItemExportBase {
  itemId: number;
  exportedAt: string;
  field(key: ItemFieldKey): string;
  total: string;
  /** a warehouse the file does not know held nothing when it was taken */
  stock(warehouseCode: string): string;
  /** a price list the file does not know had no price when it was taken */
  price(listTitle: string): string;
}

const PAIR = HASH_LENGTH * 2;
const STAMP_PATTERN = new RegExp(
  `^${VERSION}\\|(\\d+)\\|([^|]+)\\|([0-9a-f]{${ITEM_FIELD_KEYS.length * HASH_LENGTH}})\\|([0-9a-f]{${HASH_LENGTH}})((?:[0-9a-f]{${PAIR}})*)\\|((?:[0-9a-f]{${PAIR}})*)$`,
);

function hashPairs(text: string): Map<string, string> {
  const pairs = new Map<string, string>();
  for (let i = 0; i < text.length; i += PAIR) pairs.set(text.slice(i, i + HASH_LENGTH), text.slice(i + HASH_LENGTH, i + PAIR));
  return pairs;
}

/** The mark of a row: `null` without one, `broken` when the cell was changed by hand */
export function readItemExportStamp(row: Record<string, unknown>): ItemExportBase | null | 'broken' {
  const text = String(row[ITEM_EXPORT_STAMP_COLUMN] ?? '').trim();
  if (!text) return null;
  const parts = STAMP_PATTERN.exec(text);
  if (!parts) return 'broken';
  const [, itemId, exportedAt, fields, total, stock, prices] = parts;
  const stockOf = hashPairs(stock);
  const priceOf = hashPairs(prices);
  return {
    itemId: Number(itemId),
    exportedAt,
    field: (key) => {
      const at = ITEM_FIELD_KEYS.indexOf(key) * HASH_LENGTH;
      return fields.slice(at, at + HASH_LENGTH);
    },
    total,
    stock: (code) => stockOf.get(hashOf(code)) ?? hashOf(NO_STOCK),
    price: (title) => priceOf.get(hashOf(getStrategyCanonicalKey(title))) ?? hashOf(NO_PRICE),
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
