import { inspect } from 'node:util';
import { eq } from 'drizzle-orm';
import { orm, pool } from '../../db/drizzle.js';
import { personnel, pieceworkPayrolls } from '../../db/schema.js';
import { businessTodayIsoDate } from '../../lib/businessClock.js';
import { fin } from '../../lib/financialDecimal.js';
import { money } from '../../lib/money.js';
import { AppError } from '../../errors/customErrors.js';
import { logger } from '../../middleware/logger.js';
import { AccountMappingService } from '../../services/accounting/accountMapping.service.js';
import { FinancialHealthService } from '../../services/accounting/financialHealth.service.js';
import { PieceworkPayrollService } from '../../services/piecework/payroll.service.js';
import { findPayrollVoucherMismatches } from '../../services/piecework/payrollVoucherHealth.js';
import { payrollVersion } from '../fixtures/payrollVersion.js';
import { addLog, fundedBank, issueApproved, newTask, newWorker, payrollCount, personNet } from '../invariants/payrollScenarios.js';
import { TestCaseResult } from '../types.js';
import { type ShouldRun, assertNoProblems, inFiscalSandbox, runCase, sandboxAdminClient } from './fiscalClosingTests.js';

/**
 * Package 12 payroll, PR «الف»: payslip integrity on real Express routes and PostgreSQL. Each scenario runs in its own
 * isolated schema with the standard chart of accounts and is red on the version before its fix.
 */

const PERIOD = { startDate: '2026-04-01', endDate: '2026-04-30' };
let seq = 0;

/** A payslip row written straight to the table, the way versions before v9.0.266 could leave one */
async function legacyPayslip(personnelId: number, amounts: { piecework: number; deductions: number; net: number }): Promise<number> {
  const [row] = await orm.insert(pieceworkPayrolls).values({
    payrollNumber: `PAY-L${Date.now().toString().slice(-6)}${++seq}`, personnelId, ...PERIOD, title: 'TD-804 legacy payslip',
    totalPieceworkAmount: money(amounts.piecework), totalFixedAmount: money(0), totalBonuses: money(0),
    totalDeductions: money(amounts.deductions), advanceDeduction: money(0), netPayable: money(amounts.net), status: 'approved', isDeleted: 0,
  }).returning({ id: pieceworkPayrolls.id });
  return row.id;
}

/** A mixed-salary personnel with 30,000,000 a month */
async function salariedWorker(name: string, extra: { employmentStatus?: string; endDate?: string; startDate?: string } = {}): Promise<number> {
  const [row] = await orm.insert(personnel).values({
    fullName: `${name} ${Date.now().toString().slice(-6)}${++seq}`, salaryType: 'mixed', monthlySalary: money(30_000_000), ...extra,
  }).returning({ id: personnel.id });
  return row.id;
}

