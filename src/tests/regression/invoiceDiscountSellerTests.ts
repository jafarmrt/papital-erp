import { eq } from 'drizzle-orm';
import { orm } from '../../db/drizzle.js';
import { crmLeads, personnel } from '../../db/schema.js';
import type { UnderListNotice } from '../../lib/invoices/underListPrice.js';
import { NO_SELLER_LABEL } from '../../lib/reports/saleSeller.js';
import type { SalesReport } from '../../lib/reports/salesReport.js';
import { ItemPricingService } from '../../services/items/itemPricing.service.js';
import { closeDocumentWorkflow } from '../fixtures/documentWorkflow.js';
import type { Harness, ShouldRun } from '../security/workflowTestHarness.js';
import type { TestCaseResult } from '../types.js';
import { daysBefore, expectEqual } from './agingTestKit.js';
import { salesWorld } from './documentDueDateTests.js';
import { brief, docVersion } from './documentEntryTests.js';
import { created, moneyAndStockOf } from './documentProjectLinkTests.js';
import { runReservationCases } from './stockReservationTests.js';

/**
 * v12 evaluation: a percent discount on a line, on the whole invoice and always for a customer; the seller of a sales document
 * in the list and the sales report; and the notice of a sale under the list price of its day. Through the real Express routes.
 */
export async function runInvoiceDiscountSellerTests(shouldRun: ShouldRun): Promise<TestCaseResult[]> {
  return runReservationCases(shouldRun, [
    ['reg_invoice_discount_percent',
      'v12: the server makes the discount amount of a line from its own percent or that of the whole invoice, VAT and the voucher follow it, and an amount or a written zero stays as it is',
      ['documents', 'sales', 'v12'], percentCase],
    ['reg_customer_discount_percent',
      'v12: the usual discount percent of a customer is kept and answered to the invoice form, and a document takes only the percent it was sent with',
      ['documents', 'customers', 'v12'], customerCase],
    ['reg_document_seller',
      'v12: a sales document names its seller, takes the one of its sales file without a choice, changes it over its version, and the sales report counts the sale, its return and its correction for them',
      ['documents', 'reports', 'permission', 'v12'], sellerCase],
    ['reg_invoice_under_list_price',
      'v12: a sale under the lowest list price of its own day is said, never refused; the usual discount of the customer and the last decimal are no reason',
      ['documents', 'sales', 'permission', 'v12'], underListCase],
  ]);
}

interface StoredLine { discount: string; percent: string | null }
const codeOf = (res: { body?: unknown }) => String((res.body as { code?: unknown } | undefined)?.code ?? '');
const percentText = (value: unknown) => (value === null || value === undefined ? 'none' : String(Number(value)));
const storedLines = async (h: Harness, id: number) =>
  (await h.q('SELECT discount::text AS discount, discount_percent::text AS percent FROM document_items WHERE document_id = $1 AND is_deleted = 0 ORDER BY id', [id])) as unknown as StoredLine[];
const linesText = (lines: StoredLine[]) => lines.map(l => `${Number(l.discount)}/${percentText(l.percent)}`).join(' ');

