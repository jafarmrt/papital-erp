import { and, asc, eq, like, sql } from 'drizzle-orm';
import { TestCaseResult } from '../types.js';
import { orm } from '../../db/drizzle.js';
import {
  documentItems, documents, notifications, storefrontDiscountCodes, storefrontDiscountRedemptions, storefrontOrderRefunds, storefrontOrders, storefrontPaymentReceipts, treasuryTransactions,
} from '../../db/schema.js';
import { fin } from '../../lib/financialDecimal.js';
import { money } from '../../lib/money.js';
import type { SiteShop } from '../fixtures/siteShop.js';
import type { Harness, ShouldRun } from '../security/workflowTestHarness.js';
import { fixture } from './documentEntryTests.js';
import { runReservationCases } from './stockReservationTests.js';

/**
 * Full review fixes, package 6 piece 5: the follow-up of site orders (docs/rules/treasury.md «Site Orders: Late Payments,
 * Refunds and Unanswered Receipts»), on real Express routes and PostgreSQL. Before, a receipt sent after the payment time
 * was refused and nothing in the ERP said that its money may have arrived; cancelling an order whose receipt waited
 * rejected the receipt with no question and no trace of money to send back; a waiting receipt held the stock with no
 * reminder and no end; and one bank reference could pay two orders with no warning.
 */
export async function runSiteOrderFollowUpV12Tests(shouldRun: ShouldRun): Promise<TestCaseResult[]> {
  const tags = ['v12', 'package6', 'storefront', 'orders', 'treasury', 'follow-up'];
  return runReservationCases(shouldRun, [
    ['reg_site_order_late_payment_v12',
      'v12: an order whose payment time ran out takes a receipt for the set days; a colleague revives it at its own prices while the items are there, else takes the money and owes it back; a cancelled one and a later one take none',
      [...tags, 'security'], latePaymentCase],
    ['reg_site_order_cancel_money_v12',
      'v12: cancelling an order with a waiting receipt asks whether its money arrived; «yes» puts it in the treasury on the buyer and opens one refund, which is paid back once or closed with a reason, by holders of the treasury key only',
      [...tags, 'security'], cancelMoneyCase],
    ['reg_site_order_unanswered_receipt_v12',
      'v12: a waiting receipt rings once after its days, then the order ends, frees its stock and keeps the receipt as a late payment; a period of zero never ends it, and an open refund rings once when due',
      tags, unansweredCase],
    ['reg_site_order_receipt_warnings_v12',
      'v12: a receipt whose reference is on another order or in the treasury, or paid before the order, carries a warning and is taken only with a written reason',
      [...tags, 'security'], warningsCase],
  ]);
}

type Body = Record<string, unknown>;
interface Placed { id: number; number: string; key: string; documentId: number }
const PRICE = '12500000';
/** the price and the flat shipping of the fixture shop */
const PAYABLE = '13000000';
const DAY = 86_400_000;
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

const brief = (res: { status: number; body?: unknown }) => `${res.status} ${JSON.stringify(res.body ?? null).slice(0, 260)}`;

async function shopFor(h: Harness, digit: string) {
  const { openSiteShop } = await import('../fixtures/siteShop.js');
  const f = await fixture(h);
  const tag = `${h.tag}${digit}`;
  const shop = await openSiteShop(tag, { warehouseCode: f.wh });
  let serial = 0;
  const product = async (stock: number) => {
    serial += 1;
    const slug = `follow-${tag}-${serial}`;
    await shop.publish(await f.item(stock), slug, PRICE);
    return slug;
  };
  const place = async (slug: string, quantity = 1): Promise<Placed> => {
    serial += 1;
    // each order has a phone of its own: the open orders of one phone are counted
    const res = await shop.order(`09${String(10 + serial)}${tag}`, slug, `o${serial}`, quantity);
    if (res.status !== 201) throw new Error(`setup: place an order: ${brief(res)}`);
    const [row] = await orm.select().from(storefrontOrders).where(eq(storefrontOrders.orderNumber, String(res.body.data.order.number)));
    return { id: row.id, number: row.orderNumber, key: String(res.body.data.accessKey), documentId: row.documentId };
  };
  return { f, tag, shop, product, place };
}

const receiptOf = (reference: string, patch: Body = {}): Body => ({ reference, cardLast4: '1234', amount: PAYABLE, paidAt: new Date().toISOString(), ...patch });
const send = (shop: SiteShop, order: Placed, body: Body) => shop.site.post(`/api/storefront/v1/orders/${order.number}/receipts`, body, order.key);
const buyerView = async (shop: SiteShop, order: Placed): Promise<Body> => (await shop.site.get(`/api/storefront/v1/orders/${order.number}`, order.key)).body.data ?? {};
const detailOf = async (shop: SiteShop, order: Placed): Promise<Body & { version: number; actions: Body; receipts: Body[]; refund: Body | null }> =>
  (await shop.erp.get(`/api/storefront/orders/${order.id}`)).body.data;
