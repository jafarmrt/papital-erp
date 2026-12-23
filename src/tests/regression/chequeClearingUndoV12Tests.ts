import type { Response } from 'supertest';
import { TestCaseResult, makeTestCase } from '../types.js';
import { createHarness, type Harness, type Row, type Session, type ShouldRun } from '../security/workflowTestHarness.js';
import { brief } from './documentEntryTests.js';
import type { AgingReport } from '../../lib/reports/agingReport.js';
import type { CashFlowReport } from '../../lib/treasury/cashFlowReport.js';

/**
 * v12 (full review fixes, package 7): «لغو وصول چک» (`POST /accounting/cheques/:id/undo-clearing`). A cheque that was marked
 * cleared by mistake goes back to the step before, with its voucher, the balance of the account and the reports.
 */

const UNDO = 'accounting.cheque_undo_clearing';
const REASON = 'v12 wrong cheque';
const codeOf = (res: Response) => String(res.body?.code ?? '');

interface World {
  h: Harness;
  wrong: string[];
  today: string;
  customerId: number;
  d(days: number): string;
  account(label: string, initialBalance: number): Promise<{ id: number; ledgerId: number }>;
  cheque(type: 'received' | 'paid', amount: number, bankAccountId?: number): Promise<number>;
  step(id: number, status: string, more?: { bankAccountId?: number; actionDate?: string }): Promise<Response>;
  row(id: number): Promise<Row>;
  undo(id: number, more?: { version?: number; reason?: string; s?: Session }): Promise<Response>;
  balance(bankId: number): Promise<number>;
  /** net of the live rows of every voucher status on a ledger account */
  ledger(accountId: number): Promise<number>;
  check(label: string, got: unknown, expected: unknown): void;
}

async function createWorld(): Promise<World> {
  const { createTestCustomer } = await import('../fixtures/factories.js');
  const { businessTodayIsoDate } = await import('../../lib/businessClock.js');
  const { BankAccountService } = await import('../../services/accounting/treasury/bankAccount.service.js');
  const h = await createHarness();
  const wrong: string[] = [];
  const today = await businessTodayIsoDate();
  const d = (days: number): string => {
    const day = new Date(`${today}T00:00:00Z`);
    day.setUTCDate(day.getUTCDate() - days);
    return day.toISOString().slice(0, 10);
  };
  const customer = await createTestCustomer({ name: `V12 undo ${h.tag}` });
  const [cash] = await h.q(`SELECT id FROM accounts WHERE code = '10' AND is_deleted = 0 LIMIT 1`);
  let serial = 0;
  const row = async (id: number): Promise<Row> => (await h.q('SELECT * FROM cheques WHERE id = $1', [id]))[0];
  return {
    h, wrong, today, d, row,
    customerId: Number(customer.id),
    async account(label, initialBalance) {
      serial += 1;
      const [ledger] = await h.q(
        `INSERT INTO accounts (code, name, level, parent_id, account_type, nature, is_system, is_active, is_deleted)
         VALUES ($1, $2, 'subsidiary', $3, 'asset', 'debit', 0, 1, 0) RETURNING id`,
        [`10${h.tag}8${serial}`, `ERP-TEST-MARKER undo ${label} ${h.tag}`, cash?.id ?? null],
      );
      const bank = await BankAccountService.createBankAccount({ title: `ERP-TEST-MARKER undo ${label} ${h.tag}`, type: 'bank', accountId: Number(ledger.id), initialBalance, openingDate: d(60), currency: 'IRR' });
      return { id: Number(bank.id), ledgerId: Number(ledger.id) };
    },
    async cheque(type, amount, bankAccountId) {
      serial += 1;
      const res = await h.post('/api/accounting/cheques', {
        type, chequeNumber: `UC${h.tag}${serial}`, bankName: 'ملی', issueDate: d(20), dueDate: d(10), amount, partyType: type === 'paid' ? 'supplier' : 'customer',
        partyId: type === 'paid' ? await supplierId(h) : Number(customer.id), partyName: type === 'paid' ? supplierName(h) : String(customer.name), ...(bankAccountId ? { bankAccountId } : {}),
      });
      if (res.status !== 201 && res.status !== 200) throw new Error(`cheque create answered ${brief(res)}`);
      return Number(res.body.id);
    },
    step: (id, status, more = {}) => h.put(`/api/accounting/cheques/${id}/status`, { status, ...more }),
    async undo(id, more = {}) {
      const version = more.version ?? Number((await row(id)).version);
      return h.post(`/api/accounting/cheques/${id}/undo-clearing`, { reason: more.reason ?? REASON, version }, more.s);
    },
    balance: async (bankId) => Number((await h.q('SELECT current_balance FROM bank_accounts WHERE id = $1', [bankId]))[0].current_balance),
    ledger: async (accountId) => Number((await h.q(
      `SELECT COALESCE(SUM(i.debit - i.credit), 0) AS net FROM journal_voucher_items i JOIN journal_vouchers v ON v.id = i.voucher_id
        WHERE i.account_id = $1 AND i.is_deleted = 0 AND v.is_deleted = 0`, [accountId]))[0].net),
    check(label, got, expected) {
      if (JSON.stringify(got) !== JSON.stringify(expected)) wrong.push(`${label}: got ${JSON.stringify(got)}, expected ${JSON.stringify(expected)}`);
    },
  };
}

