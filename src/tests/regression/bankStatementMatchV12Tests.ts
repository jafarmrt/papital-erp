import type { Response } from 'supertest';
import { TestCaseResult, makeTestCase } from '../types.js';
import { createHarness, type Harness, type Row, type ShouldRun } from '../security/workflowTestHarness.js';
import { brief } from './documentEntryTests.js';
import { payrollVersion } from '../fixtures/payrollVersion.js';
import { addLog, fundedBank, newTask, newWorker } from '../invariants/payrollScenarios.js';
import { inFiscalSandbox, sandboxAdminClient } from './fiscalClosingTests.js';
import { q } from './projectStageIntegrityTests.js';

/**
 * v12 (full review fixes, package 7): the match with the bank's statement and the void of a treasury row. The money of a
 * matched row was seen in the bank, so its void is confirmed apart and takes the match off; a voided row and its reversal
 * are not matched, and a match may always be taken off.
 */

const codeOf = (res: { body?: unknown }) => String((res.body as { code?: unknown } | undefined)?.code ?? '');

interface World {
  h: Harness;
  wrong: string[];
  today: string;
  d(days: number): string;
  bank(label: string, initialBalance: number): Promise<number>;
  receipt(bankId: number, amount: number, day: string): Promise<Row>;
  match(bankId: number, txIds: number[], reconciled?: boolean): Promise<Response>;
  voidRow(id: number, more?: { confirmMatched?: boolean }): Promise<Response>;
  row(id: number): Promise<Row>;
  balance(bankId: number): Promise<number>;
  check(label: string, got: unknown, expected: unknown): void;
}

async function createWorld(): Promise<World> {
  const { createTestCustomer } = await import('../fixtures/factories.js');
  const { businessTodayIsoDate } = await import('../../lib/businessClock.js');
  const h = await createHarness();
  const wrong: string[] = [];
  const today = await businessTodayIsoDate();
  const d = (days: number): string => {
    const day = new Date(`${today}T00:00:00Z`);
    day.setUTCDate(day.getUTCDate() - days);
    return day.toISOString().slice(0, 10);
  };
  const customer = await createTestCustomer({ name: `V12 match ${h.tag}` });
  const [cash] = await h.q(`SELECT id FROM accounts WHERE code = '10' AND is_deleted = 0 LIMIT 1`);
  let serial = 0;
  return {
    h, wrong, today, d,
    async bank(label, initialBalance) {
      const { BankAccountService } = await import('../../services/accounting/treasury/bankAccount.service.js');
      serial += 1;
      const [ledger] = await h.q(
        `INSERT INTO accounts (code, name, level, parent_id, account_type, nature, is_system, is_active, is_deleted)
         VALUES ($1, $2, 'subsidiary', $3, 'asset', 'debit', 0, 1, 0) RETURNING id`,
        [`10${h.tag}7${serial}`, `ERP-TEST-MARKER match ${label} ${h.tag}`, cash?.id ?? null],
      );
      const bank = await BankAccountService.createBankAccount({ title: `ERP-TEST-MARKER match ${label} ${h.tag}`, type: 'bank', accountId: Number(ledger.id), initialBalance, openingDate: d(60), currency: 'IRR' });
      return Number(bank.id);
    },
    async receipt(bankId, amount, day) {
      const res = await h.post('/api/accounting/treasury', {
        type: 'receipt', date: day, method: 'bank_transfer', amount, bankAccountId: bankId, partyType: 'customer', partyId: Number(customer.id), partyName: String(customer.name), createVoucher: true,
      });
      if (res.status !== 201) throw new Error(`the receipt answered ${brief(res)}`);
      return (await h.q('SELECT * FROM treasury_transactions WHERE id = $1', [Number(res.body.id)]))[0];
    },
    match: (bankAccountId, txIds, reconciled = true) => h.post('/api/accounting/treasury/reconcile', { bankAccountId, txIds, batch: 'v12-file', reconciled }),
    voidRow: (id, more = {}) => h.post(`/api/accounting/treasury/${id}/void`, { reason: 'v12 wrong row', ...more }),
    row: async (id) => (await h.q('SELECT * FROM treasury_transactions WHERE id = $1', [id]))[0],
    balance: async (bankId) => Number((await h.q('SELECT current_balance FROM bank_accounts WHERE id = $1', [bankId]))[0].current_balance),
    check(label, got, expected) {
      if (JSON.stringify(got) !== JSON.stringify(expected)) wrong.push(`${label}: got ${JSON.stringify(got)}, expected ${JSON.stringify(expected)}`);
    },
  };
}