async function percentCase(h: Harness, wrong: string[]): Promise<string> {
  const { f, item, customer } = await salesWorld(h);
  const buyer = await customer('percent');
  const line = (extra: Record<string, unknown> = {}) => ({ itemId: item, quantity: 3, unit_price: 33_335, location: f.wh, ...extra });
  const body = (items: unknown[], extra: Record<string, unknown> = {}, status = 'final') => f.doc('invoice', status, items as never, { partyId: buyer.id, buyer_name: buyer.name, ...extra });

  // 3 × 33,335 = 100,005: 7.5 percent is 7,500.375, a whole rial; an own percent, an own amount and a written 0 win over the invoice
  const mixed = await created(h, body([line(), line({ discountPercent: 12.5 }), line({ discount: 500 }), line({ discount: 0 })], { discountPercent: 7.5, vatPercent: 10 }));
  expectEqual(wrong, 'the lines', linesText(await storedLines(h, mixed)), '7500/7.5 12501/12.5 500/none 0/none');
  const [doc] = await h.q('SELECT discount_percent::text AS percent, vat_amount::text AS vat FROM documents WHERE id = $1', [mixed]);
  const net = 4 * 100_005 - 7_500 - 12_501 - 500;
  expectEqual(wrong, 'the percent and the VAT of the invoice', `${percentText(doc.percent)} ${Number(doc.vat)}`, `7.5 ${Math.round(net / 10)}`);
  const [voucher] = await h.q(`SELECT SUM(i.debit)::float8 AS debit, SUM(i.credit)::float8 AS credit, COUNT(*) FILTER (WHERE i.debit = $2)::int AS owed
    FROM journal_vouchers v JOIN journal_voucher_items i ON i.voucher_id = v.id WHERE v.source_document_id = $1 AND i.is_deleted = 0`, [mixed, net + Math.round(net / 10)]);
  if (!voucher.debit || voucher.debit !== voucher.credit || voucher.owed !== 1) wrong.push(`the voucher is not of the discounted amount: ${JSON.stringify(voucher)}`);
  const read = (await h.get(`/api/documents/${mixed}`)).body as { discountPercent: number; payableAmount: number; items: Array<{ discount: number; discountPercent: number | null }> };
  expectEqual(wrong, 'the answer of the document', [read.discountPercent, read.payableAmount, ...read.items.map(i => `${i.discount}/${i.discountPercent ?? 'none'}`)].join(' '),
    `7.5 ${net + Math.round(net / 10)} 7500/7.5 12501/12.5 500/none 0/none`);

  const euro = await created(h, body([{ itemId: item, quantity: 2, unit_price: 12.345, location: f.wh, discountPercent: 5 }], { currency: 'EUR', exchangeRate: 700_000 }));
  expectEqual(wrong, 'a euro line keeps its decimals', linesText(await storedLines(h, euro)), '1.2345/5');
  const whole = await created(h, body([line()], { discountPercent: 100 }, 'proforma'));
  expectEqual(wrong, 'the whole price', linesText(await storedLines(h, whole)), '100005/100');

  // a line in the second unit: the percent is of the price as it was written
  await h.q("UPDATE items SET second_unit = 'box', second_unit_ratio = 0.083333333333 WHERE id = $1", [item]);
  const boxes = await h.post('/api/documents', body([{ itemId: item, quantity: 2, unit_price: 1_000_001, location: f.wh, enteredUnit: 'box', enteredRatio: 0.083333333333 }], { discountPercent: 10 }));
  const boxId = Number((boxes.body as { docId?: unknown }).docId);
  if (boxId) expectEqual(wrong, 'a line in the second unit', linesText(await storedLines(h, boxId)), '200000/10');
  else wrong.push(`a line in the second unit answered ${brief(boxes)}`);

  // an edited proforma: a new percent comes with the lines it moves, and one that is not named stays
  const proforma = await created(h, body([line(), line({ discount: 500 })], { discountPercent: 10 }, 'proforma'));
  const edit = async (extra: Record<string, unknown>) => h.put(`/api/documents/${proforma}`, { ...body([line(), line({ discount: 500 })], {}, 'proforma'), version: await docVersion(h, proforma), ...extra });
  for (const [what, extra, expected] of [
    ['an edit that does not name the percent', {}, '10001/10 500/none'], ['another percent', { discountPercent: 20 }, '20001/20 500/none'], ['no percent', { discountPercent: null }, '0/none 500/none'],
  ] as const) {
    const res = await edit(extra);
    if (res.status !== 200) wrong.push(`${what} answered ${brief(res)}, expected 200`);
    expectEqual(wrong, what, linesText(await storedLines(h, proforma)), expected);
  }
  const alone = await edit({ discountPercent: 5, items: undefined });
  if (alone.status !== 422 || codeOf(alone) !== 'DISCOUNT_PERCENT_NEEDS_LINES') wrong.push(`a percent without its lines answered ${brief(alone)}, expected 422 DISCOUNT_PERCENT_NEEDS_LINES`);
  await edit({ discountPercent: 10 });
  await closeDocumentWorkflow(proforma);
  const final = await h.put(`/api/documents/${proforma}/finalize`, { vatPercent: 10 });
  const [finalized] = await h.q('SELECT status, vat_amount::float8 AS vat FROM documents WHERE id = $1', [proforma]);
  expectEqual(wrong, 'the finalized proforma', `${final.status} ${finalized.status} ${finalized.vat} ${linesText(await storedLines(h, proforma))}`, `200 final ${Math.round((200_010 - 10_001 - 500) / 10)} 10001/10 500/none`);

  const before = Number((await h.q('SELECT count(*)::int AS n FROM documents'))[0].n);
  for (const [what, send, code] of [
    ['a percent above 100', body([line({ discountPercent: 101 })]), ''],
    ['a percent below zero', body([line()], { discountPercent: -1 }), ''],
    ['a percent that is no number', body([line()], { discountPercent: 'ten' }), ''],
    ['a percent of a purchase', f.doc('receipt', 'final', [line({ discountPercent: 5 })] as never), 'DISCOUNT_PERCENT_TYPE'],
    ['a percent of a whole purchase', f.doc('receipt', 'final', [line()] as never, { discountPercent: 5 }), 'DISCOUNT_PERCENT_TYPE'],
    ['an amount above its line', body([line({ discount: 100_006 })], { discountPercent: 5 }), ''],
  ] as const) {
    const res = await h.post('/api/documents', send);
    if (![400, 422].includes(res.status) || (code && codeOf(res) !== code)) wrong.push(`${what} answered ${brief(res)}, expected a refusal ${code}`);
  }
  expectEqual(wrong, 'documents after the refusals', Number((await h.q('SELECT count(*)::int AS n FROM documents'))[0].n), before);
  if (await h.q('UPDATE documents SET discount_percent = 101 WHERE id = $1 RETURNING id', [proforma]).then(() => true, () => false)) wrong.push('the database took 101 percent');

  // the correction window starts from the percent, and its own discount percent leaves the invoice's column as it was written
  const sheetUrl = `/api/documents/${mixed}/sales-corrections`;
  const sheet = (await h.get(sheetUrl)).body as { lines: Array<{ discount: number; discountPercent: number | null }> };
  expectEqual(wrong, 'the sheet of the correction', sheet.lines.map(l => `${l.discount}/${l.discountPercent ?? 'none'}`).join(' '), '7500/7.5 12501/12.5 500/none 0/none');
  return 'the amount of every percent is the server\'s, in whole rials and four decimals of a foreign currency, and the VAT is of what is left';
}

