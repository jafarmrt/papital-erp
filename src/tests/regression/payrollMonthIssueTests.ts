import { and, eq, isNull, sql } from 'drizzle-orm';
import { orm, pool } from '../../db/drizzle.js';
import { personnel, pieceworkLogs, pieceworkPayrolls, productionProjects } from '../../db/schema.js';
import type { PayrollMonthPreview, PayrollMonthRow } from '../../lib/payroll/payrollMonthIssue.js';
import { TERMINATED_EMPLOYMENT_STATUS } from '../../lib/payroll/payrollPeriod.js';
import { TreasuryTransactionService } from '../../services/accounting/treasury/treasuryTransaction.service.js';
import { VoucherService } from '../../services/accounting/voucher.service.js';
import { untilQueued } from '../invariants/concurrencyHarness.js';
import { addLog, fundedBank, issueApproved, newTask, newWorker, payrollCount } from '../invariants/payrollScenarios.js';
import { payrollVersion } from '../fixtures/payrollVersion.js';
import { workLogVersion } from '../fixtures/workLogVersion.js';
import { TestCaseResult } from '../types.js';
import { type ShouldRun, accountIdsByCode, assertNoProblems, inFiscalSandbox, runCase, sandboxAdminClient, sandboxClientWith } from './fiscalClosingTests.js';
import { q } from './projectStageIntegrityTests.js';

/**
 * v12, request 22: a month's payslips issued together and the selected drafts approved together, on the real routes and
 * PostgreSQL. The month is Farvardin 1405 (2026-03-21 to 2026-04-20). Every case is red before the request: the routes
 * did not exist.
 */

type Res = { status: number; body?: unknown };
type Client = Awaited<ReturnType<typeof sandboxAdminClient>>;

const brief = (res: Res) => `${res.status} ${JSON.stringify(res.body ?? null).slice(0, 320)}`;
const codeOf = (res: Res) => String((res.body as { code?: unknown } | undefined)?.code ?? '');
const errorOf = (res: Res) => String((res.body as { error?: unknown } | undefined)?.error ?? '');

const MONTH = { year: 1405, month: 1 };
const PERIOD = { startDate: '2026-03-21', endDate: '2026-04-20' };
const IN_MONTH = '2026-04-08';
const VIEW = 'piecework.view';
const ISSUE = 'piecework.payroll';
const APPROVE = 'piecework.payroll_approve';

const RATES_1405 = {
  employeeInsurancePercent: '7', employerInsurancePercent: '23', insuranceWageCap: '0',
  taxBrackets: [{ from: '0', to: '10000000', rate: '0' }, { from: '10000000', to: null, rate: '10' }],
  deductInsuranceFromTax: true,
};

type Entry = { personnelId: number; bonuses?: number; deductions?: number; deductionsDescription?: string; advanceDeduction?: number; runningAccountDeduction?: number };

async function preview(client: Client, entries: Entry[] = []): Promise<PayrollMonthPreview> {
  const res = await client.post('/api/piecework/payrolls/month/preview', { ...MONTH, entries });
  if (res.status !== 200) throw new Error(`the month's list answered ${brief(res)}`);
  return res.body as PayrollMonthPreview;
}

const rowOf = (list: PayrollMonthPreview, personnelId: number): PayrollMonthRow => {
  const row = list.rows.find(r => r.personnelId === personnelId);
  if (!row) throw new Error(`personnel ${personnelId} is not on the month's list`);
  return row;
};

/** What the window sends for a row: the entries, the advance on screen and the net on screen */
const issueRow = (row: PayrollMonthRow, entry: Partial<Entry> = {}) => {
  if (!row.figures) throw new Error(`${row.fullName} cannot be issued: ${String(row.problem)}`);
  return { ...entry, personnelId: row.personnelId, advanceDeduction: row.figures.advanceDeduction, expectedNetPayable: row.figures.net };
};

const issueMonth = (client: Client, rows: unknown[]) => client.post('/api/piecework/payrolls/month', { ...MONTH, rows });

async function advanceTo(worker: number, amount: number): Promise<void> {
  await TreasuryTransactionService.createTreasuryTransaction({
    type: 'payment', method: 'bank_transfer', amount, bankAccountId: await fundedBank(), partyType: 'personnel', partyId: worker, partyName: 'advance',
    purpose: 'advance', date: '2026-04-02', username: 'inv',
  });
}

