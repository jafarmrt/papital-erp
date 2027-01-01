/**
 * v12: goods of a receipt or purchase that go back to the supplier. The contract of `GET /documents/:id/purchase-return`,
 * shared with the window of the document page; the return itself is a document (`purchase_return`) of `POST /documents`.
 * Prices and `payable` are in the currency of the receipt.
 */
export { PURCHASE_RETURN_TYPE } from '../transactions/correctedRowTypes';

export interface PurchaseReturnGoods {
  itemId: number;
  itemCode: string;
  itemName: string;
  unit: string;
  /** what came in at a price; donated goods do not go back to the supplier */
  received: number;
  /** by the returns so far */
  returned: number;
  /** what one unit was bought for, after its discount and the corrections of the price; null when `amountsHidden` */
  unitPrice: number | null;
  /** the warehouses that hold some of it now; the one it came into first */
  places: Array<{ code: string; name: string; quantity: number }>;
}

/** Goods the receipt has no price for: said to be free (`donated`), or the price was not written */
export interface UnpricedGoods { itemId: number; itemName: string; donated: boolean }

/** Why these goods do not go back to the supplier, and what to do instead; for the window and the server */
export const unpricedGoodsText = ({ itemName, donated }: Pick<UnpricedGoods, 'itemName' | 'donated'>): string => (donated
  ? `«${itemName}» اهدایی است و قیمت ندارد، پس برگشت آن بدهی را کم نمی‌کند. خروج آن را با حواله ثبت کنید.`
  : `«${itemName}» در این خرید قیمت ندارد، پس معلوم نیست برگشت آن چقدر از بدهی کم می‌کند. اول قیمت آن را با «اصلاح بهای خرید» بنویسید.`);

export const NO_SUPPLIER_TEXT = 'این خرید تأمین‌کننده ندارد، پس برگشت آن بدهی کسی را کم نمی‌کند. خروج کالا را با حواله ثبت کنید.';

export interface PurchaseReturnRecord { id: number; refNumber: string; date: string; amount: number | null }

export interface PurchaseReturnSheet {
  documentId: number;
  refNumber: string;
  date: string;
  partyName: string;
  currency: string;
  exchangeRate: number | null;
  /** false on an old receipt that names no supplier: nobody's debt goes down, so nothing goes back by this way */
  hasSupplier: boolean;
  /** what the receipt still owes; the part of a return above it is owed by the supplier */
  payable: number | null;
  goods: PurchaseReturnGoods[];
  unpriced: UnpricedGoods[];
  returns: PurchaseReturnRecord[];
  /** the reader does not see what the goods cost (`READ_PERMISSIONS.documentCosts`), so no amount came */
  amountsHidden?: boolean;
}

/** the sheet without what the goods cost: what can go back, and from where, stays */
export const sheetWithoutAmounts = (sheet: PurchaseReturnSheet): PurchaseReturnSheet => ({
  ...sheet, exchangeRate: null, payable: null, amountsHidden: true,
  goods: sheet.goods.map(goods => ({ ...goods, unitPrice: null })),
  returns: sheet.returns.map(record => ({ ...record, amount: null })),
});
