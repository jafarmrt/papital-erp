import { netLineUnitPrice } from './stockUnitPrice';

/**
 * v12 (rule 4.4): a purchase line priced zero is donated goods only when the user says so. The purchase forms ask on the line
 * itself and send `donated`; the server refuses the same line without it (`src/services/documents/incomingLineCost.ts`).
 */
export interface DonatedFormLine {
  itemName?: string | null;
  unitPrice?: number | string | null;
  /** only a stored line has one: a discount of the whole price leaves no price */
  discount?: number | null;
  quantity?: number | string | null;
  donated?: boolean;
}

export const isFreeLine = (line: Pick<DonatedFormLine, 'unitPrice' | 'discount' | 'quantity'>): boolean => (line.discount
  ? !netLineUnitPrice(line.unitPrice || 0, line.quantity || 0, line.discount).isPositive()
  : !(Number(line.unitPrice || 0) > 0));

/** The part of the request body that says a line is donated; a tick left on a line that has a price now is not sent */
export const donatedField = (line: DonatedFormLine): { donated?: true } => (line.donated && isFreeLine(line) ? { donated: true } : {});

/** What stops the form: the first line without a price that is not said to be donated */
export function unsaidFreeLineError(lines: readonly DonatedFormLine[]): string | null {
  const line = lines.find(l => isFreeLine(l) && !l.donated);
  return line ? `بهای «${line.itemName || 'کالا'}» صفر است. قیمت خرید آن را وارد کنید، یا اگر رایگان است «کالای اهدایی» را بزنید.` : null;
}

export interface UnsaidFreeLine {
  orderId: number;
  itemId: number;
  itemName: string;
}

interface OrderToDeliver {
  id: number;
  items?: ReadonlyArray<DonatedFormLine & { itemId: number; itemCode?: string | null }>;
}

/** The lines the deliverer still has to confirm: orders issued before the split form asked. One line per order and item. */
export function unsaidFreeLinesOf(orders: readonly OrderToDeliver[]): UnsaidFreeLine[] {
  const lines = orders.flatMap(order => (order.items ?? [])
    .filter(line => isFreeLine(line) && !line.donated)
    .map(line => ({ orderId: order.id, itemId: line.itemId, itemName: line.itemName || line.itemCode || '' })));
  return lines.filter((line, i) => lines.findIndex(l => l.orderId === line.orderId && l.itemId === line.itemId) === i);
}

/** The request of a delivery: its body names the items confirmed as donated, and is left out when there are none */
export const deliverRequest = (donatedItemIds: readonly number[]): RequestInit => ({
  method: 'POST',
  ...(donatedItemIds.length > 0 ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ donatedItemIds }) } : {}),
});
