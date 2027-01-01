import type { TestCaseResult } from '../types.js';
import type { Harness, ShouldRun } from '../security/workflowTestHarness.js';
import { closeDocumentWorkflow } from '../fixtures/documentWorkflow.js';
import { cashLedger, daysBefore, expectAmounts, expectEqual, report } from './agingTestKit.js';
import { brief, docVersion, fixture } from './documentEntryTests.js';
import { created, moneyAndStockOf } from './documentProjectLinkTests.js';
import { runReservationCases } from './stockReservationTests.js';

/**
 * v12 (full review fixes, package 11): the payment due day of a sales or purchase document. The form names it on create and
 * edit, a recorded document takes it later, the document list finds the overdue ones and the aging report adds them up. No
 * amount, stock or voucher moves with it. Through the real Express routes.
 */
export async function runDocumentDueDateTests(shouldRun: ShouldRun): Promise<TestCaseResult[]> {
  return runReservationCases(shouldRun, [
    ['reg_document_due_date_form',
      'v12: a sales or purchase document is saved with the payment due day of its form, an edit keeps, moves or drops it, finalizing keeps it, and a stock document or a day before the document is refused',
      ['documents', 'due_date', 'package11', 'v12'], formCase],
    ['reg_document_due_date_change',
      'v12: a final invoice takes a payment due day later over the version it was read with; its amounts, stock and voucher stay, the change is in the activity log and needs documents.edit',
      ['documents', 'due_date', 'permission', 'package11', 'v12'], changeCase],
    ['reg_document_overdue_list',
      'v12: `overdue=true` lists the final documents past their due day with an unpaid part, after later corrections of its prices, and leaves out the paid, the returned, the ones due today and the proformas',
      ['documents', 'due_date', 'settlement', 'package11', 'v12'], overdueListCase],
    ['reg_aging_past_due_v12',
      'v12: the aging report adds up what is left of the documents past their due day on the report day, beside ages that stay as they were',
      ['documents', 'due_date', 'reports', 'aging', 'package11', 'v12'], agingPastDueCase],
    ['reg_aging_corrected_price_v12',
      'v12: in the aging report a corrected purchase price moves what its own purchase owes, up, back, down and before a void, and settles no other debt of the supplier; neither does a freight cost taken back',
      ['documents', 'due_date', 'purchase_correction', 'reports', 'aging', 'package11', 'v12'], agingCorrectedPriceCase],
  ]);
}

const TYPE_REFUSED = 'DOCUMENT_DUE_DATE_TYPE';
const BEFORE_REFUSED = 'DOCUMENT_DUE_DATE_BEFORE_DOCUMENT';
const codeOf = (res: { body?: unknown }) => String((res.body as { code?: unknown } | undefined)?.code ?? '');
const daysAfter = (iso: string, days: number) => daysBefore(iso, -days);

export async function storedDueDate(h: Harness, docId: number): Promise<string | null> {
  return ((await h.q('SELECT due_date FROM documents WHERE id = $1', [docId]))[0]?.due_date ?? null) as string | null;
}