async function runningDebtTo(worker: number, amount: number): Promise<void> {
  const ids = await accountIdsByCode('3208', '1003');
  await VoucherService.createJournalVoucher({
    date: '2026-04-02', voucherType: 'general', status: 'approved', description: 'running account debt', referenceModule: 'manual',
    items: [
      { accountId: ids['3208'], debit: amount, credit: 0, description: 'debt', detailedType: 'personnel', detailedId: worker },
      { accountId: ids['1003'], debit: 0, credit: amount, description: 'debt' },
    ],
  });
}

/** Everything a payslip holds besides its own number and texts, with its voucher rows, to compare two ways of issuing it */
async function payslipFacts(personnelId: number): Promise<string> {
  const slips = await q(`SELECT p.id, to_jsonb(p) - ARRAY['id','payroll_number','personnel_id','title','notes','created_at','updated_at','created_by_id','approved_by_id'] AS facts
    FROM piecework_payrolls p WHERE p.personnel_id = $1 AND p.is_deleted = 0 ORDER BY p.start_date, p.id`, [personnelId]);
  const facts: unknown[] = [];
  for (const slip of slips) {
    const rows = await q(`SELECT a.code, i.debit::text AS debit, i.credit::text AS credit, v.status, v.date::text AS date FROM journal_voucher_items i
      JOIN journal_vouchers v ON v.id = i.voucher_id JOIN accounts a ON a.id = i.account_id
      WHERE v.source_payroll_id = $1 AND v.is_deleted = 0 AND i.is_deleted = 0 ORDER BY a.code, i.debit, i.credit`, [slip.id]);
    const logs = await q('SELECT status, total_amount::text AS amount FROM piecework_logs WHERE payroll_id = $1 ORDER BY total_amount, id', [slip.id]);
    facts.push({ slip: slip.facts, rows, logs });
  }
  return JSON.stringify(facts);
}

/** The colleagues of a workshop: piecework, fixed, mixed, insured, new, with an advance above the net, with a running debt */
const PROFILES: Array<{ name: string; make: (name: string) => Promise<number>; entry?: Omit<Entry, 'personnelId'> }> = [
  { name: 'piecework', make: async name => withLogs(await newWorker(name), [700_000, 350_000.5]) },
  { name: 'fixed', make: name => newWorker(name, { salaryType: 'monthly_fixed', monthlySalary: 31_000_000 }) },
  { name: 'mixed', make: async name => withLogs(await newWorker(name, { salaryType: 'mixed', monthlySalary: 12_345_678 }), [999_999]), entry: { bonuses: 1_500_000 } },
  { name: 'insured', make: async name => covered(await newWorker(name, { salaryType: 'monthly_fixed', monthlySalary: 20_000_000 })), entry: { bonuses: 500_000, deductions: 100_000, deductionsDescription: 'loan' } },
  { name: 'new', make: async name => started(await newWorker(name, { salaryType: 'monthly_fixed', monthlySalary: 10_000_000 }), '2026-04-10') },
  { name: 'advance', make: async name => { const id = await withLogs(await newWorker(name), [400_000]); await advanceTo(id, 900_000); return id; }, entry: { bonuses: 50_000 } },
  { name: 'debtor', make: async name => { const id = await withLogs(await newWorker(name), [800_000]); await runningDebtTo(id, 300_000); return id; }, entry: { runningAccountDeduction: 250_000 } },
];

async function withLogs(worker: number, amounts: number[]): Promise<number> {
  for (const amount of amounts) await addLog(worker, await newTask(), IN_MONTH, amount);
  return worker;
}
async function covered(worker: number): Promise<number> {
  await orm.update(personnel).set({ isInsuranceCovered: 1, isTaxCovered: 1 }).where(eq(personnel.id, worker));
  return worker;
}
async function started(worker: number, startDate: string): Promise<number> {
  await orm.update(personnel).set({ startDate }).where(eq(personnel.id, worker));
  return worker;
}

