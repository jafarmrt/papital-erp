import { TestCaseResult, makeTestCase } from '../types.js';
import { toPersianDigits } from '../../utils/persianNumber.js';
import { testSupplier } from '../fixtures/factories.js';
import { createHarness, type Harness, type Row, type Session, type ShouldRun } from '../security/workflowTestHarness.js';
import { approvedRequisition, fixture, formRow } from './procurementRequisitionTests.js';

const ID = 'reg_purchase_price_second_approval_v12';

/**
 * Full review fixes, package 2 (owner's decision, 2026-12-22: 20 percent): an order priced more than 20 percent above the approved
 * estimate of its requisition enters stock only after another holder of the approve permission approved the price, on every path.
 * Docs: docs/rules/procurement.md «A Price Far Above the Estimate Is Approved Again».
 */
export async function runOrderPriceApprovalTests(shouldRun: ShouldRun): Promise<TestCaseResult[]> {
  if (!shouldRun(ID, 'v12', 'procurement', 'approval', 'money')) return [];
  const name = 'v12: a purchase order priced more than 20 percent above the approved estimate is not delivered, received or finalized until another user approves the price; an edit to a higher price waits again, item by item; up to 20 percent, or without an estimate, nothing changes';
  const tStart = Date.now();
  const base = { id: ID, name, layer: 'regression' as const, executionType: 'real_api' as const };
  let h: Harness | undefined;
  try {
    h = await createHarness();
    const wrong: string[] = [];
    await limitCase(h, wrong);
    await approvalCase(h, wrong);
    await editCase(h, wrong);
    await severalItemsCase(h, wrong);
    await adminAndReceiveCase(h, wrong);
    await foreignOrderCase(h, wrong);
    if (wrong.length > 0) throw new Error(wrong.join('; '));
    return [makeTestCase({ ...base, passed: true, durationMs: Date.now() - tStart, details: 'limit, second approval, edits, several items, admin, the receive action and an old order in another currency' })];
  } catch (err) {
    return [makeTestCase({ ...base, passed: false, durationMs: Date.now() - tStart, error: err instanceof Error ? err.message : String(err) })];
  } finally {
    await h?.cleanup();
  }
}

type Answer = { status: number; body?: unknown };
const brief = (res: Answer) => `${res.status} ${JSON.stringify(res.body ?? null).slice(0, 240)}`;
const codeOf = (res: Answer) => String((res.body as Row | undefined)?.code ?? '');

// whoever edits an order holds the key of its amounts, as every role template with «documents.edit» does
const BUYER = ['products.view', 'procurement.view', 'procurement.order', 'procurement.approve', 'warehouse.view', 'warehouse.in', 'documents.view', 'documents.edit', 'documents.finalize'];
const APPROVER = ['procurement.view', 'procurement.approve'];

async function desk(h: Harness) {
  const f = await fixture(h);
  const supplier = await testSupplier(`تامین‌کننده قیمت ${h.tag}`);
  return {
    f,
    /** One order of an approved requisition; `lines` are [estimate, order price] of one unit each */
    async order(lines: Array<[number, number]>, s: Session = h.admin) {
      const items = [];
      for (let i = 0; i < lines.length; i += 1) items.push(await f.item());
      const req = await approvedRequisition(h, f, items.map((item, i) => formRow(item, 1, lines[i][0])));
      const res = await h.post(`/api/procurement/requisitions/${req.id}/convert-to-orders`, {
        orderGroups: [{
          supplierName: supplier, targetWarehouse: f.wh, docType: 'receipt', status: 'draft',
          items: items.map((item, i) => ({ itemId: item.id, quantity: 1, unitPrice: lines[i][1], unit: 'عدد' })),
        }],
      }, s);
      if (res.status !== 200) throw new Error(`setup convert: ${brief(res)}`);
      const [doc] = (res.body.data as { createdDocuments: Row[] }).createdDocuments;
      return { reqId: req.id, docId: Number(doc.id), ref: String(doc.refNumber), itemIds: items.map(i => i.id), message: String(res.body.message), pending: (res.body.data as Row).pricePendingOrders as string[] };
    },
    async version(docId: number) { return Number((await h.q('SELECT version FROM documents WHERE id = $1', [docId]))[0]?.version); },
    async approve(docId: number, s: Session, version?: number) {
      return h.post(`/api/procurement/orders/${docId}/approve-price`, { version: version ?? await this.version(docId) }, s);
    },
    /** The order as the desk lists it to this user */
    async listed(reqId: number, s: Session) {
      const res = await h.get(`/api/procurement/orders?requisitionId=${reqId}`, s);
      return ((res.body?.data ?? []) as Row[])[0] as Row & { priceApproval?: { pending: boolean; items: Array<Row & { pending: boolean; setByViewer: boolean }>; approvedByName: string } | null; version?: number; items: Row[] };
    },
  };
}

