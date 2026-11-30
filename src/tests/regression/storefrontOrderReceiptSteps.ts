import type request from 'supertest';
import { and, eq, like } from 'drizzle-orm';
import { orm } from '../../db/drizzle.js';
import { notifications, storefrontOrders, storefrontPaymentReceipts } from '../../db/schema.js';
import { money } from '../../lib/money.js';

type Body = Record<string, unknown>;
type Client = { get: (url: string, orderKey?: string) => request.Test; post: (url: string, body: Body, orderKey?: string) => request.Test };

export interface SplitReceiptContext {
  site: Client;
  erp: { get: (url: string) => request.Test; post: (url: string, body?: Body) => request.Test };
  orderNumber: string;
  orderKey: string;
  /** the order's ERP id */
  orderId: number;
  /** the order's items and shipping, in whole rial; together they are its payable amount */
  price: string;
  shipping: string;
  tag: string;
  wrong: string[];
}

/** a 1x1 PNG: a receipt photo must be an image whose bytes prove it */
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

/**
 * v12 phase 10 (launch pack part 6, site review 2.1), step 7 of `reg_storefront_orders_v11_8_2a`: a bank caps what one
 * card sends in a day, so the buyer pays in parts. A card receipt for the items leaves the shipping to pay, the card still
 * shown; a PAYA or SATNA one (no card digits) covers the rest, and then no more is taken. The screen confirms only every
 * waiting receipt together, by their sum; rejecting one while another waits keeps the order waiting for review, and
 * rejecting the last gives the buyer a fresh window; an order takes six receipts in all, and three at most wait even
 * when four are sent at once. Before, a second receipt while one waited was refused (409), so a
 * dear order could not be paid card to card in one day.
 */
