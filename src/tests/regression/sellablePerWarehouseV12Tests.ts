import { eq } from 'drizzle-orm';
import { TestCaseResult } from '../types.js';
import { orm } from '../../db/drizzle.js';
import { warehouses } from '../../db/schema.js';
import type { Harness, ShouldRun } from '../security/workflowTestHarness.js';
import { closeDocumentWorkflow } from '../fixtures/documentWorkflow.js';
import { brief, docVersion, fixture } from './documentEntryTests.js';
import { createProject, globalSection, runReservationCases } from './stockReservationTests.js';

/**
 * Full review fixes, package 6 (AGENTS.md §4.6, owner's decision of 2026-12-22): the sellable stock of a warehouse is its
 * own stock less the reservations that take from it, and never more than the total less every reservation. Before, a
 * reservation came off the total only, so with stock in a second warehouse the units one buyer held in the first were
 * sold again. Real Express routes and PostgreSQL; each case is red on v12.6.3.
 */
export async function runSellablePerWarehouseV12Tests(shouldRun: ShouldRun): Promise<TestCaseResult[]> {
  return runReservationCases(shouldRun, [
    ['reg_sellable_per_warehouse_manual_v12',
      'v12: a manual sale leaves a warehouse the units its proformas take from it; another warehouse, an inactive one and a project reservation count against the total only; the item lists, the approval window and the health check say the same',
      ['v12', 'package6', 'reservation', 'sellable', 'warehouse'], manualSaleCase],
    ['reg_sellable_per_warehouse_shops_v12',
      'v12: the site sells the last unit of its warehouse once although another warehouse has stock, and the online shop gets the same number',
      ['v12', 'package6', 'reservation', 'sellable', 'storefront', 'woocommerce', 'orders'], shopsCase],
  ]);
}

async function secondWarehouse(name: string) {
  const { createTestWarehouse } = await import('../fixtures/factories.js');
  return createTestWarehouse({ name: `${name} ${Date.now()}` });
}