async function formCase(h: Harness, wrong: string[]): Promise<string> {
  const f = await fixture(h);
  const item = await f.item(30, 1_000);
  const line = [{ itemId: item, quantity: 1, unit_price: 5_000, location: f.wh }];
  const [soon, later] = [daysAfter(f.today, 10), daysAfter(f.today, 40)];

  const proforma = await created(h, f.doc('invoice', 'proforma', line, { dueDate: soon }));
  const expectStored = async (id: number, expected: string | null, what: string) => {
    const got = await storedDueDate(h, id);
    if (got !== expected) wrong.push(`${what} left the due day ${got}, expected ${expected}`);
  };
  await expectStored(proforma, soon, 'a new proforma');
  const read = (await h.get(`/api/documents/${proforma}`)).body as { dueDate?: string };
  if (read.dueDate !== soon) wrong.push(`the document reads the due day ${read.dueDate}, expected ${soon}`);

  const edit = async (extra: Record<string, unknown>) => h.put(`/api/documents/${proforma}`, { ...f.doc('invoice', 'proforma', line), version: await docVersion(h, proforma), ...extra });
  const expectEdit = async (extra: Record<string, unknown>, expected: string | null, what: string) => {
    const res = await edit(extra);
    if (res.status !== 200) wrong.push(`${what} answered ${brief(res)}, expected 200`);
    await expectStored(proforma, expected, what);
  };
  await expectEdit({ notes: 'no due day named' }, soon, 'an edit that does not name it');
  await expectEdit({ dueDate: later }, later, 'an edit to another day');
  await expectEdit({ dueDate: '' }, null, 'an edit that empties it');
  await expectEdit({ dueDate: f.today }, f.today, 'an edit to the day of the document');

  const refused = async (res: { status: number; body?: unknown }, status: number, code: string, what: string) => {
    if (res.status !== status || (code && codeOf(res) !== code)) wrong.push(`${what} answered ${brief(res)}, expected ${status} ${code}`);
  };
  await refused(await edit({ dueDate: daysBefore(f.today, 1) }), 422, BEFORE_REFUSED, 'an edit to a day before the document');
  await refused(await edit({ date: daysAfter(f.today, 1) }), 422, '', 'an edit that moves the document past its due day');
  await expectStored(proforma, f.today, 'the refused edits');

  const count = async () => Number((await h.q('SELECT COUNT(*)::int AS n FROM documents'))[0].n);
  const before = await count();
  await refused(await h.post('/api/documents', f.doc('invoice', 'final', line, { dueDate: daysBefore(f.today, 1) })), 422, BEFORE_REFUSED, 'an invoice due before its own day');
  await refused(await h.post('/api/documents', f.doc('remittance', 'final', line, { dueDate: soon })), 422, TYPE_REFUSED, 'a remittance with a due day');
  const text = await h.post('/api/documents', f.doc('invoice', 'final', line, { dueDate: 'next week' }));
  if (text.status !== 400 && text.status !== 422) wrong.push(`a due day that is no date answered ${brief(text)}, expected a refusal`);
  if (await count() !== before) wrong.push('a refused document was saved');

  await expectEdit({ dueDate: later }, later, 'the last edit of the proforma');
  await closeDocumentWorkflow(proforma);
  const final = await h.put(`/api/documents/${proforma}/finalize`, {});
  if (final.status !== 200) wrong.push(`finalizing the proforma answered ${brief(final)}, expected 200`);
  await expectStored(proforma, later, 'finalizing');

  const purchase = await created(h, f.doc('receipt', 'final', line, { dueDate: soon }));
  await expectStored(purchase, soon, 'a purchase receipt');

  for (const bad of ['', '2026-13-45', '1405/01/01']) {
    const saved = await h.q('UPDATE documents SET due_date = $2 WHERE id = $1 RETURNING id', [purchase, bad]).then(() => true, () => false);
    if (saved) wrong.push(`the database took the due day «${bad}»`);
  }
  return 'the due day of the form is saved, kept, moved and dropped by an edit, kept by finalizing, and checked against the type and day of the document';
}