/** Exactly 20 percent, a cheaper price and an item without an estimate are delivered as before; one rial more waits */
async function limitCase(h: Harness, wrong: string[]): Promise<void> {
  const d = await desk(h);
  const buyer = await h.sessionWith(BUYER);
  const free = await d.order([[1000, 1200], [1000, 900], [0, 5_000_000]], buyer);
  if (free.pending.length !== 0) wrong.push(`an order within the limit waits: ${JSON.stringify(free.pending)}`);
  const row = await d.listed(free.reqId, buyer);
  if (row.priceApproval !== null) wrong.push(`the list marks an order within the limit: ${JSON.stringify(row.priceApproval)}`);
  if (JSON.stringify(row.items.map(i => i.estimate)) !== '[1000,1000,null]') wrong.push(`the list shows the estimates ${JSON.stringify(row.items.map(i => i.estimate))}, expected [1000,1000,null]`);
  const delivered = await d.f.deliver(free.docId, buyer);
  if (delivered.status !== 200) wrong.push(`an order at exactly 20 percent over answered ${brief(delivered)}, expected 200`);
  const nothing = await d.approve(free.docId, h.admin);
  if (nothing.status !== 409 || codeOf(nothing) !== 'ORDER_PRICE_NOTHING_TO_APPROVE') wrong.push(`approving a delivered order answered ${brief(nothing)}, expected 409`);

  const over = await d.order([[1000, 1201]], buyer);
  if (over.pending[0] !== over.ref || !over.message.includes(toPersianDigits(over.ref))) wrong.push(`one rial over the limit: pending ${JSON.stringify(over.pending)}, message ${over.message}`);
  const refused = await d.f.deliver(over.docId, buyer);
  if (refused.status !== 409 || codeOf(refused) !== 'ORDER_PRICE_NOT_APPROVED') wrong.push(`delivering one rial over the limit answered ${brief(refused)}, expected 409 ORDER_PRICE_NOT_APPROVED`);
}

