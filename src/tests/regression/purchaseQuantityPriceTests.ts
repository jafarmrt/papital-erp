import { TestCaseResult, makeTestCase } from '../types.js';
import { testSupplier } from '../fixtures/factories.js';
import { createHarness, type Harness, type Row, type ShouldRun } from '../security/workflowTestHarness.js';
import { approvedRequisition, fixture, formRow, type Fixture } from './procurementRequisitionTests.js';

type StockItem = Awaited<ReturnType<Fixture['item']>>;
type Answer = { status: number; body: Row };

/** v12 full review, package 5: the unit of a purchase quantity, and the zero price that means donated goods, on the server */
export async function runPurchaseQuantityPriceTests(shouldRun: ShouldRun): Promise<TestCaseResult[]> {
  const results: TestCaseResult[] = [];
  const cases: Array<[string, string, string[], (h: Harness, wrong: string[]) => Promise<string>]> = [
    ['reg_purchase_unit_v12',
      'v12: a requisition row or an order line written in another unit than its item is refused with the quantity in the item unit; the same unit in another spelling, a row without a unit and a free item name are accepted; before, the unit was replaced and 40 grams were stored as 40 kilograms',
      ['procurement', 'requisition', 'units'], unitCase],
    ['reg_donated_lines_v12',
      'v12: a zero-price line of a receipt or purchase enters stock only when it is said to be donated goods, on every path (direct receipt, order issue, delivery, receive action, finalize); an older order is confirmed at delivery; a donated line with a price, or on another document, is refused',
      ['procurement', 'donated', 'incoming_cost', 'delivery'], donatedCase],
    ['reg_zero_price_receipt_list_v12',
      'v12: the health check lists the final receipt lines without a price that nobody called donated, and only them, and changes nothing',
      ['health', 'donated', 'incoming_cost'], healthListCase],
  ];
  for (const [id, name, tags, run] of cases) {
    if (!shouldRun(id, ...tags)) continue;
    const tStart = Date.now();
    let h: Harness | undefined;
    try {
      h = await createHarness();
      const wrong: string[] = [];
      const details = await run(h, wrong);
      if (wrong.length > 0) throw new Error(wrong.join('; '));
      results.push(makeTestCase({ id, name, layer: 'regression', executionType: 'real_api', passed: true, durationMs: Date.now() - tStart, details }));
    } catch (err) {
      results.push(makeTestCase({
        id, name, layer: 'regression', executionType: 'real_api', passed: false, durationMs: Date.now() - tStart,
        error: err instanceof Error ? err.message : String(err),
      }));
    } finally {
      await h?.cleanup();
    }
  }
  return results;
}

const text = (res: Answer) => `${res.status} ${JSON.stringify(res.body).slice(0, 260)}`;

/** The answer is the refusal `code`, and its message holds each of `parts` */
function refused(wrong: string[], step: string, res: Answer, code: string, parts: string[] = []): void {
  if (res.status !== 422 || res.body?.code !== code) wrong.push(`${step}: expected 422 ${code}, got ${text(res)}`);
  for (const part of parts.filter(p => !String(res.body?.message ?? res.body?.error ?? '').includes(p))) wrong.push(`${step}: "${part}" is not in ${text(res)}`);
}
function answered(wrong: string[], step: string, res: Answer, status: number): void {
  if (res.status !== status) wrong.push(`${step}: expected ${status}, got ${text(res)}`);
}

/** The body the split form sends for one package */
async function orderBody(h: Harness, f: Fixture, lines: Array<Record<string, unknown>>) {
  return { orderGroups: [{ supplierName: await testSupplier(`supplier ${h.tag}`), targetWarehouse: f.wh, docType: 'receipt', status: 'draft', items: lines }] };
}

