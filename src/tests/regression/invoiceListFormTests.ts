import { eq } from 'drizzle-orm';
import { orm } from '../../db/drizzle.js';
import { documents } from '../../db/schema.js';
import { PAPER_NUMBERS_DIFFER, type StockImportResult, type StockImportRow } from '../../lib/historyImport/stockHistoryImport.js';
import { defaultDueDay } from '../../lib/transactions/documentDueDate.js';
import { createTestCustomer, createTestItem } from '../fixtures/factories.js';
import type { TestCaseResult } from '../types.js';
import type { Harness, ShouldRun } from '../security/workflowTestHarness.js';
import { closeDocumentWorkflow } from '../fixtures/documentWorkflow.js';
import { daysBefore, expectEqual } from './agingTestKit.js';
import { brief, docVersion, fixture } from './documentEntryTests.js';
import { correctPrice, salesWorld, storedDueDate } from './documentDueDateTests.js';
import { assertNoProblems, inFiscalSandbox, runCase, sandboxAdminClient } from './fiscalClosingTests.js';
import { postTo } from './historyImportPurchaseRefsV11Tests.js';
import { created, moneyAndStockOf } from './documentProjectLinkTests.js';
import { runReservationCases } from './stockReservationTests.js';

/**
 * v12 evaluation: the cards above the document list add up the whole filter, a sales document keeps the number of its paper
 * invoice, and the payment days of a customer fill the due day of its invoices. Through the real Express routes.
 */
export async function runInvoiceListFormTests(shouldRun: ShouldRun): Promise<TestCaseResult[]> {
  const results = await runReservationCases(shouldRun, [
    ['reg_document_list_summary',
      'v12: the totals above the document list are of every document of the filter, by the payable amounts of its rows, whatever the page is',
      ['documents', 'v12'], summaryCase],
    ['reg_document_paper_number',
      'v12: a sales document keeps the number of its paper invoice, takes it later over its version, is found by it, and no amount, stock or voucher moves',
      ['documents', 'permission', 'v12'], paperNumberCase],
    ['reg_customer_payment_days',
      'v12: a final sales invoice nobody wrote a due day on takes it from the payment days of its customer; a written or emptied day, a proforma, a purchase and recorded invoices stay',
      ['documents', 'customers', 'due_date', 'v12'], paymentDaysCase],
  ]);
  const id = 'reg_import_paper_number';
  if (shouldRun(id, 'v12', 'documents', 'sales')) {
    await runCase(results, id, 'v12: an invoice of the Excel history keeps the paper number one of its lines names and takes the due day of its customer; lines that name two are refused', () => inFiscalSandbox(importCase));
  }
  return results;
}

async function importCase(): Promise<string> {
  const admin = await sandboxAdminClient();
  const newItem = () => createTestItem({ type: 'product', stocks: {}, weightedAverageCost: 0 });
  const items = [await newItem(), await newItem()];
  const customer = await createTestCustomer({ partyType: 'customer', paymentDays: 30 } as never);
  const sale = (rowNo: number, invoiceRef: string, paperNumber?: string): StockImportRow =>
    ({ rowNo, sheet: 'sales', date: '1405-05-01', kind: 'sale', itemCode: items[rowNo % 2].code, quantity: String(rowNo), unitPrice: String(100_000 * rowNo), invoiceRef, customerId: customer.id, ...(paperNumber ? { paperNumber } : {}) });
  const send = (rows: StockImportRow[]) => postTo<StockImportResult>(admin, '/api/inventory/history-import', rows, true);
  const done = await send([...items.map((item, i): StockImportRow => ({ rowNo: 20 + i, sheet: 'stock', date: '1405-01-01', kind: 'opening', itemCode: item.code, quantity: '99', unitCost: '1000' })), sale(3, '50'), sale(4, '50', '۱۲۰')]);
  const [stored] = await orm.select({ paperNumber: documents.paperNumber, dueDate: documents.dueDate, date: documents.date }).from(documents)
    .where(eq(documents.refNumber, String(done.rows.find(r => r.rowNo === 3)?.created?.[0])));
  const due = defaultDueDay(String(stored?.date).slice(0, 10), 30);
  const wrong = [];
  if (!done.committed || stored?.paperNumber !== '120' || stored.dueDate !== due) wrong.push(`the invoice holds ${JSON.stringify(stored)}, expected the paper number 120 and the due day ${due}: ${JSON.stringify(done.rows).slice(0, 600)}`);
  const two = await send([sale(5, '51', '120'), sale(6, '51', '121')]).catch((err: unknown) => ({ committed: false, rows: [], refused: String(err) }));
  if (two.committed) wrong.push('an invoice with two paper numbers was recorded');
  if (!JSON.stringify(two).includes(PAPER_NUMBERS_DIFFER)) wrong.push(`two paper numbers answered ${JSON.stringify(two).slice(0, 300)}`);
  assertNoProblems(wrong);
  return `the invoice of the sheet holds the paper number ${stored?.paperNumber} and is due on ${stored?.dueDate}`;
}

