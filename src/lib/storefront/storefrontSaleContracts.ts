import type { SaleStatus, SaleValues } from './storefrontSaleRules.js';

/**
 * v12 phase 11a: «حراج‌ها» of the «فروشگاه سایت» section, one contract for the server and the screen (`AGENTS.md` §6.5).
 * Days are Tehran calendar days `YYYY-MM-DD`.
 */
export type SaleInput = SaleValues;

export interface SaleRow extends SaleValues {
  id: number;
  /**
   * the chosen items with their code and name, in the order chosen; `onSite` is false while one is not offered, and
   * `removed` is true for an item removed from the ERP since (it may stay on the sale; the colleague may take it off)
   */
  items: Array<{ itemId: number; code: string; name: string; onSite: boolean; removed: boolean }>;
  /** where the sale stands today (Tehran) */
  status: SaleStatus;
  /** the items on the site now that its scope covers, whatever its days and switch */
  itemsOnSite: number;
  version: number;
}

export interface SalesView {
  sales: SaleRow[];
  /** the buyer groups a sale may reach too */
  groups: Array<{ id: number; title: string }>;
  /** the categories and collections of live finished products, the names a sale may take */
  categories: string[];
  collections: string[];
}