const act = async (shop: SiteShop, order: Placed, action: string, body: Body = {}) =>
  shop.erp.post(`/api/storefront/orders/${order.id}/${action}`, { ...body, version: (await detailOf(shop, order)).version });
const rowOf = async (order: Placed) => (await orm.select().from(storefrontOrders).where(eq(storefrontOrders.id, order.id)))[0];
const bells = async (order: Placed, title: string) => (await orm.select({ id: notifications.id }).from(notifications)
  .where(and(eq(notifications.link, `/site-orders?id=${order.id}`), like(notifications.title, `%${title}%`)))).length;
const treasuryOf = async (id: unknown) => (await orm.select().from(treasuryTransactions).where(eq(treasuryTransactions.id, Number(id))))[0];
/** what a document sells, to whom and with which shipping: a revived order's new proforma is the voided one's twin */
const paperOf = async (id: number) => {
  const [doc] = await orm.select().from(documents).where(eq(documents.id, id));
  const lines = await orm.select().from(documentItems).where(eq(documentItems.documentId, id)).orderBy(asc(documentItems.id));
  const content = JSON.stringify({
    party: doc.partyId, name: doc.buyerName, phone: doc.buyerPhone, address: doc.buyerAddress, notes: doc.notes, type: doc.type, currency: doc.currency,
    shipping: fin(doc.serviceChargeAmount).toString(), vat: fin(doc.vatAmount).toString(),
    lines: lines.map(l => [l.itemId, l.quantity, fin(l.unitPrice ?? 0).toString(), fin(l.discount ?? 0).toString(), l.location]),
  });
  return { status: doc.status, isDeleted: doc.isDeleted, content };
};
const LATE_BELL = 'پرداخت دیرهنگام';
const followUps = async (shop: SiteShop): Promise<Map<number, unknown>> => {
  const res = await shop.erp.get('/api/storefront/orders?status=follow_up&limit=100');
  return new Map(((res.body.data ?? []) as Array<{ id: number; followUp: unknown }>).map(r => [r.id, r.followUp]));
};

/** the order's payment time is over and the minute sweep has run */
async function expire(order: Placed): Promise<void> {
  const { expireDueOrdersOnce } = await import('../../services/storefront/storefrontOrderExpiry.service.js');
  await orm.update(storefrontOrders).set({ reserveUntil: ago(60_000) }).where(eq(storefrontOrders.id, order.id));
  await expireDueOrdersOnce();
  const row = await rowOf(order);
  if (row.status !== 'cancelled' || row.cancelReason !== 'expired') throw new Error(`setup: expire ${order.number}: ${row.status} ${row.cancelReason}`);
}