const suppliers = new Map<string, number>();
const supplierName = (h: Harness) => `V12 undo supplier ${h.tag}`;
async function supplierId(h: Harness): Promise<number> {
  const known = suppliers.get(h.tag);
  if (known) return known;
  const { createTestCustomer } = await import('../fixtures/factories.js');
  const made = await createTestCustomer({ name: supplierName(h), partyType: 'supplier' });
  suppliers.set(h.tag, Number(made.id));
  return Number(made.id);
}

async function runCase(results: TestCaseResult[], id: string, name: string, body: (w: World) => Promise<string>): Promise<void> {
  const tStart = Date.now();
  let w: World | undefined;
  try {
    w = await createWorld();
    const details = await body(w);
    if (w.wrong.length > 0) throw new Error(w.wrong.join('; '));
    results.push(makeTestCase({ id, name, layer: 'regression', executionType: 'real_database', passed: true, durationMs: Date.now() - tStart, details }));
  } catch (err) {
    results.push(makeTestCase({
      id, name, layer: 'regression', executionType: 'real_database', passed: false, durationMs: Date.now() - tStart,
      error: err instanceof Error ? err.message : String(err),
    }));
  } finally {
    await w?.h.cleanup();
  }
}

/** the live vouchers of a cheque, without the ones that have a reversal */
const standingVouchers = (h: Harness, chequeId: number) => h.q(
  `SELECT v.id, v.status, v.date FROM journal_vouchers v
    WHERE v.source_cheque_id = $1 AND v.is_deleted = 0
      AND NOT EXISTS (SELECT 1 FROM journal_vouchers r WHERE r.reference_id = v.id AND r.reference_number = 'REV-V' || v.voucher_number AND r.is_deleted = 0)
    ORDER BY v.id`, [chequeId]);