async function changeCase(h: Harness, wrong: string[]): Promise<string> {
  const f = await fixture(h);
  const item = await f.item(20, 1_000);
  const line = [{ itemId: item, quantity: 2, unit_price: 5_000, location: f.wh }];
  const invoice = await created(h, f.doc('invoice', 'final', line, { vatPercent: 10 }));
  const before = await moneyAndStockOf(h, invoice);
  const url = `/api/documents/${invoice}/due-date`;
  const due = daysAfter(f.today, 30);

  const opened = await docVersion(h, invoice);
  const set = await h.put(url, { dueDate: due, version: opened });
  const answer = set.body as { dueDate?: string; version?: number };
  if (set.status !== 200 || answer.dueDate !== due || answer.version !== await docVersion(h, invoice)) wrong.push(`the due day answered ${brief(set)}, expected 200 with the day and the stored version`);
  if (await storedDueDate(h, invoice) !== due) wrong.push('the due day was not saved');

  const stale = await h.put(url, { dueDate: null, version: opened });
  if (stale.status !== 409 || codeOf(stale) !== 'OCC_CONFLICT') wrong.push(`a change over an old version answered ${brief(stale)}, expected 409 OCC_CONFLICT`);
  const unread = await h.put(url, { dueDate: null });
  if (unread.status !== 400) wrong.push(`a change without the version it was read with answered ${brief(unread)}, expected 400`);
  const noDay = await h.put(url, { dueDate: '1405/11', version: await docVersion(h, invoice) });
  if (noDay.status !== 422) wrong.push(`a text that is no day answered ${brief(noDay)}, expected 422`);
  const early = await h.put(url, { dueDate: daysBefore(f.today, 1), version: await docVersion(h, invoice) });
  if (early.status !== 422 || codeOf(early) !== BEFORE_REFUSED) wrong.push(`a due day before the invoice answered ${brief(early)}, expected 422 ${BEFORE_REFUSED}`);
  const reader = await h.sessionWith(['documents.view', 'documents.create']);
  const refused = await h.put(url, { dueDate: null, version: await docVersion(h, invoice) }, reader);
  if (refused.status !== 403) wrong.push(`a user without documents.edit answered ${brief(refused)}, expected 403`);
  if (await storedDueDate(h, invoice) !== due) wrong.push('a refused change was saved');

  const version = await docVersion(h, invoice);
  const same = await h.put(url, { dueDate: due, version });
  if (same.status !== 200 || await docVersion(h, invoice) !== version) wrong.push(`the same day again answered ${brief(same)} and version ${await docVersion(h, invoice)}, expected 200 and no change`);
  const editor = await h.sessionWith(['documents.edit']);
  const off = await h.put(url, { dueDate: null, version }, editor);
  if (off.status !== 200 || await storedDueDate(h, invoice) !== null) wrong.push(`taking it off answered ${brief(off)}, expected 200 and no due day`);

  if (await moneyAndStockOf(h, invoice) !== before) wrong.push('the due day moved an amount, a movement or a voucher row of the invoice');
  if (await f.stock(item) !== 18) wrong.push(`the stock is ${await f.stock(item)}, expected 18`);
  const audits = await h.q(`SELECT id FROM activity_logs WHERE action = 'UPDATE' AND entity_id = $1 AND details::text LIKE '%dueDate%'`, [String(invoice)]);
  if (audits.length !== 2) wrong.push(`${audits.length} activity rows for one due day set and taken off, expected 2`);

  const remittance = await created(h, f.doc('remittance', 'final', [{ ...line[0], unit_price: 0 }]));
  const stock = await h.put(`/api/documents/${remittance}/due-date`, { dueDate: due, version: await docVersion(h, remittance) });
  if (stock.status !== 422 || codeOf(stock) !== TYPE_REFUSED) wrong.push(`a remittance answered ${brief(stock)}, expected 422 ${TYPE_REFUSED}`);
  return 'a final invoice took a due day and gave it back over its version, with its amounts, stock and voucher as they were';
}

/** a customer, a bank account and the two steps that settle an invoice: a receipt and a return */
export async function salesWorld(h: Harness) {
  const f = await fixture(h);
  const { createTestCustomer } = await import('../fixtures/factories.js');
  const { BankAccountService } = await import('../../services/accounting/treasury/bankAccount.service.js');
  const bank = await BankAccountService.createBankAccount({ title: `ERP-TEST-MARKER due ${h.tag}`, type: 'bank', accountId: await cashLedger(h), initialBalance: 0, currency: 'IRR' });
  const item = await f.item(100, 1_000);
  const customer = async (label: string) => {
    const row = await createTestCustomer({ name: `due day ${label} ${h.tag}`, partyType: 'customer' } as never);
    return { id: Number(row.id), name: String(row.name) };
  };
  type Buyer = Awaited<ReturnType<typeof customer>>;
  const invoice = (buyer: Buyer, amount: number, date: string, dueDate: string | null, status = 'final') =>
    created(h, f.doc('invoice', status, [{ itemId: item, quantity: 1, unit_price: amount, location: f.wh }], { partyId: buyer.id, buyer_name: buyer.name, date, dueDate }));
  const receipt = async (buyer: Buyer, amount: number, date: string, documentId?: number) => {
    const res = await h.post('/api/accounting/treasury', {
      type: 'receipt', method: 'bank_transfer', amount, bankAccountId: bank.id, date, partyType: 'customer', partyId: buyer.id, partyName: buyer.name,
      ...(documentId ? { documentId } : {}),
    });
    if (res.status !== 201) throw new Error(`setup: a receipt answered ${brief(res)}`);
  };
  return { f, item, bank, customer, invoice, receipt };
}

/** corrects the price of the only line of a purchase, as «اصلاح بهای خرید» does */
export async function correctPrice(h: Harness, id: number, unitPrice: number, date?: string): Promise<void> {
  const url = `/api/documents/${id}/price-corrections`;
  const sheet = (await h.get(url)).body as { version: number; lines: Array<{ documentItemId: number }> };
  const corrected = await h.post(url, { version: sheet.version, date, reason: 'the price of the supplier', lines: [{ documentItemId: sheet.lines[0].documentItemId, unitPrice, discount: 0 }] });
  if (corrected.status !== 201) throw new Error(`setup: a price correction answered ${brief(corrected)}`);
}