async function voidOfMatchedRow(w: World): Promise<string> {
  const { h, check, d } = w;
  const bank = await w.bank('void', 1_000_000);
  const row = await w.receipt(bank, 300_000, d(5));
  const id = Number(row.id);
  check('the match', (await w.match(bank, [id])).status, 200);

  const asked = await w.voidRow(id);
  check('a void that does not know of the match', [asked.status, codeOf(asked)], [409, 'TREASURY_ROW_MATCHED']);
  const kept = await w.row(id);
  check('the row after the refusal', [kept.status, kept.reconciled, kept.reconciled_batch, await w.balance(bank)], ['completed', 1, 'v12-file', 1_300_000]);

  const done = await w.voidRow(id, { confirmMatched: true });
  if (done.status !== 200 && done.status !== 201) throw new Error(`the confirmed void answered ${brief(done)}`);
  const voided = await w.row(id);
  check('the row after the void', [voided.status, voided.reconciled, voided.reconciled_at, voided.reconciled_batch, await w.balance(bank)], ['voided', 0, '', '', 1_000_000]);
  const [reversal] = await h.q('SELECT id, reconciled FROM treasury_transactions WHERE reversal_of_id = $1', [id]);
  check('the reversal is not matched', reversal?.reconciled, 0);
  const [audit] = await h.q(`SELECT details FROM activity_logs WHERE action = 'UPDATE' AND entity_id = $1 AND details->>'reversalTxId' = $2`, [String(id), String(reversal?.id)]);
  const releasedIn = (details: unknown) => ((details as { releasedMatches?: Row[] } | undefined)?.releasedMatches ?? []).map(m => [Number(m.id), m.reconciledBatch, Boolean(m.reconciledAt)]);
  check('the audit row', releasedIn(audit?.details), [[id, 'v12-file', true]]);

  // a row that is not matched is voided as before, and the flag asks for nothing then
  const plain = await w.receipt(bank, 50_000, d(4));
  check('a row without a match', [200, 201].includes((await w.voidRow(Number(plain.id))).status), true);

  // the match of the other side of a transfer asks as well
  const other = await w.bank('transfer', 0);
  const moved = await h.post('/api/accounting/treasury/transfer', { fromBankAccountId: bank, toBankAccountId: other, amount: 200_000, date: d(3) });
  if (moved.status !== 201 && moved.status !== 200) throw new Error(`the transfer answered ${brief(moved)}`);
  const sides = await h.q(`SELECT id, bank_account_id FROM treasury_transactions WHERE method = 'bank_transfer' AND bank_account_id = ANY($1::int[]) AND amount = 200000 ORDER BY id`, [[bank, other]]);
  const from = Number(sides.find(s => Number(s.bank_account_id) === bank)?.id);
  const to = Number(sides.find(s => Number(s.bank_account_id) === other)?.id);
  check('the match of the receiving side', (await w.match(other, [to])).status, 200);
  const half = await w.voidRow(from);
  check('the void of the paying side', [half.status, codeOf(half), await w.balance(bank), await w.balance(other)], [409, 'TREASURY_ROW_MATCHED', 800_000, 200_000]);
  check('the confirmed void of the transfer', [200, 201].includes((await w.voidRow(from, { confirmMatched: true })).status), true);
  const [transferAudit] = await h.q(`SELECT details FROM activity_logs WHERE action = 'UPDATE' AND entity = 'treasury_transaction' AND entity_id = $1`, [String(from)]);
  check('the match of the other side in the audit', releasedIn(transferAudit?.details), [[to, 'v12-file', true]]);
  check('both sides after it', [(await w.row(from)).status, (await w.row(to)).status, (await w.row(to)).reconciled, await w.balance(bank), await w.balance(other)], ['voided', 'voided', 0, 1_000_000, 0]);
  return 'a matched receipt and a transfer matched on one side are voided only when confirmed';
}