async function unitCase(h: Harness, wrong: string[]): Promise<string> {
  const f = await fixture(h);
  const clay = await f.item();
  await h.q(`UPDATE items SET unit = 'کیلوگرم' WHERE id = $1`, [clay.id]);
  const row = (requestedQty: number, unit?: string) => ({ ...formRow(clay, requestedQty, 1000), unit });
  const body = (...items: Array<Record<string, unknown>>) => ({ title: `units ${h.tag}`, priority: 'normal', items });
  const count = async () => Number((await h.q(`SELECT count(*)::int AS n FROM purchase_requisitions WHERE title = $1`, [`units ${h.tag}`]))[0].n);

  refused(wrong, 'create in grams', await f.create(body(row(40, 'گرم'))), 'PURCHASE_UNIT_MISMATCH', [clay.name, '۰٫۰۴ کیلوگرم']);
  refused(wrong, 'create in an unrelated unit', await f.create(body(row(3, 'بسته'))), 'PURCHASE_UNIT_MISMATCH', ['بسته', 'کیلوگرم']);
  if (await count() !== 0) wrong.push('a refused requisition was stored');

  // the Arabic spelling and no unit are the item's own unit; a name outside the item list keeps its own
  const mixed = await f.create(body(row(0.04, 'كيلوگرم'), row(2, undefined), { itemName: `free ${h.tag}`, unit: 'ریسه', requestedQty: 3 }));
  answered(wrong, 'create in the item unit', mixed, 201);
  const stored = (await h.q(`SELECT items FROM purchase_requisitions WHERE id = $1`, [mixed.id]))[0]?.items as Array<{ unit: string; requestedQty: number }>;
  if (JSON.stringify(stored?.map(r => [r.unit, r.requestedQty])) !== JSON.stringify([['کیلوگرم', 0.04], ['کیلوگرم', 2], ['ریسه', 3]])) wrong.push(`stored rows ${JSON.stringify(stored)}`);

  const edited = await h.put(`/api/procurement/requisitions/${mixed.id}`, { items: [row(40, 'گرم')] });
  refused(wrong, 'edit into grams', edited, 'PURCHASE_UNIT_MISMATCH');

  const approved = await approvedRequisition(h, f, [row(0.04, 'کیلوگرم')]);
  const convert = async (line: Record<string, unknown>) => h.post(`/api/procurement/requisitions/${approved.id}/convert-to-orders`, await orderBody(h, f, [{ itemId: clay.id, unitPrice: 1000, ...line }]));
  refused(wrong, 'order in grams', await convert({ quantity: 40, unit: 'گرم' }), 'PURCHASE_UNIT_MISMATCH', ['۰٫۰۴ کیلوگرم']);
  const ordered = await convert({ quantity: 0.04, unit: 'کیلوگرم' });
  answered(wrong, 'order in kilograms', ordered, 200);
  const docId = Number((ordered.body?.data as { createdDocuments?: Row[] } | undefined)?.createdDocuments?.[0]?.id);
  answered(wrong, 'deliver', await f.deliver(docId), 200);
  if (await f.stock(clay.id) !== 0.04) wrong.push(`stock after the delivery ${await f.stock(clay.id)}, expected 0.04`);

  // the item's unit is changed after the approval: the quantity, the order limits and the approved price are all in the old
  // unit, so nothing of it is ordered any more and the need goes into a new requisition with its own approval
  const moved = await f.item();
  await h.q(`UPDATE items SET unit = 'گرم' WHERE id = $1`, [moved.id]);
  const inGrams = await approvedRequisition(h, f, [{ ...formRow(moved, 1000, 500), unit: 'گرم' }]);
  await h.q(`UPDATE items SET unit = 'کیلوگرم' WHERE id = $1`, [moved.id]);
  const orderMoved = async (line: Record<string, unknown>, id = inGrams.id) => h.post(`/api/procurement/requisitions/${id}/convert-to-orders`, await orderBody(h, f, [{ itemId: moved.id, unitPrice: 500, ...line }]));
  for (const line of [{ quantity: 1000, unit: 'گرم' }, { quantity: 1000, unit: 'کیلوگرم' }, { quantity: 1000 }, { quantity: 1, unit: 'کیلوگرم' }]) {
    refused(wrong, `order ${JSON.stringify(line)} after the unit changed`, await orderMoved(line), 'REQUISITION_UNIT_CHANGED', [moved.name, 'گرم', 'کیلوگرم', 'درخواست خرید تازه‌ای']);
  }
  await f.action(inGrams.id, 'cancel_order');
  const [old] = await h.q(`SELECT status FROM purchase_requisitions WHERE id = $1`, [inGrams.id]);
  if (old?.status !== 'rejected') wrong.push(`the old requisition is ${String(old?.status)} after its rejection`);
  const again = await approvedRequisition(h, f, [{ ...formRow(moved, 1, 500000), unit: 'کیلوگرم' }]);
  answered(wrong, 'order of the new requisition', await orderMoved({ quantity: 1, unit: 'کیلوگرم', unitPrice: 500000 }, again.id), 200);

  // two requisitions of one item, one written before the unit rule in another unit: the merge never adds grams to kilograms
  const a = await f.create(body(row(1, 'کیلوگرم')));
  const b = await f.create(body(row(500, 'کیلوگرم')));
  await h.q(`UPDATE purchase_requisitions SET items = jsonb_set(items::jsonb, '{0,unit}', '"گرم"') WHERE id = $1`, [b.id]);
  const merged = await h.post('/api/procurement/consolidate', { requisitionIds: [a.id, b.id], title: `merged ${h.tag}` });
  refused(wrong, 'consolidate with an old row in grams', merged, 'PURCHASE_UNIT_MISMATCH', ['۵۰۰ گرم = ۰٫۵ کیلوگرم', 'از نو ثبت']);
  if (Number((await h.q(`SELECT count(*)::int AS n FROM purchase_requisitions WHERE title = $1`, [`merged ${h.tag}`]))[0].n) !== 0) wrong.push('the refused merge was stored');
  answered(wrong, 'write the old row in kilograms', await h.put(`/api/procurement/requisitions/${b.id}`, { items: [row(0.5, 'کیلوگرم')] }), 200);
  answered(wrong, 'consolidate after the edit', await h.post('/api/procurement/consolidate', { requisitionIds: [a.id, b.id], title: `merged ${h.tag}` }), 201);
  const mergedRows = (await h.q(`SELECT items FROM purchase_requisitions WHERE title = $1`, [`merged ${h.tag}`]))[0]?.items as Array<{ unit: string; requestedQty: number }> | undefined;
  if (JSON.stringify(mergedRows?.map(r => [r.unit, r.requestedQty])) !== JSON.stringify([['کیلوگرم', 1.5]])) wrong.push(`merged rows ${JSON.stringify(mergedRows)}`);
  return 'Another unit is refused on create, edit and order with the converted quantity; 0.04 kg arrives as 0.04 kg; a merge never adds grams to kilograms.';
}

