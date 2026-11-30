import { ORDER_LINE_QUANTITY_MAX, RETAIL_LINE_QUANTITY_MAX } from '@erp/storefront/storefrontOrderRules';

/**
 * v12 phase 7 (site review 2.10), shared in v12 phase 10 (launch pack): the most of one product a buyer may order: the
 * retail cap (a group's buyer has only the line's own cap) and the count on the site when the shop shows counts. The
 * cart stops «یکی بیشتر» there and the product page offers no more than what is still free of it. The ERP checks both
 * again when the order is placed.
 */
export function lineLimit(group: string, onSite: number | null): { limit: number; byStock: boolean } {
  const cap = group ? ORDER_LINE_QUANTITY_MAX : RETAIL_LINE_QUANTITY_MAX;
  return onSite !== null && onSite < cap ? { limit: Math.max(0, onSite), byStock: true } : { limit: cap, byStock: false };
}

/** The most choices the product page's count offers at once; the cart takes a group's buyer further, one at a time */
export const ADD_CHOICES_MAX = 20;

/** The counts the product page offers: from one to what is still free of the limit beside what the cart holds */
export function addChoices(limit: number, inCart: number): number[] {
  const room = Math.max(0, Math.min(limit - inCart, ADD_CHOICES_MAX));
  return Array.from({ length: room }, (_, i) => i + 1);
}