async function customerCase(h: Harness, wrong: string[]): Promise<string> {
  const { f, item } = await salesWorld(h);
  const post = async (body: Record<string, unknown>) => {
    const res = await h.post('/api/customers', { phone: '', ...body });
    if (res.status !== 200 && res.status !== 201) throw new Error(`setup: a customer answered ${brief(res)}`);
    return (await h.q('SELECT id, name, discount_percent::text AS percent FROM customers WHERE name = $1', [body.name]))[0] as { id: number; name: string; percent: string | null };
  };
  const buyer = await post({ name: `colleague ${h.tag}`, partyType: 'customer', discountPercent: 12.5 });
  const plain = await post({ name: `no percent ${h.tag}`, partyType: 'customer' });
  const supplier = await post({ name: `percent supplier ${h.tag}`, partyType: 'supplier', discountPercent: 10 });
  expectEqual(wrong, 'the stored percents', [buyer, plain, supplier].map(p => percentText(p.percent)).join(), '12.5,none,none');
  for (const bad of [-1, 101, 'much']) {
    const res = await h.post('/api/customers', { name: `bad ${String(bad)} ${h.tag}`, partyType: 'customer', discountPercent: bad });
    if (res.status !== 400 && res.status !== 422) wrong.push(`${String(bad)} percent answered ${brief(res)}, expected a refusal`);
  }
  const picker = await h.sessionWith(['documents.create']);
  const options = (await h.get(`/api/customers/options?search=${encodeURIComponent(buyer.name)}`, picker)).body as { data?: Array<{ id: number; discountPercent: number | null }> } | Array<{ id: number; discountPercent: number | null }>;
  const picked = (Array.isArray(options) ? options : options.data ?? []).find(o => o.id === buyer.id);
  expectEqual(wrong, 'what the invoice form reads', picked?.discountPercent, 12.5);

  // the server never gives it by itself: a screen that proposes it sends it, and a request without it has no discount
  const line = [{ itemId: item, quantity: 1, unit_price: 5_000, location: f.wh }];
  const id = await created(h, f.doc('invoice', 'final', line, { partyId: buyer.id, buyer_name: buyer.name }));
  expectEqual(wrong, 'an invoice that names no percent', linesText(await storedLines(h, id)), '0/none');

  const save = async (extra: Record<string, unknown>) => {
    const [{ version }] = await h.q('SELECT version FROM customers WHERE id = $1', [buyer.id]);
    const res = await h.put(`/api/customers/${buyer.id}`, { name: buyer.name, partyType: 'customer', version, ...extra });
    if (res.status !== 200) wrong.push(`an edit of the customer answered ${brief(res)}, expected 200`);
    return percentText((await h.q('SELECT discount_percent::text AS percent FROM customers WHERE id = $1', [buyer.id]))[0].percent);
  };
  expectEqual(wrong, 'the percent after four edits', [await save({}), await save({ discountPercent: 20 }), await save({ partyType: 'supplier' }), await save({ discountPercent: null })].join(), '12.5,20,none,none');
  if (await h.q('UPDATE customers SET discount_percent = -1 WHERE id = $1 RETURNING id', [buyer.id]).then(() => true, () => false)) wrong.push('the database took a percent below zero');
  return 'the usual percent is saved, answered to the form and never applied by the server';
}