async function manualSaleCase(h: Harness, wrong: string[]): Promise<string> {
  const f = await fixture(h);
  const other = await secondWarehouse('انبار دوم قابل فروش');
  const sale = (status: string, itemId: number, quantity: number, location: string) =>
    h.post('/api/documents', f.doc('invoice', status, [{ itemId, quantity, unit_price: 5_000, location }]));
  const docId = (res: { body?: unknown }) => Number((res.body as { docId?: unknown })?.docId);
  try {
    // 1) ten units in each warehouse; a proforma holds the ten of the first one
    const a = await f.item(0, 1_000, { [f.wh]: 10, [other.code]: 10 });
    const held = await sale('proforma', a, 10, f.wh);
    if (held.status !== 200) throw new Error(`setup: the proforma answered ${brief(held)}`);

    const listed = async (location: string) => {
      const res = await h.get(`/api/items?search=${encodeURIComponent(String((await h.q('SELECT code FROM items WHERE id = $1', [a]))[0].code))}&location=${location}`);
      return ((res.body as { data?: Array<Record<string, unknown>> }).data ?? []).find(r => Number(r.id) === a) ?? {};
    };
    if (Number((await listed(f.wh)).available_stock) !== 0) wrong.push(`the item list says ${String((await listed(f.wh)).available_stock)} sellable in the warehouse whose ten units are held, expected 0`);
    if (Number((await listed(other.code)).available_stock) !== 10) wrong.push(`the item list says ${String((await listed(other.code)).available_stock)} sellable in the other warehouse, expected 10`);
    const pick = ((await h.get(`/api/items/options?reserved=1&id=${a}`)).body as { data?: Array<Record<string, unknown>> }).data?.[0] ?? {};
    const { getSellableStock } = await import('../../lib/stockAvailability.js');
    const picked = [getSellableStock(pick, f.wh), getSellableStock(pick, other.code)];
    if (picked[0].sellable !== 0 || picked[1].sellable !== 10 || picked[1].reservedElsewhere !== 10) wrong.push(`the invoice form's item: ${JSON.stringify(picked)}, expected 0 and 10 sellable`);
    const { buildGlobalReservations, itemReservationSummary } = await import('../../lib/documents/stockReservations.js');
    const report = (await h.get('/api/inventory/reserved-items')).body as { data?: unknown };
    const rows = buildGlobalReservations((report.data ?? report) as never, []);
    const exits = [f.wh, other.code].map(code => itemReservationSummary(rows, pick as never, '', code).maxAllowedForExit);
    if (exits.join(',') !== '0,10') wrong.push(`the stock document page caps the exits at ${exits.join(' and ')}, expected 0 and 10`);

    const refused = await sale('final', a, 10, f.wh);
    if (refused.status !== 400) wrong.push(`a final invoice of the ten units another buyer's proforma holds answered ${brief(refused)}, expected 400`);
    const message = JSON.stringify(refused.body ?? '');
    if (refused.status === 400 && !message.includes('قابل فروش: ۰')) wrong.push(`the refusal does not say that none is sellable: ${message.slice(0, 300)}`);
    const elsewhere = await sale('final', a, 10, other.code);
    if (elsewhere.status !== 200) wrong.push(`a final invoice of the ten free units of the other warehouse answered ${brief(elsewhere)}, expected 200`);
    await closeDocumentWorkflow(docId(held));
    const finalize = await h.put(`/api/documents/${docId(held)}/finalize`, { version: await docVersion(h, docId(held)) });
    if (finalize.status !== 200) wrong.push(`the proforma that held its units answered ${brief(finalize)} at its finalize, expected 200`);
    if (await f.stock(a) !== 0 || await f.stock(a, other.code) !== 0) wrong.push(`stock left: ${await f.stock(a)} and ${await f.stock(a, other.code)}, expected 0 and 0`);

    // 2) a line of a document without its own warehouse is held in the default one; the approval window reads the same
    const b = await f.item(0, 1_000, { [f.wh]: 4, [other.code]: 9 });
    const plain = await h.post('/api/documents', f.doc('invoice', 'proforma', [{ itemId: b, quantity: 3, unit_price: 5_000 }]));
    if (plain.status !== 200) throw new Error(`setup: the proforma without a warehouse answered ${brief(plain)}`);
    const draft = await sale('draft', b, 2, f.wh);
    const lineStock = ((await h.get(`/api/documents/${docId(draft)}/line-stock`)).body as { data?: Array<Record<string, unknown>> }).data?.[0];
    if (lineStock?.sellable !== 1 || lineStock?.locationStock !== 4 || lineStock?.reservedForOthers !== 3) wrong.push(`the approval window's stock: ${JSON.stringify(lineStock)}, expected 1 sellable of 4 with 3 held`);

    // 3) a project reservation names no warehouse: it comes off the total only
    const c = await f.item(0, 1_000, { [f.wh]: 2, [other.code]: 8 });
    const [row] = await h.q('SELECT code, name FROM items WHERE id = $1', [c]);
    await createProject(h, { sections: globalSection([{ itemCode: row.code, name: row.name, unit: 'عدد', requiredQty: 7 }]), manualPurchaseItems: [], isFinalized: true });
    const fromFirst = await sale('final', c, 2, f.wh);
    if (fromFirst.status !== 200) wrong.push(`two units of the first warehouse beside a project's seven of ten answered ${brief(fromFirst)}, expected 200`);
    const tooMany = await sale('final', c, 2, other.code);
    if (tooMany.status !== 400) wrong.push(`two more units (one is free of the project) answered ${brief(tooMany)}, expected 400`);

    // one document from both warehouses: each line fits its own warehouse, together they take what the project holds
    const both = await f.item(0, 1_000, { [f.wh]: 5, [other.code]: 5 });
    const [bothRow] = await h.q('SELECT code, name FROM items WHERE id = $1', [both]);
    await createProject(h, { sections: globalSection([{ itemCode: bothRow.code, name: bothRow.name, unit: 'عدد', requiredQty: 4 }]), manualPurchaseItems: [], isFinalized: true });
    const split = (status: string, first: number, second: number) => h.post('/api/documents', f.doc('invoice', status, [
      { itemId: both, quantity: first, unit_price: 5_000, location: f.wh }, { itemId: both, quantity: second, unit_price: 5_000, location: other.code },
    ]));
    const splitDraft = await split('draft', 5, 5);
    const splitStock = ((await h.get(`/api/documents/${docId(splitDraft)}/line-stock`)).body as { data?: Array<Record<string, unknown>> }).data ?? [];
    if (JSON.stringify(splitStock.map(r => r.sellable)) !== '[5,1]') wrong.push(`the approval window of a document from both warehouses: ${JSON.stringify(splitStock)}, expected 5 and 1 sellable`);
    const overBoth = await split('final', 5, 5);
    if (overBoth.status !== 400) wrong.push(`five units from each warehouse beside a project's four of ten answered ${brief(overBoth)}, expected 400`);
    else if (!JSON.stringify(overBoth.body ?? '').includes('قابل فروش: ۱ (پس از ۵ عدد که همین سند از انبارهای دیگر می‌برد)')) wrong.push(`the refusal does not name what the document itself takes: ${JSON.stringify(overBoth.body).slice(0, 400)}`);
    const withinBoth = await split('final', 5, 1);
    if (withinBoth.status !== 200) wrong.push(`the six free units from both warehouses answered ${brief(withinBoth)}, expected 200`);

    // 4) a proforma left on a warehouse that was deactivated later holds nothing in the others, but still counts in the total
    const d = await f.item(0, 1_000, { [f.wh]: 5 });
    const closed = await secondWarehouse('انبار بسته قابل فروش');
    await h.q('INSERT INTO item_warehouse_stocks (item_id, warehouse_id, warehouse_code, current_stock, reserved_stock, version) VALUES ($1, $2, $3, 3, 0, 1)', [d, closed.id, closed.code]);
    const orphan = await sale('proforma', d, 3, closed.code);
    if (orphan.status !== 200) throw new Error(`setup: the proforma of the closed warehouse answered ${brief(orphan)}`);
    await orm.update(warehouses).set({ isActive: 0 }).where(eq(warehouses.id, closed.id));
    const five = await sale('final', d, 5, f.wh);
    if (five.status !== 200) wrong.push(`the five units of the open warehouse beside a proforma of a closed one answered ${brief(five)}, expected 200`);

    // 5) the health check lists an item whose proformas hold more than their warehouse has, although the total covers them
    const e = await f.item(0, 1_000, { [f.wh]: 2, [other.code]: 20 });
    if ((await sale('proforma', e, 5, f.wh)).status !== 200) throw new Error('setup: the proforma above its warehouse stock');
    const { buildOverReservedHealthTest, findOverReservedItems } = await import('../../services/projects/projectReservationHealth.js');
    const over = (await findOverReservedItems()).filter(r => r.itemId === e || r.itemId === b);
    if (over.length !== 1 || over[0].itemId !== e || over[0].warehouses.length !== 1 || over[0].warehouses[0].stock !== 2 || over[0].warehouses[0].reserved !== 5) {
      wrong.push(`the over-reserved list: ${JSON.stringify(over)}, expected the item with 5 held of 2 in one warehouse`);
    }
    const line = buildOverReservedHealthTest(over).items?.[0]?.subtitle ?? '';
    if (over.length === 1 && !line.includes(over[0].warehouses[0].name)) wrong.push(`the health line does not name the warehouse: ${line}`);
  } finally {
    await h.q('UPDATE warehouses SET is_active = 0 WHERE id = $1', [other.id]);
  }
  return 'with ten units in each of two warehouses and a proforma of ten in the first, a sale of ten from the first is refused, the other ten sell and the proforma finalizes; project and closed-warehouse reservations count in the total only';
}

