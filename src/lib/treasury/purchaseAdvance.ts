/**
 * v12 request 18: a supplier payment of the history import that was made before its goods came in. It stays on account with
 * the supplier's invoice numbers it named, and the purchase receipt imported with one of them is settled from it. One
 * contract for the server and the treasury page («پیش‌پرداخت‌های منتظر رسید», `GET /accounting/treasury/purchase-advances`).
 */
export interface PurchaseAdvance {
  treasuryId: number;
  transactionNumber: string;
  /** ISO day of the payment */
  date: string;
  supplierName: string;
  /** the supplier's invoice numbers the payment named, in their key form */
  refs: string[];
  /** those of them no live purchase receipt of the supplier has; empty when the goods came and this money was left over */
  missingRefs: string[];
  currency: string;
  amount: number;
  /** what no document has taken */
  left: number;
}