/** An item that already has a cost of 700 rials per unit and ten units in stock */
async function costedItem(h: Harness, f: Fixture): Promise<StockItem> {
  const item = await f.item();
  const res = await directReceipt(h, f, [{ itemId: item.id, quantity: 10, unit_price: 700 }]);
  if (res.status !== 200) throw new Error(`opening receipt: ${text(res)}`);
  return item;
}

async function directReceipt(h: Harness, f: Fixture, items: Array<Record<string, unknown>>, extra: Record<string, unknown> = {}) {
  return h.post('/api/documents', {
    docType: 'receipt', status: 'final', refNumber: 'auto', inOut: 'in', date: f.jalaliDate, location: f.wh, buyer_name: await testSupplier(`supplier ${h.tag}`), items, ...extra,
  });
}

const donatedOf = async (h: Harness, docId: number) => (await h.q(`SELECT donated FROM document_items WHERE document_id = $1 AND is_deleted = 0 ORDER BY id`, [docId])).map(r => Number(r.donated));
/** credit of the donated goods income in the live voucher of a document */
const donatedIncome = async (h: Harness, docId: number) => Number((await h.q(
  `SELECT COALESCE(SUM(i.credit), 0)::float8 AS credit FROM journal_voucher_items i JOIN journal_vouchers v ON v.id = i.voucher_id JOIN accounts a ON a.id = i.account_id
   WHERE v.is_deleted = 0 AND i.is_deleted = 0 AND v.source_document_id = $1 AND a.code = '5204'`, [docId]))[0]?.credit ?? 0);