export async function splitReceiptSteps(ctx: SplitReceiptContext): Promise<void> {
  const { site, erp, orderNumber, orderKey, orderId, price, shipping, tag, wrong } = ctx;
  const payable = (BigInt(price) + BigInt(shipping)).toString();
  const nowIso = new Date().toISOString();
  const send = (body: Body) => site.post(`/api/storefront/v1/orders/${orderNumber}/receipts`, { paidAt: nowIso, ...body }, orderKey);

  const notImage = await send({ reference: `R${tag}0`, cardLast4: '1234', amount: price, image: 'data:image/png;base64,PHNjcmlwdD4=' });
  if (notImage.status !== 422 || notImage.body.details?.field !== 'image') wrong.push(`a receipt photo that is not an image: ${notImage.status} ${JSON.stringify(notImage.body.details)}`);

  // a card receipt for the items: the order waits for review, and the card stays for the shipping that is left
  const first = await send({ reference: `R${tag}1`, cardLast4: '1234', amount: price, image: PNG });
  const part = first.body.data;
  if (first.status !== 201 || part?.status !== 'payment_submitted' || !part?.payment?.cardNumber || part?.canSendReceipt !== true
    || part?.pendingAmount !== price || part?.remainingAmount !== shipping || part?.remainingToman !== shipping.slice(0, -1) || part?.payBefore !== null) {
    wrong.push(`a receipt for part of the amount: ${first.status} ${JSON.stringify({ ...part, lines: undefined })}`);
  }
  const twin = await send({ reference: `R${tag}1`, cardLast4: '1234', amount: shipping });
  if (twin.status !== 422 || twin.body.details?.field !== 'reference') wrong.push(`a second receipt with a waiting one's reference: ${twin.status} ${JSON.stringify(twin.body)}`);
  const noCard = await send({ reference: `R${tag}8`, transferKind: 'card', amount: shipping });
  if (noCard.status !== 422 || noCard.body.details?.field !== 'cardLast4') wrong.push(`a card receipt with no card digits: ${noCard.status} ${JSON.stringify(noCard.body)}`);
  const badKind = await send({ reference: `R${tag}8`, transferKind: 'cash', amount: shipping });
  if (badKind.status !== 400 && badKind.status !== 422) wrong.push(`an unknown transfer kind: ${badKind.status}`);

  // the rest by PAYA or SATNA: the card digits are not kept, the sum now covers the order and no more is taken
  const second = await send({ reference: `S${tag}2`, transferKind: 'sheba', cardLast4: '5678', amount: shipping });
  const whole = second.body.data;
  const sheba = whole?.receipts?.[1];
  if (second.status !== 201 || whole?.payment !== null || whole?.canSendReceipt !== false || whole?.remainingAmount !== '0' || whole?.pendingAmount !== payable
    || sheba?.transferKind !== 'sheba' || sheba?.cardLast4 !== '' || whole?.receipts?.[0]?.transferKind !== 'card') {
    wrong.push(`the rest by the Sheba number: ${second.status} ${JSON.stringify(whole?.receipts ?? second.body)}`);
  }
  // the security review's contract: exactly these receipt fields reach the buyer (no ERP id, reviewer or treasury row)
  const receiptKeys = Object.keys(sheba ?? {}).sort().join(',');
  if (receiptKeys !== 'amount,cardLast4,createdAt,paidAt,reference,rejectReason,status,statusTitle,transferKind,transferKindTitle') wrong.push(`buyer receipt fields: ${receiptKeys}`);
  const again = await send({ reference: `R${tag}9`, cardLast4: '1234', amount: '10' });
  if (again.status !== 409 || again.body.code !== 'STOREFRONT_RECEIPTS_COVER_ORDER') wrong.push(`a receipt once the sum covers the order: ${again.status} ${again.body.code}`);

  let detail = (await erp.get(`/api/storefront/orders/${orderId}`)).body.data;
  const [cardReceipt, shebaReceipt] = detail?.receipts ?? [];
  const photo = await erp.get(`/api/storefront/orders/${orderId}/receipts/${cardReceipt?.id}/image`);
  if (!cardReceipt?.hasImage || photo.status !== 200 || photo.headers['content-type'] !== 'image/png') wrong.push(`the receipt photo: ${cardReceipt?.hasImage} ${photo.status} ${photo.headers['content-type']}`);
  const elsewhere = await erp.get(`/api/storefront/orders/${orderId + 100000}/receipts/${cardReceipt?.id}/image`);
  if (elsewhere.status !== 404) wrong.push(`a receipt photo under another order: ${elsewhere.status}`);
  // the colleagues who handle orders learn of the order and of its receipt
  const notices = await orm.select({ title: notifications.title }).from(notifications).where(eq(notifications.link, `/site-orders?id=${orderId}`));
  if (!notices.some(n => n.title.includes('سفارش تازه')) || !notices.some(n => n.title.includes('رسید'))) wrong.push(`order notices: ${JSON.stringify(notices.map(n => n.title))}`);
  if (!detail?.actions?.confirm || detail?.pendingAmount !== payable || shebaReceipt?.transferKindTitle !== 'پایا یا ساتنا (شبا)') {
    wrong.push(`the screen with the sum covered: ${JSON.stringify({ actions: detail?.actions, pending: detail?.pendingAmount, kind: shebaReceipt?.transferKindTitle })}`);
  }
  // the screen confirms every waiting receipt, or none
  for (const ids of [[cardReceipt?.id], [cardReceipt?.id, cardReceipt?.id]]) {
    const partial = await erp.post(`/api/storefront/orders/${orderId}/confirm`, { receiptIds: ids, version: detail?.version });
    if (partial.status !== 409 || partial.body.code !== 'STOREFRONT_RECEIPTS_CHANGED') wrong.push(`confirming receipts ${JSON.stringify(ids)}: ${partial.status} ${partial.body.code}`);
  }

  const noReason = await erp.post(`/api/storefront/orders/${orderId}/reject-receipt`, { receiptId: cardReceipt?.id, reason: ' ', version: detail?.version });
  if (noReason.status !== 422) wrong.push(`a reject without a reason: ${noReason.status}`);
  // one rejected while the other waits: the order keeps waiting for review and the buyer may send one in its place
  const rejected = await erp.post(`/api/storefront/orders/${orderId}/reject-receipt`, { receiptId: cardReceipt?.id, reason: 'مبلغ کم است', version: detail?.version });
  if (rejected.status !== 200 || rejected.body.data.status !== 'payment_submitted' || rejected.body.data.actions?.confirm !== false || rejected.body.data.actions?.reject !== true) {
    wrong.push(`rejecting one of two: ${rejected.status} ${JSON.stringify(rejected.body.data?.actions ?? rejected.body)}`);
  }
  const buyerAfterReject = (await site.get(`/api/storefront/v1/orders/${orderNumber}`, orderKey)).body.data;
  if (buyerAfterReject?.receipts?.[0]?.rejectReason !== 'مبلغ کم است' || !buyerAfterReject?.canSendReceipt || buyerAfterReject?.remainingAmount !== price || !buyerAfterReject?.payment) {
    wrong.push(`the buyer after one of two is rejected: ${JSON.stringify({ r: buyerAfterReject?.receipts, left: buyerAfterReject?.remainingAmount })}`);
  }
  detail = rejected.body.data;
  // a reviewed receipt named beside the waiting one is refused too
  const reviewed = await erp.post(`/api/storefront/orders/${orderId}/confirm`, { receiptIds: [shebaReceipt?.id, cardReceipt?.id], version: detail?.version });
  if (reviewed.status !== 409 || reviewed.body.code !== 'STOREFRONT_RECEIPTS_CHANGED') wrong.push(`confirming a rejected receipt with the waiting one: ${reviewed.status} ${reviewed.body.code}`);
  const short = await erp.post(`/api/storefront/orders/${orderId}/confirm`, { receiptIds: [shebaReceipt?.id], version: detail?.version });
  if (short.status !== 422 || short.body.code !== 'STOREFRONT_RECEIPT_AMOUNT_MISMATCH') wrong.push(`confirming less than the amount: ${short.status} ${short.body.code}`);
  // the last waiting one rejected: the buyer gets a fresh window to pay
  const last = await erp.post(`/api/storefront/orders/${orderId}/reject-receipt`, { receiptId: shebaReceipt?.id, reason: 'واریز دیده نشد', version: detail?.version });
  if (last.status !== 200 || last.body.data.status !== 'awaiting_payment' || !last.body.data.payBefore) wrong.push(`rejecting the last waiting one: ${last.status} ${JSON.stringify(last.body.data?.status ?? last.body)}`);

  // all the receipts an order takes, rejected ones too, stop at six (four rejected ones written straight to the table
  // beside the two above, then taken away again)
  const filler = [1, 2, 3, 4].map(n => ({
    orderId, reference: `F${tag}${n}`, paidAt: nowIso, cardLast4: '1234', amount: money(10), status: 'rejected', rejectReason: 'آزمون', reviewedBy: 'test', reviewedAt: nowIso,
  }));
  await orm.insert(storefrontPaymentReceipts).values(filler);
  try {
    const capped = await send({ reference: `R${tag}7`, cardLast4: '1234', amount: price });
    if (capped.status !== 409 || capped.body.code !== 'STOREFRONT_RECEIPTS_LIMIT') wrong.push(`a seventh receipt: ${capped.status} ${capped.body.code}`);
  } finally {
    await orm.delete(storefrontPaymentReceipts).where(and(eq(storefrontPaymentReceipts.orderId, orderId), like(storefrontPaymentReceipts.reference, `F${tag}%`)));
  }

  // four sent at once, each leaving some amount to pay: the order's lock takes them one by one, so exactly three wait and
  // the fourth is refused (without the lock all four would read no waiting receipt and go in); then taken away again
  try {
    const raced = await Promise.all([1, 2, 3, 4].map(n => send({ reference: `Q${tag}${n}`, cardLast4: '1234', amount: '10' })));
    const taken = raced.filter(r => r.status === 201).length;
    const refused = raced.filter(r => r.status === 409 && r.body.code === 'STOREFRONT_RECEIPTS_LIMIT').length;
    if (taken !== 3 || refused !== 1) wrong.push(`four receipts at once: ${raced.map(r => `${r.status} ${r.body.code ?? ''}`).join(' / ')}`);
  } finally {
    await orm.delete(storefrontPaymentReceipts).where(and(eq(storefrontPaymentReceipts.orderId, orderId), like(storefrontPaymentReceipts.reference, `Q${tag}%`)));
    await orm.update(storefrontOrders).set({ status: 'awaiting_payment' }).where(eq(storefrontOrders.id, orderId));
  }
}