/** a purchase past its due day, 10,000 of it paid, whose price is corrected afterwards */
async function correctedPurchase(h: Harness, { f, bank }: Pick<Awaited<ReturnType<typeof salesWorld>>, 'f' | 'bank'>, price: number, right: number): Promise<number> {
  const id = await created(h, f.doc('receipt', 'final', [{ itemId: await f.item(0), quantity: 1, unit_price: price, location: f.wh }], { date: daysBefore(f.today, 20), dueDate: daysBefore(f.today, 3) }));
  const [party] = await h.q('SELECT party_id, buyer_name FROM documents WHERE id = $1', [id]);
  const paid = await h.post('/api/accounting/treasury', {
    type: 'payment', method: 'bank_transfer', amount: 10_000, bankAccountId: bank.id, date: daysBefore(f.today, 5), partyType: 'supplier', partyId: party.party_id, partyName: party.buyer_name, documentId: id,
  });
  if (paid.status !== 201) throw new Error(`setup: a payment answered ${brief(paid)}`);
  await correctPrice(h, id, right);
  return id;
}

async function overdueListCase(h: Harness, wrong: string[]): Promise<string> {
  const { f, item, bank, customer, invoice, receipt } = await salesWorld(h);
  const d = (days: number) => daysBefore(f.today, days);
  const buyer = await customer('list');
  const [unpaid, part, paid, returned, proforma, none] = [
    await invoice(buyer, 100_000, d(20), d(1)), await invoice(buyer, 200_000, d(20), d(10)), await invoice(buyer, 300_000, d(20), d(10)),
    await invoice(buyer, 400_000, d(20), d(10)), await invoice(buyer, 500_000, d(20), d(10), 'proforma'), await invoice(buyer, 600_000, d(20), null),
  ];
  const dueToday = await invoice(buyer, 700_000, d(20), f.today);
  const line = [{ itemId: item, quantity: 1, unit_price: 5_000, location: f.wh }];
  const purchase = await created(h, f.doc('receipt', 'final', line, { date: d(20), dueDate: d(3) }));
  await receipt(buyer, 150_000, d(5), part);
  await receipt(buyer, 300_000, d(5), paid);
  const [dearer, cheaper] = [await correctedPurchase(h, { f, bank }, 10_000, 15_000), await correctedPurchase(h, { f, bank }, 100_000, 10_000)];
  await created(h, f.doc('return', 'final', [{ itemId: item, quantity: 1, unit_price: 400_000, location: f.wh }], { partyId: buyer.id, buyer_name: buyer.name, returnOfDocumentId: returned }));

  const names = new Map([[unpaid, 'unpaid'], [part, 'partly paid'], [paid, 'paid'], [returned, 'returned'], [proforma, 'proforma'], [none, 'no due day'], [dueToday, 'due today'], [purchase, 'purchase'], [dearer, 'dearer'], [cheaper, 'cheaper']]);
  const listed = async (query: string) => {
    const res = await h.get(`/api/documents?limit=100&${query}`);
    if (res.status !== 200) throw new Error(`the list answered ${brief(res)}`);
    const body = res.body as { data: Array<{ id: number }> };
    return body.data.map(doc => names.get(doc.id)).filter(Boolean).sort().join(', ');
  };
  expectEqual(wrong, 'overdue sales and purchases', await listed('types=invoice,receipt&overdue=true'), 'dearer, partly paid, purchase, unpaid');
  expectEqual(wrong, 'overdue sales', await listed('types=invoice,proforma&overdue=true'), 'partly paid, unpaid');
  expectEqual(wrong, 'the whole list', await listed('types=invoice,receipt'), 'cheaper, dearer, due today, no due day, paid, partly paid, proforma, purchase, returned, unpaid');
  expectEqual(wrong, 'the list with overdue=false', await listed('types=invoice,receipt&overdue=false'), 'cheaper, dearer, due today, no due day, paid, partly paid, proforma, purchase, returned, unpaid');
  // 5,000 of the first purchase and the 5,000 that the correction added to the second, whose own voucher names no document
  const [bought] = await h.q('SELECT party_id FROM documents WHERE id = $1', [purchase]);
  const owed = (await report(h, `kind=payable&partyId=${bought.party_id}`)).rows[0];
  expectEqual(wrong, 'the supplier in the aging report', [owed?.balance, owed?.pastDue].map(Number).join(), '10000,10000');
  const bad = await h.get('/api/documents?overdue=maybe');
  if (bad.status !== 400) wrong.push(`an unknown value answered ${brief(bad)}, expected 400`);
  return 'the list holds the unpaid and partly paid documents past their due day only';
}

