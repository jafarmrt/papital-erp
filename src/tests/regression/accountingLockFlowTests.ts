import type { TestCaseResult } from '../types.js';
import { LOCKED_PERIOD_HEADER, encodeLockedPeriodReason } from '../../lib/accounting/accountingLock.js';
import { createHarness, type Harness } from '../security/workflowTestHarness.js';
import { cashLedger, daysBefore } from './agingTestKit.js';
import { brief } from './documentEntryTests.js';
import { type ShouldRun, assertNoProblems, inFiscalSandbox, runCase } from './fiscalClosingTests.js';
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

/** The lock date of the accounts seen from the other parts of the app: documents, stock, money and cheques. */
export async function runAccountingLockFlowTests(shouldRun: ShouldRun): Promise<TestCaseResult[]> {
  const results: TestCaseResult[] = [];
  const id = 'reg_accounting_lock_flows_v12';
  if (shouldRun(id, 'accounting', 'lock', 'documents', 'treasury', 'package7')) {
    await runCase(results, id, 'v12: on a locked day no document, stock movement, money or cheque is recorded, a preview still shows its outcome, and the void of an old invoice is dated today', () => inFiscalSandbox(async () => {
      const h = await createHarness();
      const wrong: string[] = [];
      try {
        const details = await lockedFlows(h, wrong);
        assertNoProblems(wrong);
        return details;
      } finally {
        await h.cleanup();
      }
    }));
  }
  return results;
}