async function rowsThatAreNoMoney(w: World): Promise<string> {
  const { h, check, d } = w;
  const bank = await w.bank('rows', 1_000_000);
  const id = Number((await w.receipt(bank, 300_000, d(5))).id);
  const live = Number((await w.receipt(bank, 70_000, d(5))).id);
  check('the void', [200, 201].includes((await w.voidRow(id)).status), true);
  const [reversal] = await h.q('SELECT id FROM treasury_transactions WHERE reversal_of_id = $1', [id]);

  for (const [label, rowId] of [['a voided row', id], ['the reversal of a void', Number(reversal.id)]] as const) {
    const res = await w.match(bank, [live, rowId]);
    check(`the match of ${label}`, [res.status, codeOf(res)], [422, 'TREASURY_RECONCILE_ROWS_INVALID']);
  }
  check('nothing was matched beside them', (await w.row(live)).reconciled, 0);

  // a match that a void before v12 left behind is taken off
  await h.q(`UPDATE treasury_transactions SET reconciled = 1, reconciled_batch = 'old' WHERE id = ANY($1::int[])`, [[id, Number(reversal.id)]]);
  const off = await w.match(bank, [id, Number(reversal.id)], false);
  check('taking an old match off', [off.status, (await w.row(id)).reconciled, (await w.row(Number(reversal.id))).reconciled], [200, 0, 0]);

  // the statement line is recorded with each row, and the lists the window reads hold it
  const key = `${d(5)} +70000 55551/1370000/a1`;
  const kept = await h.post('/api/accounting/treasury/reconcile', { bankAccountId: bank, txIds: [live], batch: 'v12-file', reconciled: true, lines: [{ kind: 'treasury', id: live, line: key }, { kind: 'cheque', id: live, line: 'another' }] });
  const listed = await h.get(`/api/accounting/treasury?bankAccountId=${bank}`);
  const listedRows = (Array.isArray(listed.body) ? listed.body : (listed.body as { data?: Row[] })?.data ?? []) as Row[];
  check('the recorded line', [kept.status, (await w.row(live)).reconciled_batch, listedRows.find(r => Number(r.id) === live)?.reconciledBatch], [200, key, key]);
  const again = await w.match(bank, [live]);
  check('a second match of the same row', [again.status >= 400, (await w.row(live)).reconciled_batch], [true, key]);

  const second = Number((await w.receipt(bank, 5_000, d(5))).id);
  const twice = await h.post('/api/accounting/treasury/reconcile', { bankAccountId: bank, txIds: [second], batch: 'v12-file', reconciled: true, lines: [{ kind: 'treasury', id: second, line: key }] });
  check('the same statement line for another row', [twice.status, codeOf(twice), (await w.row(second)).reconciled], [409, 'BANK_LINE_ALREADY_MATCHED', 0]);
  check('the void of that row', [200, 201].includes((await w.voidRow(second)).status), true);
  // a row recorded with a line of the statement's days is read with them, whatever its own day
  const inDays = async (range: string) => {
    const res = await h.get(`/api/accounting/treasury?bankAccountId=${bank}&startDate=${d(3)}&endDate=${d(1)}${range}`);
    return (Array.isArray(res.body) ? res.body as Row[] : []).map(r => Number(r.id));
  };
  check('the rows of later days', await inDays(''), []);
  check('with the rows matched on the days of the statement', await inDays(`&matchedFrom=${d(5)}&matchedTo=${d(5)}`), [live]);
  check('and of other days', await inDays(`&matchedFrom=${d(4)}&matchedTo=${d(2)}`), []);
  const paged = await h.get(`/api/accounting/treasury?bankAccountId=${bank}&startDate=${d(3)}&endDate=${d(1)}&matchedFrom=${d(5)}&matchedTo=${d(5)}&page=1&limit=10`);
  const page = paged.body as { data?: Row[]; total?: number };
  check('a page of them and its count', [(page.data ?? []).map(r => Number(r.id)), page.total], [[live], 1]);

  // the balance beside the closing balance of the statement
  const at = async (day: string) => {
    const res = await h.get(`/api/accounting/treasury/reconcile-balance?bankAccountId=${bank}&asOf=${day}`);
    return [res.status, Number(res.body?.balance)];
  };
  check('the balance before the rows', await at(d(6)), [200, 1_000_000]);
  check('the balance on the day of the rows', await at(d(5)), [200, 1_375_000]);
  check('the balance today is the card', await at(w.today), [200, await w.balance(bank)]);
  check('of an account that does not exist', (await h.get(`/api/accounting/treasury/reconcile-balance?bankAccountId=999999999&asOf=${w.today}`)).status, 404);
  check('without a day', (await h.get(`/api/accounting/treasury/reconcile-balance?bankAccountId=${bank}`)).status, 400);
  const outsider = await h.sessionWith(['accounting.view']);
  check('without the key', (await h.get(`/api/accounting/treasury/reconcile-balance?bankAccountId=${bank}&asOf=${w.today}`, outsider)).status, 403);
  return 'voided rows and reversals are refused, an old match on them is taken off';
}

