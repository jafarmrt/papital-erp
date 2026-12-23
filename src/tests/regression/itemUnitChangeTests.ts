import { TestCaseResult, makeTestCase } from '../types.js';
import { createHarness, type Harness, type Row, type ShouldRun } from '../security/workflowTestHarness.js';
import { createTestItem, testSupplier } from '../fixtures/factories.js';
import { importItemFile } from '../fixtures/itemImport.js';
import { approvedRequisition, fixture, formRow } from './procurementRequisitionTests.js';

/** v12 full review, package 5 (04:M1): the unit of an item with stock, movements or open orders never changes silently */
export async function runItemUnitChangeTests(shouldRun: ShouldRun): Promise<TestCaseResult[]> {
  const id = 'reg_item_unit_change_v12';
  if (!shouldRun(id, 'items', 'units', 'excel', 'package5', 'full-review')) return [];
  const name = 'v12: the unit of an item with stock, movements, an open document or an open requisition changes only with the confirmation of the user, and never from Excel; before, 500 grams became 500 kilograms without a word';
  const tStart = Date.now();
  let h: Harness | undefined;
  try {
    h = await createHarness();
    const wrong: string[] = [];
    await unitChangeCase(h, wrong);
    if (wrong.length > 0) throw new Error(wrong.join('; '));
    return [makeTestCase({ id, name, layer: 'regression', executionType: 'real_api', passed: true, durationMs: Date.now() - tStart, details: 'Refused with what is at stake, accepted with the confirmation and written in the audit row; an unused item and another spelling need none.' })];
  } catch (err) {
    return [makeTestCase({ id, name, layer: 'regression', executionType: 'real_api', passed: false, durationMs: Date.now() - tStart, error: err instanceof Error ? err.message : String(err) })];
  } finally {
    await h?.cleanup();
  }
}

const CODE = 'ITEM_UNIT_CHANGE_UNCONFIRMED';