async function undoAndClearAgain(w: World): Promise<string> {
  const { h, check, d, today } = w;
  const { VoucherService } = await import('../../services/accounting/voucher.service.js');
  const right = await w.account('right', 1_000_000);
  const other = await w.account('other', 1_000_000);

  // 1) a received cheque cleared into the wrong account on the wrong day, its voucher still a draft
  const id = await w.cheque('received', 400_000);
  check('the first clearing', (await w.step(id, 'passed', { bankAccountId: other.id, actionDate: d(2) })).status, 200);
  check('the balance after the clearing', await w.balance(other.id), 1_400_000);
  const before = await w.row(id);
  const res = await w.undo(id);
  if (res.status !== 200) throw new Error(`the undo answered ${brief(res)}`);
  check('the answer', [res.body.status, res.body.amount, res.body.version], ['received', 400_000, Number(before.version) + 1]);
  const after = await w.row(id);
  check('the cheque after the undo', [after.status, after.bank_account_id, after.reconciled], ['received', null, before.reconciled]);
  check('the balance after the undo', [await w.balance(other.id), await w.ledger(other.ledgerId)], [1_000_000, 1_000_000]);
  check('the vouchers after the undo', (await standingVouchers(h, id)).length, 1);
  const history = after.status_history as Array<{ status: string; date: string; notes?: string; undone?: { date: string; bankAccountId: number } }>;
  check('the history', history.map(s => [s.status, s.undone?.date ?? null, s.undone?.bankAccountId ?? null]), [['received', null, null], ['passed', null, null], ['received', d(2), other.id]]);
  check('the step of the undo', [history[2]?.date, history[2]?.notes?.includes(REASON)], [today, true]);
  const [audit] = await h.q(`SELECT description, details FROM activity_logs WHERE entity = 'cheque' AND entity_id = $1 ORDER BY id DESC LIMIT 1`, [String(id)]);
  if (!JSON.stringify(audit ?? {}).includes(REASON)) w.wrong.push(`the activity log: ${JSON.stringify(audit)}`);
  const events = await h.q(`SELECT payload FROM outbox_events WHERE aggregate_type = 'Cheque' AND aggregate_id = $1 ORDER BY id`, [String(id)]);
  const last = JSON.stringify(events[events.length - 1] ?? {});
  if (!/"previousStatus":"passed"/.test(last) || !/"newStatus":"received"/.test(last)) w.wrong.push(`the event: ${last.slice(0, 300)}`);

  // 2) cleared again on the day the bank really paid it, before the day of the mistake and the day of the undo
  const again = await w.step(id, 'passed', { bankAccountId: right.id, actionDate: d(5) });
  if (again.status !== 200) throw new Error(`the second clearing answered ${brief(again)}`);
  check('the balances after the second clearing', [await w.balance(right.id), await w.balance(other.id)], [1_400_000, 1_000_000]);
  check('a day before an earlier standing step', codeOf(await (async () => {
    await w.undo(id);
    return w.step(id, 'passed', { bankAccountId: right.id, actionDate: d(21) });
  })()), 'CHEQUE_STEP_BEFORE_PREVIOUS');

  // the version of the first clearing does not take back the second one
  check('the clearing after the refused day', (await w.step(id, 'passed', { bankAccountId: right.id, actionDate: d(5) })).status, 200);
  const stale = await w.undo(id, { version: Number(before.version) });
  check('an undo with the version of the first clearing', [stale.status, codeOf(stale), await w.balance(right.id)], [409, 'OCC_CONFLICT', 1_400_000]);
  check('an undo with the version on the screen', (await w.undo(id)).status, 200);

  // 3) approved and permanent vouchers get a reversal dated today, and the cheque can be cleared again after each
  for (const status of ['approved', 'permanent'] as const) {
    check(`${status}: the clearing`, (await w.step(id, 'passed', { bankAccountId: right.id, actionDate: d(5) })).status, 200);
    const standing = await standingVouchers(h, id);
    const clearing = Number(standing[standing.length - 1].id);
    await VoucherService.approveJournalVouchers([clearing], undefined, 'v12');
    if (status === 'permanent') await VoucherService.finalizeJournalVoucher(clearing, undefined, 'v12');
    const undone = await w.undo(id);
    if (undone.status !== 200) throw new Error(`${status}: the undo answered ${brief(undone)}`);
    const [reversal] = await h.q(`SELECT status, date FROM journal_vouchers WHERE reference_id = $1 AND reference_number LIKE 'REV-V%' AND is_deleted = 0`, [clearing]);
    check(`${status}: the reversal`, [reversal?.status !== undefined && reversal.status !== 'draft', String(reversal?.date).slice(0, 10)], [true, today]);
    check(`${status}: the books after the undo`, [await w.balance(right.id), await w.ledger(right.ledgerId)], [1_000_000, 1_000_000]);
  }

  // 4) a cheque in collection goes back to collection with its account; a paid cheque gives the money back
  const collected = await w.cheque('received', 50_000);
  check('sent to collection', (await w.step(collected, 'in_collection', { bankAccountId: right.id })).status, 200);
  check('cleared elsewhere', (await w.step(collected, 'passed', { bankAccountId: other.id })).status, 200);
  await w.undo(collected);
  const back = await w.row(collected);
  check('back in collection', [back.status, back.bank_account_id], ['in_collection', right.id]);
  const paid = await w.cheque('paid', 300_000, right.id);
  check('the paid cheque', (await w.step(paid, 'passed', { bankAccountId: right.id, actionDate: d(3) })).status, 200);
  check('the balance after the paid cheque', await w.balance(right.id), 700_000);
  const paidUndo = await w.undo(paid);
  const paidRow = await w.row(paid);
  check('the paid cheque after the undo', [paidUndo.status, paidRow.status, paidRow.bank_account_id, await w.balance(right.id), await w.ledger(right.ledgerId)], [200, 'in_treasury', right.id, 1_000_000, 1_000_000]);

  // a paid cheque cleared before v12: its history does not name the account it had, so it stands without one and is cleared
  // from the right account, not only from the wrong one
  const old = await w.cheque('paid', 100_000);
  check('the old paid cheque', (await w.step(old, 'passed', { bankAccountId: other.id, actionDate: d(3) })).status, 200);
  await h.q(`UPDATE cheques SET status_history = jsonb_set(status_history, '{-1}', (status_history->-1) - 'previousBankAccountId' - 'date') WHERE id = $1`, [old]);
  check('its undo', [(await w.undo(old)).status, (await w.row(old)).status, (await w.row(old)).bank_account_id], [200, 'in_treasury', null]);
  check('its clearing from the right account', [(await w.step(old, 'passed', { bankAccountId: right.id })).status, await w.balance(right.id), await w.balance(other.id)], [200, 900_000, 1_000_000]);
  await w.undo(old);

  // the account a cheque goes back to is still one it can be in
  const { BankAccountService } = await import('../../services/accounting/treasury/bankAccount.service.js');
  const collector = await w.account('collector', 0);
  const moved = await w.cheque('received', 60_000);
  await w.step(moved, 'in_collection', { bankAccountId: collector.id });
  await w.step(moved, 'passed', { bankAccountId: other.id });
  await h.q(`UPDATE bank_accounts SET currency = 'USD' WHERE id = $1`, [collector.id]);
  check('back without the account that changed its currency', [(await w.undo(moved)).status, (await w.row(moved)).bank_account_id], [200, null]);
  const issuer = await w.account('issuer', 500_000);
  const drawn = await w.cheque('paid', 80_000, issuer.id);
  check('the cheque of the issuing account', (await w.step(drawn, 'passed', { bankAccountId: issuer.id })).status, 200);
  await BankAccountService.updateBankAccount(issuer.id, { type: 'pos' });
  const typed = await w.undo(drawn);
  check('the undo after the account became a card reader', [typed.status, codeOf(typed), (await w.row(drawn)).status, await w.balance(issuer.id)], [409, 'CHEQUE_CLEARING_ACCOUNT_TYPE_CHANGED', 'passed', 420_000]);
  await BankAccountService.updateBankAccount(issuer.id, { type: 'bank' });
  check('the undo after the type came back', [(await w.undo(drawn)).status, (await w.row(drawn)).bank_account_id], [200, issuer.id]);

  // an old cheque of a card reader's account was cleared through a bank, so its account never was one a cheque clears from
  const reader = await w.account('old reader', 0);
  const ofReader = await w.cheque('paid', 70_000, reader.id);
  await h.q(`UPDATE bank_accounts SET type = 'pos' WHERE id = $1`, [reader.id]);
  check('the old cheque of a card reader', (await w.step(ofReader, 'passed', { bankAccountId: other.id })).status, 200);
  check('its undo', [(await w.undo(ofReader)).status, (await w.row(ofReader)).bank_account_id], [200, reader.id]);
  check('its clearing from another bank', (await w.step(ofReader, 'passed', { bankAccountId: right.id })).status, 200);
  await w.undo(ofReader);

  // 5) the business rules of every cheque hold after all of this, and a cheque whose clearing was undone may be deleted
  const { checkChequeTransitions } = await import('../invariants/chequeInvariant.js');
  const mine = new Set([id, collected, paid, old, moved, drawn, ofReader].map(n => `cheque:${n}`));
  const broken = (await checkChequeTransitions(id - 1)).filter(v => mine.has(v.key.replace(/:vouchers$/, '')));
  if (broken.length > 0) w.wrong.push(`invariants: ${broken.map(v => `${v.message} (expected ${v.expected}, got ${v.actual})`).join(' / ')}`);
  check('delete after the undo', (await h.del(`/api/accounting/cheques/${paid}`)).status, 200);
  check('the vouchers of the deleted cheque', (await standingVouchers(h, paid)).length, 0);
  return `cheques ${id}, ${collected} and ${paid} were cleared by mistake, taken back and cleared again`;
}