async function shopsCase(h: Harness, wrong: string[]): Promise<string> {
  const { openSiteShop } = await import('../fixtures/siteShop.js');
  const { shopSellableStocks } = await import('../../services/woocommerce/shopWarehouse.js');
  const f = await fixture(h);
  const store = await secondWarehouse('انبار پشتیبان سایت');
  const tag = `${h.tag}7`;
  const shop = await openSiteShop(tag, { warehouseCode: f.wh });
  try {
    const item = await f.item(0, 1_000, { [f.wh]: 1, [store.code]: 10 });
    const slug = `last-unit-${tag}`;
    await shop.publish(item, slug, '12500000');
    const before = [await shop.unitsOf(slug), (await shopSellableStocks(orm, [item])).sellable.get(item)];
    if (before.join(',') !== '1,1') wrong.push(`before an order the two shops say ${before.join(' and ')}, expected 1 and 1`);
    const first = await shop.order(`0912${tag}`, slug, 'first');
    if (first.status !== 201) throw new Error(`setup: the first order answered ${brief(first)}`);
    const after = [await shop.unitsOf(slug), (await shopSellableStocks(orm, [item])).sellable.get(item)];
    if (after.join(',') !== '0,0') wrong.push(`after the last unit's order the two shops say ${after.join(' and ')}, expected 0 and 0`);
    const second = await shop.order(`0913${tag}`, slug, 'second');
    if (second.status !== 409 || (second.body as { code?: string }).code !== 'STOREFRONT_OUT_OF_STOCK') wrong.push(`a second order of the same unit answered ${brief(second)}, expected 409 STOREFRONT_OUT_OF_STOCK`);
  } finally {
    await shop.close();
    await h.q('UPDATE warehouses SET is_active = 0 WHERE id = $1', [store.id]);
  }
  return 'one unit in the shop warehouse and ten in another: the first order takes the unit, both shops then say 0 and a second order is refused';
}