async function agingCorrectedPriceCase(h: Harness, wrong: string[]): Promise<string> {
  const { f, bank, customer, receipt } = await salesWorld(h);
  const { createTestCustomer } = await import('../fixtures/factories.js');
  const d = (days: number) => daysBefore(f.today, days);
  const supplier = async (label: string) => {
    const party = await createTestCustomer({ name: `due day supplier ${label} ${h.tag}`, partyType: 'supplier' } as never);
    const buy = async (price: number, days: number, dueDate: string | null) =>
      created(h, f.doc('receipt', 'final', [{ itemId: await f.item(0), quantity: 1, unit_price: price, donated: price === 0, location: f.wh }], { partyId: party.id, buyer_name: party.name, date: d(days), dueDate }));
    const expectOwed = async (step: string, expected: { balance: number; upTo30?: number; upTo60?: number; upTo90?: number; pastDue: number }) => {
      const { pastDue, ...rest } = expected;
      const row = (await report(h, `kind=payable&partyId=${party.id}`)).rows[0];
      expectAmounts(wrong, `${label}: ${step}`, row, rest);
      expectEqual(wrong, `${label}: ${step}, past due`, row?.pastDue, pastDue);
    };
    return { party, buy, expectOwed };
  };
  // a purchase without a due day, and an older one past its day whose price goes up, back and further down
  const one = await supplier('put right');
  await one.buy(20_000, 40, null);
  const late = await one.buy(10_000, 70, d(3));
  await correctPrice(h, late, 15_000, d(6));
  await one.expectOwed('the price went up', { balance: 35_000, upTo60: 20_000, upTo90: 15_000, pastDue: 15_000 });
  await correctPrice(h, late, 10_000, d(4));
  await one.expectOwed('and back', { balance: 30_000, upTo60: 20_000, upTo90: 10_000, pastDue: 10_000 });
  await correctPrice(h, late, 4_000, d(2));
  await one.expectOwed('and down', { balance: 24_000, upTo60: 20_000, upTo90: 4_000, pastDue: 4_000 });
  await correctPrice(h, late, 10_000, d(1));
  const voided = await h.del(`/api/documents/${late}`);
  if (voided.status !== 200) throw new Error(`setup: the void answered ${brief(voided)}`);
  await one.expectOwed('and the purchase voided', { balance: 20_000, upTo60: 20_000, pastDue: 0 });
  // what a correction takes off one purchase is no payment of another that is past its day
  const two = await supplier('taken off');
  await two.buy(90_000, 40, d(10));
  await correctPrice(h, await two.buy(100_000, 20, daysAfter(f.today, 10)), 10_000);
  await two.expectOwed('the newer one cheaper', { balance: 100_000, upTo30: 10_000, upTo60: 90_000, pastDue: 90_000 });
  // what was added is as old as its purchase, so the money for the whole of it leaves nothing past its day
  const three = await supplier('added and paid');
  const old = await three.buy(40_000, 100, d(70));
  await three.buy(30_000, 10, null);
  await correctPrice(h, old, 50_000);
  await receipt(await customer('who pays first'), 100_000, d(1));
  const pay = async ({ party }: typeof three, documentId?: number) => {
    const paid = await h.post('/api/accounting/treasury', {
      type: 'payment', method: 'bank_transfer', amount: 50_000, bankAccountId: bank.id, date: f.today, partyType: 'supplier', partyId: party.id, partyName: party.name, documentId,
    });
    if (paid.status !== 201) throw new Error(`setup: a payment answered ${brief(paid)}`);
  };
  await pay(three, old);
  await three.expectOwed('the whole corrected price paid', { balance: 30_000, upTo30: 30_000, pastDue: 0 });
  // goods recorded without a price owe nothing until they get one, which is then as old as they are
  const four = await supplier('priced later');
  const unpriced = await four.buy(0, 80, d(50));
  await four.buy(30_000, 40, null);
  await correctPrice(h, unpriced, 50_000);
  await four.expectOwed('the price came later', { balance: 80_000, upTo60: 30_000, upTo90: 50_000, pastDue: 50_000 });
  await pay(four);
  await four.expectOwed('and was paid', { balance: 30_000, upTo60: 30_000, pastDue: 0 });
  // freight owed to the supplier too is a debt of its own day beside the corrected price, and leaves whole when it is taken back
  const five = await supplier('with freight');
  await five.buy(20_000, 55, null);
  const carried = await five.buy(10_000, 40, d(3));
  const costs = `/api/documents/${carried}/purchase-costs`;
  const freight = await h.post(costs, { version: await docVersion(h, carried), title: 'freight', partyId: five.party.id, basis: 'value', currency: 'IRR', amount: 5_000, date: f.today });
  if (freight.status !== 201) throw new Error(`setup: the freight answered ${brief(freight)}`);
  await correctPrice(h, carried, 12_000);
  await five.expectOwed('beside a corrected price', { balance: 37_000, upTo30: 5_000, upTo60: 32_000, pastDue: 12_000 });
  const back = await h.post(`${costs}/${(freight.body as { costId: number }).costId}/cancel`, { version: await docVersion(h, carried), reason: 'entered twice', date: f.today });
  if (back.status !== 201) throw new Error(`setup: taking the freight back answered ${brief(back)}`);
  await five.expectOwed('and taken back', { balance: 32_000, upTo60: 32_000, pastDue: 12_000 });
  return 'a corrected price moves what its own purchase owes, in the ages and in what is past due';
}