async function refusals(w: World): Promise<string> {
  const { h, check, d } = w;
  const { FiscalPeriodService } = await import('../../services/accounting/fiscalPeriod.service.js');
  const bank = await w.account('refusals', 0);
  const id = await w.cheque('received', 200_000);
  const same = async (label: string, run: () => Promise<Response>, status: number, code: string) => {
    const [before, money] = [JSON.stringify(await w.row(id)), await w.balance(bank.id)];
    const res = await run();
    if (res.status !== status || (code && codeOf(res) !== code)) w.wrong.push(`${label}: ${brief(res)}, expected ${status} ${code}`);
    if (JSON.stringify(await w.row(id)) !== before || (await w.balance(bank.id)) !== money) w.wrong.push(`${label}: the cheque or the balance changed`);
  };
  await same('not cleared yet', () => w.undo(id), 409, 'CHEQUE_NOT_CLEARED');
  check('the clearing', (await w.step(id, 'passed', { bankAccountId: bank.id, actionDate: d(4) })).status, 200);

  const bookkeeper = await h.sessionWith(['accounting.view', 'accounting.cheques', 'accounting.treasury']);
  await same('without the permission', () => w.undo(id, { s: bookkeeper }), 403, '');
  await same('without a reason', () => w.undo(id, { reason: '  ' }), 400, '');
  await same('with an old version', async () => w.undo(id, { version: Number((await w.row(id)).version) - 1 }), 409, 'OCC_CONFLICT');

  const batch = { bankAccountId: bank.id, txIds: [], chequeIds: [id], batch: 'v12' };
  check('matched with the bank', (await h.post('/api/accounting/treasury/reconcile', { ...batch, reconciled: true })).status, 200);
  await same('matched with the bank statement', () => w.undo(id), 409, 'CHEQUE_CLEARING_RECONCILED');
  check('the match taken off', (await h.post('/api/accounting/treasury/reconcile', { ...batch, reconciled: false })).status, 200);

  // the money left the account since
  const { TreasuryTransactionService } = await import('../../services/accounting/treasury/treasuryTransaction.service.js');
  const spent = await TreasuryTransactionService.createTreasuryTransaction({ type: 'payment', method: 'bank_transfer', amount: 150_000, bankAccountId: bank.id, date: d(1), partyType: 'supplier', partyId: await supplierId(h), partyName: supplierName(h), username: 'v12' });
  await same('the balance does not reach', () => w.undo(id), 422, 'TREASURY_BALANCE_INSUFFICIENT');
  await TreasuryTransactionService.voidTreasuryTransaction(Number(spent.id), { reason: 'v12 test', username: 'v12' });

  // a clearing of a closed year; the year of the clearing is moved to one no other test uses
  const year = 1384;
  const old = '2005-06-01';
  const history = (await w.row(id)).status_history as Array<Record<string, unknown>>;
  const store = (day: string) => h.q(`UPDATE cheques SET status_history = $2::jsonb WHERE id = $1`, [id, JSON.stringify(history.map(s => (s.status === 'passed' ? { ...s, date: day } : s)))]);
  const [period] = await h.q('SELECT status FROM fiscal_periods WHERE fiscal_year = $1', [year]);
  try {
    await h.q(`INSERT INTO fiscal_periods (fiscal_year, status) VALUES ($1, 'closed') ON CONFLICT (fiscal_year) DO UPDATE SET status = 'closed'`, [year]);
    FiscalPeriodService.resetCache();
    await store(old);
    await same('a closed year', () => w.undo(id), 409, 'CHEQUE_CLEARING_YEAR_CLOSED');
  } finally {
    if (period) await h.q('UPDATE fiscal_periods SET status = $2 WHERE fiscal_year = $1', [year, period.status]);
    else await h.q('DELETE FROM fiscal_periods WHERE fiscal_year = $1', [year]);
    FiscalPeriodService.resetCache();
    await store(d(4));
  }

  // a history that does not say the step before
  await h.q(`UPDATE cheques SET status_history = '[]'::jsonb WHERE id = $1`, [id]);
  await same('a history without the clearing', () => w.undo(id), 409, 'CHEQUE_CLEARING_NOT_FOUND');
  // an old clearing without a day counts on the due date, before and after the undo
  await h.q(`UPDATE cheques SET status_history = $2::jsonb WHERE id = $1`, [id, JSON.stringify(history.map(s => (s.status === 'passed' ? { ...s, date: '' } : s)))]);

  // two at once: one takes the clearing back, the other finds another version
  const holder = await h.sessionWith(['accounting.view', 'accounting.cheques', UNDO]);
  const version = Number((await w.row(id)).version);
  const both = await Promise.all([w.undo(id, { version, s: holder }), w.undo(id, { version, s: holder })]);
  check('two at once', both.map(r => r.status).sort(), [200, 409]);
  const [last] = await h.q(`SELECT status_history->-1->'undone'->>'date' AS day FROM cheques WHERE id = $1`, [id]);
  check('the day of a clearing without a day', last?.day, d(10));
  check('the balance after two at once', [await w.balance(bank.id), await w.ledger(bank.ledgerId)], [0, 0]);
  return 'every refusal left the cheque and the balance as they were';
}