const isoPlusDays = (iso: string, days: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/**
 * What `logger.error` and `logger.warn` were handed while `run` ran, as text (an error's message and stack included):
 * since site review fix 4b a refusal below 500 is logged as a warning, and the same privacy rule holds for it
 */
async function errorLogDuring<T>(run: () => Promise<T>): Promise<{ result: T; logged: string }> {
  const originalError = logger.error;
  const originalWarn = logger.warn;
  const entries: string[] = [];
  const capture = (original: typeof logger.error) => ((...args: unknown[]) => {
    entries.push(inspect(args, { depth: 8 }));
    return (original as (...a: unknown[]) => unknown).apply(logger, args);
  }) as typeof logger.error;
  logger.error = capture(originalError);
  logger.warn = capture(originalWarn);
  try {
    return { result: await run(), logged: entries.join('\n') };
  } finally {
    logger.error = originalError;
    logger.warn = originalWarn;
  }
}

const fullNameOf = async (id: number) => (await orm.select({ fullName: personnel.fullName }).from(personnel).where(eq(personnel.id, id)))[0]?.fullName ?? '';

const codeOf = (body: unknown) => String((body as { code?: string } | undefined)?.code ?? '');
const brief = (body: unknown) => JSON.stringify(body).slice(0, 200);

export async function runPayrollIntegrityTests(shouldRun: ShouldRun): Promise<TestCaseResult[]> {
  const results: TestCaseResult[] = [];

  const negativeId = 'reg_payroll_negative_components_td_804';
  if (shouldRun(negativeId, 'td804', 'payroll', 'payslip', 'package12')) {
    await runCase(results, negativeId, 'v9.0.266: negative bonuses, deductions or advance deductions are refused (400 / 422 PAYROLL_NEGATIVE_COMPONENT), a payslip voucher that would not credit wages payable with the net is refused, a payslip without a voucher is not paid (409 PAYROLL_WITHOUT_VOUCHER), and the health check lists such payslips (TD-804)', async () => inFiscalSandbox(async () => {
      const problems: string[] = [];
      const admin = await sandboxAdminClient();
      const task = await newTask();

      // 1) the payslip form: each negative part is a 400 and nothing is written (deductions -100,000 used to raise the net)
      const worker = await newWorker('TD-804 worker');
      await addLog(worker, task, '2026-04-05', 1_000_000);
      for (const extra of [{ deductions: '-100000' }, { totalDeductions: -100000 }, { bonuses: '-100000' }, { advanceDeduction: '-1' }]) {
        const res = await admin.post('/api/piecework/payrolls/generate', { personnelId: worker, ...PERIOD, ...extra });
        if (res.status !== 400) problems.push(`generate with ${JSON.stringify(extra)} answered ${res.status} ${brief(res.body)}, expected 400`);
      }
      if (await payrollCount(worker) !== 0) problems.push(`${await payrollCount(worker)} payslips were written for refused negative parts`);

      // 2) the service refuses a negative part too (a caller without the route schema)
      try {
        await PieceworkPayrollService.generatePayroll({ personnelId: worker, ...PERIOD, deductions: -100000, username: 'reg' });
        problems.push('the service accepted negative deductions');
      } catch (err) {
        const e = err as { statusCode?: number; code?: string };
        if (e.statusCode !== 422 || e.code !== 'PAYROLL_NEGATIVE_COMPONENT') problems.push(`the service refused negative deductions with ${e.statusCode} ${e.code}, expected 422 PAYROLL_NEGATIVE_COMPONENT`);
      }

      // 3) a valid payslip with bonuses and deductions: its voucher credits wages payable with exactly the net
      const valid = await admin.post('/api/piecework/payrolls/generate', { personnelId: worker, ...PERIOD, bonuses: 50000, deductions: 150000, deductionsDescription: 'TD-804 deduction' });
      if (valid.status !== 200 && valid.status !== 201) problems.push(`a valid payslip answered ${valid.status} ${brief(valid.body)}`);
      else {
        const payable = await personNet('3201', worker);
        if (!fin(payable).equals(-900000)) problems.push(`wages payable of the valid payslip is ${payable}, expected credit 900,000 (the net)`);
      }

      // 4) payslips older versions could leave: their voucher is refused with a reason instead of a voucher that misses the net
      const legacyWorker = await newWorker('TD-804 legacy');
      const negative = await legacyPayslip(legacyWorker, { piecework: 1_000_000, deductions: -100_000, net: 1_100_000 });
      const corrupt = await legacyPayslip(legacyWorker, { piecework: 0, deductions: 0, net: 300_000 });
      const unvouchered = await legacyPayslip(legacyWorker, { piecework: 400_000, deductions: 0, net: 400_000 });
      for (const [id, code] of [[negative, 'PAYROLL_NEGATIVE_COMPONENT'], [corrupt, 'PAYROLL_VOUCHER_NET_MISMATCH']] as const) {
        const res = await admin.post(`/api/piecework/payrolls/${id}/sync-voucher`, {});
        if (res.status !== 422 || codeOf(res.body) !== code) problems.push(`voucher sync of legacy payslip ${id} answered ${res.status} ${brief(res.body)}, expected 422 ${code}`);
      }
      if (!fin(await personNet('3201', legacyWorker)).isZero()) problems.push('a refused legacy voucher still posted to wages payable');

      // 5) the health check lists all three
      const listedBefore = (await findPayrollVoucherMismatches()).map(e => e.id).sort((a, b) => a - b);
      const expectedBefore = [negative, corrupt, unvouchered].sort((a, b) => a - b);
      if (JSON.stringify(listedBefore) !== JSON.stringify(expectedBefore)) problems.push(`payslip mismatches listed ${JSON.stringify(listedBefore)}, expected ${JSON.stringify(expectedBefore)}`);
      const health = (await FinancialHealthService.runHealthCheck()).tests.find(t => t.id === 'payroll_voucher_mismatch');
      if (!health || health.status !== 'warning' || health.count !== 3) problems.push(`health check payroll_voucher_mismatch: ${health?.status} count ${health?.count}, expected warning with 3`);

      // 6) a payslip without a voucher is paid only after its voucher is issued
      const bankId = await fundedBank();
      const refused = await admin.post(`/api/piecework/payrolls/${unvouchered}/register-payment`, { bankAccountId: bankId, paymentDate: '2026-05-01' });
      if (refused.status !== 409 || codeOf(refused.body) !== 'PAYROLL_WITHOUT_VOUCHER') problems.push(`paying a payslip without a voucher answered ${refused.status} ${brief(refused.body)}, expected 409 PAYROLL_WITHOUT_VOUCHER`);
      const [afterRefusal] = await orm.select({ status: pieceworkPayrolls.status }).from(pieceworkPayrolls).where(eq(pieceworkPayrolls.id, unvouchered));
      if (afterRefusal?.status !== 'approved') problems.push(`the refused payslip is now ${afterRefusal?.status}`);
      const synced = await admin.post(`/api/piecework/payrolls/${unvouchered}/sync-voucher`, {});
      if (synced.status !== 200) problems.push(`voucher sync of the unvouchered payslip answered ${synced.status} ${brief(synced.body)}`);
      const paid = await admin.post(`/api/piecework/payrolls/${unvouchered}/register-payment`, { bankAccountId: bankId, paymentDate: '2026-05-01' });
      if (paid.status !== 200 && paid.status !== 201) problems.push(`paying the payslip after its voucher answered ${paid.status} ${brief(paid.body)}`);
      const listedAfter = (await findPayrollVoucherMismatches()).map(e => e.id);
      if (listedAfter.includes(unvouchered)) problems.push('the repaired payslip is still listed by the health check');

      assertNoProblems(problems);
      return 'Four negative parts refused with 400 and the service with 422, the valid payslip credited wages payable with its net 900,000, two legacy vouchers refused with their codes, three payslips listed by the health check, and the unvouchered payslip paid only after its voucher was issued.';
    }));
  }

  const serviceEndId = 'reg_payroll_fixed_salary_service_end_td_808';
  if (shouldRun(serviceEndId, 'td808', 'payroll', 'payslip', 'fixed', 'package12')) {
    await runCase(results, serviceEndId, 'v9.0.268: fixed salary is granted only up to the end of service (pro rata by days), a period after it gets none, a terminated personnel without an end date is 422 PAYROLL_SERVICE_END_DATE_REQUIRED and a period ending after today is 422 PAYROLL_PERIOD_IN_FUTURE (TD-808)', async () => inFiscalSandbox(async () => {
      const problems: string[] = [];
      const admin = await sandboxAdminClient();
      const generate = (personnelId: number, startDate: string, endDate: string) => admin.post('/api/piecework/payrolls/generate', { personnelId, startDate, endDate });
      const fixedOf = (body: unknown) => String((body as { totalFixedAmount?: unknown } | undefined)?.totalFixedAmount ?? '-');

      // 1) terminated on 2026-08-22 (1405/05/31): Mordad 16..31 is 16 of 31 days of 30,000,000; Shahrivar 1..15 earns nothing
      const leaver = await salariedWorker('TD-808 leaver', { employmentStatus: 'قطع همکاری', endDate: '2026-08-22' });
      const straddling = await generate(leaver, '1405/05/16', '1405/06/15');
      if (straddling.status !== 201 && straddling.status !== 200) problems.push(`the payslip across the end of service answered ${straddling.status} ${brief(straddling.body)}`);
      else if (!fin(fixedOf(straddling.body)).equals(15_483_871)) problems.push(`fixed salary across the end of service is ${fixedOf(straddling.body)}, expected 15,483,871 (16 of 31 days of Mordad)`);

      // 2) a period after the end of service: piecework only, and without work logs no payslip at all
      const task = await newTask();
      await addLog(leaver, task, '2026-09-10', 500_000);
      const after = await generate(leaver, '1405/06/16', '1405/06/31');
      if (after.status !== 201 && after.status !== 200) problems.push(`the payslip after the end of service answered ${after.status} ${brief(after.body)}`);
      else if (!fin(fixedOf(after.body)).isZero()) problems.push(`the payslip after the end of service has fixed salary ${fixedOf(after.body)}, expected 0`);
      const empty = await generate(leaver, '1405/07/01', '1405/07/10');
      if (empty.status !== 400) problems.push(`a period after the end of service without work logs answered ${empty.status} ${brief(empty.body)}, expected 400`);

      // 3) a terminated personnel without an end date gets no fixed-salary payslip until the date is recorded
      const undated = await salariedWorker('TD-808 undated', { employmentStatus: 'قطع همکاری', endDate: '' });
      const refusedUndated = await generate(undated, '1405/06/01', '1405/06/31');
      if (refusedUndated.status !== 422 || codeOf(refusedUndated.body) !== 'PAYROLL_SERVICE_END_DATE_REQUIRED') problems.push(`a terminated personnel without an end date answered ${refusedUndated.status} ${brief(refusedUndated.body)}, expected 422 PAYROLL_SERVICE_END_DATE_REQUIRED`);

      // 4) a period ending after the business today is refused, for any personnel
      const today = await businessTodayIsoDate();
      const active = await salariedWorker('TD-808 active');
      const future = await generate(active, today, isoPlusDays(today, 30));
      if (future.status !== 422 || codeOf(future.body) !== 'PAYROLL_PERIOD_IN_FUTURE') problems.push(`a period ending after today answered ${future.status} ${brief(future.body)}, expected 422 PAYROLL_PERIOD_IN_FUTURE`);
      if (await payrollCount(undated) + await payrollCount(active) !== 0) problems.push('a refused payslip was written');

      assertNoProblems(problems);
      return 'Fixed salary 15,483,871 up to the end of service, none after it, the undated leaver refused with 422 and a period ending after today refused with 422.';
    }));
  }

  const draftId = 'reg_payroll_pay_only_approved_td_816';
  if (shouldRun(draftId, 'td816', 'payroll', 'payslip', 'payment', 'package12')) {
    await runCase(results, draftId, 'v9.0.269: a draft payslip is not paid (409 PAYROLL_NOT_APPROVED) and the status route no longer writes the payment date, method or reference (400) (TD-816)', async () => inFiscalSandbox(async () => {
      const problems: string[] = [];
      const admin = await sandboxAdminClient();
      const worker = await newWorker('TD-816 worker');
      await addLog(worker, await newTask(), '2026-04-08', 800_000);
      const issued = await admin.post('/api/piecework/payrolls/generate', { personnelId: worker, ...PERIOD });
      const payrollId = Number((issued.body as { id?: number })?.id);
      if (issued.status !== 201 || !payrollId) throw new Error(`issuing the payslip answered ${issued.status} ${brief(issued.body)}`);
      const bankId = await fundedBank();
      const row = async () => (await orm.select({ status: pieceworkPayrolls.status, paidAmount: pieceworkPayrolls.paidAmount, paymentMethod: pieceworkPayrolls.paymentMethod, paymentDate: pieceworkPayrolls.paymentDate })
        .from(pieceworkPayrolls).where(eq(pieceworkPayrolls.id, payrollId)))[0];

      // 1) a draft is not paid; approving it makes it payable
      const toDraft = await admin.put(`/api/piecework/payrolls/${payrollId}/status`, { version: await payrollVersion(payrollId), status: 'draft' });
      if (toDraft.status !== 200) problems.push(`moving the payslip to draft answered ${toDraft.status} ${brief(toDraft.body)}`);
      const refused = await admin.post(`/api/piecework/payrolls/${payrollId}/register-payment`, { bankAccountId: bankId, paymentDate: '2026-05-01' });
      if (refused.status !== 409 || codeOf(refused.body) !== 'PAYROLL_NOT_APPROVED') problems.push(`paying a draft payslip answered ${refused.status} ${brief(refused.body)}, expected 409 PAYROLL_NOT_APPROVED`);
      const afterRefusal = await row();
      if (afterRefusal?.status !== 'draft' || !fin(afterRefusal?.paidAmount ?? 0).isZero()) problems.push(`the draft payslip is ${afterRefusal?.status} with ${afterRefusal?.paidAmount} paid after the refusal`);
      const approved = await admin.put(`/api/piecework/payrolls/${payrollId}/status`, { version: await payrollVersion(payrollId), status: 'approved', notes: 'approved for payment' });
      if (approved.status !== 200) problems.push(`approving the payslip answered ${approved.status} ${brief(approved.body)}`);
      const paid = await admin.post(`/api/piecework/payrolls/${payrollId}/register-payment`, { bankAccountId: bankId, paymentDate: '2026-05-01' });
      if (paid.status !== 200 && paid.status !== 201) problems.push(`paying the approved payslip answered ${paid.status} ${brief(paid.body)}`);

      // 2) the status route does not rewrite the payment details of a paid payslip (it used to take «cheque» and any date)
      const before = await row();
      const rewrite = await admin.put(`/api/piecework/payrolls/${payrollId}/status`, { version: await payrollVersion(payrollId), paymentMethod: 'cheque', paymentDate: '2026-01-01' });
      if (rewrite.status !== 400) problems.push(`rewriting the payment details answered ${rewrite.status} ${brief(rewrite.body)}, expected 400`);
      const after = await row();
      if (after?.paymentMethod !== before?.paymentMethod || after?.paymentDate !== before?.paymentDate || after?.status !== 'paid') {
        problems.push(`payment details changed from ${before?.paymentMethod} ${before?.paymentDate} to ${after?.paymentMethod} ${after?.paymentDate} (status ${after?.status})`);
      }

      assertNoProblems(problems);
      return 'The draft payslip refused with 409 and left unpaid, paid after approval, and the payment details of the paid payslip kept against a status request (400).';
    }));
  }

  const deductionNoteId = 'reg_payroll_deductions_description_td_861';
  if (shouldRun(deductionNoteId, 'td861', 'payroll', 'payslip', 'deductions', 'package12')) {
    await runCase(results, deductionNoteId, 'v9.0.329: other deductions above zero need a description (422 PAYROLL_DEDUCTIONS_DESCRIPTION_REQUIRED, nothing written); the description is stored, returned with the payslip and written into the deductions voucher row (TD-861)', async () => inFiscalSandbox(async () => {
      const problems: string[] = [];
      const admin = await sandboxAdminClient();
      const task = await newTask();
      const worker = await newWorker('TD-861 worker');
      await addLog(worker, task, '2026-04-05', 1_000_000);

      // 1) deductions without a description (missing or blank) are refused by the route and by the service; nothing is written
      for (const extra of [{ deductions: 150000 }, { deductions: 150000, deductionsDescription: '   ' }]) {
        const res = await admin.post('/api/piecework/payrolls/generate', { personnelId: worker, ...PERIOD, ...extra });
        if (res.status !== 422 || codeOf(res.body) !== 'PAYROLL_DEDUCTIONS_DESCRIPTION_REQUIRED') {
          problems.push(`generate with ${JSON.stringify(extra)} answered ${res.status} ${brief(res.body)}, expected 422 PAYROLL_DEDUCTIONS_DESCRIPTION_REQUIRED`);
        }
      }
      try {
        await PieceworkPayrollService.generatePayroll({ personnelId: worker, ...PERIOD, totalDeductions: 150000, username: 'reg' });
        problems.push('the service accepted deductions without a description');
      } catch (err) {
        const e = err as { statusCode?: number; code?: string };
        if (e.statusCode !== 422 || e.code !== 'PAYROLL_DEDUCTIONS_DESCRIPTION_REQUIRED') problems.push(`the service refused with ${e.statusCode} ${e.code}, expected 422 PAYROLL_DEDUCTIONS_DESCRIPTION_REQUIRED`);
      }
      if (await payrollCount(worker) !== 0) problems.push(`${await payrollCount(worker)} payslips were written without a deductions description`);

      // 2) with a description: stored, returned with the payslip and written into the deductions row of its voucher
      // (the employee deductions payable account of the mapping, 3205 since v9.0.286, TD-554)
      const note = 'قسط وام صندوق کارگاه';
      const issued = await admin.post('/api/piecework/payrolls/generate', { personnelId: worker, ...PERIOD, deductions: 150000, deductionsDescription: `  ${note} ` });
      const issuedId = Number((issued.body as { id?: unknown } | undefined)?.id);
      if ((issued.status !== 200 && issued.status !== 201) || !issuedId) problems.push(`the payslip with a description answered ${issued.status} ${brief(issued.body)}`);
      else {
        const [stored] = await orm.select({ d: pieceworkPayrolls.deductionsDescription }).from(pieceworkPayrolls).where(eq(pieceworkPayrolls.id, issuedId));
        if (stored?.d !== note) problems.push(`stored description is «${stored?.d}», expected «${note}»`);
        const detail = await admin.get(`/api/piecework/payrolls/${issuedId}`);
        if ((detail.body as { deductionsDescription?: unknown } | undefined)?.deductionsDescription !== note) problems.push(`the payslip detail returned ${brief(detail.body)} without the description`);
        const deductionsAccount = await AccountMappingService.getEmployeeDeductionsPayableAccount();
        if (!deductionsAccount) problems.push('the employee deductions payable account is not in the chart');
        const rows = await pool.query<{ description: string }>(
          `SELECT i.description FROM journal_voucher_items i JOIN journal_vouchers v ON v.id = i.voucher_id
            WHERE v.source_payroll_id = $1 AND v.is_deleted = 0 AND i.is_deleted = 0 AND i.account_id = $2`, [issuedId, deductionsAccount?.id ?? 0]);
        if (rows.rows.length !== 1 || !rows.rows[0].description.includes(note)) problems.push(`deductions voucher rows (account ${deductionsAccount?.code}) ${JSON.stringify(rows.rows)} do not carry «${note}»`);
      }

      // 3) without deductions no description is needed and none is stored
      const plain = await newWorker('TD-861 plain');
      await addLog(plain, task, '2026-04-06', 500_000);
      const noDeductions = await admin.post('/api/piecework/payrolls/generate', { personnelId: plain, ...PERIOD, deductionsDescription: 'unused' });
      const plainId = Number((noDeductions.body as { id?: unknown } | undefined)?.id);
      if ((noDeductions.status !== 200 && noDeductions.status !== 201) || !plainId) problems.push(`a payslip without deductions answered ${noDeductions.status} ${brief(noDeductions.body)}`);
      else {
        const [stored] = await orm.select({ d: pieceworkPayrolls.deductionsDescription }).from(pieceworkPayrolls).where(eq(pieceworkPayrolls.id, plainId));
        if (stored?.d !== '') problems.push(`a payslip without deductions stored the description «${stored?.d}»`);
      }

      assertNoProblems(problems);
      return 'Deductions without a description refused with 422 by the route (missing and blank) and the service with nothing written; the described payslip stored the trimmed description, returned it and wrote it into its deductions voucher row; a payslip without deductions stored none.';
    }));
  }

  const thrownId = 'reg_payroll_refusals_thrown_td_1386';
  if (shouldRun(thrownId, 'td1386', 'payroll', 'payslip', 'package6')) {
    await runCase(results, thrownId, '10.3 package 6: a refused payslip request is a thrown AppError, answered with the same status and Persian message and now its code: no pending work (400 PAYROLL_NO_PENDING_WORK), an advance deduction above the balance (400 PAYROLL_ADVANCE_DEDUCTION_EXCEEDS_BALANCE, nothing written), deductions above the payslip (400 PAYROLL_NET_NEGATIVE), a period after the service ended or before it started (400 PAYROLL_SERVICE_ENDED / PAYROLL_SERVICE_NOT_STARTED), a payment above the remainder of the payslip (422), a missing payslip on status and voucher sync (404 PAYROLL_NOT_FOUND) and a missing personnel (404 PAYROLL_PERSONNEL_NOT_FOUND); the error log keeps the code of a refusal naming the personnel or an amount, never its text (TD-1386)', async () => inFiscalSandbox(async () => {
      const problems: string[] = [];
      const admin = await sandboxAdminClient();
      const answer = (res: { status: number; body: unknown }) => `${res.status} ${codeOf(res.body)} ${brief(res.body)}`;

      const idle = await newWorker('TD-1386 idle');
      const none = await admin.post('/api/piecework/payrolls/generate', { personnelId: idle, ...PERIOD });
      if (none.status !== 400 || codeOf(none.body) !== 'PAYROLL_NO_PENDING_WORK' || !String((none.body as { error?: unknown }).error).includes('هیچ کارکرد معوقی')) {
        problems.push(`a payslip without pending work answered ${answer(none)}, expected 400 PAYROLL_NO_PENDING_WORK with its message`);
      }

      const worker = await newWorker('TD-1386 advance');
      await addLog(worker, await newTask(), '2026-04-05', 1_000_000);
      const { result: advance, logged: advanceLog } = await errorLogDuring(() => admin.post('/api/piecework/payrolls/generate', { personnelId: worker, ...PERIOD, advanceDeduction: 300_000 }));
      if (advance.status !== 400 || codeOf(advance.body) !== 'PAYROLL_ADVANCE_DEDUCTION_EXCEEDS_BALANCE') problems.push(`an advance deduction without an advance answered ${answer(advance)}, expected 400 PAYROLL_ADVANCE_DEDUCTION_EXCEEDS_BALANCE`);
      if (await payrollCount(worker) !== 0) problems.push('the refused advance deduction wrote a payslip');
      if (!fin(await personNet('1301', worker)).isZero()) problems.push('the refused advance deduction moved the advance account');
      // the answer names the personnel and both amounts; the error log keeps the code and the route only (review of #380)
      const workerName = await fullNameOf(worker);
      if (!String((advance.body as { error?: unknown }).error).includes(workerName)) problems.push(`the advance refusal no longer names the personnel to the user: ${brief(advance.body)}`);
      if (!advanceLog.includes('PAYROLL_ADVANCE_DEDUCTION_EXCEEDS_BALANCE')) problems.push('the advance refusal was not in the error log at all (the log capture missed it)');
      if (advanceLog.includes(workerName) || advanceLog.includes('مانده مساعده')) problems.push('the error log holds the advance refusal text with the personnel name and the amounts');

      const deducted = await newWorker('TD-1386 net');
      await addLog(deducted, await newTask(), '2026-04-05', 100_000);
      const negative = await admin.post('/api/piecework/payrolls/generate', { personnelId: deducted, ...PERIOD, deductions: 200_000, deductionsDescription: 'TD-1386 deduction' });
      if (negative.status !== 400 || codeOf(negative.body) !== 'PAYROLL_NET_NEGATIVE') problems.push(`deductions above the payslip answered ${answer(negative)}, expected 400 PAYROLL_NET_NEGATIVE`);
      if (await payrollCount(deducted) !== 0) problems.push('the payslip with a negative net was written');

      const leaver = await salariedWorker('TD-1386 leaver', { employmentStatus: 'قطع همکاری', endDate: '2026-03-15' });
      const { result: ended, logged: endedLog } = await errorLogDuring(() => admin.post('/api/piecework/payrolls/generate', { personnelId: leaver, ...PERIOD }));
      if (ended.status !== 400 || codeOf(ended.body) !== 'PAYROLL_SERVICE_ENDED') problems.push(`a period after the service ended answered ${answer(ended)}, expected 400 PAYROLL_SERVICE_ENDED`);
      if (!endedLog.includes('PAYROLL_SERVICE_ENDED')) problems.push('the service-ended refusal was not in the error log at all (the log capture missed it)');
      if (endedLog.includes(await fullNameOf(leaver))) problems.push('the error log holds the name of the personnel whose service ended');
      const newcomer = await salariedWorker('TD-1386 newcomer', { startDate: '2026-05-10' });
      const early = await admin.post('/api/piecework/payrolls/generate', { personnelId: newcomer, ...PERIOD });
      if (early.status !== 400 || codeOf(early.body) !== 'PAYROLL_SERVICE_NOT_STARTED') problems.push(`a period before the service started answered ${answer(early)}, expected 400 PAYROLL_SERVICE_NOT_STARTED`);
      if (await payrollCount(leaver) + await payrollCount(newcomer) !== 0) problems.push('a payslip was written outside the service');

      // a payment above what the payslip still owes: the same 422 with both amounts to the user, the code only in the log
      const payee = await newWorker('TD-1386 payee');
      await addLog(payee, await newTask(), '2026-04-05', 1_000_000);
      const issued = await issueApproved({ personnelId: payee, ...PERIOD, username: 'reg' });
      const payslipId = Number((issued.payroll as { id?: unknown } | undefined)?.id);
      if (!payslipId) problems.push('setup: the approved payslip for the payment was not issued');
      else {
        const bankId = await fundedBank();
        const { result: overpaid, logged: overpaidLog } = await errorLogDuring(() => admin.post(`/api/piecework/payrolls/${payslipId}/register-payment`, { bankAccountId: bankId, method: 'bank_transfer', amount: 2_000_000 }));
        if (overpaid.status !== 422 || codeOf(overpaid.body) !== 'VALIDATION_ERROR' || !String((overpaid.body as { error?: unknown }).error).includes('مانده قابل پرداخت')) problems.push(`a payment above the payslip's remainder answered ${answer(overpaid)}, expected 422 VALIDATION_ERROR with its message`);
        if (!overpaidLog.includes('VALIDATION_ERROR')) problems.push('the over-payment refusal was not in the error log at all (the log capture missed it)');
        if (overpaidLog.includes('مانده قابل پرداخت')) problems.push('the error log holds the over-payment refusal text with the amounts');
      }

      const missing = 2_000_000_000;
      const status = await admin.put(`/api/piecework/payrolls/${missing}/status`, { version: await payrollVersion(missing), notes: 'TD-1386' });
      if (status.status !== 404 || codeOf(status.body) !== 'PAYROLL_NOT_FOUND') problems.push(`a status change of a missing payslip answered ${answer(status)}, expected 404 PAYROLL_NOT_FOUND`);
      const sync = await admin.post(`/api/piecework/payrolls/${missing}/sync-voucher`, {});
      if (sync.status !== 404 || codeOf(sync.body) !== 'PAYROLL_NOT_FOUND') problems.push(`a voucher sync of a missing payslip answered ${answer(sync)}, expected 404 PAYROLL_NOT_FOUND`);

      const thrown = await PieceworkPayrollService.generatePayroll({ personnelId: missing, ...PERIOD, username: 'reg' }).then(
        result => `returned ${brief(result)}`,
        (err: unknown) => (err instanceof AppError && err.statusCode === 404 && err.code === 'PAYROLL_PERSONNEL_NOT_FOUND' ? null : `threw ${String(err)}`),
      );
      if (thrown !== null) problems.push(`a payslip for a missing personnel ${thrown}, expected a thrown 404 PAYROLL_PERSONNEL_NOT_FOUND`);

      assertNoProblems(problems);
      return 'Every refusal of the payslip service is thrown with its status, Persian message and code; the refused requests wrote nothing; the error log held the advance, service-ended and over-payment refusals by code, without the personnel name or the amounts.';
    }));
  }

  return results;
}