async function unitChangeCase(h: Harness, wrong: string[]): Promise<void> {
  const f = await fixture(h);
  let serial = 0;
  const newItem = async (stock: number, unit: string) => {
    serial += 1;
    const tag = `${h.tag}-${serial}-${Math.floor(Math.random() * 1e5)}`;
    return createTestItem({ type: 'raw_material', code: `UNIT-${tag}`, name: `واحد کالا ${tag}`, unit, weightedAverageCost: 100, stocks: stock > 0 ? { '': stock } : {} } as never);
  };
  const stored = async (id: number) => (await h.q(`SELECT unit, version, name, code, category, current_stock::float8 AS stock FROM items WHERE id = $1`, [id]))[0];
  const edit = async (id: number, unit: string, extra: Row = {}) => {
    const it = await stored(id);
    return h.put(`/api/items/${id}`, { name: it.name, code: it.code, category: it.category, unit, version: it.version, ...extra });
  };
  const refused = async (label: string, id: number, unit: string, expected: Row) => {
    const before = await stored(id);
    const res = await edit(id, unit);
    const body = res.body as Row;
    if (res.status !== 422 || body.code !== CODE) wrong.push(`${label}: expected 422 ${CODE}, got ${res.status} ${JSON.stringify(body).slice(0, 300)}`);
    const details = (body.details ?? {}) as Row;
    for (const [key, value] of Object.entries(expected)) {
      if (JSON.stringify(details[key]) !== JSON.stringify(value)) wrong.push(`${label}: details.${key} is ${JSON.stringify(details[key])}, expected ${JSON.stringify(value)}`);
    }
    if ((await stored(id)).unit !== before.unit) wrong.push(`${label}: the refused unit was stored`);
  };
  const accepted = async (label: string, id: number, unit: string, extra: Row = {}) => {
    const res = await edit(id, unit, extra);
    if (res.status !== 200) wrong.push(`${label}: got ${res.status} ${JSON.stringify(res.body).slice(0, 300)}`);
    if ((await stored(id)).unit !== unit) wrong.push(`${label}: the unit is ${String((await stored(id)).unit)}`);
  };

  // stock: refused with the numbers, stored with the confirmation, the stock untouched
  const pair = await newItem(7, 'جفت');
  await refused('stock', pair.id, 'عدد', { from: 'جفت', to: 'عدد', stock: 7, openDocuments: [], openRequisitions: [] });
  await accepted('stock, confirmed', pair.id, 'عدد', { confirm_unit_change: true });
  if (Number((await stored(pair.id)).stock) !== 7) wrong.push('the confirmed change moved the stock');
  const [log] = await h.q(`SELECT details FROM activity_logs WHERE entity = 'کالا' AND entity_id = $1 AND action = 'UPDATE' ORDER BY id DESC LIMIT 1`, [String(pair.id)]);
  if ((log?.details as Row | undefined)?.unitChangeConfirmed !== true) wrong.push(`the audit row does not name the confirmation: ${JSON.stringify(log?.details).slice(0, 300)}`);
  // another spelling of the same unit, and an item nothing was recorded for, need no confirmation
  const clay = await newItem(2, 'کیلوگرم');
  await accepted('another spelling', clay.id, 'kg');
  const unused = await newItem(0, 'عدد');
  await accepted('unused item', unused.id, 'جفت');

  // an open order and an open requisition count without any stock
  const ordered = await newItem(0, 'گرم');
  const draft = await h.post('/api/documents', {
    docType: 'receipt', status: 'draft', refNumber: 'auto', inOut: 'in', date: f.jalaliDate, location: f.wh, buyer_name: await testSupplier(`supplier ${h.tag}`), items: [{ itemId: ordered.id, quantity: 600, unit_price: 100 }],
  });
  const draftId = Number((draft.body as Row)?.docId ?? ((draft.body as Row)?.data as Row | undefined)?.docId ?? 0);
  const [draftRow] = await h.q(`SELECT ref_number FROM documents WHERE id = $1`, [draftId]);
  await refused('open order', ordered.id, 'کیلوگرم', { stock: 0, openDocuments: [draftRow?.ref_number] });
  const asked = await newItem(0, 'عدد');
  const req = await approvedRequisition(h, f, [formRow(asked, 4, 0)]);
  const [reqRow] = await h.q(`SELECT code FROM purchase_requisitions WHERE id = $1`, [req.id]);
  await refused('open requisition', asked.id, 'جفت', { stock: 0, openRequisitions: [reqRow?.code] });
  await f.action(req.id, 'cancel_order');
  await accepted('after the requisition is rejected', asked.id, 'جفت');
  // sold out: the movements and the average cost are still in the old unit
  const soldOut = await newItem(3, 'عدد');
  const sale = await h.post('/api/documents', {
    docType: 'remittance', status: 'final', refNumber: 'auto', inOut: 'out', date: f.jalaliDate, location: f.wh, buyer_name: await testSupplier(`supplier ${h.tag}`), items: [{ itemId: soldOut.id, quantity: 3, unit_price: 0 }],
  });
  if (sale.status >= 300) wrong.push(`setup: the outflow answered ${sale.status} ${JSON.stringify(sale.body).slice(0, 200)}`);
  await refused('movements without stock', soldOut.id, 'جفت', { stock: 0 });

  // a blank unit is no unit, so it can't be the way around the question
  const blank = await edit(pair.id, ' ');
  if (blank.status !== 400) wrong.push(`a blank unit answered ${blank.status}`);
  // a line taken out of a draft is no use; the product of an open project is one, its material is not
  const removed = await newItem(0, 'گرم');
  const other = await newItem(0, 'گرم');
  const lines = (id: number) => [{ itemId: id, quantity: 5, unit_price: 100 }];
  const draftOf = async (id: number) => {
    const res = await h.post('/api/documents', { docType: 'receipt', status: 'draft', refNumber: 'auto', inOut: 'in', date: f.jalaliDate, location: f.wh, buyer_name: await testSupplier(`supplier ${h.tag}`), items: lines(id) });
    return Number((res.body as Row)?.docId ?? 0);
  };
  const emptied = await draftOf(removed.id);
  const [{ version }] = await h.q(`SELECT version FROM documents WHERE id = $1`, [emptied]);
  const changedDraft = await h.put(`/api/documents/${emptied}`, { version: Number(version), items: lines(other.id) });
  if (changedDraft.status !== 200) wrong.push(`setup: the draft edit answered ${changedDraft.status}`);
  await accepted('item taken out of a draft', removed.id, 'کیلوگرم');
  const planned = await newItem(0, 'جفت');
  const material = await newItem(0, 'گرم');
  const project = await h.post('/api/projects', { title: `unit ${h.tag}`, quantity: 100, unit: 'جفت', products: [{ id: 'p1', item_id: planned.id, item_name: planned.name, quantity: 100, unit: 'جفت' }] });
  const projectId = Number(((project.body as Row).data as Row | undefined)?.id ?? (project.body as Row).id ?? 0);
  await h.q(`UPDATE production_projects SET inventory_control = $2::jsonb WHERE id = $1`, [projectId, JSON.stringify({ sections: [{ id: 's', checkType: 'global', globalItems: [{ itemId: 'm1', itemCode: material.code, name: material.name, unit: 'گرم', requiredQty: 5 }] }] })]);
  const [projectRow] = await h.q(`SELECT project_code FROM production_projects WHERE id = $1`, [projectId]);
  await refused('product of an open project', planned.id, 'عدد', { stock: 0, openProjects: [projectRow?.project_code] });
  await accepted('material of an open project', material.id, 'kg');
  // an old requisition row may hold text where a number belongs, or no remaining quantity
  const old = await newItem(0, 'عدد');
  const oldReq = await approvedRequisition(h, f, [formRow(old, 5, 0)]);
  const setRow = (fields: Row) => h.q(`UPDATE purchase_requisitions SET items = jsonb_build_array(NULL, (items->-1) - 'remainingQty' || $2::jsonb) WHERE id = $1`, [oldReq.id, JSON.stringify(fields)]);
  await setRow({ requestedQty: 5, orderedQty: 2 });
  await refused('old requisition row, partly ordered', old.id, 'جفت', { stock: 0 });
  await setRow({ requestedQty: '', orderedQty: 5 });
  await accepted('old requisition row with an empty quantity', old.id, 'جفت');
  // the later cases of the suite read every live requisition, and the app itself never writes an empty row
  await h.q(`UPDATE purchase_requisitions SET is_deleted = 1 WHERE id = $1`, [oldReq.id]);

  // Excel: the row is refused with the way out; an empty or equal cell changes nothing and is accepted
  const inFile = await newItem(5, 'گرم');
  const fileOf = (unit: string, colour: string) => importItemFile((url, body) => h.post(url, body as Row) as never, { applyStock: false, rows: [{ 'کد کالا': inFile.code, 'نام کالا': inFile.name, 'واحد': unit, 'رنگ': colour }] });
  const changed = await fileOf('کیلوگرم', 'آبی');
  const message = ((changed.body?.errors ?? []) as Array<{ message: string }>).map(e => e.message).join(' ');
  if (!message.includes('۵ گرم') || !message.includes('۵ کیلوگرم') || !message.includes('فرم کالا')) wrong.push(`Excel: the row says «${message}» (${changed.status})`);
  if ((await stored(inFile.id)).unit !== 'گرم') wrong.push('Excel changed the unit of an item with stock');
  const same = await fileOf('گرم', 'سبز');
  if (same.status !== 200 || ((same.body?.errors ?? []) as unknown[]).length > 0) wrong.push(`Excel: the same unit answered ${same.status} ${JSON.stringify(same.body).slice(0, 200)}`);
}