const person = async (h: Harness, name: string): Promise<{ id: number; name: string }> => {
  const [row] = await orm.insert(personnel).values({ fullName: `${name} ${h.tag}`, personnelCode: `S-${h.tag}-${name}`.slice(0, 40) } as never).returning({ id: personnel.id, name: personnel.fullName });
  return row;
};

async function sellerCase(h: Harness, wrong: string[]): Promise<string> {
  const { f, item, customer } = await salesWorld(h);
  const buyer = await customer('seller');
  const [one, two] = [await person(h, 'one'), await person(h, 'two')];
  const line = (amount: number, quantity = 1) => [{ itemId: item, quantity, unit_price: amount, location: f.wh }];
  const sale = (amount: number, extra: Record<string, unknown> = {}, quantity = 1) => created(h, f.doc('invoice', 'final', line(amount, quantity), { partyId: buyer.id, buyer_name: buyer.name, ...extra }));
  const stored = async (id: number) => (await h.q('SELECT seller_personnel_id AS id FROM documents WHERE id = $1', [id]))[0]?.id ?? null;
  const lead = async (assigned: number | null) => (await orm.insert(crmLeads).values({ title: `file ${h.tag}`, customerId: buyer.id, customerName: buyer.name, stage: 'proposal', status: 'active', assignedPersonnelId: assigned }).returning({ id: crmLeads.id, version: crmLeads.version }))[0];

  const named = await sale(100_000, { sellerPersonnelId: one.id }, 2);
  const unnamed = await sale(30_000);
  const ofFile = await created(h, f.doc('invoice', 'proforma', line(70_000), { partyId: buyer.id, buyer_name: buyer.name, crmLeadId: (await lead(two.id)).id }));
  const emptied = await created(h, f.doc('invoice', 'proforma', line(70_000), { partyId: buyer.id, buyer_name: buyer.name, crmLeadId: (await lead(two.id)).id, sellerPersonnelId: null }));
  expectEqual(wrong, 'the sellers', [await stored(named), await stored(unnamed), await stored(ofFile), await stored(emptied)].join(), [one.id, null, two.id, null].join());

  // a recorded invoice that is put on a file later takes the seller of the file, unless it names one
  for (const [what, id, expected] of [['one without a seller', await sale(40_000), two.id], ['one with a seller', await sale(1_000, { sellerPersonnelId: one.id }), one.id]] as const) {
    const file = await lead(two.id);
    const res = await h.post(`/api/crm/leads/${file.id}/link-invoice`, { documentId: id, version: file.version });
    if (res.status !== 200) wrong.push(`linking ${what} answered ${brief(res)}, expected 200`);
    expectEqual(wrong, `the seller of ${what} after the link`, await stored(id), expected);
  }

  const url = `/api/documents/${unnamed}/seller`;
  const before = await moneyAndStockOf(h, unnamed);
  const opened = await docVersion(h, unnamed);
  const set = await h.put(url, { sellerPersonnelId: two.id, version: opened });
  if (set.status !== 200 || (set.body as { version?: number }).version !== await docVersion(h, unnamed)) wrong.push(`naming the seller answered ${brief(set)}, expected 200 with the stored version`);
  const stale = await h.put(url, { sellerPersonnelId: null, version: opened });
  if (stale.status !== 409 || codeOf(stale) !== 'OCC_CONFLICT') wrong.push(`an old version answered ${brief(stale)}, expected 409 OCC_CONFLICT`);
  const version = await docVersion(h, unnamed);
  const unknown = await h.put(url, { sellerPersonnelId: 2_000_000_000, version });
  if (unknown.status !== 422 || codeOf(unknown) !== 'DOCUMENT_SELLER_INVALID') wrong.push(`an unknown person answered ${brief(unknown)}, expected 422 DOCUMENT_SELLER_INVALID`);
  const reader = await h.sessionWith(['documents.view', 'documents.create']);
  const refused = await h.put(url, { sellerPersonnelId: null, version }, reader);
  if (refused.status !== 403) wrong.push(`a user without documents.edit answered ${brief(refused)}, expected 403`);
  const same = await h.put(url, { sellerPersonnelId: two.id, version });
  if (same.status !== 200 || await docVersion(h, unnamed) !== version) wrong.push(`the same seller again answered ${brief(same)}, expected 200 and no new version`);
  expectEqual(wrong, 'the seller after the refused changes', await stored(unnamed), two.id);
  if (await moneyAndStockOf(h, unnamed) !== before) wrong.push('the seller moved an amount, a movement or a voucher row');
  expectEqual(wrong, 'activity rows', (await h.q(`SELECT id FROM activity_logs WHERE action = 'UPDATE' AND entity_id = $1 AND details::text LIKE '%sellerPersonnelId%'`, [String(unnamed)])).length, 1);
  const purchase = await h.post('/api/documents', f.doc('receipt', 'final', line(1_000), { sellerPersonnelId: one.id }));
  if (purchase.status !== 422 || codeOf(purchase) !== 'DOCUMENT_SELLER_TYPE') wrong.push(`a purchase with a seller answered ${brief(purchase)}, expected 422 DOCUMENT_SELLER_TYPE`);

  const list = async (sellerId: string | number) => ((await h.get(`/api/documents?limit=100&search=${encodeURIComponent(buyer.name)}&sellerId=${sellerId}`)).body as { data: Array<{ id: number; sellerName: string | null }> }).data;
  const ofOne = await list(one.id);
  expectEqual(wrong, 'the list of the first seller', `${ofOne.length} ${[...new Set(ofOne.map(d => d.sellerName))].join()} ${ofOne.some(d => d.id === named)}`, `2 ${one.name} true`);
  expectEqual(wrong, 'the list without a seller', (await list('none')).map(d => d.id).join(), String(emptied));

  // the return and the correction of an invoice are its seller's
  const back = await h.post('/api/documents', f.doc('return', 'final', line(100_000), { partyId: buyer.id, buyer_name: buyer.name, returnOfDocumentId: named }));
  if (back.status !== 200 && back.status !== 201) wrong.push(`setup: the return answered ${brief(back)}`);
  const sheet = (await h.get(`/api/documents/${unnamed}/sales-corrections`)).body as { version: number; lines: Array<{ documentItemId: number }> };
  const lowered = await h.post(`/api/documents/${unnamed}/sales-corrections`, { version: sheet.version, date: f.today, reason: 'the agreed price', lines: [{ documentItemId: sheet.lines[0].documentItemId, unitPrice: 25_000, discount: 0 }] });
  if (lowered.status !== 201) wrong.push(`setup: the correction answered ${brief(lowered)}`);
  const report = async (query: string, session?: Awaited<ReturnType<Harness['sessionWith']>>) => {
    const res = await h.get(`/api/reports/sales?from=${f.today}&to=${f.today}&partyId=${buyer.id}&${query}`, session);
    if (res.status !== 200) throw new Error(`the sales report answered ${brief(res)}`);
    return res.body as SalesReport;
  };
  const text = (r: SalesReport) => r.rows.map(x => `${x.group.label}:${x.invoiceCount}:${Number(x.netAfterReturns)}`).sort().join(' | ');
  const sums = [`${one.name}:2:101000`, `${two.name}:2:65000`].sort().join(' | ');
  expectEqual(wrong, 'the report by seller', text(await report('groupBy=seller')), sums);
  const plain = await sale(9_000);
  expectEqual(wrong, 'a sale without a seller', text(await report('groupBy=seller&sellerId=none')), `${NO_SELLER_LABEL}:1:9000`);
  expectEqual(wrong, 'the sales of one seller by goods', (await report(`groupBy=item&sellerId=${one.id}`)).totals.netAfterReturns.replace(/\.0+$/, ''), '101000');
  expectEqual(wrong, 'the ledger line of a filtered report', (await report(`sellerId=${one.id}`)).ledgerUnavailable, 'filtered');
  const moved = await h.put(`/api/documents/${named}/seller`, { sellerPersonnelId: two.id, version: await docVersion(h, named) });
  if (moved.status !== 200) wrong.push(`moving the sale answered ${brief(moved)}, expected 200`);
  expectEqual(wrong, 'the report after the sale moved, its return too', text(await report('groupBy=seller')), [`${one.name}:1:1000`, `${two.name}:3:165000`, `${NO_SELLER_LABEL}:1:9000`].sort().join(' | '));
  const charts = await h.get(`/api/reports/sales/charts?from=${f.today}&to=${f.today}&partyId=${buyer.id}&sellerId=none`);
  expectEqual(wrong, 'the charts of a seller filter', `${charts.status} ${Number((charts.body as { total?: string }).total)}`, '200 9000');

  const analyst = await h.sessionWith(['reports.sales']);
  const names = await h.get('/api/documents/sellers', analyst);
  const known = (names.body as Array<{ id: number }>).map(s => s.id);
  if (names.status !== 200 || !known.includes(one.id) || !known.includes(two.id)) wrong.push(`the sellers of the filter answered ${brief(names)}`);
  const stranger = await h.get('/api/documents/sellers', await h.sessionWith(['products.view']));
  if (stranger.status !== 403) wrong.push(`a reader of goods only read the sellers: ${brief(stranger)}`);
  // one who was taken off the personnel list keeps the sales that name them
  await orm.update(personnel).set({ isDeleted: 1 }).where(eq(personnel.id, one.id));
  expectEqual(wrong, 'the sale of a person who was deleted', (await list(one.id)).map(d => d.sellerName).join(), one.name);
  const again = await h.put(`/api/documents/${plain}/seller`, { sellerPersonnelId: one.id, version: await docVersion(h, plain) });
  if (again.status !== 422) wrong.push(`a deleted person was named again: ${brief(again)}`);
  return 'the seller is kept, moved and logged without touching the money, and the report counts returns and corrections for them';
}