/** The buyer's own approval, a stale page and a user without the key are refused; another approver frees the order */
async function approvalCase(h: Harness, wrong: string[]): Promise<void> {
  const d = await desk(h);
  const buyer = await h.sessionWith(BUYER);
  const approver = await h.sessionWith(APPROVER);
  const keeper = await h.sessionWith(['procurement.view', 'procurement.order', 'warehouse.view', 'warehouse.in']);
  const o = await d.order([[1000, 1500], [1000, 1000]], buyer);
  const stock = () => d.f.stock(o.itemIds[0]);

  const mine = (await d.listed(o.reqId, buyer)).priceApproval;
  if (!mine?.pending || !mine.items[0]?.setByViewer || mine.items.length !== 1 || Number(mine.items[0].percent) !== 50) wrong.push(`the buyer sees ${JSON.stringify(mine)}`);
  const theirs = await d.listed(o.reqId, approver);
  if (!theirs.priceApproval?.pending || theirs.priceApproval.items[0].setByViewer) wrong.push(`the approver sees ${JSON.stringify(theirs.priceApproval)}`);

  const finalized = await h.put(`/api/documents/${o.docId}/finalize`, {}, buyer);
  if (finalized.status !== 409 || codeOf(finalized) !== 'ORDER_PRICE_NOT_APPROVED') wrong.push(`finalizing the document answered ${brief(finalized)}, expected 409`);
  const early = await d.f.deliver(o.docId, h.admin);
  if (early.status !== 409) wrong.push(`the system admin's delivery of a waiting price answered ${brief(early)}, expected 409 (the admin approves it first)`);
  if (await d.f.docStatus(o.docId) !== 'draft' || await stock() !== 0) wrong.push(`a refused delivery changed the order: ${await d.f.docStatus(o.docId)}, stock ${await stock()}`);

  const own = await d.approve(o.docId, buyer);
  if (own.status !== 403 || codeOf(own) !== 'ORDER_PRICE_OWN_APPROVAL') wrong.push(`the buyer's own approval answered ${brief(own)}, expected 403 ORDER_PRICE_OWN_APPROVAL`);
  const noKey = await d.approve(o.docId, keeper);
  if (noKey.status !== 403) wrong.push(`an approval without the key answered ${brief(noKey)}, expected 403`);
  const noVersion = await h.post(`/api/procurement/orders/${o.docId}/approve-price`, {}, approver);
  if (noVersion.status !== 400) wrong.push(`an approval without a version answered ${brief(noVersion)}, expected 400`);
  const stale = await d.approve(o.docId, approver, Number(theirs.version) + 1);
  if (stale.status !== 409 || codeOf(stale) !== 'OCC_CONFLICT') wrong.push(`an approval with another version answered ${brief(stale)}, expected 409 OCC_CONFLICT`);

  const bell = async (userId: number) => (await h.q('SELECT title, message, link FROM notifications WHERE user_id = $1 AND message LIKE $2', [userId, '%قیمت سفارش خرید%'])) as Row[];
  const asked = await bell(approver.userId);
  const text = String(asked[0]?.message).replace(toPersianDigits(o.ref), '');
  if (asked.length !== 1 || asked[0].link !== '/procurement' || /[0-9۰-۹]/.test(text)) wrong.push(`the approver's notice: ${JSON.stringify(asked)}`);
  if ((await bell(buyer.userId)).length !== 0) wrong.push('the buyer got a notice of their own price');

  const approved = await d.approve(o.docId, approver, Number(theirs.version));
  if (approved.status !== 200) wrong.push(`the approval answered ${brief(approved)}, expected 200`);
  const again = await d.approve(o.docId, approver);
  if (again.status !== 409 || codeOf(again) !== 'ORDER_PRICE_NOTHING_TO_APPROVE') wrong.push(`a second approval answered ${brief(again)}, expected 409`);
  if ((await bell(buyer.userId)).length !== 1) wrong.push('the buyer was not told that the price is approved');
  const seen = (await d.listed(o.reqId, buyer)).priceApproval;
  if (!seen || seen.pending || !seen.approvedByName) wrong.push(`the list after the approval: ${JSON.stringify(seen)}`);
  const [audit] = await h.q(`SELECT user_id, details FROM activity_logs WHERE entity_id = $1 AND details::text LIKE '%APPROVE_PROCUREMENT_ORDER_PRICE%'`, [String(o.docId)]);
  if (Number(audit?.user_id) !== approver.userId) wrong.push(`the approval has no audit row of the approver: ${JSON.stringify(audit)}`);

  const delivered = await d.f.deliver(o.docId, keeper);
  if (delivered.status !== 200 || await stock() !== 1) wrong.push(`delivery after the approval answered ${brief(delivered)}, stock ${await stock()}`);
}