async function donatedCase(h: Harness, wrong: string[]): Promise<string> {
  const f = await fixture(h);
  const bead = await costedItem(h, f);
  const uncosted = await f.item();
  const docIdOf = (res: Answer) => Number(res.body?.docId ?? (res.body?.data as Row | undefined)?.docId ?? 0);

  // direct receipt
  const free = { itemId: bead.id, quantity: 2, unit_price: 0 };
  refused(wrong, 'free receipt line', await directReceipt(h, f, [free]), 'ZERO_PRICE_NOT_DONATED', [bead.name, 'کالای اهدایی']);
  refused(wrong, 'a line whose discount takes the whole price', await directReceipt(h, f, [{ ...free, unit_price: 50, discount: 100 }]), 'ZERO_PRICE_NOT_DONATED');
  refused(wrong, 'donated line with a price', await directReceipt(h, f, [{ ...free, unit_price: 5, donated: true }]), 'DONATED_LINE_HAS_PRICE');
  refused(wrong, 'donated line with a price in a draft', await directReceipt(h, f, [{ ...free, unit_price: 5, donated: true }], { status: 'draft' }), 'DONATED_LINE_HAS_PRICE');
  refused(wrong, 'donated line of an item without a cost', await directReceipt(h, f, [{ itemId: uncosted.id, quantity: 1, unit_price: 0, donated: true }]), 'INCOMING_LINE_WITHOUT_COST');
  refused(wrong, 'donated line of an outflow', await directReceipt(h, f, [{ ...free, donated: true }], { docType: 'remittance', inOut: 'out' }), 'DONATED_LINE_DOCUMENT_TYPE');
  if (await f.stock(bead.id) !== 10) wrong.push(`a refused document moved the stock to ${await f.stock(bead.id)}`);
  const accepted = await directReceipt(h, f, [{ ...free, donated: true }, { itemId: bead.id, quantity: 1, unit_price: 700 }]);
  answered(wrong, 'donated receipt', accepted, 200);
  const direct = docIdOf(accepted);
  if (String(await donatedOf(h, direct)) !== '1,0') wrong.push(`donated marks of the receipt ${String(await donatedOf(h, direct))}`);
  if (await donatedIncome(h, direct) !== 1400) wrong.push(`donated income ${await donatedIncome(h, direct)}, expected 1400`);
  const read = (await h.get(`/api/documents/${direct}`)).body as { items?: Array<{ donated?: boolean }> };
  if (String(read.items?.map(i => i.donated)) !== 'true,false') wrong.push(`the document reads its lines as ${String(read.items?.map(i => i.donated))}`);

  // a draft: the edit that does not mention it keeps the mark of a line still free, and drops it with a price
  const draft = docIdOf(await directReceipt(h, f, [{ ...free, donated: true }], { status: 'draft' }));
  const version = async () => Number((await h.q(`SELECT version FROM documents WHERE id = $1`, [draft]))[0]?.version);
  const edit = async (line: Record<string, unknown>) => h.put(`/api/documents/${draft}`, { version: await version(), items: [{ itemId: bead.id, quantity: 3, ...line }] });
  answered(wrong, 'edit the draft', await edit({ unit_price: 0 }), 200);
  if (String(await donatedOf(h, draft)) !== '1') wrong.push('an edit that says nothing dropped the donated mark');
  answered(wrong, 'price the draft', await edit({ unit_price: 9 }), 200);
  if (String(await donatedOf(h, draft)) !== '0') wrong.push('a priced line kept the donated mark');
  answered(wrong, 'unprice the draft', await edit({ unit_price: 0 }), 200);
  refused(wrong, 'finalize the unsaid draft', await h.put(`/api/documents/${draft}/finalize`, {}), 'ZERO_PRICE_NOT_DONATED');
  answered(wrong, 'finalize with the confirmation', await h.put(`/api/documents/${draft}/finalize`, { donatedItemIds: [bead.id] }), 200);
  if (String(await donatedOf(h, draft)) !== '1') wrong.push('the confirmation while finalizing was not stored');

  // the mark belongs to the lines the user named: a priced line of the same item that loses its price is asked about, and so
  // is a free line added beside a donated one
  for (const [before, after] of [[[0, 700], [0, 0]], [[0], [0, 0]]]) {
    const linesOf = (prices: number[], named: boolean) => prices.map((price, i) => ({ itemId: bead.id, quantity: 2 + i, unit_price: price, ...(named && price === 0 ? { donated: true } : {}) }));
    const mixed = docIdOf(await directReceipt(h, f, linesOf(before, true), { status: 'draft' }));
    const at = Number((await h.q(`SELECT version FROM documents WHERE id = $1`, [mixed]))[0]?.version);
    answered(wrong, 'edit a draft of two lines', await h.put(`/api/documents/${mixed}`, { version: at, items: linesOf(after, false) }), 200);
    refused(wrong, `finalize prices ${String(before)} → ${String(after)}`, await h.put(`/api/documents/${mixed}/finalize`, {}), 'ZERO_PRICE_NOT_DONATED');
  }

  // purchase order
  const issue = async (line: Record<string, unknown>, item = bead) => {
    const req = await approvedRequisition(h, f, [formRow(item, 4, 0)]);
    const res = await h.post(`/api/procurement/requisitions/${req.id}/convert-to-orders`, await orderBody(h, f, [{ itemId: item.id, quantity: 4, unitPrice: 0, unit: 'عدد', ...line }]));
    return { reqId: req.id, res, docId: Number((res.body?.data as { createdDocuments?: Row[] } | undefined)?.createdDocuments?.[0]?.id ?? 0) };
  };
  const unsaid = await issue({});
  refused(wrong, 'order without a price', unsaid.res, 'ZERO_PRICE_NOT_DONATED', [bead.name]);
  if (Number((await h.q(`SELECT count(*)::int AS n FROM documents WHERE procurement_requisition_id = $1`, [unsaid.reqId]))[0].n) !== 0) wrong.push('the refused order was stored');
  refused(wrong, 'donated order of an item without a cost', (await issue({ donated: true }, uncosted)).res, 'INCOMING_LINE_WITHOUT_COST');
  const said = await issue({ donated: true });
  answered(wrong, 'donated order', said.res, 200);
  answered(wrong, 'deliver the donated order', await f.deliver(said.docId), 200);
  if (await donatedIncome(h, said.docId) !== 2800) wrong.push(`donated income of the order ${await donatedIncome(h, said.docId)}, expected 2800`);

  // an order issued before v12: the question is asked at delivery
  const olderOrder = async () => {
    const order = await issue({ donated: true });
    await h.q(`UPDATE document_items SET donated = 0 WHERE document_id = $1`, [order.docId]);
    return order;
  };
  const older = await olderOrder();
  const listed = (await h.get(`/api/procurement/orders?requisitionId=${older.reqId}`)).body as { data?: Array<{ items: Array<{ donated?: boolean; unitPrice: number }> }> };
  if (listed.data?.[0]?.items[0]?.donated !== false) wrong.push(`the order list reads ${JSON.stringify(listed.data?.[0]?.items[0])}`);
  const before = await f.stock(bead.id);
  refused(wrong, 'deliver an older order', await f.deliver(older.docId), 'ZERO_PRICE_NOT_DONATED', [bead.name]);
  refused(wrong, 'receive action on an older order', await f.action(older.reqId, 'receive_items').then(r => ({ status: r.status, body: r })), 'ZERO_PRICE_NOT_DONATED', ['تایید و تحویل به انبار']);
  refused(wrong, 'confirm another item', await h.post(`/api/procurement/orders/${older.docId}/deliver`, { donatedItemIds: [uncosted.id] }), 'ZERO_PRICE_NOT_DONATED');
  answered(wrong, 'an order id beyond the range', await h.post('/api/procurement/orders/99999999999/deliver', {}), 400);
  if (await f.docStatus(older.docId) !== 'draft' || await f.stock(bead.id) !== before) wrong.push('a refused delivery changed the order or the stock');
  answered(wrong, 'deliver with the confirmation', await h.post(`/api/procurement/orders/${older.docId}/deliver`, { donatedItemIds: [bead.id] }), 200);
  if (await f.stock(bead.id) !== before + 4 || String(await donatedOf(h, older.docId)) !== '1') wrong.push(`after the confirmed delivery: stock ${await f.stock(bead.id)}, marks ${String(await donatedOf(h, older.docId))}`);
  const [log] = await h.q(`SELECT details FROM activity_logs WHERE entity_id = $1 AND details->>'operation' = 'DELIVER_PROCUREMENT_ORDER' ORDER BY id DESC LIMIT 1`, [String(older.docId)]);
  if (!JSON.stringify(log?.details ?? {}).includes('"donated":true')) wrong.push(`the audit row does not say donated: ${JSON.stringify(log?.details).slice(0, 300)}`);
  // a priced line is not marked by a confirmation that names its item
  const priced = await issue({ unitPrice: 800 });
  answered(wrong, 'deliver a priced order', await h.post(`/api/procurement/orders/${priced.docId}/deliver`, { donatedItemIds: [bead.id] }), 200);
  if (String(await donatedOf(h, priced.docId)) !== '0') wrong.push('a priced line was marked donated');
  return 'A zero price without «donated» is refused on every path and moves nothing; said or confirmed, the goods enter at their average cost with the donated goods income.';
}