interface Row { id: number; type: string; status: string; currency: string; payableAmount: number; remainingAmount: number; dueDate: string | null; amountsHidden?: boolean }
type Session = Awaited<ReturnType<Harness['sessionWith']>>;
const codeOf = (res: { body?: unknown }) => String((res.body as { code?: unknown } | undefined)?.code ?? '');
const daysAfter = (iso: string, days: number) => daysBefore(iso, -days);
const sorted = (totals: unknown) => JSON.stringify(Object.entries((totals ?? {}) as Record<string, number>).sort());

async function summaryCase(h: Harness, wrong: string[]): Promise<string> {
  const { f, item, customer, invoice, receipt } = await salesWorld(h);
  const d = (days: number) => daysBefore(f.today, days);
  const buyer = await customer('summary');
  const line = (unit_price: number, discount = 0, quantity = 1) => [{ itemId: item, quantity, unit_price, discount, location: f.wh }];
  const sale = (lines: unknown[], extra: Record<string, unknown>) => created(h, f.doc('invoice', 'final', lines as never, { partyId: buyer.id, buyer_name: buyer.name, date: d(20), ...extra }));
  await sale([...line(100_000, 5_000, 2), ...line(30_000)], { vatPercent: 10, serviceChargeAmount: 7_000 });
  const part = await invoice(buyer, 200_000, d(20), d(10));
  await receipt(buyer, 150_000, d(5), part);
  await sale(line(0.1), { currency: 'USD', exchangeRate: 600_000, dueDate: d(3) });
  const corrected = `/api/documents/${await sale(line(80_000), {})}/sales-corrections`;
  const sheet = (await h.get(corrected)).body as { version: number; lines: Array<{ documentItemId: number }> };
  const lowered = await h.post(corrected, { version: sheet.version, date: f.today, reason: 'the agreed price', lines: [{ documentItemId: sheet.lines[0].documentItemId, unitPrice: 60_000, discount: 0 }] });
  if (lowered.status !== 201) throw new Error(`setup: a sales correction answered ${brief(lowered)}`);
  await sale(line(0.225), { currency: 'USD', exchangeRate: 600_000 });
  await invoice(buyer, 500_000, d(20), d(10), 'proforma');
  await created(h, f.doc('receipt', 'final', line(40_000), { date: d(20), dueDate: d(3) }));
  // a corrected price is in the total as it is in the row
  await correctPrice(h, await created(h, f.doc('receipt', 'final', [{ itemId: await f.item(0), quantity: 1, unit_price: 10_000, location: f.wh }], { date: d(20) })), 15_000);
  await created(h, f.doc('remittance', 'final', line(0), { buyer_name: buyer.name, date: d(20) }));
  const voided = await h.del(`/api/documents/${await invoice(buyer, 900_000, d(20), null)}`);
  if (voided.status !== 200) throw new Error(`setup: the void answered ${brief(voided)}`);

  const tag = encodeURIComponent(h.tag);
  /** what the rows of the filter say, added up here */
  const byRows = async (query: string, session?: Session) => {
    const res = await h.get(`/api/documents?search=${tag}&limit=100${query}`, session);
    const rows = (res.body as { data: Row[] }).data;
    const add = (of: Row[], amount: (r: Row) => number) => of.filter(r => !r.amountsHidden).reduce<Record<string, number>>((sum, r) => ({ ...sum, [r.currency]: Math.round(((sum[r.currency] ?? 0) + amount(r)) * 1e4) / 1e4 }), {});
    const proformas = rows.filter(r => r.status === 'proforma');
    const sales = rows.filter(r => r.type === 'invoice' && r.status === 'final');
    const purchases = rows.filter(r => r.type === 'receipt' && r.status === 'final');
    const unseen = (of: Row[]) => of.filter(r => r.amountsHidden).length;
    const late = (of: Row[]) => add(of.filter(r => r.dueDate && r.dueDate < f.today && r.remainingAmount > 0.01), r => r.remainingAmount);
    return {
      salesTotals: add(sales, r => r.payableAmount), salesCount: sales.length, purchaseTotals: add(purchases, r => r.payableAmount), purchaseCount: purchases.length, purchasesHidden: unseen(purchases), proformasHidden: unseen(proformas),
      overdueSales: late(sales), overduePurchases: late(purchases), proformaTotals: add(proformas, r => r.payableAmount), proformaCount: proformas.length,
      otherCount: rows.length - sales.length - purchases.length - proformas.length,
    };
  };
  const cards = async (query: string, session?: Session) => {
    const res = await h.get(`/api/documents/summary?search=${tag}${query}`, session);
    if (res.status !== 200) throw new Error(`the totals answered ${brief(res)}`);
    return res.body as Awaited<ReturnType<typeof byRows>>;
  };
  const compare = async (query: string, session?: Session) => {
    const [got, expected] = [await cards(query, session), await byRows(query, session)];
    for (const key of Object.keys(expected) as Array<keyof typeof expected>) expectEqual(wrong, `${key} of «${query}»`, sorted2(got[key]), sorted2(expected[key]));
    return got;
  };
  const whole = await compare('');
  expectEqual(wrong, 'the sales', sorted(whole.salesTotals), sorted({ IRR: 254_500 + 200_000 + 60_000, USD: 0.325 }));
  expectEqual(wrong, 'the purchases', sorted(whole.purchaseTotals), sorted({ IRR: 55_000 }));
  expectEqual(wrong, 'the overdue sales', sorted(whole.overdueSales), sorted({ IRR: 50_000, USD: 0.1 }));
  expectEqual(wrong, 'the counts', [whole.salesCount, whole.purchaseCount, whole.proformaCount, whole.otherCount].join(), '5,2,1,1');
  // the totals answer by the keys of the rows
  const reader = await h.sessionWith(['documents.view']);
  const read = await compare('', reader);
  expectEqual(wrong, 'the cards of documents.view', [sorted(read.purchaseTotals), read.purchaseCount, read.purchasesHidden, sorted(read.salesTotals)].join(), ['[]', 2, 2, sorted(whole.salesTotals)].join());
  expectEqual(wrong, 'the unpaid purchases of documents.view', sorted((await compare('&overdue=true', reader)).overduePurchases), '[]');
  expectEqual(wrong, 'what is left out for a full reader', whole.purchasesHidden + whole.proformasHidden, 0);
  for (const query of ['&type=receipt', '&types=invoice,proforma&status=proforma', '&overdue=true', `&startDate=${d(1)}`, '&type=invoice&status=final']) await compare(query);
  // the page and its size change nothing, and a filter that finds nothing says so
  expectEqual(wrong, 'one row of the second page', JSON.stringify(await cards('&page=2&limit=1')), JSON.stringify(whole));
  const none = (await h.get('/api/documents/summary?search=no-such-document-anywhere')).body as typeof whole;
  expectEqual(wrong, 'an empty list', [none.salesCount, none.otherCount, sorted(none.salesTotals)].join(), '0,0,[]');

  const outsider = await h.sessionWith(['customers.view']);
  const refused = await h.get('/api/documents/summary', outsider);
  if (refused.status !== 403) wrong.push(`a user without the documents answered ${brief(refused)}, expected 403`);
  // a stock counter reads the counts and transfers only, on the totals as on the list
  const counter = await h.sessionWith(['audit.view']);
  for (const query of ['', '?type=invoice', '?types=audit,invoice', '?types=audit,transfer']) {
    const [list, totals] = [await h.get(`/api/documents${query}`, counter), await h.get(`/api/documents/summary${query}`, counter)];
    const expected = query === '?types=audit,transfer' ? '200 ' : '403 DOCUMENT_TYPE_NOT_READABLE';
    for (const [what, res] of [['list', list], ['totals', totals]] as const) expectEqual(wrong, `the ${what} of «${query}» for a stock counter`, `${res.status} ${codeOf(res)}`, expected);
  }
  return `the totals of ${whole.salesCount + whole.purchaseCount + whole.proformaCount + whole.otherCount} documents equal the sum of their rows for six filters`;
}