/** An edit: another field keeps who set the price, a higher price waits again, a lower one stays approved */
async function editCase(h: Harness, wrong: string[]): Promise<void> {
  const d = await desk(h);
  const buyer = await h.sessionWith(BUYER);
  const second = await h.sessionWith(BUYER);
  const o = await d.order([[1000, 1000]], buyer);
  const put = async (price: number, s: Session, extra: Record<string, unknown> = {}) => {
    const res = await h.put(`/api/documents/${o.docId}`, { version: await d.version(o.docId), items: [{ itemId: o.itemIds[0], quantity: 1, unit_price: price, location: d.f.wh }], ...extra }, s);
    if (res.status !== 200) wrong.push(`editing the price to ${price} answered ${brief(res)}, expected 200`);
  };
  const state = async (s: Session) => (await d.listed(o.reqId, s)).priceApproval;

  // the second user raises the price: it waits for the first
  await put(1400, second);
  if (!(await state(second))?.items[0].setByViewer) wrong.push('the user who raised the price is not the one who set it');
  // a note changed by the first user leaves the price with the second
  await put(1400, buyer, { notes: `یادداشت ${h.tag}` });
  const kept = await d.approve(o.docId, second);
  if (kept.status !== 403) wrong.push(`the user who raised the price approved it after another user's note: ${brief(kept)}`);
  const approved = await d.approve(o.docId, buyer);
  if (approved.status !== 200) wrong.push(`the approval by the first user answered ${brief(approved)}, expected 200`);

  await put(1300, buyer);
  if ((await state(buyer))?.pending !== false) wrong.push(`a price below the approved one waits: ${JSON.stringify(await state(buyer))}`);
  await put(1450, buyer);
  const raised = await state(buyer);
  if (!raised?.pending || !raised.items[0].setByViewer) wrong.push(`a price above the approved one: ${JSON.stringify(raised)}`);
  const refused = await d.f.deliver(o.docId, buyer);
  if (codeOf(refused) !== 'ORDER_PRICE_NOT_APPROVED') wrong.push(`delivering the raised price answered ${brief(refused)}, expected 409`);
  // back under the limit nothing waits
  await put(1200, buyer);
  if (await state(buyer) !== null) wrong.push(`a price back under the limit is marked: ${JSON.stringify(await state(buyer))}`);
  const delivered = await d.f.deliver(o.docId, buyer);
  if (delivered.status !== 200) wrong.push(`delivering the corrected price answered ${brief(delivered)}, expected 200`);
}

