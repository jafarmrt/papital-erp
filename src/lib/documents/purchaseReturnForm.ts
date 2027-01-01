import { fin } from '../financialDecimal.js';
import { formatPersianNumber } from '../../utils/persianNumber.js';
import { PURCHASE_RETURN_TYPE, type PurchaseReturnGoods, type PurchaseReturnSheet } from './purchaseReturn.js';

/** v12: the form of «برگشت به تأمین‌کننده»: how much of each goods of the receipt goes back, and from which warehouse */
export interface ReturnLineDraft { itemId: number; quantity: string; location: string }
export interface PurchaseReturnDraft { lines: ReturnLineDraft[]; date: string; notes: string }

export const draftOfReturn = (sheet: PurchaseReturnSheet, today: string): PurchaseReturnDraft => ({
  lines: sheet.goods.map(goods => ({ itemId: goods.itemId, quantity: '', location: goods.places[0]?.code ?? '' })),
  date: today < sheet.date ? sheet.date : today, notes: '',
});

/** What of the goods has not gone back yet */
export const leftToReturn = (goods: PurchaseReturnGoods) => fin(goods.received).subtract(goods.returned);
const heldAt = (goods: PurchaseReturnGoods, location: string) => fin(goods.places.find(p => p.code === location)?.quantity ?? 0);

/** What of the goods can go back out of the chosen warehouse */
export function returnableNow(goods: PurchaseReturnGoods, location: string): number {
  const [left, held] = [leftToReturn(goods), heldAt(goods, location)];
  return (held.lessThan(left) ? held : left).toNumber();
}

const text = (value: number) => formatPersianNumber(value, 4);

/** Why the quantity of a line cannot go back; null when it can */
export function returnLineBlock(goods: PurchaseReturnGoods, line: ReturnLineDraft): string | null {
  const wanted = fin(line.quantity || 0);
  if (!wanted.isPositive()) return null;
  if (wanted.greaterThan(leftToReturn(goods))) {
    return `از این خرید فقط ${text(leftToReturn(goods).toNumber())} ${goods.unit} مانده که برنگشته است.`;
  }
  return wanted.greaterThan(heldAt(goods, line.location)) ? `در این انبار فقط ${text(heldAt(goods, line.location).toNumber())} ${goods.unit} موجود است.` : null;
}

/** Whether anything of the receipt can still go back: it has a supplier, and some goods are not returned yet and in a warehouse */
export const anythingToReturn = (sheet: PurchaseReturnSheet): boolean => sheet.hasSupplier && sheet.goods.some(goods => leftToReturn(goods).isPositive() && goods.places.length > 0);

const chosen = (draft: PurchaseReturnDraft) => draft.lines.filter(line => fin(line.quantity || 0).isPositive());

/** What the goods were bought for, in the currency of the receipt */
export function returnAmount(sheet: PurchaseReturnSheet, draft: PurchaseReturnDraft): number {
  return chosen(draft).reduce((sum, line) => sum.add(fin(line.quantity).multiply(sheet.goods.find(g => g.itemId === line.itemId)?.unitPrice ?? 0)), fin(0)).round(4).toNumber();
}

/** Of `amount`, what the receipt no longer owes, so the supplier owes it; 0 when nothing is */
export function owedBySupplier(sheet: PurchaseReturnSheet, amount: number): number {
  const payable = fin(sheet.payable ?? 0);
  const over = fin(amount).subtract(payable.isPositive() ? payable : 0);
  return over.greaterThan('0.01') ? over.round(4).toNumber() : 0;
}

/** Everything that can still go back, each goods out of the warehouse chosen for it */
export const everythingBack = (sheet: PurchaseReturnSheet, draft: PurchaseReturnDraft): PurchaseReturnDraft => ({
  ...draft, lines: draft.lines.map(line => {
    const goods = sheet.goods.find(g => g.itemId === line.itemId);
    const quantity = goods ? returnableNow(goods, line.location) : 0;
    return { ...line, quantity: quantity > 0 ? String(quantity) : '' };
  }),
});

/** What does not go back although everything was asked for: held in another warehouse, or gone; one sentence for each goods */
export function whatStays(sheet: PurchaseReturnSheet, draft: PurchaseReturnDraft): string[] {
  return sheet.goods.flatMap(goods => {
    const line = draft.lines.find(l => l.itemId === goods.itemId);
    const stays = leftToReturn(goods).subtract(line?.quantity || 0);
    if (!stays.isPositive()) return [];
    const elsewhere = goods.places.reduce((sum, place) => (place.code === line?.location ? sum : sum.add(place.quantity)), fin(0));
    const amount = `از «${goods.itemName}» ${text(stays.toNumber())} ${goods.unit} در این برگشت نیست`;
    return [elsewhere.isPositive()
      ? `${amount}، چون در انبار انتخاب‌شده نیست. اگر در انبار دیگری است، برای آن انبار یک برگشت دیگر ثبت کنید.`
      : `${amount}، چون دیگر در انبار موجود نیست.`];
  });
}

/** What the user still has to put right before the record; null when nothing */
export function returnBlock(sheet: PurchaseReturnSheet, draft: PurchaseReturnDraft): string | null {
  if (chosen(draft).length === 0) return 'مقدار برگشتی هیچ کالایی را ننوشته‌اید.';
  if (draft.lines.some(line => returnLineBlock(sheet.goods.find(g => g.itemId === line.itemId)!, line))) return 'مقدار برگشتی یک کالا بیشتر از اندازه است.';
  if (!draft.date) return 'تاریخ برگشت را انتخاب کنید.';
  return draft.date < sheet.date ? 'تاریخ برگشت نمی‌تواند پیش از تاریخ خرید باشد.' : null;
}

/** The body of `POST /documents`: price, currency and rate are those of the receipt, so none is sent */
export const returnBody = (sheet: PurchaseReturnSheet, draft: PurchaseReturnDraft) => ({
  docType: PURCHASE_RETURN_TYPE, status: 'final', refNumber: 'auto', date: draft.date, returnOfDocumentId: sheet.documentId, notes: draft.notes.trim(),
  items: chosen(draft).map(line => ({ itemId: line.itemId, quantity: fin(line.quantity).toString(), location: line.location })),
});