async function latePaymentCase(h: Harness, wrong: string[]): Promise<string> {
  const { f, tag, shop, product, place } = await shopFor(h, '1');
  let codeId: number | null = null;
  try {
    // 1) an order with a discount code runs out; its page still names its items, takes a receipt and shows no card
    const slug = await product(3);
    const code = `LATE${tag}`;
    const [discount] = await orm.insert(storefrontDiscountCodes).values({ code, title: 'late', kind: 'amount', amount: money(500_000), minOrderAmount: money(600_000), forRetail: 1, usageLimit: 1 }).returning({ id: storefrontDiscountCodes.id });
    codeId = discount.id;
    const placed = await shop.site.post('/api/storefront/v1/orders', {
      requestKey: `rk-${tag}-code-checkout`, recipientName: `خریدار آزمون ${tag}`, phone: `0999${tag}`, province: 'تهران', city: 'تهران',
      address: 'خیابان آزمون، پلاک ۱', postalCode: '1234567890', note: '', shippingMethod: `site-${tag}`, lines: [{ slug, quantity: 1 }], discountCode: code,
    });
    if (placed.status !== 201) throw new Error(`setup: an order with a code: ${brief(placed)}`);
    const [first] = await orm.select().from(storefrontOrders).where(eq(storefrontOrders.orderNumber, String(placed.body.data.order.number)));
    const order: Placed = { id: first.id, number: first.orderNumber, key: String(placed.body.data.accessKey), documentId: first.documentId };
    const payable = '12500000';
    await expire(order);
    const over = await buyerView(shop, order);
    if (over.status !== 'cancelled' || over.canSendReceipt !== true || over.payment !== null || over.remainingAmount !== payable || over.refund !== null || (over.lines as unknown[])?.length !== 1) {
      wrong.push(`the buyer after the payment time: ${JSON.stringify({ s: over.status, can: over.canSendReceipt, pay: over.payment, left: over.remainingAmount, refund: over.refund, lines: (over.lines as unknown[])?.length })}`);
    }
    const late = await send(shop, order, receiptOf(`L${tag}1`, { amount: payable }));
    if (late.status !== 201 || late.body.data?.status !== 'cancelled' || late.body.data?.pendingAmount !== payable || late.body.data?.canSendReceipt !== false) wrong.push(`a late receipt: ${brief(late)}`);
    if (await bells(order, LATE_BELL) < 1) wrong.push('no bell for a late receipt');
    if ((await shop.unitsOf(slug)) !== 3) wrong.push(`a late receipt held stock: ${await shop.unitsOf(slug)} units, not 3`);
    if ((await followUps(shop)).get(order.id) !== 'late_payment') wrong.push('the late payment is not in the follow-up list');
    const seen = await detailOf(shop, order);
    if (seen.actions.latePayment !== true || seen.actions.reject !== true || seen.actions.confirm !== false || seen.actions.cancel !== false) wrong.push(`the screen of a late payment: ${JSON.stringify(seen.actions)}`);

    // 2) revived: a new proforma with the first one's lines and amounts, the stock held and the code used again; then paid
    const viewer = await h.sessionWith(['site_orders.view']);
    const refused = await h.post(`/api/storefront/orders/${order.id}/revive`, { version: seen.version }, viewer);
    if (refused.status !== 403) wrong.push(`reviving by a viewer: ${refused.status}`);
    const stale = await shop.erp.post(`/api/storefront/orders/${order.id}/revive`, { version: seen.version - 1 });
    if (stale.status !== 409) wrong.push(`reviving with an old version: ${stale.status}`);
    const both = await Promise.all([1, 2].map(() => shop.erp.post(`/api/storefront/orders/${order.id}/revive`, { version: seen.version })));
    if (both.filter(r => r.status === 200).length !== 1 || both.filter(r => r.status === 409).length !== 1) wrong.push(`two colleagues reviving at once: ${both.map(brief).join(' / ')}`);
    const alive = await rowOf(order);
    const doc = await paperOf(alive.documentId);
    const old = await paperOf(order.documentId);
    if (alive.status !== 'payment_submitted' || alive.cancelReason !== '' || alive.cancelledAt !== null || alive.documentId === order.documentId) wrong.push(`the revived order: ${JSON.stringify({ s: alive.status, r: alive.cancelReason, at: alive.cancelledAt, doc: alive.documentId === order.documentId })}`);
    if (doc.status !== 'proforma' || doc.isDeleted !== 0 || old.isDeleted !== 1 || doc.content !== old.content || !doc.content.includes('500000')) {
      wrong.push(`the revived proforma: ${JSON.stringify([doc, old])}`);
    }
    const units = await shop.unitsOf(slug);
    if (units !== 2) wrong.push(`the site's stock after reviving: ${units}, not 2`);
    const [use] = await orm.select().from(storefrontDiscountRedemptions).where(eq(storefrontDiscountRedemptions.orderId, order.id));
    if (!use || use.releasedAt !== null) wrong.push(`the code's use after reviving: ${JSON.stringify(use?.releasedAt)}`);
    const ready = await detailOf(shop, order);
    const paid = await act(shop, order, 'confirm', { receiptIds: ready.receipts.map(r => Number(r.id)) });
    if (paid.status !== 200 || paid.body.data?.status !== 'paid') wrong.push(`confirming the revived order: ${brief(paid)}`);
    const money1 = await treasuryOf(paid.body.data?.receipts?.[0]?.treasuryTransactionId);
    if (money1?.documentId !== alive.documentId || fin(money1.amount).toString() !== payable) wrong.push(`the revived order's treasury receipt: ${JSON.stringify({ doc: money1?.documentId, amount: String(money1?.amount) })}`);

    // 3) the item was sold meanwhile: no revival, nothing changed; the money is taken on the buyer and owed back
    const last = await product(1);
    const missed = await place(last);
    await expire(missed);
    await send(shop, missed, receiptOf(`L${tag}2`));
    await place(last);
    const none = await act(shop, missed, 'revive');
    if (none.status !== 409 || none.body.code !== 'STOREFRONT_REVIVE_OUT_OF_STOCK') wrong.push(`reviving with no stock: ${brief(none)}`);
    if ((await rowOf(missed)).documentId !== missed.documentId) wrong.push('a refused revival changed the order');
    const clerk = await h.sessionWith(['site_orders.view', 'site_orders.manage']);
    const noKey = await h.post(`/api/storefront/orders/${missed.id}/take-late-money`, { version: (await detailOf(shop, missed)).version }, clerk);
    if (noKey.status !== 403 || noKey.body.code !== 'STOREFRONT_REFUND_FORBIDDEN') wrong.push(`taking the money without the treasury key: ${brief(noKey)}`);
    const taken = await act(shop, missed, 'take-late-money');
    if (taken.status !== 200 || taken.body.data?.refund?.status !== 'open' || taken.body.data?.refund?.amount !== PAYABLE || taken.body.data?.actions?.refund !== true || taken.body.data?.actions?.latePayment !== false) wrong.push(`taking the late money: ${brief(taken)}`);
    const money2 = await treasuryOf(taken.body.data?.receipts?.[0]?.treasuryTransactionId);
    const buyer2 = await rowOf(missed);
    if (money2?.type !== 'receipt' || money2.documentId !== null || money2.partyId !== buyer2.customerId || money2.trackingNumber !== `L${tag}2`) wrong.push(`the late money in the treasury: ${JSON.stringify({ t: money2?.type, doc: money2?.documentId, party: money2?.partyId === buyer2.customerId, ref: money2?.trackingNumber })}`);
    if ((await followUps(shop)).get(missed.id) !== 'refund') wrong.push('the owed refund is not in the follow-up list');
    const owed = await buyerView(shop, missed);
    if (JSON.stringify(owed.refund) !== JSON.stringify({ amount: PAYABLE, returned: false }) || owed.canSendReceipt !== false) wrong.push(`the buyer of an owed refund: ${JSON.stringify({ r: owed.refund, can: owed.canSendReceipt })}`);
    const more = await send(shop, missed, receiptOf(`L${tag}3`));
    if (more.status !== 409) wrong.push(`a receipt after the money is owed back: ${brief(more)}`);

    // 4) the money did not arrive: the receipt is rejected, the order stays ended and the buyer may send the right one
    const slug4 = await product(1);
    const wrongOne = await place(slug4);
    await expire(wrongOne);
    await send(shop, wrongOne, receiptOf(`L${tag}4`));
    const receiptId = Number((await detailOf(shop, wrongOne)).receipts[0].id);
    const rejected = await act(shop, wrongOne, 'reject-receipt', { receiptId, reason: 'واریز دیده نشد' });
    if (rejected.status !== 200 || rejected.body.data?.status !== 'cancelled' || rejected.body.data?.actions?.latePayment !== false) wrong.push(`rejecting a late receipt: ${brief(rejected)}`);
    if ((await buyerView(shop, wrongOne)).canSendReceipt !== true) wrong.push('the buyer cannot send another receipt after a late one was rejected');

    // 5) past the set days, with the period off, or after a colleague's cancel, no receipt is taken
    await orm.update(storefrontOrders).set({ cancelledAt: ago(3 * DAY) }).where(eq(storefrontOrders.id, wrongOne.id));
    const tooLate = await send(shop, wrongOne, receiptOf(`L${tag}5`));
    if (tooLate.status !== 409 || (await buyerView(shop, wrongOne)).canSendReceipt !== false) wrong.push(`a receipt after the set days: ${brief(tooLate)}`);
    await shop.save({ lateReceiptDays: 5 });
    if ((await buyerView(shop, wrongOne)).canSendReceipt !== true) wrong.push('a longer period does not open the order again');
    await shop.save({ lateReceiptDays: 0 });
    const off = await send(shop, wrongOne, receiptOf(`L${tag}5`));
    if (off.status !== 409 || (await buyerView(shop, wrongOne)).canSendReceipt !== false) wrong.push(`a late receipt with the period off: ${brief(off)}`);
    const overdue = await place(slug4);
    await orm.update(storefrontOrders).set({ reserveUntil: ago(1_000) }).where(eq(storefrontOrders.id, overdue.id));
    const dueOff = await send(shop, overdue, receiptOf(`L${tag}6`));
    if (dueOff.status !== 409 || dueOff.body.code !== 'STOREFRONT_ORDER_EXPIRED') wrong.push(`an overdue order's receipt with the period off: ${brief(dueOff)}`);
    // back to the default: an order past its time that the sweep has not ended yet still holds its items, so it goes on
    await shop.save({ lateReceiptDays: 2 });
    const justLate = await send(shop, overdue, receiptOf(`L${tag}6`));
    if (justLate.status !== 201 || justLate.body.data?.status !== 'payment_submitted') wrong.push(`a receipt a moment late: ${brief(justLate)}`);
    const slug5 = await product(1);
    const dropped = await place(slug5);
    await act(shop, dropped, 'cancel');
    const afterCancel = await send(shop, dropped, receiptOf(`L${tag}7`));
    if (afterCancel.status !== 409 || (await buyerView(shop, dropped)).canSendReceipt !== false) wrong.push(`a receipt for an order a colleague cancelled: ${brief(afterCancel)}`);
    if (!f.wh) wrong.push('no warehouse');
  } finally {
    await shop.close();
    if (codeId !== null) {
      await orm.delete(storefrontDiscountRedemptions).where(eq(storefrontDiscountRedemptions.codeId, codeId)).catch(() => undefined);
      await orm.update(storefrontDiscountCodes).set({ isDeleted: 1 }).where(eq(storefrontDiscountCodes.id, codeId)).catch(() => undefined);
    }
  }
  return 'a receipt sent after the payment time was kept with a bell and in the follow-up list, holding no stock; reviving made one new proforma with the same amounts, held the stock and used the code again, and the payment was confirmed on it; with the item sold the money went into the treasury on the buyer and one refund opened; a rejected one could be sent again; past the days, with the period off and after a colleague\'s cancel none was taken';
}