const sorted2 = (value: unknown) => (typeof value === 'number' ? value : sorted(value));

async function paperNumberCase(h: Harness, wrong: string[]): Promise<string> {
  const f = await fixture(h);
  const line = [{ itemId: await f.item(30, 1_000), quantity: 1, unit_price: 5_000, location: f.wh }];
  const stored = async (id: number) => (await h.q('SELECT paper_number FROM documents WHERE id = $1', [id]))[0]?.paper_number ?? null;
  const number = `K-${h.tag}`;

  const proforma = await created(h, f.doc('invoice', 'proforma', line, { paperNumber: ` ${number} ` }));
  expectEqual(wrong, 'the number of a new proforma', await stored(proforma), number);
  const edit = (extra: Record<string, unknown>) => async () => h.put(`/api/documents/${proforma}`, { ...f.doc('invoice', 'proforma', line), version: await docVersion(h, proforma), ...extra });
  for (const [what, send, expected] of [
    ['an edit that does not name it', edit({ notes: 'x' }), number], ['an edit that empties it', edit({ paperNumber: '' }), null], ['an edit with Persian digits', edit({ paperNumber: '۱۲۳' }), '123'],
  ] as const) {
    const res = await send();
    if (res.status !== 200) wrong.push(`${what} answered ${brief(res)}, expected 200`);
    expectEqual(wrong, what, await stored(proforma), expected);
  }
  await closeDocumentWorkflow(proforma);
  const final = await h.put(`/api/documents/${proforma}/finalize`, {});
  if (final.status !== 200) wrong.push(`finalizing answered ${brief(final)}, expected 200`);
  expectEqual(wrong, 'the number of the finalized one', await stored(proforma), '123');

  const invoice = await created(h, f.doc('invoice', 'final', line));
  const before = await moneyAndStockOf(h, invoice);
  const url = `/api/documents/${invoice}/paper-number`;
  const opened = await docVersion(h, invoice);
  const set = await h.put(url, { paperNumber: number, version: opened });
  const answer = set.body as { paperNumber?: string; version?: number };
  if (set.status !== 200 || answer.paperNumber !== number || answer.version !== await docVersion(h, invoice)) wrong.push(`writing it answered ${brief(set)}, expected 200 with the number and the stored version`);
  const stale = await h.put(url, { paperNumber: null, version: opened });
  if (stale.status !== 409 || codeOf(stale) !== 'OCC_CONFLICT') wrong.push(`an old version answered ${brief(stale)}, expected 409 OCC_CONFLICT`);
  const unread = await h.put(url, { paperNumber: null });
  if (unread.status !== 400) wrong.push(`a change without a version answered ${brief(unread)}, expected 400`);
  const version = await docVersion(h, invoice);
  const long = await h.put(url, { paperNumber: '1'.repeat(51), version });
  if (long.status !== 400 && long.status !== 422) wrong.push(`a number of 51 characters answered ${brief(long)}, expected a refusal`);
  const reader = await h.sessionWith(['documents.view', 'documents.create']);
  const refused = await h.put(url, { paperNumber: null, version }, reader);
  if (refused.status !== 403) wrong.push(`a user without documents.edit answered ${brief(refused)}, expected 403`);
  const same = await h.put(url, { paperNumber: number, version });
  if (same.status !== 200 || await docVersion(h, invoice) !== version) wrong.push(`the same number again answered ${brief(same)}, expected 200 and no new version`);
  expectEqual(wrong, 'the number after the refused changes', await stored(invoice), number);
  if (await moneyAndStockOf(h, invoice) !== before) wrong.push('the paper number moved an amount, a movement or a voucher row');

  const found = (await h.get(`/api/documents?search=${encodeURIComponent(number.toLowerCase())}`)).body as { data: Array<{ id: number; paperNumber: string | null }> };
  expectEqual(wrong, 'what the search finds by the paper number', found.data.map(r => `${r.id}:${r.paperNumber}`).join(), `${invoice}:${number}`);
  const everywhere = (await h.get(`/api/global-search?q=${encodeURIComponent(number)}`)).body as { documents: Array<{ id: number }> };
  expectEqual(wrong, 'what the search of the top bar finds by it', everywhere.documents.map(r => r.id).join(), String(invoice));
  const audits = await h.q(`SELECT id FROM activity_logs WHERE action = 'UPDATE' AND entity_id = $1 AND details::text LIKE '%paperNumber%'`, [String(invoice)]);
  expectEqual(wrong, 'activity rows', audits.length, 1);

  const purchase = await created(h, f.doc('receipt', 'final', line));
  for (const [what, res] of [
    ['a purchase', await h.put(`/api/documents/${purchase}/paper-number`, { paperNumber: number, version: await docVersion(h, purchase) })],
    ['a new purchase', await h.post('/api/documents', f.doc('receipt', 'final', line, { paperNumber: number }))],
  ] as const) if (res.status !== 422 || codeOf(res) !== 'DOCUMENT_PAPER_NUMBER_TYPE') wrong.push(`${what} answered ${brief(res)}, expected 422 DOCUMENT_PAPER_NUMBER_TYPE`);
  const blank = await h.q("UPDATE documents SET paper_number = '  ' WHERE id = $1 RETURNING id", [invoice]).then(() => true, () => false);
  if (blank) wrong.push('the database took a blank paper number');
  return 'the paper number is saved, changed, found and logged, with the money and the stock as they were';
}