async function reports(w: World): Promise<string> {
  const { h, check, d, today } = w;
  const { VoucherService } = await import('../../services/accounting/voucher.service.js');
  const bank = await w.account('reports', 1_000_000);
  const other = await w.account('reports other', 0);
  const flow = async (bankId: number, from: string, to: string) => {
    const res = await h.get(`/api/accounting/reports/cash-flow?startDate=${from}&endDate=${to}`);
    if (res.status !== 200) throw new Error(`cash flow answered ${brief(res)}`);
    const row = (res.body as CashFlowReport).currencies.flatMap(c => c.accounts).find(a => a.accountId === bankId);
    return [Number(row?.receipts ?? 0), Number(row?.payments ?? 0), Number(row?.closing ?? 0)];
  };
  // what the customer owes us and what we owe the supplier, the cheques included
  const aging = async () => Promise.all([['receivable', w.customerId], ['payable', await supplierId(h)]].map(async ([kind, partyId]) => {
    const res = await h.get(`/api/reports/aging?kind=${kind}&partyId=${partyId}`);
    if (res.status !== 200) throw new Error(`aging answered ${brief(res)}`);
    const { balance, advance, pendingCheques, bouncedCheques } = (res.body as AgingReport).totals;
    return { balance, advance, pendingCheques, bouncedCheques };
  }));
  const id = await w.cheque('received', 400_000);
  const paid = await w.cheque('paid', 100_000, bank.id);
  const agedBefore = await aging();
  check('the cheques in the aging report', agedBefore.map(a => Number(a.pendingCheques)), [400_000, 100_000]);
  await w.step(id, 'passed', { bankAccountId: bank.id, actionDate: d(8) });
  await w.step(paid, 'passed', { bankAccountId: bank.id, actionDate: d(8) });
  const vouchers = [...await standingVouchers(h, id), ...await standingVouchers(h, paid)].map(v => Number(v.id));
  const earlier = await flow(bank.id, d(9), d(7));
  check('the days of the clearing', earlier, [400_000, 100_000, 1_300_000]);
  await VoucherService.approveJournalVouchers(vouchers, undefined, 'v12');
  // the cheque's own row of the detailed trial balance holds its amount while it is open, and nothing once it is cleared
  const [{ cheque_number: chequeNumber }] = await h.q('SELECT cheque_number FROM cheques WHERE id = $1', [id]);
  const ownRow = async () => {
    const res = await h.get('/api/accounting/reports/trial-balance?level=detailed');
    if (res.status !== 200) throw new Error(`trial balance answered ${brief(res)}`);
    return (res.body.report as Array<{ name: string; debitBalance: number; creditBalance: number }>)
      .filter(r => r.name.includes(String(chequeNumber))).reduce((sum, r) => sum + r.debitBalance - r.creditBalance, 0);
  };
  check('the trial balance while cleared', await ownRow(), 0);
  check('the undo of both', [(await w.undo(id)).status, (await w.undo(paid)).status], [200, 200]);

  check('the trial balance after the undo', await ownRow(), 400_000);
  // the pair an old correction of a cheque's voucher left (possible before v9.0.294) stands on the cheque's row as well
  const registered = await VoucherService.getJournalVoucherById(Number((await standingVouchers(h, id))[0].id));
  const copyOf = (prefix: 'REV-V' | 'CORR-V', of: { id: number; voucherNumber: string | number }) => VoucherService.createJournalVoucher({
    date: today, status: 'approved', description: `ERP-TEST-MARKER ${prefix} ${h.tag}`, referenceModule: 'cheque', referenceId: of.id, referenceNumber: `${prefix}${of.voucherNumber}`,
    items: (registered.items ?? []).map(i => ({
      accountId: i.accountId, detailedType: i.detailedType ?? undefined, detailedId: i.detailedId, detailedName: i.detailedName ?? undefined,
      debit: prefix === 'REV-V' ? i.credit : i.debit, credit: prefix === 'REV-V' ? i.debit : i.credit,
    })),
  });
  await copyOf('REV-V', registered);
  const correction = await copyOf('CORR-V', registered);
  check('the trial balance beside an old correction', await ownRow(), 400_000);
  const ofCorrection = await copyOf('REV-V', correction);
  check('the trial balance after the correction was reversed', await ownRow(), 0);
  await h.q('UPDATE journal_vouchers SET is_deleted = 1 WHERE id = $1', [ofCorrection.id]);

  // the report of the earlier days stays; the day of the undo takes each amount off its own side; the end is the card
  check('the days of the clearing after the undo', await flow(bank.id, d(9), d(7)), earlier);
  check('the day of the undo', await flow(bank.id, today, today), [-400_000, -100_000, 1_000_000]);
  check('what the parties owe is as before the clearing', await aging(), agedBefore);
  await w.step(id, 'passed', { bankAccountId: other.id, actionDate: d(6) });
  check('the second account', [await flow(other.id, d(6), d(6)), await w.balance(other.id)], [[400_000, 0, 400_000], 400_000]);
  check('the whole period of the first account', await flow(bank.id, d(30), today), [0, 0, 1_000_000]);

  // an account that held the money for a while is not deleted, and deleting the cheque leaves its report as it is
  check('delete the paid cheque', (await h.del(`/api/accounting/cheques/${paid}`)).status, 200);
  check('the earlier days after the delete', await flow(bank.id, d(9), d(7)), earlier);
  // (no first balance and no treasury row: only the clearing that was taken back moved it)
  const held = await w.account('held for a while', 0);
  const mistaken = await w.cheque('received', 70_000);
  await w.step(mistaken, 'passed', { bankAccountId: held.id, actionDate: d(3) });
  check('the undo out of that account', (await w.undo(mistaken)).status, 200);
  const [card] = await h.q('SELECT title, type, account_id FROM bank_accounts WHERE id = $1', [held.id]);
  const edit = { title: card.title, type: card.type, accountId: Number(card.account_id) };
  const currency = await h.put(`/api/accounting/bank-accounts/${held.id}`, { ...edit, currency: 'USD' });
  check('its currency', [currency.status, codeOf(currency)], [422, 'BANK_ACCOUNT_CURRENCY_LOCKED']);
  const ledger = await h.put(`/api/accounting/bank-accounts/${held.id}`, { ...edit, accountId: other.ledgerId });
  check('its ledger account', [ledger.status, codeOf(ledger)], [422, 'BANK_ACCOUNT_LEDGER_LOCKED']);
  check('its delete', (await h.del(`/api/accounting/bank-accounts/${held.id}`)).status, 422);
  // the health check finds nothing in these cheques and accounts
  const { BankAccountService } = await import('../../services/accounting/treasury/bankAccount.service.js');
  const cards = (await BankAccountService.getBankReconciliationReport()).accounts.filter(b => b.id === bank.id || b.id === other.id);
  check('the accounts against their ledgers', cards.map(c => c.syncStatus === 'discrepant'), [false, false]);
  return `the days of the clearing stay ${JSON.stringify(earlier)}`;
}

