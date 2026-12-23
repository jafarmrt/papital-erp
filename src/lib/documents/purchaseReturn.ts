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
  /** what one unit was bought for, after its discount and the corrections of the price */
  unitPrice: number;
  /** the warehouses that hold some of it now; the one it came into first */
  places: Array<{ code: string; name: string; quantity: number }>;
}

export interface PurchaseReturnRecord { id: number; refNumber: string; date: string; amount: number }

export interface PurchaseReturnSheet {
  documentId: number;
  refNumber: string;
  date: string;
  partyName: string;
  currency: string;
  exchangeRate: number;
  /** what the receipt still owes; the part of a return above it is owed by the supplier */
  payable: number;
  goods: PurchaseReturnGoods[];
  returns: PurchaseReturnRecord[];
}