async function agingPastDueCase(h: Harness, wrong: string[]): Promise<string> {
  const { f, customer, invoice, receipt } = await salesWorld(h);
  const d = (days: number) => daysBefore(f.today, days);
  const start = await report(h, 'kind=receivable&limit=1');
  const [a, b] = [await customer('aging A'), await customer('aging B')];
  // A: the receipt settles the oldest invoice first, whatever their due days are
  await invoice(a, 100_000, d(50), d(20));
  await invoice(a, 200_000, d(40), daysAfter(f.today, 10));
  const third = await invoice(a, 50_000, d(5), d(2));
  await invoice(a, 70_000, d(3), null);
  await receipt(a, 60_000, d(4));
  // B: nothing past due, but a larger balance
  await invoice(b, 900_000, d(2), daysAfter(f.today, 1));

  const row = async (party: { id: number }, query = '') => (await report(h, `partyId=${party.id}${query}`)).rows[0];
  const now = await row(a);
  expectAmounts(wrong, 'A', now, { balance: 360_000, upTo30: 120_000, upTo60: 240_000 });
  expectEqual(wrong, 'A past due', now?.pastDue, 90_000);
  expectEqual(wrong, 'B past due', (await row(b))?.pastDue, 0);
  expectEqual(wrong, 'A past due ten days ago, before the receipt', (await row(a, `&asOf=${d(10)}`))?.pastDue, 100_000);
  expectEqual(wrong, 'A past due on the due day itself', (await row(a, `&asOf=${d(20)}`))?.pastDue, 0);
  expectEqual(wrong, 'A past due in dollars', (await row(a, '&currency=USD'))?.pastDue ?? 0, 0);

  const end = await report(h, 'kind=receivable&limit=1');
  expectEqual(wrong, 'the total past due grew by', Number(end.totals.pastDue) - Number(start.totals.pastDue), 90_000);
  const order = async (sort: string) => (await report(h, `sort=${sort}&export=true`)).rows.map(r => r.party.id).filter(id => id === a.id || id === b.id).join();
  expectEqual(wrong, 'sorted by past due', await order('past_due'), [a.id, b.id].join());
  expectEqual(wrong, 'sorted by balance', await order('balance'), [b.id, a.id].join());

  // a voided invoice and its reversal leave the figure together
  const voided = await h.del(`/api/documents/${third}`);
  if (voided.status !== 200) throw new Error(`setup: the void answered ${brief(voided)}`);
  const after = await row(a);
  expectEqual(wrong, 'A past due after the void', after?.pastDue, 40_000);
  expectEqual(wrong, 'A balance after the void', after?.balance, 310_000);

  // a supplier's receipt past its due day stands on the payable side
  const purchase = await created(h, f.doc('receipt', 'final', [{ itemId: await f.item(1), quantity: 1, unit_price: 80_000, location: f.wh }], { date: d(9), dueDate: d(6) }));
  const [bought] = await h.q('SELECT party_id FROM documents WHERE id = $1', [purchase]);
  const owed = (await report(h, `kind=payable&partyId=${bought.party_id}`)).rows[0];
  expectEqual(wrong, 'the supplier past due', owed?.pastDue, 80_000);
  return `A ${now?.pastDue} past due of ${now?.balance}, ${after?.pastDue} after a void`;
}