async function runCase(results: TestCaseResult[], id: string, name: string, body: () => Promise<string>): Promise<void> {
  const tStart = Date.now();
  const base = { id, name, layer: 'regression', executionType: 'real_database' } as const;
  try {
    const details = await body();
    results.push(makeTestCase({ ...base, passed: true, durationMs: Date.now() - tStart, details }));
  } catch (err) {
    results.push(makeTestCase({ ...base, passed: false, durationMs: Date.now() - tStart, error: err instanceof Error ? err.message : String(err) }));
  }
}

const inWorld = (body: (w: World) => Promise<string>) => async (): Promise<string> => {
  const w = await createWorld();
  try {
    const details = await body(w);
    if (w.wrong.length > 0) throw new Error(w.wrong.join('; '));
    return details;
  } finally {
    await w.h.cleanup();
  }
};

async function payslipPayment(): Promise<string> {
  return inFiscalSandbox(async () => {
    const admin = await sandboxAdminClient();
    const worker = await newWorker('v12 matched payment');
    await addLog(worker, await newTask(), '2026-04-08', 700_000);
    const bankId = await fundedBank();
    const issued = await admin.post('/api/piecework/payrolls/generate', { personnelId: worker, startDate: '2026-04-01', endDate: '2026-04-30' });
    const id = Number((issued.body as { id?: number })?.id);
    await admin.put(`/api/piecework/payrolls/${id}/status`, { version: await payrollVersion(id), status: 'approved' });
    const paid = await admin.post(`/api/piecework/payrolls/${id}/register-payment`, { bankAccountId: bankId, method: 'bank_transfer', amount: 100_000 });
    const transactionId = Number((paid.body as { transactionId?: number })?.transactionId);
    if (!transactionId) throw new Error(`the payment answered ${paid.status} ${JSON.stringify(paid.body).slice(0, 200)}`);
    await admin.post('/api/accounting/treasury/reconcile', { bankAccountId: bankId, txIds: [transactionId], batch: 'v12-file', reconciled: true });
    const url = `/api/piecework/payrolls/${id}/payments/${transactionId}/void`;
    const asked = await admin.post(url, { reason: 'v12 matched' });
    const done = await admin.post(url, { reason: 'v12 matched', confirmMatched: true });
    const [row] = await q('SELECT status, reconciled FROM treasury_transactions WHERE id = $1', [transactionId]);
    const [audit] = await q(`SELECT details FROM activity_logs WHERE action = 'DELETE' AND entity_id = $1 AND details->>'transactionId' = $2`, [String(id), String(transactionId)]);
    const released = (audit?.details as { releasedMatches?: { id: number; reconciledBatch: string }[] } | undefined)?.releasedMatches?.map(m => [m.id, m.reconciledBatch]);
    const got = [asked.status, codeOf(asked), done.status, row?.status, Number(row?.reconciled), released];
    const expected = [409, 'TREASURY_ROW_MATCHED', 200, 'voided', 0, [[transactionId, 'v12-file']]];
    if (JSON.stringify(got) !== JSON.stringify(expected)) throw new Error(`the void of a matched payslip payment: got ${JSON.stringify(got)}, expected ${JSON.stringify(expected)}`);
    return 'a matched payslip payment is voided only when confirmed';
  });
}

export async function runBankStatementMatchTests(shouldRun: ShouldRun): Promise<TestCaseResult[]> {
  const results: TestCaseResult[] = [];
  const tags = ['v12', 'treasury', 'reconcile', 'void'];
  const matched = 'reg_treasury_void_of_matched_row_v12';
  if (shouldRun(matched, ...tags)) {
    await runCase(results, matched, 'v12: a receipt or a transfer matched with the bank statement is voided only when the match is confirmed (409 TREASURY_ROW_MATCHED), and the match leaves with it and is in the audit', inWorld(voidOfMatchedRow));
  }
  const rows = 'reg_bank_statement_match_rows_v12';
  if (shouldRun(rows, ...tags, 'permission')) {
    await runCase(results, rows, 'v12: a voided row and its reversal are not matched with a statement, an old match on them is taken off, the statement line is recorded with a match, and the balance beside the statement is the one of that day', inWorld(rowsThatAreNoMoney));
  }
  const payslip = 'reg_payroll_payment_void_matched_v12';
  if (shouldRun(payslip, ...tags, 'payroll')) await runCase(results, payslip, 'v12: a payslip payment matched with the bank statement is voided only when the match is confirmed, and the audit holds the match', payslipPayment);
  return results;
}