export async function runChequeClearingUndoTests(shouldRun: ShouldRun): Promise<TestCaseResult[]> {
  const results: TestCaseResult[] = [];
  const tags = ['v12', 'cheque', 'treasury', 'undo'];
  const again = 'reg_cheque_undo_clearing_and_clear_again_v12';
  if (shouldRun(again, ...tags, 'voucher')) {
    await runCase(results, again, 'v12: undoing the clearing of a cheque takes back its voucher (draft, approved or permanent), the balance and the account, with a reason, an audit row and an event, and the cheque is cleared again on its real day', undoAndClearAgain);
  }
  const refused = 'reg_cheque_undo_clearing_refusals_v12';
  if (shouldRun(refused, ...tags, 'permission', 'fiscal')) {
    await runCase(results, refused, 'v12: undoing the clearing of a cheque is refused without its permission or a reason, on an old version, after the bank match, in a closed year and when the balance does not reach, and changes nothing then', refusals);
  }
  const reported = 'reg_cheque_undo_clearing_reports_v12';
  if (shouldRun(reported, ...tags, 'reports', 'cash-flow')) {
    await runCase(results, reported, 'v12: after the undo of a clearing the cash flow report of the earlier days stays, the day of the undo takes the amount off its own side and every account ends at its card', reports);
  }
  return results;
}
