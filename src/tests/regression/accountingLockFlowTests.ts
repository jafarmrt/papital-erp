import type { TestCaseResult } from '../types.js';
import { LOCKED_PERIOD_HEADER, LOCKED_PERIOD_PERMISSION, encodeLockedPeriodReason } from '../../lib/accounting/accountingLock.js';
import { createHarness, type Harness } from '../security/workflowTestHarness.js';
import { cashLedger, daysBefore } from './agingTestKit.js';
import { RATE, makeOldStyle, openingRows, rialOf } from './bankOpeningRateTests.js';
import { brief, docVersion } from './documentEntryTests.js';
import { type ShouldRun, accountIdsByCode, assertNoProblems, inFiscalSandbox, runCase } from './fiscalClosingTests.js';
import { flowSetup } from './purchaseCorrectionFlowTests.js';
import type { Q } from './purchaseCorrectionV12Tests.js';

const M = 1_000_000;

async function lockedFlows(h: Harness, wrong: string[]): Promise<string> {
  const { s, is, ok } = await flowSetup(h, wrong);
  const { BankAccountService } = await import('../../services/accounting/treasury/bankAccount.service.js');
  const { createTestWarehouse } = await import('../fixtures/factories.js');
  const day = (n: number) => daysBefore(s.f.today, n);
  const [bought, sold, lockedTo, inside] = [day(40), day(35), day(20), day(25)];
  const item = await s.item('product');
  const receipt = await s.post('receipt', [{ itemId: item, quantity: 10, unit_price: 3 * M }], { date: bought });
  const invoice = await s.post('invoice', [{ itemId: item, quantity: 2, unit_price: 5 * M }], { date: sold });
  const draft = await h.post('/api/documents', s.f.doc('invoice', 'draft', [{ itemId: item, quantity: 1, unit_price: 5 * M, location: s.f.wh }], { date: inside }));
  if (draft.status !== 200) throw new Error(`setup: the draft invoice ${brief(draft)}`);
  const other = await createTestWarehouse();
  const bank = await BankAccountService.createBankAccount({ title: `ERP-TEST-MARKER lock ${h.tag}`, type: 'bank', accountId: await cashLedger(h), currency: 'IRR' } as never);

  // the drafts of the documents are approved first, then the days are locked
  const waiting = await h.q(`SELECT id FROM journal_vouchers WHERE status = 'draft' AND is_deleted = 0 AND date <= $1`, [lockedTo]);
  await ok('approving the vouchers', h.post('/api/accounting/vouchers/batch-approve', { ids: waiting.map(v => Number(v.id)) }));
  await ok('locking', h.put('/api/accounting/lock', { lockDate: lockedTo, version: 1 }));
  const counts = async () => (await h.q(`SELECT
      (SELECT count(*) FROM journal_vouchers) AS vouchers, (SELECT count(*) FROM documents) AS documents, (SELECT count(*) FROM transactions) AS kardex,
      (SELECT count(*) FROM treasury_transactions) AS money, (SELECT count(*) FROM cheques) AS cheques`))[0];
  const start = JSON.stringify(await counts());

  const refused = async (what: string, attempt: Promise<{ status: number; body?: unknown }>) => {
    const res = await attempt;
    const body = res.body as { code?: string; details?: { lockDate?: string } };
    if (res.status !== 409 || body?.code !== 'ACCOUNTS_LOCKED' || body.details?.lockDate !== lockedTo) wrong.push(`${what} answered ${brief(res)}`);
  };
  const doc = (type: string, line: Q, extra: Q = {}) => h.post('/api/documents', s.f.doc(type, 'final', [{ itemId: item, location: s.f.wh, quantity: 1, ...line }], { date: inside, ...extra }));
  await refused('a receipt', doc('receipt', { unit_price: 3 * M }));
  await refused('an invoice', doc('invoice', { unit_price: 5 * M }));
  await refused('a return of goods', doc('return', { unit_price: 5 * M }, { returnOfDocumentId: invoice }));
  await refused('waste', doc('waste', {}));
  await refused('a stock count', doc('audit', { quantity: 7, physical_stock: 7, system_stock: 8 }));
  await refused('a transfer between warehouses', h.post('/api/inventory/transfer', { itemId: item, fromLocation: s.f.wh, toLocation: other.code, quantity: 1, date: inside }));
  await refused('finalizing a draft invoice', h.put(`/api/documents/${(draft.body as { docId: number }).docId}/finalize`, {}));
  await refused('a receipt of money', h.post('/api/accounting/treasury', { type: 'receipt', method: 'bank_transfer', amount: M, bankAccountId: bank.id, date: inside, partyType: 'customer', partyName: 'lock buyer' }));
  await refused('a cheque', h.post('/api/accounting/cheques', { type: 'received', chequeNumber: `L${h.tag}`, amount: M, partyType: 'customer', partyName: 'lock buyer', bankName: 'bank', issueDate: inside, dueDate: s.f.today }));
  is('what the refusals left', JSON.stringify(await counts()), start);

  // the preview of a correction shows its outcome to a holder of the permission, the correction itself asks the reason
  const lines = [{ documentItemId: (await s.sheet(receipt)).lines[0].documentItemId, unitPrice: 2 * M, discount: 0 }];
  const dated = { version: (await s.sheet(receipt)).version, reason: 'one zero too many', lines, date: day(30) };
  const url = `/api/documents/${receipt}/price-corrections`;
  await ok('a preview on a locked day', h.post(`${url}/preview`, dated));
  await refused('the correction on a locked day', h.post(url, dated));
  const buyer = await h.sessionWith(['documents.view', 'accounting.view', 'accounting.purchase_correction']);
  await refused('the preview of a user without the permission', h.post(`${url}/preview`, dated, buyer));
  const audits = async () => Number((await h.q(`SELECT count(*)::int AS n FROM activity_logs WHERE entity = 'تاریخ قفل حساب‌ها' AND entity_id = $1`, [inside]))[0].n);
  is('exceptions before the first one', await audits(), 0);

  // with a reason the invoice is recorded on its own day; the void of an old one is today's and asks nothing
  const { default: request } = await import('supertest');
  const withReason = (date: string) => request(h.app as never).post('/api/documents').set('Cookie', h.admin.cookie).set('x-csrf-token', h.admin.csrfToken)
    .set(LOCKED_PERIOD_HEADER, encodeLockedPeriodReason('فاکتور جامانده'))
    .send(s.f.doc('invoice', 'final', [{ itemId: item, location: s.f.wh, quantity: 1, unit_price: 5 * M }], { date }));
  await ok('an invoice on a locked day with a reason', withReason(inside));
  is('exceptions kept', await audits(), 1);
  await ok('an open day with a reason nobody needed', withReason(s.f.today));
  await ok('voiding an invoice of the locked days', h.del(`/api/documents/${invoice}`));
  return 'every way into the locked days is refused, and the reason of the one exception is kept';
}