async function cancelMoneyCase(h: Harness, wrong: string[]): Promise<string> {
  const { tag, shop, product, place } = await shopFor(h, '2');
  try {
    const slug = await product(4);
    // 1) no receipt: cancelled with no question; with one: the question must be answered
    const plain = await place(slug);
    const simple = await act(shop, plain, 'cancel');
    if (simple.status !== 200 || simple.body.data?.status !== 'cancelled' || simple.body.data?.refund !== null) wrong.push(`cancelling with no receipt: ${brief(simple)}`);
    const order = await place(slug);
    await send(shop, order, receiptOf(`C${tag}1`, { amount: PRICE }));
    await send(shop, order, receiptOf(`C${tag}2`, { amount: '500000', transferKind: 'sheba' }));
    const asked = await act(shop, order, 'cancel');
    if (asked.status !== 422 || asked.body.code !== 'STOREFRONT_CANCEL_MONEY_QUESTION' || (await rowOf(order)).status !== 'payment_submitted') wrong.push(`cancelling without the answer: ${brief(asked)}`);

    // 2) «yes» needs the treasury key, and posts each transfer on the buyer with no document
    const clerk = await h.sessionWith(['site_orders.view', 'site_orders.manage']);
    const noKey = await h.post(`/api/storefront/orders/${order.id}/cancel`, { version: (await detailOf(shop, order)).version, moneyArrived: true }, clerk);
    if (noKey.status !== 403 || noKey.body.code !== 'STOREFRONT_REFUND_FORBIDDEN' || (await rowOf(order)).status !== 'payment_submitted') wrong.push(`«yes» without the treasury key: ${brief(noKey)}`);
    const before = await shop.unitsOf(slug);
    const cancelled = await act(shop, order, 'cancel', { moneyArrived: true });
    const view = cancelled.body.data ?? {};
    if (cancelled.status !== 200 || view.status !== 'cancelled' || view.refund?.status !== 'open' || view.refund?.amount !== PAYABLE || (view.receipts ?? []).some((r: Body) => r.status !== 'accepted')) wrong.push(`cancelling with the money there: ${brief(cancelled)}`);
    if ((await shop.unitsOf(slug)) !== Number(before) + 1) wrong.push('the cancelled order kept its stock');
    const rows = await Promise.all(((view.receipts ?? []) as Body[]).map(r => treasuryOf(r.treasuryTransactionId)));
    const seen = rows.map(r => `${r?.type} ${fin(r?.amount ?? 0).toString()} ${r?.trackingNumber} ${r?.documentId}`).sort().join(' | ');
    if (seen !== [`receipt ${PRICE} C${tag}1 null`, `receipt 500000 C${tag}2 null`].sort().join(' | ')) wrong.push(`the money taken: ${seen}`);

    // 3) the refund is paid back once, with its bank reference, by a holder of the treasury key
    const version = (await detailOf(shop, order)).version;
    const clerkPay = await h.post(`/api/storefront/orders/${order.id}/refund-paid`, { version, reference: `B${tag}1` }, clerk);
    const clerkClose = await h.post(`/api/storefront/orders/${order.id}/refund-close`, { version, note: 'x' }, clerk);
    if (clerkPay.status !== 403 || clerkClose.status !== 403) wrong.push(`settling a refund without the treasury key: ${clerkPay.status} ${clerkClose.status}`);
    const noReference = await act(shop, order, 'refund-paid', { reference: '' });
    if (noReference.status !== 422) wrong.push(`paying back with no reference: ${brief(noReference)}`);
    const twice = await Promise.all([1, 2].map(n => shop.erp.post(`/api/storefront/orders/${order.id}/refund-paid`, { version, reference: `B${tag}${n}` })));
    if (twice.filter(r => r.status === 200).length !== 1 || twice.filter(r => r.status === 409).length !== 1) wrong.push(`paying back twice at once: ${twice.map(brief).join(' / ')}`);
    const [refund] = await orm.select().from(storefrontOrderRefunds).where(eq(storefrontOrderRefunds.orderId, order.id));
    const payout = await treasuryOf(refund?.treasuryTransactionId);
    if (refund?.status !== 'paid' || payout?.type !== 'payment' || fin(payout.amount).toString() !== PAYABLE || payout.documentId !== null || payout.partyId !== rows[0]?.partyId) {
      wrong.push(`the money paid back: ${JSON.stringify({ s: refund?.status, t: payout?.type, a: String(payout?.amount), doc: payout?.documentId })}`);
    }
    const buyer = await buyerView(shop, order);
    if (JSON.stringify(buyer.refund) !== JSON.stringify({ amount: PAYABLE, returned: true })) wrong.push(`the buyer after the refund: ${JSON.stringify(buyer.refund)}`);
    if ((await followUps(shop)).has(order.id)) wrong.push('a paid refund stays in the follow-up list');

    // the payment voided in the treasury paid nothing back: the money is owed again, on the list and to the buyer, and paid anew
    const undo = await shop.erp.post(`/api/accounting/treasury/${Number(refund?.treasuryTransactionId)}/void`, { reason: 'test: the wrong account' });
    if (undo.status !== 200) wrong.push(`setup: voiding the payment: ${brief(undo)}`);
    const again = await detailOf(shop, order);
    if (again.refund?.status !== 'open' || again.refund?.treasuryNumber !== payout?.transactionNumber || again.actions.refund !== true || ((await buyerView(shop, order)).refund as Body | null)?.returned !== false || (await followUps(shop)).get(order.id) !== 'refund') {
      wrong.push(`a refund whose payment was voided: ${JSON.stringify([again.refund, again.actions])}`);
    }
    const anew = await act(shop, order, 'refund-paid', { reference: `B${tag}5` });
    if (anew.status !== 200 || anew.body.data?.refund?.status !== 'paid' || anew.body.data?.refund?.treasuryNumber === payout?.transactionNumber || (await followUps(shop)).has(order.id)) wrong.push(`paying it back anew: ${brief(anew)}`);

    // 4) «no» rejects the receipt as before, and leaves no money and no refund
    const fake = await place(slug);
    await send(shop, fake, receiptOf(`C${tag}3`));
    const no = await act(shop, fake, 'cancel', { moneyArrived: false });
    if (no.status !== 200 || no.body.data?.refund !== null || no.body.data?.receipts?.[0]?.status !== 'rejected' || no.body.data?.receipts?.[0]?.treasuryTransactionId !== null) wrong.push(`cancelling with no money: ${brief(no)}`);

    // 5) a refund settled another way is closed with a reason; one whose treasury receipt was voided cannot be paid back
    const kept = await place(slug);
    await send(shop, kept, receiptOf(`C${tag}4`));
    const open = await act(shop, kept, 'cancel', { moneyArrived: true });
    const voided = await shop.erp.post(`/api/accounting/treasury/${Number(open.body.data?.receipts?.[0]?.treasuryTransactionId)}/void`, { reason: 'test: the receipt was wrong' });
    if (voided.status !== 200) wrong.push(`setup: voiding the receipt: ${brief(voided)}`);
    const gone = await act(shop, kept, 'refund-paid', { reference: `B${tag}9` });
    if (gone.status !== 409 || gone.body.code !== 'STOREFRONT_REFUND_RECEIPT_VOIDED') wrong.push(`paying back money whose receipt was voided: ${brief(gone)}`);
    const noNote = await act(shop, kept, 'refund-close', { note: '  ' });
    if (noNote.status !== 422) wrong.push(`closing a refund with no reason: ${brief(noNote)}`);
    const closed = await act(shop, kept, 'refund-close', { note: 'برای سفارش بعدی ماند' });
    if (closed.status !== 200 || closed.body.data?.refund?.status !== 'closed' || closed.body.data?.refund?.note !== 'برای سفارش بعدی ماند' || closed.body.data?.actions?.refund !== false) wrong.push(`closing a refund: ${brief(closed)}`);
    if ((await buyerView(shop, kept)).refund !== null) wrong.push('a refund closed without paying is still shown to the buyer');
    const [{ audits }] = (await orm.execute(sql`SELECT count(*)::int AS audits FROM activity_logs WHERE entity = 'سفارش سایت' AND entity_id = ${String(order.id)} AND description LIKE '%برگشت%'`)).rows as Array<{ audits: number }>;
    if (audits !== 2) wrong.push(`the audit rows of the paid refund: ${audits}`);
  } finally {
    await shop.close();
  }
  return 'a cancel with a waiting receipt was refused until its money question was answered; «yes» needed the treasury key, posted each transfer on the buyer and opened one refund, paid back once under a race; «no» rejected the receipt; a closed one kept its reason and a voided receipt stopped the payment';
}