async function healthListCase(h: Harness, wrong: string[]): Promise<string> {
  const f = await fixture(h);
  const bead = await costedItem(h, f);
  const list = async () => {
    const res = await h.get('/api/accounting/reports/health-check');
    const test = (res.body as { tests?: Array<{ id: string; status: string; count: number; scoreImpact: number; items?: Array<{ id: string; title: string; details?: string }> }> }).tests?.find(t => t.id === 'zero_price_receipts');
    if (!test) throw new Error(`the health check has no zero_price_receipts list: ${res.status}`);
    if (test.scoreImpact !== 0 || test.status !== (test.count > 0 ? 'warning' : 'healthy')) wrong.push(`status ${test.status}, count ${test.count}, impact ${test.scoreImpact}`);
    return test;
  };
  const before = await list();
  const receipt = await directReceipt(h, f, [{ itemId: bead.id, quantity: 2, unit_price: 0, donated: true }, { itemId: bead.id, quantity: 1, unit_price: 700 }]);
  const docId = Number(receipt.body?.docId);
  if ((await list()).count !== before.count) wrong.push('a donated line is listed');
  // as an order of v12.6.4 stored it, and once more with its whole price as discount
  await h.q(`UPDATE document_items SET donated = 0 WHERE document_id = $1`, [docId]);
  const after = await list();
  const mine = (after.items ?? []).filter(i => i.title.includes(bead.name));
  if (after.count !== before.count + 1 || mine.length !== 1 || !String(mine[0]?.details).includes('۲ عدد')) wrong.push(`listed ${after.count - before.count}, rows ${JSON.stringify(mine)}`);
  await h.q(`UPDATE document_items SET discount = quantity * unit_price WHERE document_id = $1`, [docId]);
  if ((await list()).count !== before.count + 2) wrong.push('a line whose discount takes the whole price is not listed');
  await h.q(`UPDATE documents SET status = 'draft' WHERE id = $1`, [docId]);
  if ((await list()).count !== before.count) wrong.push('a draft is listed');
  await h.q(`UPDATE documents SET status = 'final' WHERE id = $1`, [docId]);
  // the price correction says that the goods of the first line were really free: the line leaves the list, nothing is booked
  const sheet = (await h.get(`/api/documents/${docId}/price-corrections`)).body as { version: number; lines: Array<{ documentItemId: number; quantity: number }> };
  const free = sheet.lines.find(l => l.quantity === 2);
  const said = await h.post(`/api/documents/${docId}/price-corrections`, {
    version: sheet.version, reason: 'the supplier sent it free', lines: [{ documentItemId: free?.documentItemId, unitPrice: 0, discount: 0, donated: true }],
  });
  answered(wrong, 'marking a listed line free', said, 201);
  if ((await list()).count !== before.count + 1) wrong.push('a line said to be free by a correction is still listed');
  return 'Two unsaid free lines of a final receipt are listed; donated lines, priced lines and drafts are not.';
}