/** Each item keeps the user who set its price: an edit of another item, a note or a system admin's edit does not free it */
async function severalItemsCase(h: Harness, wrong: string[]): Promise<void> {
  const d = await desk(h);
  const buyer = await h.sessionWith(BUYER);
  const second = await h.sessionWith(BUYER);
  const watcher = await h.sessionWith(APPROVER);
  const edit = async (o: { docId: number; itemIds: number[] }, prices: number[], s: Session, extra: Record<string, unknown> = {}) => {
    const res = await h.put(`/api/documents/${o.docId}`, { version: await d.version(o.docId), items: o.itemIds.map((itemId, i) => ({ itemId, quantity: 1, unit_price: prices[i], location: d.f.wh })), ...extra }, s);
    if (res.status !== 200) throw new Error(`setup edit: ${brief(res)}`);
  };
  const waiting = async (reqId: number) => ((await d.listed(reqId, h.admin)).priceApproval?.items ?? []).filter(i => i.pending).map(i => Number(i.unitPrice));
  const bells = async (userId: number) => Number((await h.q("SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND title = 'تأیید قیمت سفارش خرید'", [userId]))[0].n);

  const approvedBells = async (userId: number) => Number((await h.q("SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND title = 'قیمت سفارش خرید تأیید شد'", [userId]))[0].n);

  const o = await d.order([[1000, 2000], [1000, 1000]], buyer);
  await edit(o, [2000, 1300], second);
  if (await bells(watcher.userId) !== 1) wrong.push(`a watching approver got ${await bells(watcher.userId)} notices of one waiting order, expected 1`);
  if (await bells(buyer.userId) !== 1) wrong.push(`the buyer, who may approve the second item, got ${await bells(buyer.userId)} notices, expected 1`);
  const partly = await d.approve(o.docId, buyer);
  if (!String((partly.body as Row).message).includes('خودتان')) wrong.push(`the partial approval says ${String((partly.body as Row).message)}`);
  if (await approvedBells(second.userId) !== 0) wrong.push('the second user was told that the price is approved while an item still waits');
  if (partly.status !== 200 || JSON.stringify(await waiting(o.reqId)) !== '[2000]') wrong.push(`the buyer's approval of the item another user priced answered ${brief(partly)}, waiting ${JSON.stringify(await waiting(o.reqId))}, expected only their own 2000`);
  const own = await d.approve(o.docId, buyer);
  if (own.status !== 403) wrong.push(`the buyer approved their own item after another user priced the other one: ${brief(own)}`);
  const refused = await d.f.deliver(o.docId, buyer);
  if (codeOf(refused) !== 'ORDER_PRICE_NOT_APPROVED') wrong.push(`delivery with one item waiting answered ${brief(refused)}`);
  const rest = await d.approve(o.docId, second);
  if (rest.status !== 200 || (await waiting(o.reqId)).length !== 0) wrong.push(`the approval of the last item answered ${brief(rest)}, waiting ${JSON.stringify(await waiting(o.reqId))}`);

  // a waiting price that two users changed is approved by neither: a third user, or the system admin, does
  const both = await d.order([[1000, 5000]], buyer);
  await edit(both, [4999], second);
  for (const [label, s] of [['who set it', buyer], ['who changed it', second]] as const) {
    const refusedOne = await d.approve(both.docId, s);
    if (refusedOne.status !== 403) wrong.push(`a waiting price that two users changed was approved by the user ${label}: ${brief(refusedOne)}`);
  }
  // a system admin's change of a price that waits for approval is no approval of it; their button is
  await edit(both, [4998], h.admin);
  if (JSON.stringify(await waiting(both.reqId)) !== '[4998]') wrong.push(`after the system admin changed a waiting price, waiting ${JSON.stringify(await waiting(both.reqId))}, expected [4998]`);
  const byAdmin = await d.approve(both.docId, h.admin);
  if (byAdmin.status !== 200) wrong.push(`the system admin's approval answered ${brief(byAdmin)}, expected 200`);

  // the system admin approves the price they set, not the one that waits beside it
  const a = await d.order([[1000, 3000], [1000, 1000]], buyer);
  await edit(a, [3000, 1300], h.admin);
  if (JSON.stringify(await waiting(a.reqId)) !== '[3000]') wrong.push(`after the system admin priced the second item, waiting ${JSON.stringify(await waiting(a.reqId))}, expected [3000]`);
  const rows = await h.q(`SELECT details FROM activity_logs WHERE entity_id = $1 AND details::text LIKE '%APPROVE_PROCUREMENT_ORDER_PRICE%'`, [String(a.docId)]);
  if (rows.length !== 1) wrong.push(`the system admin's own price has ${rows.length} audit rows, expected 1`);

  // a net price with a long fraction (3 for 6,000,000 less a discount of 1) stays with its user after a note of another one
  const item = await d.f.item();
  const req = await approvedRequisition(h, d.f, [formRow(item, 3, 1000)]);
  const converted = await d.f.convert(req.id, [{ itemId: item.id, quantity: 3 }], buyer);
  const docId = converted.docIds[0];
  const line = { itemId: item.id, quantity: 3, unit_price: 2_000_000, discount: 1, location: d.f.wh };
  await h.put(`/api/documents/${docId}`, { version: await d.version(docId), items: [line] }, buyer);
  const noted = await h.put(`/api/documents/${docId}`, { version: await d.version(docId), notes: `یادداشت ${h.tag}` }, second);
  const still = await d.approve(docId, buyer);
  if (noted.status !== 200 || still.status !== 403) wrong.push(`after a note (${noted.status}) the buyer's approval of a fractional price answered ${brief(still)}, expected 403`);
}