/** What leaves a locked day, or is corrected there, without being written on it */
async function leavingCase(h: Harness, wrong: string[]): Promise<string> {
  const { s, is, ok } = await flowSetup(h, wrong);
  const { orm } = await import('../../db/drizzle.js');
  const { getDefaultWarehouseCode } = await import('../../services/inventory/warehouseResolver.js');
  const { ItemCatalogService } = await import('../../services/items/itemCatalog.service.js');
  const { withdrawUnapprovedOpening } = await import('../../services/inventory/itemOpeningWithdraw.js');
  const { default: request } = await import('supertest');
  const day = (n: number) => daysBefore(s.f.today, n);
  const [lockedTo, inside, open] = [day(20), day(25), day(5)];
  const send = (method: 'post' | 'delete', url: string, body: object, reason?: string, by = h.admin) => {
    const req = request(h.app as never)[method](url).set('Cookie', by.cookie).set('x-csrf-token', by.csrfToken);
    return (reason ? req.set(LOCKED_PERIOD_HEADER, encodeLockedPeriodReason(reason)) : req).send(body);
  };
  const code = (res: { status: number; body?: unknown }) => (res.status < 300 ? 'done' : `${res.status} ${(res.body as { code?: string })?.code}`);

  // opening stock on a locked day, with and without a voucher; the opening balance of a dollar account; an invoice
  const main = String(await getDefaultWarehouseCode(orm));
  const define = async (name: string) => Number((await orm.transaction(tx => ItemCatalogService.createItem({
    type: 'raw_material', code: `LK-${h.tag}-${name}`, name: `ERP-TEST-MARKER ${name} ${h.tag}`, unit: 'عدد', category: '', weighted_average_cost: 1500, [`stock_${main}`]: 4,
  }, { username: 'reg' }, tx, { canEnterStock: true }))).insertedId);
  const [rejected, old] = [await define('rejected'), await define('old')];
  await h.q('UPDATE transactions SET date = $1 WHERE item_id = ANY($2)', [inside, [rejected, old]]);
  const acc = await accountIdsByCode('1004');
  const dollars = await h.post('/api/accounting/bank-accounts', { title: `ERP-TEST-MARKER dollars ${h.tag}`, type: 'bank', currency: 'USD', accountId: acc['1004'], initialBalance: 1000, openingExchangeRate: RATE, openingDate: inside });
  const bankId = Number((dollars.body as { id?: number }).id);
  const opening = await makeOldStyle(bankId, 'approved');
  const item = await s.item('product');
  await s.post('receipt', [{ itemId: item, quantity: 10, unit_price: 3 * M }], { date: day(40) });
  const invoice = await s.post('invoice', [{ itemId: item, quantity: 2, unit_price: 5 * M }], { date: day(35) });
  const draft = Number(((await h.post('/api/documents', s.f.doc('invoice', 'draft', [{ itemId: item, quantity: 1, unit_price: 5 * M, location: s.f.wh }], { date: open }))).body as { docId?: number }).docId);
  const waiting = await h.q(`SELECT id FROM journal_vouchers WHERE status = 'draft' AND is_deleted = 0`);
  await ok('approving the vouchers', h.post('/api/accounting/vouchers/batch-approve', { ids: waiting.map(v => Number(v.id)) }));
  await ok('locking', h.put('/api/accounting/lock', { lockDate: lockedTo, version: 1 }));

  // a draft document is not moved onto a locked day; from one open day to another it is
  const move = async (date: string, status = 'draft') => code(await h.put(`/api/documents/${draft}`, { ...s.f.doc('invoice', status, [{ itemId: item, quantity: 1, unit_price: 5 * M, location: s.f.wh }], { date }), version: await docVersion(h, draft) }));
  is('moving a draft invoice onto a locked day', await move(inside), '409 ACCOUNTS_LOCKED');
  is('moving it to another open day', await move(day(4)), 'done');
  // a proforma takes the day it is finalized on, so its own day may be any
  is('making it a proforma of a locked day', await move(inside, 'proforma'), 'done');

  // opening stock leaves the Kardex of its own day, so both ways to take it back ask the reason
  const stock = async (id: number) => Number((await h.q('SELECT current_stock::float8 AS n FROM items WHERE id = $1', [id]))[0].n);
  const reject = await orm.transaction(tx => withdrawUnapprovedOpening(tx, rejected)).then(() => 'withdrawn', (err: { code?: string }) => String(err.code));
  is('rejecting an item with opening stock of a locked day', `${reject}, ${await stock(rejected)}`, 'ACCOUNTS_LOCKED, 4');
  const withdraw = '/api/inventory/history-import/old-openings/withdraw';
  is('taking old opening stock back', `${code(await send('post', withdraw, { itemIds: [old] }))}, ${await stock(old)}`, '409 ACCOUNTS_LOCKED, 4');
  is('with a reason', `${code(await send('post', withdraw, { itemIds: [old] }, 'موجودی با اکسل وارد می‌شود'))}, ${await stock(old)}`, 'done, 0');

  // the opening balance of a locked day is corrected today, as in a closed year, and asks nothing
  is('a rate for the opening balance of a locked day', code(await h.put(`/api/accounting/bank-accounts/${bankId}`, { openingExchangeRate: RATE })), 'done');
  const corrections = await h.q(`SELECT DISTINCT date FROM journal_vouchers WHERE id = ANY($1)`, [(await openingRows(bankId)).map(r => r.voucherId).filter(id => id !== opening)]);
  is('its correction', `${corrections.map(c => c.date).join()} ${rialOf(await openingRows(bankId))}`, `${s.f.today} ${1000 * RATE}`);

  // an older voucher only names its document, so it can be reversed by hand; a reversal that waits on a locked day gives way
  // to the void of the document only with a reason
  const [{ id: voucherId }] = await h.q('UPDATE journal_vouchers SET source_document_id = NULL WHERE source_document_id = $1 AND is_deleted = 0 RETURNING id', [invoice]);
  const maker = await h.sessionWith(['accounting.view', 'accounting.vouchers', 'accounting.control_adjustment', LOCKED_PERIOD_PERMISSION]);
  await ok('a reversal dated on a locked day, with a reason', send('post', `/api/accounting/vouchers/${voucherId}/reverse`, { date: inside, reason: 'wrong price' }, 'برگشت جامانده', maker));
  is('voiding the invoice', code(await h.del(`/api/documents/${invoice}`)), '409 ACCOUNTS_LOCKED');
  is('voiding it with a reason', code(await send('delete', `/api/documents/${invoice}`, {}, 'برگشت پیش‌نویس کنار می‌رود')), 'done');
  return 'nothing leaves a locked day without a reason, and an opening balance is corrected on an open day';
}

/** The lock date of the accounts seen from the other parts of the app: documents, stock, money and cheques. */
export async function runAccountingLockFlowTests(shouldRun: ShouldRun): Promise<TestCaseResult[]> {
  const results: TestCaseResult[] = [];
  const cases: Array<[string, string, (h: Harness, wrong: string[]) => Promise<string>]> = [
    ['reg_accounting_lock_flows_v12', 'v12: on a locked day no document, stock movement, money or cheque is recorded, a preview still shows its outcome, and the void of an old invoice is dated today', lockedFlows],
    ['reg_accounting_lock_leaving_v12', 'v12: opening stock and a waiting reversal leave a locked day only with a reason, a draft document is not moved onto one, and an opening balance of a locked day is corrected today', leavingCase],
  ];
  for (const [id, name, run] of cases) {
    if (!shouldRun(id, 'accounting', 'lock', 'documents', 'treasury', 'package7')) continue;
    await runCase(results, id, name, () => inFiscalSandbox(async () => {
      const h = await createHarness();
      const wrong: string[] = [];
      try {
        const details = await run(h, wrong);
        assertNoProblems(wrong);
        return details;
      } finally {
        await h.cleanup();
      }
    }));
  }
  return results;
}