async function unansweredCase(h: Harness, wrong: string[]): Promise<string> {
  const { tag, shop, product, place } = await shopFor(h, '3');
  const { endUnansweredReceiptsOnce, remindDueRefundsOnce, remindWaitingReceiptsOnce } = await import('../../services/storefront/storefrontOrderReminders.service.js');
  const age = (order: Placed, ms: number) => orm.update(storefrontPaymentReceipts).set({ createdAt: ago(ms) }).where(eq(storefrontPaymentReceipts.orderId, order.id));
  const remindedAt = (order: Placed, ms: number) => orm.update(storefrontOrders).set({ receiptRemindedAt: ago(ms) }).where(eq(storefrontOrders.id, order.id));
  const REMINDER = 'بی‌جواب';
  const ENDED = 'پایان یافت';
  try {
    const slug = await product(2);
    const order = await place(slug, 2);
    // a receipt for a small part stops the payment clock, as decided; from then on the shop has its own time to answer
    await send(shop, order, receiptOf(`U${tag}1`, { amount: '10' }));
    await age(order, DAY);
    await remindWaitingReceiptsOnce();
    if (await bells(order, REMINDER) !== 0) wrong.push('the reminder rang before its days');
    await age(order, 2 * DAY + 60_000);
    await remindWaitingReceiptsOnce();
    const rang = await bells(order, REMINDER);
    await remindWaitingReceiptsOnce();
    if (rang < 1 || await bells(order, REMINDER) !== rang || (await rowOf(order)).receiptRemindedAt === null) wrong.push(`the reminder rang ${rang} then ${await bells(order, REMINDER)} times`);
    await endUnansweredReceiptsOnce();
    if ((await rowOf(order)).status !== 'payment_submitted') wrong.push('the order ended right after its reminder');
    // a new receipt of the buyer starts the wait again
    await remindedAt(order, 3 * DAY);
    await send(shop, order, receiptOf(`U${tag}2`, { amount: '20' }));
    await endUnansweredReceiptsOnce();
    if ((await rowOf(order)).status !== 'payment_submitted' || (await rowOf(order)).receiptRemindedAt !== null) wrong.push('a new receipt did not start the wait again');

    // with the end off the order waits on; on, it ends once its days after the reminder are over
    await age(order, 5 * DAY);
    await remindedAt(order, 2 * DAY + 60_000);
    await shop.save({ receiptEndDays: 0 });
    await endUnansweredReceiptsOnce();
    if ((await rowOf(order)).status !== 'payment_submitted') wrong.push('an order ended with the end off');
    await shop.save({ receiptEndDays: 2 });
    if ((await shop.unitsOf(slug)) !== 0) wrong.push('the waiting order does not hold its stock');
    await endUnansweredReceiptsOnce();
    const ended = await rowOf(order);
    const [doc] = await orm.select({ isDeleted: documents.isDeleted }).from(documents).where(eq(documents.id, order.documentId));
    if (ended.status !== 'cancelled' || ended.cancelReason !== 'unanswered' || doc?.isDeleted !== 1 || (await shop.unitsOf(slug)) !== 2) {
      wrong.push(`the end: ${JSON.stringify({ s: ended.status, r: ended.cancelReason, doc: doc?.isDeleted, units: await shop.unitsOf(slug) })}`);
    }
    if (await bells(order, ENDED) < 1) wrong.push('no bell for the ended order');
    // its receipts wait on as a late payment, and the buyer reads why
    const view = await detailOf(shop, order);
    const buyer = await buyerView(shop, order);
    if (view.actions.latePayment !== true || view.receipts.some(r => r.status !== 'pending') || buyer.cancelReason !== 'unanswered' || buyer.canSendReceipt !== true) {
      wrong.push(`after the end: ${JSON.stringify({ a: view.actions, r: view.receipts.map(r => r.status), b: buyer.cancelReason, can: buyer.canSendReceipt })}`);
    }
    const revived = await act(shop, order, 'revive');
    await endUnansweredReceiptsOnce();
    await remindWaitingReceiptsOnce();
    if (revived.status !== 200 || (await rowOf(order)).status !== 'payment_submitted' || await bells(order, REMINDER) !== rang) wrong.push(`the revived order did not get its own time: ${brief(revived)}`);

    // a late receipt nobody answers rings too
    const late = await place(await product(1));
    await expire(late);
    await send(shop, late, receiptOf(`U${tag}3`));
    await age(late, 3 * DAY);
    await remindWaitingReceiptsOnce();
    if (await bells(late, REMINDER) < 1) wrong.push('no reminder for a late receipt');

    // an open refund rings once when due, also while the site is off
    await act(shop, late, 'take-late-money');
    const OWED = 'برگشت پول سفارش';
    await remindDueRefundsOnce();
    if (await bells(late, OWED) !== 0) wrong.push('the refund rang before its days');
    await orm.update(storefrontOrderRefunds).set({ dueAt: ago(60_000) }).where(eq(storefrontOrderRefunds.orderId, late.id));
    await shop.save({ enabled: false, ordersEnabled: false });
    await remindDueRefundsOnce();
    const owed = await bells(late, OWED);
    await remindDueRefundsOnce();
    if (owed < 1 || await bells(late, OWED) !== owed) wrong.push(`the refund rang ${owed} then ${await bells(late, OWED)} times`);

    // while the site is off a waiting receipt neither rings nor ends its order
    await age(order, 9 * DAY);
    await remindedAt(order, 9 * DAY);
    await endUnansweredReceiptsOnce();
    if ((await rowOf(order)).status !== 'payment_submitted') wrong.push('an order ended while the site was off');
  } finally {
    await shop.close();
  }
  return 'the reminder rang once after two days and not before, a new receipt started the wait again, the order ended two days after its reminder with its stock free, its receipts waiting as a late payment and a bell; zero days and a closed site ended nothing, and a due refund rang once';
}