async function paymentDaysCase(h: Harness, wrong: string[]): Promise<string> {
  const { f, item } = await salesWorld(h);
  const post = async (body: Record<string, unknown>) => {
    const res = await h.post('/api/customers', { phone: '', ...body });
    if (res.status !== 200 && res.status !== 201) throw new Error(`setup: a customer answered ${brief(res)}`);
    const [row] = await h.q('SELECT id, name, payment_days FROM customers WHERE name = $1', [body.name]);
    return row as { id: number; name: string; payment_days: number | null };
  };
  const buyer = await post({ name: `payment days ${h.tag}`, partyType: 'customer', paymentDays: 30 });
  const plain = await post({ name: `no payment days ${h.tag}`, partyType: 'customer' });
  const both = await post({ name: `both sides ${h.tag}`, partyType: 'both', paymentDays: 0 });
  const supplier = await post({ name: `days supplier ${h.tag}`, partyType: 'supplier', paymentDays: 30 });
  expectEqual(wrong, 'the stored days', [buyer, plain, both, supplier].map(p => p.payment_days ?? 'none').join(), '30,none,0,none');
  for (const bad of [-1, 366, 1.5, 'soon']) {
    const res = await h.post('/api/customers', { name: `bad ${String(bad)} ${h.tag}`, partyType: 'customer', paymentDays: bad });
    if (res.status !== 400 && res.status !== 422) wrong.push(`${String(bad)} days answered ${brief(res)}, expected a refusal`);
  }

  const line = [{ itemId: item, quantity: 1, unit_price: 5_000, location: f.wh }];
  const old = daysBefore(f.today, 10);
  const doc = (party: { id: number; name: string }, extra: Record<string, unknown> = {}, status = 'final') => {
    const body = f.doc('invoice', status, line, { partyId: party.id, buyer_name: party.name, date: old, ...extra });
    return created(h, body);
  };
  const expectDue = async (what: string, id: number, expected: string | null) => expectEqual(wrong, what, await storedDueDate(h, id), expected);
  const byDays = await doc(buyer);
  await expectDue('an invoice without a written day', byDays, daysAfter(old, 30));
  await expectDue('a written day', await doc(buyer, { dueDate: f.today }), f.today);
  await expectDue('a day emptied by hand', await doc(buyer, { dueDate: null }), null);
  await expectDue('a customer without days', await doc(plain), null);
  await expectDue('zero days', await doc(both), old);
  await expectDue('a purchase from a party with days', await created(h, f.doc('receipt', 'final', line, { partyId: both.id, buyer_name: both.name, date: old })), null);

  const finalized = async (extra: Record<string, unknown>) => {
    const id = await doc(buyer, extra, 'proforma');
    await expectDue('a proforma', id, (extra.dueDate as string | undefined) ?? null);
    await closeDocumentWorkflow(id);
    const res = await h.put(`/api/documents/${id}/finalize`, {});
    if (res.status !== 200) throw new Error(`setup: finalizing answered ${brief(res)}`);
    const [row] = await h.q('SELECT date::text AS date, due_date FROM documents WHERE id = $1', [id]);
    return { day: String(row.date).slice(0, 10), due: row.due_date as string | null };
  };
  const later = await finalized({});
  expectEqual(wrong, 'a proforma that became final', later.due, daysAfter(later.day, 30));
  expectEqual(wrong, 'one with a day of its own', (await finalized({ dueDate: daysAfter(f.today, 5) })).due, daysAfter(f.today, 5));

  // the days move later for new invoices only; an edit that does not name them keeps them, and a supplier has none
  const save = async (extra: Record<string, unknown>) => {
    const [{ version }] = await h.q('SELECT version FROM customers WHERE id = $1', [buyer.id]);
    const res = await h.put(`/api/customers/${buyer.id}`, { name: buyer.name, partyType: 'customer', version, ...extra });
    if (res.status !== 200) wrong.push(`an edit of the customer answered ${brief(res)}, expected 200`);
    return ((await h.q('SELECT payment_days FROM customers WHERE id = $1', [buyer.id]))[0].payment_days ?? 'none') as number | string;
  };
  expectEqual(wrong, 'the days after four edits', [await save({}), await save({ paymentDays: 45 }), await save({ partyType: 'supplier' }), await save({ paymentDays: null })].join(), '30,45,none,none');
  await expectDue('a recorded invoice after them', byDays, daysAfter(old, 30));
  const outside = await h.q('UPDATE customers SET payment_days = 400 WHERE id = $1 RETURNING id', [buyer.id]).then(() => true, () => false);
  if (outside) wrong.push('the database took 400 payment days');
  return 'the payment days fill the due day of a final sales invoice nobody wrote one on, and nothing else';
}
