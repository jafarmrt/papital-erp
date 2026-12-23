import { fin } from '../financialDecimal';
import { formatPersianNumber } from '../../utils/persianNumber';

/**
 * A purchase order far above the approved estimate (owner's decision, 2026-12-22: more than 20 percent). The requisition was
 * approved with an estimate, so a unit price above the limit is looked at again by another user before the goods enter stock.
 * One rule for the server, the split form and the order list.
 */
export const ORDER_PRICE_LIMIT_PERCENT = 20;

export const ORDER_PRICE_APPROVE_PERMISSION = 'procurement.approve';

/** One item of an order whose price was above the limit: who set that price, and the price another user approved */
export interface OrderPriceApprovalItem {
  itemId: number;
  /**
   * The users who set the waiting price: who took it above the approved one, and everyone who changed it since while it waited.
   * None of them approves it (empty: not known, an order older than this rule).
   */
  setByIds: number[];
  /** The approved unit price in rial; the item is covered up to it (null: not approved yet) */
  approvedPrice: string | null;
  approvedById: number | null;
  approvedByName: string;
  approvedAt: string | null;
}

/** Stored on the order (`documents.order_price_approval`) */
export interface OrderPriceApproval {
  items: OrderPriceApprovalItem[];
  /** v12: every user who gave the order a price, a discount or a rate, or changed one, also within the limit */
  pricedByIds?: number[];
  /** The name on an order that had its prices before `pricedByIds` was kept */
  pricedByName?: string;
}

export interface OrderPriceOverrun {
  itemId: number;
  itemName: string;
  /** The highest approved estimate of the item in the requisition (rial) */
  estimate: number;
  unitPrice: number;
  /** The unit price with every decimal, for comparing it with an approved or an earlier one */
  exactPrice: string;
  /** How far the price is above the estimate, in percent with one decimal, never shown as the limit itself */
  percent: number;
}

type Amount = Parameters<typeof fin>[0];
interface EstimateRow { itemId?: number | null; itemName?: string; unitPriceEstimate?: number | null }
interface PricedLine { itemId?: number | null; unitPrice?: Amount }

/** The approved estimate of each item: the highest of its rows, since a price within an approved row is no surprise */
export function approvedEstimates(rows: readonly EstimateRow[]): Map<number, { estimate: ReturnType<typeof fin>; itemName: string }> {
  const estimates = new Map<number, { estimate: ReturnType<typeof fin>; itemName: string }>();
  for (const row of rows) {
    const itemId = Number(row.itemId);
    const estimate = fin(row.unitPriceEstimate ?? 0);
    if (!itemId || !estimate.isPositive()) continue;
    const known = estimates.get(itemId);
    if (!known || estimate.greaterThan(known.estimate)) estimates.set(itemId, { estimate, itemName: row.itemName ?? '' });
  }
  return estimates;
}

/** The items priced above the limit. An item without an estimate has nothing to be compared with and is not in the list. */
export function orderPriceOverruns(rows: readonly EstimateRow[], lines: readonly PricedLine[]): OrderPriceOverrun[] {
  const estimates = approvedEstimates(rows);
  const prices = new Map<number, ReturnType<typeof fin>>();
  for (const line of lines) {
    const itemId = Number(line.itemId);
    if (!estimates.has(itemId)) continue;
    const price = fin(line.unitPrice ?? 0);
    const known = prices.get(itemId);
    if (!known || price.greaterThan(known)) prices.set(itemId, price);
  }
  const overruns: OrderPriceOverrun[] = [];
  for (const [itemId, price] of prices) {
    const known = estimates.get(itemId);
    if (!known) continue;
    const limit = known.estimate.multiply(100 + ORDER_PRICE_LIMIT_PERCENT).divide(100);
    if (!price.greaterThan(limit)) continue;
    const percent = price.subtract(known.estimate).multiply(100).divide(known.estimate).toNumber();
    overruns.push({
      itemId,
      itemName: known.itemName || String(itemId),
      estimate: known.estimate.toNumber(),
      unitPrice: price.toNumber(),
      exactPrice: price.toString(),
      percent: Math.max(Math.round(percent * 10) / 10, ORDER_PRICE_LIMIT_PERCENT + 0.1),
    });
  }
  return overruns;
}

export function priceApprovalItem(approval: OrderPriceApproval | null | undefined, itemId: number): OrderPriceApprovalItem | undefined {
  return approval?.items.find(item => item.itemId === itemId);
}

/** The overruns nobody has approved yet; a price at or below an approved one stays approved */
export function pendingOrderPrices(overruns: readonly OrderPriceOverrun[], approval: OrderPriceApproval | null | undefined): OrderPriceOverrun[] {
  return overruns.filter(overrun => {
    const approved = priceApprovalItem(approval, overrun.itemId)?.approvedPrice;
    return !approved || fin(overrun.exactPrice).greaterThan(approved);
  });
}

/** The waiting prices this user may approve: those they had no part in */
export function pricesOthersSet(pending: readonly OrderPriceOverrun[], approval: OrderPriceApproval | null | undefined, userId: number | null | undefined): OrderPriceOverrun[] {
  return pending.filter(overrun => !(priceApprovalItem(approval, overrun.itemId)?.setByIds ?? []).some(id => id === userId));
}

/** «ورق نقره»: ۳۵ درصد بالاتر از برآورد؛ … */
export function describeOrderPrices(overruns: readonly OrderPriceOverrun[]): string {
  return overruns.map(o => `«${o.itemName}»: ${formatPersianNumber(o.percent)} درصد بالاتر از برآورد`).join('؛ ');
}