/** An old order in another currency without a rate has no rial price: it is listed, and the edit that brings the rate is compared */
async function foreignOrderCase(h: Harness, wrong: string[]): Promise<void> {
  const d = await desk(h);
  const buyer = await h.sessionWith(BUYER);
  const o = await d.order([[1000, 3]], buyer);
  await h.q("UPDATE documents SET currency = 'USD', exchange_rate = NULL WHERE id = $1", [o.docId]);
  const row = await d.listed(o.reqId, buyer);
  if (!row || row.priceApproval !== null || 'estimate' in row.items[0]) wrong.push(`the list of an order without a rate: ${JSON.stringify(row ?? null).slice(0, 300)}`);
  const rated = await h.put(`/api/documents/${o.docId}`, { version: await d.version(o.docId), exchangeRate: 700 }, buyer);
  const after = (await d.listed(o.reqId, buyer))?.priceApproval;
  if (rated.status !== 200 || !after?.pending || !after.items[0].setByViewer || after.items[0].unitPrice !== 2100) wrong.push(`the edit with the rate answered ${brief(rated)}, listed ${JSON.stringify(after)}`);
  // approved at 700; a finalize that brings another rate is compared at that rate, the price the goods would enter stock at
  const approver = await h.sessionWith(APPROVER);
  await d.approve(o.docId, approver);
  const dearer = await h.put(`/api/documents/${o.docId}/finalize`, { exchangeRate: 710 }, buyer);
  if (codeOf(dearer) !== 'ORDER_PRICE_NOT_APPROVED' || !String((dearer.body as Row).error).includes('نرخ')) wrong.push(`a finalize at a higher rate answered ${brief(dearer)}, expected 409 with the rate hint`);
  const approvedRate = await h.put(`/api/documents/${o.docId}/finalize`, { exchangeRate: 700 }, buyer);
  if (approvedRate.status !== 200) wrong.push(`the finalize at the approved rate answered ${brief(approvedRate)}, expected 200`);
}

/** The system admin's own price needs no second user; «دریافت کالا» of the requisition obeys the same rule */
async function adminAndReceiveCase(h: Harness, wrong: string[]): Promise<void> {
  const d = await desk(h);
  const own = await d.order([[1000, 2000]]);
  if (own.pending.length !== 0) wrong.push(`the system admin's own price waits: ${JSON.stringify(own.pending)}`);
  const row = (await d.listed(own.reqId, h.admin)).priceApproval;
  if (!row || row.pending || !row.approvedByName) wrong.push(`the system admin's own price in the list: ${JSON.stringify(row)}`);
  const delivered = await d.f.deliver(own.docId);
  if (delivered.status !== 200) wrong.push(`delivering the system admin's order answered ${brief(delivered)}, expected 200`);

  const buyer = await h.sessionWith(BUYER);
  const o = await d.order([[1000, 2000]], buyer);
  const received = await d.f.action(o.reqId, 'receive_items');
  if (received.status !== 409 || received.code !== 'ORDER_PRICE_NOT_APPROVED') wrong.push(`«receive_items» with a waiting price answered ${received.status} ${String(received.code)} ${String(received.error)}, expected 409`);
  if (await d.f.docStatus(o.docId) !== 'draft' || (await d.f.workflow(o.reqId)).step !== 'ordered') wrong.push('the refused receive moved the order or the workflow');
  // an order recorded before this rule (nobody is kept as the one who set the price) is approved by any holder of the key
  await h.q('UPDATE documents SET order_price_approval = NULL WHERE id = $1', [o.docId]);
  const watcher = await h.sessionWith(APPROVER);
  const older = await d.order([[1000, 2000]], buyer);
  await h.q('UPDATE documents SET order_price_approval = NULL WHERE id = $1', [older.docId]);
  await h.q('DELETE FROM notifications WHERE user_id = $1', [watcher.userId]);
  await h.put(`/api/documents/${older.docId}`, { version: await d.version(older.docId), items: [{ itemId: older.itemIds[0], quantity: 1, unit_price: 9000, location: d.f.wh }] }, buyer);
  if ((await h.q('SELECT id FROM notifications WHERE user_id = $1', [watcher.userId])).length !== 1) wrong.push('nobody was told of a higher price on an older order');
  const approved = await d.approve(o.docId, buyer);
  if (approved.status !== 200) wrong.push(`approving an older order answered ${brief(approved)}, expected 200`);
  const after = await d.f.action(o.reqId, 'receive_items');
  if (after.status !== 200) wrong.push(`«receive_items» after the approval answered ${after.status} ${String(after.error)}, expected 200`);
}