async function underListCase(h: Harness, wrong: string[]): Promise<string> {
  const { f, item, customer } = await salesWorld(h);
  const [retail, colleague] = await ItemPricingService.getPricingStrategies();
  const d = (days: number) => daysBefore(f.today, days);
  const priced = async (itemId: number, title: string, price: number, effectiveFrom: string, currency = 'IRR') => {
    const res = await h.post(`/api/items/${itemId}/prices`, { title, price, currency, effectiveFrom });
    if (res.status !== 200) throw new Error(`setup: a price answered ${brief(res)}`);
  };
  const unpriced = await f.item(10);
  await priced(item, retail, 120_000, d(30));
  await priced(item, colleague, 100_000, d(30));
  await priced(item, colleague, 200_000, d(5));
  await priced(unpriced, retail, 2.5, d(30), 'EUR');

  const buyer = await customer('list');
  const usual = await customer('usual');
  await h.q('UPDATE customers SET discount_percent = 10 WHERE id = $1', [usual.id]);
  const notice = async (id: number, session?: Awaited<ReturnType<Harness['sessionWith']>>) => {
    const res = await h.get(`/api/documents/${id}/under-list-price`, session);
    if (res.status !== 200) throw new Error(`the notice answered ${brief(res)}`);
    return res.body as UnderListNotice;
  };
  const sale = (party: { id: number; name: string }, items: Array<Record<string, unknown>>, extra: Record<string, unknown> = {}, status = 'final') =>
    created(h, f.doc('invoice', status, items.map(i => ({ itemId: item, quantity: 3, location: f.wh, ...i })) as never, { partyId: party.id, buyer_name: party.name, date: d(10), ...extra }));
  const shown = async (id: number) => (await notice(id)).lines.map(l => `${l.netUnitPrice}<${l.listPrice}`).join();

  expectEqual(wrong, 'the list price itself', await shown(await sale(buyer, [{ unit_price: 100_000 }])), '');
  expectEqual(wrong, 'a price under the lowest list, and an item without one', await shown(await sale(buyer, [{ unit_price: 99_000 }, { unit_price: 1, itemId: unpriced }])), '99000<100000');
  expectEqual(wrong, 'a discount under the list', await shown(await sale(buyer, [{ unit_price: 120_000, discountPercent: 25 }])), '90000<100000');
  expectEqual(wrong, 'a proforma', await shown(await sale(buyer, [{ unit_price: 90_000 }], {}, 'proforma')), '90000<100000');
  expectEqual(wrong, 'a day before the first price', await shown(await sale(buyer, [{ unit_price: 1_000 }], { date: d(40) }, 'proforma')), '');
  expectEqual(wrong, 'another currency', await shown(await sale(buyer, [{ unit_price: 1 }], { currency: 'USD', exchangeRate: 600_000 })), '');
  expectEqual(wrong, 'a euro price', await shown(await sale(buyer, [{ unit_price: 2.4999, itemId: unpriced }, { unit_price: 2.4, itemId: unpriced }], { currency: 'EUR', exchangeRate: 700_000 })), '2.4999<2.5,2.4<2.5');
  expectEqual(wrong, 'the usual discount of the customer', await shown(await sale(usual, [{ unit_price: 100_000 }], { discountPercent: 10 })), '');
  expectEqual(wrong, 'more than the usual discount', await shown(await sale(usual, [{ unit_price: 100_000 }], { discountPercent: 11 })), '89000<100000');

  const corrected = await sale(buyer, [{ unit_price: 100_000 }]);
  const url = `/api/documents/${corrected}/sales-corrections`;
  const sheet = (await h.get(url)).body as { version: number; lines: Array<{ documentItemId: number }> };
  const lowered = await h.post(url, { version: sheet.version, date: f.today, reason: 'the agreed price', lines: [{ documentItemId: sheet.lines[0].documentItemId, unitPrice: 80_000, discount: 0 }] });
  if (lowered.status !== 201) wrong.push(`setup: the correction answered ${brief(lowered)}`);
  expectEqual(wrong, 'a price corrected under the list', await shown(corrected), '80000<100000');
  expectEqual(wrong, 'the price that started later', await shown(await sale(buyer, [{ unit_price: 110_000 }], { date: f.today })), '110000<120000');
  expectEqual(wrong, 'a purchase', await shown(await created(h, f.doc('receipt', 'final', [{ itemId: item, quantity: 1, unit_price: 10, location: f.wh }]))), '');

  const lowest = async (query: string) => JSON.stringify(((await h.get(`/api/items/prices/lowest?${query}`)).body as Array<{ itemId: number; price: string }>).map(r => [r.itemId, Number(r.price)]));
  expectEqual(wrong, 'the prices the form reads', await lowest(`ids=${item},${unpriced}&date=${d(10)}&currency=IRR`), JSON.stringify([[item, 100_000]]));
  expectEqual(wrong, 'the prices of today', await lowest(`ids=${item}`), JSON.stringify([[item, 120_000]]));
  const approver = await h.sessionWith(['documents.view', 'documents.finalize']);
  expectEqual(wrong, 'who approves the document reads it', (await notice(corrected, approver)).lines.length, 1);
  const viewer = await h.get(`/api/documents/${corrected}/under-list-price`, await h.sessionWith(['documents.view']));
  if (viewer.status !== 403) wrong.push(`a reader without the sale prices answered ${brief(viewer)}, expected 403`);
  const pricesRefused = await h.get(`/api/items/prices/lowest?ids=${item}`, await h.sessionWith(['documents.view']));
  if (pricesRefused.status !== 403) wrong.push(`the lowest prices without a key answered ${brief(pricesRefused)}, expected 403`);
  return 'only a line sold for less than the lowest list price of its own day, less the usual discount, is named';
}
