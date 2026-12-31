import { fin } from '../financialDecimal';
import { enteredUnitFields, mainQuantityOf } from '../units/secondUnit';
import { formatPersianNumber } from '../../utils/persianNumber';
import { TRANSFER_MAX_LINES, type TransferInput, type WarehouseGoodsAnswer } from './warehouseTransfer';

/** v12 (request 10): what the user typed in the window of a transfer between warehouses, and what still has to be put right */

export interface TransferGoods {
  id: number;
  name: string;
  code: string;
  unit: string;
  secondUnit?: string | null;
  secondUnitRatio?: number | null;
  current_stock?: number;
  currentStock?: number;
  /** what the item has in each warehouse, by its code */
  stocks?: Record<string, number>;
}

export interface TransferLineDraft {
  goods: TransferGoods;
  quantity: string;
  /** the second unit when the quantity is typed in it, or empty */
  enteredUnit: string;
}

export interface TransferDraft {
  fromLocation: string;
  toLocation: string;
  date: string;
  refNumber: string;
  notes: string;
  lines: TransferLineDraft[];
}

export const emptyTransfer = (date: string): TransferDraft => ({ fromLocation: '', toLocation: '', date, refNumber: '', notes: '', lines: [] });

const count = (value: number) => formatPersianNumber(value, 0);

/** The window with one more item, its quantity still to be typed; an item already listed is not listed twice */
export const withGoods = (draft: TransferDraft, goods: TransferGoods): TransferDraft => (
  draft.lines.some(line => line.goods.id === goods.id) ? draft : { ...draft, lines: [...draft.lines, { goods, quantity: '', enteredUnit: '' }] }
);

export const withLine = (draft: TransferDraft, itemId: number, part: Partial<TransferLineDraft>): TransferDraft => (
  { ...draft, lines: draft.lines.map(line => (line.goods.id === itemId ? { ...line, ...part } : line)) }
);

export const withoutLine = (draft: TransferDraft, itemId: number): TransferDraft => ({ ...draft, lines: draft.lines.filter(line => line.goods.id !== itemId) });

/**
 * The window with all the goods its source holds, each with what may leave it; a listed item keeps what was typed for it.
 * `note` says what was left out: goods held by proformas, and those past what one transfer takes.
 */
export function withAllGoods(draft: TransferDraft, { data, total }: WarehouseGoodsAnswer): { draft: TransferDraft; note: string } {
  const listed = new Set(draft.lines.map(line => line.goods.id));
  const movable = data.filter(goods => goods.movable > 0);
  const fresh = movable.filter(goods => !listed.has(goods.id));
  const added = fresh.slice(0, Math.max(0, TRANSFER_MAX_LINES - draft.lines.length));
  const lines = added.map(({ stock, reserved: _reserved, movable: quantity, ...goods }) => ({
    goods: { ...goods, stocks: { [draft.fromLocation]: stock } }, quantity: String(quantity), enteredUnit: '',
  }));
  const reserved = data.filter(goods => goods.reserved > 0).length;
  const past = total - data.length + fresh.length - added.length;
  const notes = [
    total === 0 ? 'این انبار کالایی ندارد.' : '',
    reserved > 0 ? `${count(reserved)} کالا در این انبار برای پیش‌فاکتور رزرو است؛ مقدار رزرو در انبار می‌ماند.` : '',
    past > 0 ? `هر حواله حداکثر ${count(TRANSFER_MAX_LINES)} کالا دارد؛ ${count(past)} کالای دیگر می‌ماند. پس از ثبت این حواله، حوالهٔ دیگری برای آن‌ها ثبت کنید.` : '',
  ];
  return { draft: { ...draft, lines: [...draft.lines, ...lines] }, note: notes.filter(Boolean).join(' ') };
}

export const stockAt = (goods: TransferGoods, warehouse: string): number => Number(goods.stocks?.[warehouse] ?? 0);

const typedQuantity = (line: TransferLineDraft): number => fin(line.quantity || 0).toNumber();

/** Whether the source has less of the line's goods than it asks for */
export function isShort(line: TransferLineDraft, warehouse: string): boolean {
  const held = stockAt(line.goods, warehouse);
  return fin(mainQuantityOf(line.goods, typedQuantity(line), line.enteredUnit, held)).greaterThan(held);
}

/** What the user still has to put right before the record; null when nothing */
export function transferBlock(draft: TransferDraft): string | null {
  if (!draft.fromLocation || !draft.toLocation) return 'انتخاب انبار مبدا و انبار مقصد الزامی است.';
  if (draft.fromLocation === draft.toLocation) return 'انبار مبدا و انبار مقصد نمی‌توانند یکسان باشند.';
  if (draft.lines.length === 0) return 'دست‌کم یک کالا به حواله بیفزایید.';
  if (draft.lines.length > TRANSFER_MAX_LINES) return `هر حواله حداکثر ${count(TRANSFER_MAX_LINES)} کالا دارد؛ بقیه را در حوالهٔ دیگری ثبت کنید.`;
  const uncounted = draft.lines.find(line => !(typedQuantity(line) > 0));
  if (uncounted) return `مقدار «${uncounted.goods.name}» را بنویسید یا ردیف آن را بردارید.`;
  const short = draft.lines.filter(line => isShort(line, draft.fromLocation));
  if (short.length > 0) return `موجودی انبار مبدا کافی نیست: ${short.map(({ goods }) => `«${goods.name}» ${formatPersianNumber(stockAt(goods, draft.fromLocation), 4)} ${goods.unit}`).join('، ')}.`;
  return null;
}

/** The body of the request; `refNumber` is what `refNumberToSend` made of the typed number */
export const transferBody = (draft: TransferDraft, refNumber: string): TransferInput => ({
  fromLocation: draft.fromLocation, toLocation: draft.toLocation, date: draft.date, refNumber, notes: draft.notes,
  lines: draft.lines.map(line => ({ itemId: line.goods.id, quantity: line.quantity, ...enteredUnitFields(line.goods, line.enteredUnit) })),
});