async function warningsCase(h: Harness, wrong: string[]): Promise<string> {
  const { tag, shop, product, place } = await shopFor(h, '4');
  try {
    const slug = await product(5);
    const kinds = async (order: Placed) => ((await detailOf(shop, order)).receipts.at(-1)?.warnings as Array<{ kind: string }> | undefined)?.map(w => w.kind).sort().join(',');
    const confirm = async (order: Placed, body: Body = {}) => act(shop, order, 'confirm', { receiptIds: (await detailOf(shop, order)).receipts.filter(r => r.status === 'pending').map(r => Number(r.id)), ...body });

    // 1) a receipt of its own has no warning and needs no reason
    const first = await place(slug);
    await send(shop, first, receiptOf(`W${tag}1`));
    if (await kinds(first) !== '') wrong.push(`a clean receipt carries ${await kinds(first)}`);

    // 2) the same reference on a second order: each names the other while both wait; taking one needs a reason
    const second = await place(slug);
    await send(shop, second, receiptOf(`W${tag}1`));
    const shown = (await detailOf(shop, second)).receipts[0].warnings as Array<Body>;
    if (shown?.length !== 1 || shown[0].kind !== 'other_order' || shown[0].orderNumber !== first.number || shown[0].orderId !== first.id || shown[0].status !== 'pending') wrong.push(`the second order's warning: ${JSON.stringify(shown)}`);
    if (await kinds(first) !== 'other_order') wrong.push('the first order does not name the second');
    const bare = await confirm(first);
    if (bare.status !== 422 || bare.body.code !== 'STOREFRONT_RECEIPT_WARNINGS' || (await rowOf(first)).status !== 'payment_submitted') wrong.push(`taking a repeated reference with no reason: ${brief(bare)}`);
    const told = await confirm(first, { note: 'در صورتحساب بانک دیده شد' });
    if (told.status !== 200 || told.body.data?.status !== 'paid' || told.body.data?.receipts?.[0]?.reviewNote !== 'در صورتحساب بانک دیده شد' || told.body.data?.receipts?.[0]?.warnings?.length !== 0) wrong.push(`taking it with a reason: ${brief(told)}`);

    // 3) now it is in the treasury as well; neither a confirm nor a refund takes it silently
    if (await kinds(second) !== 'other_order,treasury') wrong.push(`the second order after the first was paid: ${await kinds(second)}`);
    const refund = await act(shop, second, 'cancel', { moneyArrived: true });
    if (refund.status !== 422 || refund.body.code !== 'STOREFRONT_RECEIPT_WARNINGS' || (await rowOf(second)).status !== 'payment_submitted') wrong.push(`owing back a repeated reference with no reason: ${brief(refund)}`);

    // 4) a receipt the ERP took in the treasury by hand, its reference in Persian digits; a voided one is not named
    const digits = `77${tag}`;
    const third = await place(slug);
    const party = await rowOf(third);
    const { businessTodayIsoDate } = await import('../../lib/businessClock.js');
    const persian = digits.replace(/\d/g, d => '۰۱۲۳۴۵۶۷۸۹'[Number(d)]);
    const byHand = await shop.erp.post('/api/accounting/treasury', {
      type: 'receipt', method: 'bank_transfer', bankAccountId: shop.bankId, amount: 1_000, date: await businessTodayIsoDate(), partyType: 'customer', partyId: party.customerId, partyName: 'x', trackingNumber: ` ${persian} `,
    });
    if (byHand.status !== 200 && byHand.status !== 201) throw new Error(`setup: a treasury receipt: ${brief(byHand)}`);
    await send(shop, third, receiptOf(digits));
    if (await kinds(third) !== 'treasury') wrong.push(`a reference already in the treasury: ${await kinds(third)}`);
    await shop.erp.post(`/api/accounting/treasury/${Number(byHand.body?.id ?? byHand.body?.data?.id)}/void`, { reason: 'test: warnings' });
    if (await kinds(third) !== '') wrong.push(`a voided treasury receipt is still named: ${await kinds(third)}`);

    // 5) paid before the order was placed, beyond a few minutes of a clock typed by hand
    const fourth = await place(slug);
    await send(shop, fourth, receiptOf(`W${tag}5`, { paidAt: ago(5 * 60_000) }));
    if (await kinds(fourth) !== '') wrong.push('five minutes before the order is a warning');
    const fifth = await place(slug);
    await send(shop, fifth, receiptOf(`W${tag}6`, { paidAt: ago(5 * DAY) }));
    if (await kinds(fifth) !== 'before_order') wrong.push(`paid five days before the order: ${await kinds(fifth)}`);
    const early = await confirm(fifth);
    if (early.status !== 422 || early.body.code !== 'STOREFRONT_RECEIPT_WARNINGS') wrong.push(`taking an early payment with no reason: ${brief(early)}`);
    // the buyer reads nothing of it
    const buyer = (await buyerView(shop, second)).receipts as Body[];
    if ('warnings' in (buyer?.[0] ?? {}) || 'reviewNote' in (buyer?.[0] ?? {})) wrong.push('the buyer sees the shop\'s warnings');
  } finally {
    await shop.close();
  }
  return 'a clean receipt had none; a repeated reference named the other order and the treasury receipt and was taken, or owed back, only with a reason kept on the receipt; Persian digits matched, a voided treasury receipt did not, and only a payment well before the order was named';
}