export async function runPayrollMonthIssueTests(shouldRun: ShouldRun): Promise<TestCaseResult[]> {
  const results: TestCaseResult[] = [];

  const equalId = 'reg_payroll_month_equals_single_issue_v12';
  if (shouldRun(equalId, 'v12', 'payroll', 'payroll_month', 'req22')) {
    await runCase(results, equalId, 'v12, request 22: the month\'s list works out and the month\'s issue writes for each colleague the same payslip as the single issue (work, fixed salary, bonus, insurance and tax, advance and running account deductions, net, voucher rows, work logs); the list writes nothing', async () => inFiscalSandbox(async () => {
      const problems: string[] = [];
      const admin = await sandboxAdminClient();
      const rates = await admin.put('/api/piecework/statutory-rates/1405', RATES_1405);
      if (rates.status !== 200) throw new Error(`setup: rates ${brief(rates)}`);
      const twins: Array<{ name: string; month: number; single: number; entry: Omit<Entry, 'personnelId'> }> = [];
      for (const profile of PROFILES) {
        twins.push({ name: profile.name, month: await profile.make(`month ${profile.name}`), single: await profile.make(`single ${profile.name}`), entry: profile.entry ?? {} });
      }
      await newWorker('no work and no salary');
      const outside = await newWorker('work of another month');
      await addLog(outside, await newTask(), '2026-04-21', 500_000);

      const list = await preview(admin, twins.map(t => ({ ...t.entry, personnelId: t.month })));
      if (list.rows.length !== twins.length * 2) problems.push(`the list brings ${list.rows.length} colleagues, expected ${twins.length * 2} (not the ones without work and salary in the month)`);
      const [written] = await q('SELECT count(*)::int AS n FROM piecework_payrolls', []);
      if (written?.n !== 0) problems.push(`the list wrote ${String(written?.n)} payslips`);

      const issued = await issueMonth(admin, twins.map(t => issueRow(rowOf(list, t.month), t.entry)));
      if (issued.status !== 201) throw new Error(`the month's issue answered ${brief(issued)}`);
      let total = 0;
      for (const twin of twins) {
        const row = rowOf(list, twin.month);
        total += row.figures?.net ?? 0;
        const single = await admin.post('/api/piecework/payrolls', { ...PERIOD, ...twin.entry, personnelId: twin.single, advanceDeduction: row.figures?.advanceDeduction });
        if (single.status !== 201) { problems.push(`${twin.name}: the single issue answered ${brief(single)}`); continue; }
        if (Number((single.body as { netPayable?: unknown }).netPayable) !== row.figures?.net) problems.push(`${twin.name}: the list shows net ${row.figures?.net}, the single issue ${String((single.body as { netPayable?: unknown }).netPayable)}`);
        const [byMonth, bySingle] = [await payslipFacts(twin.month), await payslipFacts(twin.single)];
        if (byMonth !== bySingle) problems.push(`${twin.name}: the month's payslip ${byMonth} is not the single one ${bySingle}`);
      }
      const body = issued.body as { payslips: unknown[]; totalNet: number };
      if (body.payslips.length !== twins.length || Math.abs(body.totalNet - total) > 0.0001) problems.push(`the issue answered ${body.payslips.length} payslips and total ${body.totalNet}, expected ${twins.length} and ${total}`);
      const advance = rowOf(list, twins.find(t => t.name === 'advance')!.month);
      if (advance.figures?.advanceDeduction !== 450_000 || advance.figures.net !== 0 || advance.outstandingAdvance !== 900_000) problems.push(`the advance starts at ${JSON.stringify(advance)}, expected up to the net (450000) of 900000`);
      const insured = rowOf(list, twins.find(t => t.name === 'insured')!.month).figures;
      if (!insured || insured.employeeInsurance <= 0 || insured.incomeTax <= 0) problems.push(`the insured colleague's row has no insurance or tax: ${JSON.stringify(insured)}`);
      assertNoProblems(problems);
      return `${twins.length} pairs of colleagues, one issued with the month and one alone: the same payslips, vouchers and logs.`;
    }));
  }

  const allOrNoneId = 'reg_payroll_month_all_or_none_v12';
  if (shouldRun(allOrNoneId, 'v12', 'payroll', 'payroll_month', 'req22')) {
    await runCase(results, allOrNoneId, 'v12, request 22: the month is issued whole or not at all (a refused row or a net other than the one on screen names the colleague and writes nothing); issuing again or twice at once makes no duplicate; a colleague with the month\'s payslip is shown with its number; an unfinished month is refused (422 PAYROLL_PERIOD_IN_FUTURE); only piecework.payroll lists or issues', async () => inFiscalSandbox(async () => {
      const problems: string[] = [];
      const issuer = await sandboxClientWith([VIEW, ISSUE]);
      const viewer = await sandboxClientWith([VIEW, APPROVE]);
      const task = await newTask();
      const workers: number[] = [];
      for (let i = 0; i < 4; i++) {
        const worker = await newWorker(`month worker ${i}`);
        await addLog(worker, task, IN_MONTH, 100_000 * (i + 1));
        workers.push(worker);
      }
      const unknownEnd = await newWorker('left without a date', { salaryType: 'monthly_fixed', monthlySalary: 5_000_000 });
      await orm.update(personnel).set({ employmentStatus: TERMINATED_EMPLOYMENT_STATUS }).where(eq(personnel.id, unknownEnd));
      const count = async () => { let n = 0; for (const worker of [...workers, unknownEnd]) n += await payrollCount(worker); return n; };

      for (const [url, body] of [['month/preview', { ...MONTH, entries: [] }], ['month', { ...MONTH, rows: [{ personnelId: workers[0], advanceDeduction: 0, expectedNetPayable: 100_000 }] }]] as const) {
        const res = await viewer.post(`/api/piecework/payrolls/${url}`, body);
        if (res.status !== 403) problems.push(`${url} without piecework.payroll answered ${brief(res)}, expected 403`);
      }
      const list = await preview(issuer);
      const left = rowOf(list, unknownEnd);
      if (left.figures !== null || !String(left.problem).includes('تاریخ پایان همکاری')) problems.push(`the colleague without an end date is listed as ${JSON.stringify(left)}, expected the reason`);
      const rows = workers.map(worker => issueRow(rowOf(list, worker)));

      const bad = await issueMonth(issuer, [...rows, { personnelId: unknownEnd, advanceDeduction: 0, expectedNetPayable: 5_000_000 }]);
      if (bad.status !== 422 || codeOf(bad) !== 'PAYROLL_SERVICE_END_DATE_REQUIRED' || !errorOf(bad).includes('left without a date') || await count() !== 0) problems.push(`one refused row answered ${brief(bad)} with ${await count()} payslips, expected 422 with the name and none`);
      await addLog(workers[2], task, IN_MONTH, 7);
      const changed = await issueMonth(issuer, rows);
      if (changed.status !== 409 || codeOf(changed) !== 'PAYROLL_CHANGED_SINCE_VIEWED' || !errorOf(changed).includes('month worker 2') || await count() !== 0) problems.push(`a net changed since the list answered ${brief(changed)} with ${await count()} payslips, expected 409 with the name and none`);
      const twice = await issueMonth(issuer, [rows[0], rows[0]]);
      if (twice.status !== 400 || await count() !== 0) problems.push(`the same colleague twice answered ${brief(twice)}, expected 400`);
      const overAdvance = await issueMonth(issuer, [rows[0], { ...rows[1], advanceDeduction: 1, expectedNetPayable: rows[1].expectedNetPayable - 1 }]);
      if (overAdvance.status !== 400 || codeOf(overAdvance) !== 'PAYROLL_ADVANCE_DEDUCTION_EXCEEDS_BALANCE' || await count() !== 0) problems.push(`an advance deduction without an advance answered ${brief(overAdvance)}, expected 400 and none`);

      const fresh = await preview(issuer);
      const now = workers.map(worker => issueRow(rowOf(fresh, worker)));
      // two people press the button at the same moment, with the rows in another order
      const both = await Promise.all([issueMonth(issuer, now), issueMonth(issuer, [...now].reverse())]);
      const statuses = both.map(res => res.status).sort();
      if (JSON.stringify(statuses) !== '[201,400]' || await count() !== 4) problems.push(`two issues at once answered ${both.map(brief).join(' and ')} with ${await count()} payslips, expected one 201, one refusal and 4`);
      const [drafts] = await q("SELECT count(*)::int AS n FROM piecework_payrolls p WHERE p.status = 'draft' AND p.created_by_id = $1 AND EXISTS (SELECT 1 FROM journal_vouchers v WHERE v.source_payroll_id = p.id AND v.is_deleted = 0 AND v.status = 'draft')", [issuer.userId]);
      if (drafts?.n !== 4) problems.push(`${String(drafts?.n)} drafts of the issuer have their own draft voucher, expected 4`);

      const after = await preview(issuer);
      for (const worker of workers) {
        const row = rowOf(after, worker);
        if (row.payslips.length !== 1 || !row.nothingLeft || row.figures !== null || row.problem !== null) problems.push(`after the issue a colleague is listed as ${JSON.stringify(row)}, expected the payslip and nothing left`);
      }
      const again = await issueMonth(issuer, now);
      if (again.status !== 400 || codeOf(again) !== 'PAYROLL_NO_PENDING_WORK' || await count() !== 4) problems.push(`issuing the month again answered ${brief(again)} with ${await count()} payslips, expected 400 and 4`);
      // work registered later for the same month is a remainder the user may still tick
      await addLog(workers[0], task, IN_MONTH, 55_000);
      const remainder = rowOf(await preview(issuer), workers[0]);
      if (remainder.payslips.length !== 1 || remainder.figures?.net !== 55_000) problems.push(`later work is listed as ${JSON.stringify(remainder)}, expected a payslip of 55000 beside the first`);

      // someone whose service ended before the month, with late work already on this month's payslip, is done, not a fault
      const gone = await newWorker('left before the month', { salaryType: 'mixed', monthlySalary: 5_000_000 });
      await orm.update(personnel).set({ employmentStatus: TERMINATED_EMPLOYMENT_STATUS, endDate: '2026-03-10' }).where(eq(personnel.id, gone));
      await addLog(gone, task, IN_MONTH, 40_000);
      const late = await issueMonth(issuer, [issueRow(rowOf(await preview(issuer), gone))]);
      if (late.status !== 201) problems.push(`late work of someone who left answered ${brief(late)}, expected 201`);
      const done = rowOf(await preview(issuer), gone);
      if (!done.nothingLeft || done.problem !== null) problems.push(`someone who left, with their late work paid, is listed as ${JSON.stringify(done)}, expected nothing left`);

      for (const url of ['month/preview', 'month']) {
        const future = await issuer.post(`/api/piecework/payrolls/${url}`, { year: 1420, month: 1, ...(url === 'month' ? { rows: now } : { entries: [] }) });
        if (future.status !== 422 || codeOf(future) !== 'PAYROLL_PERIOD_IN_FUTURE') problems.push(`an unfinished month on ${url} answered ${brief(future)}, expected 422 PAYROLL_PERIOD_IN_FUTURE`);
      }
      assertNoProblems(problems);
      return 'A refused row, a changed net and an advance above the balance each wrote nothing; two issues at once and an issue again left four payslips; later work is offered as a remainder.';
    }));
  }

  const approveId = 'reg_payroll_month_approve_selected_v12';
  if (shouldRun(approveId, 'v12', 'payroll', 'approve', 'payroll_month', 'req22')) {
    await runCase(results, approveId, 'v12, request 22: of the month\'s 12 payslips 11 approved together and 1 alone end the same (status, approver, voucher, work logs, audit row, notice, event); nobody approves one they issued, one whose amounts they changed or their own among them, a stale version, another net, a payslip that is no longer a draft or a deleted one refuses all and names the payslip; only piecework.payroll_approve approves', async () => inFiscalSandbox(async () => {
      const problems: string[] = [];
      const issuer = await sandboxClientWith([VIEW, ISSUE, APPROVE]);
      const approver = await sandboxClientWith([VIEW, APPROVE]);
      const noKey = await sandboxClientWith([VIEW, ISSUE]);
      const task = await newTask();
      const workers: number[] = [];
      for (let i = 0; i < 12; i++) {
        const worker = await newWorker(`approve worker ${i}`);
        await addLog(worker, task, IN_MONTH, 100_000);
        workers.push(worker);
      }
      const linked = await sandboxClientWith([VIEW]);
      await orm.update(personnel).set({ userId: linked.userId }).where(eq(personnel.id, workers[1]));
      const issued = await issueMonth(issuer, await (async () => { const list = await preview(issuer); return workers.map(worker => issueRow(rowOf(list, worker))); })());
      if (issued.status !== 201) throw new Error(`setup: the month's issue answered ${brief(issued)}`);
      const slips = (issued.body as { payslips: Array<{ id: number; payrollNumber: string; personnelId: number; netPayable: number }> }).payslips;
      const pick = async (list = slips) => Promise.all(list.map(async s => ({ id: s.id, version: await payrollVersion(s.id), expectedNetPayable: s.netPayable })));
      const approve = async (client: Client, payslips: unknown[]) => client.post('/api/piecework/payrolls/approve-selected', { payslips });
      const approvedCount = async () => Number((await q("SELECT count(*)::int AS n FROM piecework_payrolls WHERE status = 'approved'", []))[0]?.n);
      const refused = async (what: string, res: Res, status: number, code: string, slip?: { payrollNumber: string }) => {
        const named = !slip || errorOf(res).includes(slip.payrollNumber);
        if (res.status !== status || (code && codeOf(res) !== code) || !named || await approvedCount() !== 0) problems.push(`${what} answered ${brief(res)} with ${await approvedCount()} approved, expected ${status} ${code}${slip ? ` naming ${slip.payrollNumber}` : ''} and none`);
      };

      await refused('approving without the key', await approve(noKey, await pick()), 403, '');
      await refused('the issuer approving', await approve(issuer, await pick()), 403, 'PAYROLL_ISSUER_CANNOT_APPROVE', slips[0]);
      await orm.update(personnel).set({ userId: approver.userId }).where(eq(personnel.id, slips[4].personnelId));
      await refused('approving one\'s own among them', await approve(approver, await pick()), 403, 'PAYROLL_OWN_PAYSLIP', slips[4]);
      await orm.update(personnel).set({ userId: null }).where(eq(personnel.id, slips[4].personnelId));
      await orm.update(pieceworkPayrolls).set({ amountsEditedById: approver.userId }).where(eq(pieceworkPayrolls.id, slips[2].id));
      await refused('approving one whose amounts they changed', await approve(approver, await pick()), 403, 'PAYROLL_EDITOR_CANNOT_APPROVE', slips[2]);
      await orm.update(pieceworkPayrolls).set({ amountsEditedById: null }).where(eq(pieceworkPayrolls.id, slips[2].id));
      const picked = await pick();
      await refused('a stale version', await approve(approver, picked.map((p, i) => (i === 7 ? { ...p, version: p.version + 1 } : p))), 409, 'OCC_CONFLICT', slips[7]);
      await refused('another net', await approve(approver, picked.map((p, i) => (i === 6 ? { ...p, expectedNetPayable: 99_999 } : p))), 409, 'PAYROLL_CHANGED_SINCE_VIEWED', slips[6]);
      await refused('the same payslip twice', await approve(approver, [picked[0], picked[0]]), 400, '');
      await refused('a missing payslip', await approve(approver, [...picked, { id: 2_000_000_000, version: 1, expectedNetPayable: 1 }]), 404, 'PAYROLL_NOT_FOUND');
      await refused('no payslip', await approve(approver, []), 400, '');
      await refused('without the version', await approve(approver, [{ id: picked[0].id, expectedNetPayable: 1 }]), 400, '');

      const together = await approve(approver, picked.slice(0, 11));
      const body = together.body as { payslips: unknown[]; totalNet: number };
      if (together.status !== 200 || body.payslips?.length !== 11 || body.totalNet !== 1_100_000) problems.push(`approving eleven answered ${brief(together)}, expected 11 with 1100000`);
      const alone = await approver.put(`/api/piecework/payrolls/${picked[11].id}/status`, { ...picked[11], id: undefined, status: 'approved' });
      if (alone.status !== 200) problems.push(`approving one alone answered ${brief(alone)}`);
      const state = async (id: number) => JSON.stringify((await q(`SELECT p.status, p.version, p.approved_by_id, p.net_payable::text AS net,
          (SELECT count(*)::int FROM journal_vouchers v WHERE v.source_payroll_id = p.id AND v.is_deleted = 0) AS vouchers,
          (SELECT string_agg(DISTINCT l.status, ',') FROM piecework_logs l WHERE l.payroll_id = p.id) AS logs,
          (SELECT count(*)::int FROM outbox_events o WHERE o.aggregate_type = 'Payroll' AND o.aggregate_id = p.id::text) AS events,
          (SELECT count(*)::int FROM activity_logs a WHERE a.entity_id = p.id::text AND a.action = 'UPDATE' AND a.user_id = p.approved_by_id) AS audits
        FROM piecework_payrolls p WHERE p.id = $1`, [id]))[0]);
      const single = await state(slips[11].id);
      for (const slip of slips.slice(0, 11)) if (await state(slip.id) !== single) problems.push(`${slip.payrollNumber} approved with the others is ${await state(slip.id)}, the one alone ${single}`);
      const facts = JSON.parse(single) as Record<string, unknown>;
      if (facts.status !== 'approved' || facts.approved_by_id !== approver.userId || facts.vouchers !== 1 || facts.events !== 1 || facts.logs !== 'approved' || facts.audits !== 1) problems.push(`the approved payslip is ${single}`);
      const notices = await linked.get('/api/notifications');
      if (!JSON.stringify(notices.body).includes(slips.find(s => s.personnelId === workers[1])!
        .payrollNumber.replace(/\d/g, d => '۰۱۲۳۴۵۶۷۸۹'[Number(d)]))) problems.push(`the colleague's own notice is missing: ${brief(notices)}`);

      const again = await approve(approver, await pick(slips.slice(0, 1)));
      if (again.status !== 409 || codeOf(again) !== 'PAYROLL_NOT_DRAFT' || !errorOf(again).includes(slips[0].payrollNumber)) problems.push(`approving an approved payslip answered ${brief(again)}, expected 409 PAYROLL_NOT_DRAFT with its number`);
      // the system admin may approve what they issued
      const admin = await sandboxAdminClient();
      const adminWorker = await newWorker('admin worker');
      await addLog(adminWorker, task, IN_MONTH, 100_000);
      const own = await issueMonth(admin, [issueRow(rowOf(await preview(admin), adminWorker))]);
      const ownSlips = (own.body as { payslips: typeof slips }).payslips;
      const byAdmin = await approve(admin, await pick(ownSlips));
      if (byAdmin.status !== 200) problems.push(`the system admin approving their own answered ${brief(byAdmin)}, expected 200`);
      assertNoProblems(problems);
      return 'Eleven approved together and one alone hold the same state; every refused selection approved none and named its payslip.';
    }));
  }

  const importId = 'reg_payroll_month_import_lock_order_v12';
  if (shouldRun(importId, 'v12', 'payroll', 'treasury', 'history_import', 'payroll_month', 'req22')) {
    await runCase(results, importId, 'v12, request 22: a treasury import takes its projects and then its colleagues in the order of their ids before it posts a row, and a work log its project before its colleague, so wages, colleague expenses, expenses of a project and work logs never form a deadlock with an issue of the month or a workshop report', async () => inFiscalSandbox(async () => {
      const problems: string[] = [];
      const admin = await sandboxAdminClient();
      const bank = await fundedBank();
      const task = await newTask();
      const slipOf = async (name: string) => {
        const worker = await newWorker(name);
        await addLog(worker, task, '2026-04-05', 10_000);
        const { payroll } = await issueApproved({ personnelId: worker, startDate: '2026-04-01', endDate: '2026-04-20', username: 'inv' });
        if (!payroll) throw new Error('setup: a payslip was refused');
        return { worker, id: payroll.id };
      };
      const [first, second] = [await slipOf('lower id'), await slipOf('higher id')];
      const wages = (rowNo: number, personnelId: number) => ({ rowNo, sheet: 'wages', date: '1405-02-20', kind: 'payslip', bankAccountId: bank, amount: '10000', personnelId });
      const expense = (rowNo: number, personnelId: number, projectId?: number) => ({ rowNo, sheet: 'wages', date: '1405-02-20', kind: 'colleague_expense', bankAccountId: 0, amount: String(rowNo * 1000), personnelId, contraAccountId: costAccount, projectId });
      const costAccount = (await accountIdsByCode('7009'))['7009'];
      const post = async (rows: unknown[]): Promise<Res> => admin.post('/api/accounting/treasury/history-import', { commit: true, rows });
      /** Runs a request against a transaction that holds `held` and takes `next` once the request waits */
      const against = async (what: string, request: () => Promise<Res>, held: Array<[string, number[]]>, next: [string, number[]]) => {
        const other = await pool.connect();
        let open = false;
        try {
          await other.query('BEGIN');
          open = true;
          for (const [text, ids] of held) await other.query(text, [ids]);
          const pid = (await other.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')).rows[0].pid;
          let settled = 0;
          const answer = request().finally(() => { settled++; });
          await untilQueued(pid, 1, () => settled);
          if (settled) problems.push(`${what}: the request did not wait`);
          await other.query(`${next[0]} NOWAIT`, [next[1]]).catch(() => { problems.push(`${what}: the waiting request already holds what the other takes next, a deadlock`); });
          await other.query('ROLLBACK');
          open = false;
          const res = await answer;
          if (res.status !== 200 && res.status !== 201) problems.push(`${what}: the request after the wait answered ${brief(res)}`);
        } finally {
          if (open) await other.query('ROLLBACK').catch(() => undefined);
          other.release();
        }
      };
      const PEOPLE = 'SELECT id FROM personnel WHERE id = ANY($1::int[]) ORDER BY id FOR UPDATE';
      const SLIPS = 'SELECT id FROM piecework_payrolls WHERE id = ANY($1::int[]) FOR UPDATE';
      // the month's issue holds its colleagues and the first one's payslips, and takes the second one's next
      await against('wages', () => post([wages(2, second.worker), wages(3, first.worker)]), [[PEOPLE, [first.worker, second.worker]], [SLIPS, [first.id]]], [SLIPS, [second.id]]);
      const paid = await q("SELECT count(*)::int AS n FROM piecework_payrolls WHERE id = ANY($1::int[]) AND status = 'paid'", [[first.id, second.id]]);
      if (paid[0]?.n !== 2) problems.push(`${String(paid[0]?.n)} payslips are paid after the import, expected both`);
      // it is still taking the colleagues, and the file names them the other way round
      await against('colleague expenses', () => post([expense(2, second.worker), expense(3, first.worker)]), [[PEOPLE, [first.worker]]], [PEOPLE, [second.worker]]);
      // a workshop report holds the project and takes the colleague next, for a file with an expense on that project
      const [project] = await orm.insert(productionProjects).values({ projectCode: `REQ22-${Date.now()}`, title: 'lock order project' }).returning({ id: productionProjects.id });
      const PROJECT = 'SELECT id FROM production_projects WHERE id = ANY($1::int[]) FOR UPDATE';
      await against('an expense of a project', () => post([expense(4, second.worker), expense(5, first.worker, project.id)]),
        [[PROJECT, [project.id]]], ['SELECT id FROM personnel WHERE id = ANY($1::int[]) FOR SHARE', [second.worker]]);
      // a work log on that project holds no colleague while it waits, so the month's issue can go on
      await against('a work log of a project', async () => admin.post('/api/piecework/logs', { personnelId: first.worker, taskId: task, projectId: project.id, date: '1405-02-20', quantity: 1, unitRate: 1000 }),
        [[PROJECT, [project.id]]], [PEOPLE, [first.worker]]);
      const sheetRow = { rowNo: 2, month: '1405-02', personnelId: first.worker, taskId: task, projectId: project.id, quantity: '1', unitRate: '2000', excelTotal: '2000' };
      await against('a work log import of a project', async () => admin.post('/api/piecework/logs/history-import', { commit: true, rows: [sheetRow] }),
        [[PROJECT, [project.id]]], [PEOPLE, [first.worker]]);
      // moving a log to another project keeps the log's own row, so it never waits for the colleague a payslip issue holds
      await addLog(second.worker, task, IN_MONTH, 3_000);
      const [log] = await orm.select({ id: pieceworkLogs.id }).from(pieceworkLogs).where(and(eq(pieceworkLogs.personnelId, second.worker), isNull(pieceworkLogs.payrollId)));
      await against('moving a work log to a project', async () => admin.put(`/api/piecework/logs/${log.id}`, { projectId: project.id, version: await workLogVersion(log.id) }),
        [[PROJECT, [project.id]]], ['SELECT id FROM piecework_logs WHERE id = ANY($1::int[]) FOR UPDATE', [log.id]]);
      const [next] = await orm.insert(productionProjects).values({ projectCode: `REQ22-NEXT-${Date.now()}`, title: 'lock order next project' }).returning({ id: productionProjects.id });
      await orm.transaction(async (tx) => {
        await tx.select({ id: personnel.id }).from(personnel).where(eq(personnel.id, second.worker)).for('update');
        const { rows: [{ pid }] } = await tx.execute<{ pid: number }>(sql`SELECT pg_backend_pid() AS pid`);
        let settled = 0;
        const moved = (async () => admin.put(`/api/piecework/logs/${log.id}`, { projectId: next.id, version: await workLogVersion(log.id) }))().finally(() => { settled++; });
        moved.catch(() => undefined);
        await untilQueued(pid, 1, () => settled);
        if (!settled) problems.push('moving a work log waits for its colleague while it holds the log, a deadlock with a payslip issue');
        else if ((await moved).status !== 200) problems.push(`moving a work log answered ${brief(await moved)}`);
      });
      assertNoProblems(problems);
      return 'Each request waited holding nothing the other side takes next, and was posted afterwards.';
    }));
  }

  return results;
}
