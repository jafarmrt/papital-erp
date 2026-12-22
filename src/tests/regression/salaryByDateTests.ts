import { fin } from '../../lib/financialDecimal.js';
import { payrollVersion } from '../fixtures/payrollVersion.js';
import { personnelVersion } from '../fixtures/personnelVersion.js';
import { addLog, newTask, newWorker, personNet } from '../invariants/payrollScenarios.js';
import { TestCaseResult } from '../types.js';
import { type ShouldRun, assertNoProblems, inFiscalSandbox, runCase, sandboxAdminClient } from './fiscalClosingTests.js';
import { q } from './projectStageIntegrityTests.js';

/**
 * Full review fixes, package 2: a payslip takes the fixed salary that was in force on each day it covers, and a day of the month
 * counts once however many payslips cover it. The server only: the shared rules are in `fixedSalaryProration.test.ts` and
 * `salaryTerms.test.ts`, the form in `personnelSalaryTerms.test.tsx`.
 */

type Res = { status: number; body?: unknown };
type Client = Awaited<ReturnType<typeof sandboxAdminClient>>;
const brief = (res: Res) => `${res.status} ${JSON.stringify(res.body ?? null).slice(0, 260)}`;
const codeOf = (res: Res) => String((res.body as { code?: unknown } | undefined)?.code ?? '');
const M = 1_000_000;
/** The months of 1405 used here: Khordad, Tir (the raise), Mehr (30 days) and Aban */
const TIR = { startDate: '2026-06-22', endDate: '2026-07-22' };
const KHORDAD = { startDate: '2026-05-22', endDate: '2026-06-21' };
const MEHR = { startDate: '2026-09-23', endDate: '2026-10-22' };

const issue = (admin: Client, personnelId: number, period: { startDate: string; endDate: string }) => admin.post('/api/piecework/payrolls/generate', { personnelId, ...period });
const fixedOf = (res: Res) => fin(String((res.body as { totalFixedAmount?: unknown } | undefined)?.totalFixedAmount ?? '-1')).toNumber();

export async function runSalaryByDateTests(shouldRun: ShouldRun): Promise<TestCaseResult[]> {
  const results: TestCaseResult[] = [];

  const salaryId = 'reg_personnel_salary_by_its_date_v12';
  if (shouldRun(salaryId, 'v12', 'payroll', 'personnel', 'salary')) {
    await runCase(results, salaryId, 'v12: a salary change is saved with its start day (422 PERSONNEL_SALARY_DATE_REQUIRED without it); a payslip of an earlier month takes the salary of that month, a second payslip of a month before the raise adds no fixed salary, issued payslips keep their amount and are named, and a refused list changes nothing', async () => inFiscalSandbox(async () => {
      const problems: string[] = [];
      const admin = await sandboxAdminClient();
      const created = await admin.post('/api/personnel', { firstName: 'سارا', lastName: 'v12 salary', salaryType: 'mixed', monthlySalary: 300 * M });
      const id = Number((created.body as { id?: number })?.id);
      if (created.status !== 201 || !id) throw new Error(`creating the personnel answered ${brief(created)}`);
      const stored = async () => JSON.stringify([
        await q('SELECT salary_type, monthly_salary::float8 AS amount, version FROM personnel WHERE id = $1', [id]),
        await q('SELECT effective_from, salary_type, monthly_salary::float8 AS amount FROM personnel_salary_terms WHERE personnel_id = $1 AND is_deleted = 0 ORDER BY effective_from', [id]),
      ]);
      const list = (...terms: Array<[string, number, string?]>) => terms.map(([effectiveFrom, amount, salaryType]) => ({ effectiveFrom, salaryType: salaryType ?? 'mixed', monthlySalary: amount * M }));
      const save = async (body: object) => admin.put(`/api/personnel/${id}`, { version: await personnelVersion(id), firstName: 'سارا', lastName: 'v12 salary', ...body });

      const khordad = await issue(admin, id, KHORDAD);
      if (khordad.status !== 201 || fixedOf(khordad) !== 300 * M) problems.push(`the payslip of Khordad answered ${brief(khordad)}, expected a fixed salary of 300M`);

      const untouched = await stored();
      const refusals: Array<[string, object, string]> = [
        ['another amount without its day', { salaryType: 'mixed', monthlySalary: 400 * M }, 'PERSONNEL_SALARY_DATE_REQUIRED'],
        ['another type without its day', { salaryType: 'piecework', monthlySalary: 300 * M }, 'PERSONNEL_SALARY_DATE_REQUIRED'],
        ['no first salary', { salaryTerms: list(['1405/04/01', 400]) }, 'PERSONNEL_SALARY_START_MISSING'],
        ['one day twice', { salaryTerms: list(['', 300], ['1405/04/01', 400], ['2026-06-22', 500]) }, 'PERSONNEL_SALARY_DATE_REPEATED'],
        ['a day after today', { salaryTerms: list(['', 300], ['2099-01-01', 400]) }, 'PERSONNEL_SALARY_DATE_IN_FUTURE'],
      ];
      for (const [label, body, code] of refusals) {
        const res = await save(body);
        if (res.status !== 422 || codeOf(res) !== code) problems.push(`${label} answered ${brief(res)}, expected 422 ${code}`);
      }
      const same = await save({ salaryType: 'mixed', monthlySalary: 300 * M, jobTitle: 'v12' });
      if (same.status !== 200) problems.push(`an edit that keeps the salary answered ${brief(same)}, expected 200`);
      const wasVersion = (state: string) => state.replace(/"version":\d+/, '');
      if (wasVersion(await stored()) !== wasVersion(untouched)) problems.push(`a refused or unchanged salary left ${await stored()}, expected ${untouched}`);

      // the raise from 1 Tir, with the salary of spring corrected
      const stale = await admin.put(`/api/personnel/${id}`, { version: (await personnelVersion(id)) - 1, firstName: 'سارا', lastName: 'v12 salary', salaryTerms: list(['', 200], ['1405/04/01', 300]) });
      if (stale.status !== 409) problems.push(`a list with an old version answered ${brief(stale)}, expected 409`);
      const dated = await save({ salaryTerms: list(['1405/04/01', 300], ['', 200], ['1405/08/01', 400]) });
      const differences = (res: Res) => JSON.stringify((res.body as { payslipSalaryDifferences?: unknown } | undefined)?.payslipSalaryDifferences ?? null);
      const numberOf = (res: Res) => String((res.body as { payrollNumber?: string } | undefined)?.payrollNumber);
      if (dated.status !== 200 || differences(dated) !== JSON.stringify([{ month: '1405/03', payslips: [numberOf(khordad)], difference: String(100 * M) }])) problems.push(`saving the dated salaries answered ${brief(dated)}, expected 200 and 100M more than its days on the payslip of Khordad`);
      const detail = (await admin.get(`/api/personnel/${id}`)).body as { monthlySalary?: unknown; salaryTerms?: Array<{ effectiveFrom: string; monthlySalary: string }> } | undefined;
      if (Number(detail?.monthlySalary) !== 400 * M || detail?.salaryTerms?.map(t => `${t.effectiveFrom}:${Number(t.monthlySalary) / M}`).join() !== ':200,2026-06-22:300,2026-10-23:400') problems.push(`the dossier shows ${JSON.stringify(detail?.monthlySalary)} and ${JSON.stringify(detail?.salaryTerms)}`);
      const [audit] = await q("SELECT details FROM activity_logs WHERE entity_id = $1 AND action = 'UPDATE' ORDER BY id DESC LIMIT 1", [String(id)]);
      if (!JSON.stringify(audit?.details ?? '').includes('از ۱۴۰۵/۰۴/۰۱: ترکیبی، ۳۰۰٬۰۰۰٬۰۰۰ ریال')) problems.push(`the audit row holds ${JSON.stringify(audit?.details).slice(0, 300)}`);

      // each month at its own salary; the payslip of Khordad keeps its amount
      for (const [label, period, expected] of [['Tir', TIR, 300], ['Mehr', MEHR, 300]] as const) {
        const res = await issue(admin, id, period);
        if (res.status !== 201 || fixedOf(res) !== expected * M) problems.push(`the payslip of ${label} answered ${brief(res)}, expected a fixed salary of ${expected}M`);
      }
      const [kept] = await q('SELECT total_fixed_amount::float8 AS fixed FROM piecework_payrolls WHERE id = $1', [Number((khordad.body as { id?: number }).id)]);
      if (Number(kept?.fixed) !== 300 * M) problems.push(`the issued payslip of Khordad now holds ${kept?.fixed}`);
      await addLog(id, await newTask(), '2026-10-01', M);
      const leftover = await issue(admin, id, MEHR);
      if (leftover.status !== 201 || fixedOf(leftover) !== 0 || Number((leftover.body as { netPayable?: unknown }).netPayable) !== M) problems.push(`a second payslip of Mehr answered ${brief(leftover)}, expected the work log alone`);

      // a corrected list replaces its rows (soft) and one salary again needs none
      const one = await save({ salaryTerms: list(['', 400]) });
      const rows = await q('SELECT is_deleted AS "deleted", count(*)::int AS n FROM personnel_salary_terms WHERE personnel_id = $1 GROUP BY 1', [id]);
      if (one.status !== 200 || rows.length !== 1 || Number(rows[0].deleted) !== 1 || Number(rows[0].n) !== 3) problems.push(`back to one salary answered ${one.status} and left ${JSON.stringify(rows)}`);

      // a salary raised without a date before v12: the first true list names a payslip only when its amount is not that of its days
      const older = await newWorker('v12 raised before', { salaryType: 'monthly_fixed', monthlySalary: 300 * M });
      const [{ fullName }] = await q('SELECT full_name AS "fullName" FROM personnel WHERE id = $1', [older]);
      const mehr = await issue(admin, older, MEHR);
      await q('UPDATE personnel SET monthly_salary = $2 WHERE id = $1', [older, 400 * M]);
      // neither a voided payslip at another salary nor an eidi payslip is compared
      const voided = await issue(admin, older, KHORDAD);
      const gone = await admin.del(`/api/piecework/payrolls/${(voided.body as { id?: number }).id}`);
      if (fixedOf(voided) !== 400 * M || gone.status !== 200) problems.push(`the payslip to void answered ${brief(voided)} and its void ${brief(gone)}`);
      await q(`INSERT INTO piecework_payrolls (payroll_number, title, personnel_id, start_date, end_date, status, net_payable, is_eidi, eidi_year) VALUES ($1, 'v12 eidi', $2, '2026-03-21', '2026-06-21', 'draft', 0, 1, 1405)`, [`V12-EIDI-${older}`, older]);
      const history = async (raisedOn: string) => admin.put(`/api/personnel/${older}`, { version: await personnelVersion(older), fullName, salaryTerms: list(['', 300, 'monthly_fixed'], [raisedOn, 400, 'monthly_fixed']) });
      const right = await history('1405/08/01');
      if (right.status !== 200 || differences(right) !== '[]') problems.push(`a list that agrees with the payslip of Mehr answered ${brief(right)}, expected no difference`);
      const short = await history('1405/07/01');
      if (short.status !== 200 || differences(short) !== JSON.stringify([{ month: '1405/07', payslips: [numberOf(mehr)], difference: String(-100 * M) }])) problems.push(`a raise from 1 Mehr answered ${brief(short)}, expected 100M less on the payslip of Mehr`);
      const settled = await issue(admin, older, MEHR);
      if (settled.status !== 201 || fixedOf(settled) !== 100 * M) problems.push(`a second payslip of Mehr after that raise answered ${brief(settled)}, expected the 100M`);

      assertNoProblems(problems);
      return 'Khordad 300M before the change; five lists refused with their code and nothing changed; the dated list saved with today at 400M and the Khordad payslip named and kept; Tir and Mehr took 300M, the second payslip of Mehr its work log alone; back to one salary soft-deleted the rows. A salary raised before v12: no month named when the list agrees with the payslip, and 100M less, settled by a second payslip, when it does not.';
    }));
  }

  const daysId = 'reg_payslip_days_of_a_month_count_once_v12';
  if (shouldRun(daysId, 'v12', 'payroll', 'salary', 'proration')) {
    await runCase(results, daysId, 'v12: payslips of one month that share days pay each day once: 1-15 and then 1-20 give 20 days, and for one who left on the 20th 1-15 and then the whole month give 20 days too', async () => inFiscalSandbox(async () => {
      const problems: string[] = [];
      const admin = await sandboxAdminClient();
      const half = { startDate: '2026-09-23', endDate: '2026-10-07' };
      const people: Array<[string, { startDate: string; endDate: string }, string | null]> = [
        ['active', { startDate: '2026-09-23', endDate: '2026-10-12' }, null],
        ['left on 20 Mehr', MEHR, '2026-10-12'],
      ];
      for (const [label, period, leftOn] of people) {
        const worker = await newWorker(`v12 ${label}`, { salaryType: 'monthly_fixed', monthlySalary: 300 * M });
        if (leftOn) await q("UPDATE personnel SET employment_status = 'قطع همکاری', end_date = $2 WHERE id = $1", [worker, leftOn]);
        const first = await issue(admin, worker, half);
        const second = await issue(admin, worker, period);
        if (fixedOf(first) !== 150 * M || fixedOf(second) !== 50 * M) problems.push(`${label}: the payslips hold ${brief(first)} and ${brief(second)}, expected 150M and 50M`);
        const owed = fin(await personNet('3201', worker)).toNumber();
        if (owed !== -200 * M) problems.push(`${label}: the wages payable are ${owed}, expected -200M`);
        // voiding the second frees only its own days
        await admin.del(`/api/piecework/payrolls/${(second.body as { id?: number }).id}`);
        const again = await issue(admin, worker, period);
        if (fixedOf(again) !== 50 * M) problems.push(`${label}: issued again after a void it holds ${brief(again)}, expected 50M`);
        await admin.put(`/api/piecework/payrolls/${(again.body as { id?: number }).id}/status`, { version: await payrollVersion(Number((again.body as { id?: number }).id)), status: 'approved' });
      }
      // a payslip issued before v12 stored only the number of its days: 1-20 with the end of the service on the 20th
      const older = await newWorker('v12 older payslip', { salaryType: 'monthly_fixed', monthlySalary: 300 * M });
      await q("UPDATE personnel SET employment_status = 'قطع همکاری', end_date = '2026-10-12' WHERE id = $1", [older]);
      const wholeMonth = await issue(admin, older, MEHR);
      await q(`UPDATE piecework_payrolls SET fixed_salary_months = '[{"month":"1405/07","days":20,"monthDays":30,"amount":"200000000"}]' WHERE id = $1`, [Number((wholeMonth.body as { id?: number }).id)]);
      const inside = await issue(admin, older, { startDate: '2026-10-08', endDate: '2026-10-22' });
      if (fixedOf(wholeMonth) !== 200 * M || inside.status !== 400) problems.push(`older payslip: ${brief(wholeMonth)}, then 16-30 answered ${brief(inside)}, expected 200M and 400 (nothing left)`);
      // the start of the service corrected after such a payslip: the days before it are still owed
      const corrected = await newWorker('v12 corrected start', { salaryType: 'monthly_fixed', monthlySalary: 300 * M });
      await q("UPDATE personnel SET start_date = '2026-10-08' WHERE id = $1", [corrected]);
      const secondHalf = await issue(admin, corrected, MEHR);
      await q(`UPDATE piecework_payrolls SET fixed_salary_months = '[{"month":"1405/07","days":15,"monthDays":30,"amount":"150000000"}]' WHERE id = $1`, [Number((secondHalf.body as { id?: number }).id)]);
      await q("UPDATE personnel SET start_date = '2026-09-23' WHERE id = $1", [corrected]);
      const firstHalf = await issue(admin, corrected, half);
      if (fixedOf(secondHalf) !== 150 * M || fixedOf(firstHalf) !== 150 * M) problems.push(`corrected start: ${brief(secondHalf)} and ${brief(firstHalf)}, expected 150M and 150M`);

      assertNoProblems(problems);
      return 'Active: 150M and 50M. Left on 20 Mehr: 150M and 50M. Wages payable 200M each; the same 50M after a void.';
    }));
  }

  const eidiId = 'reg_eidi_takes_the_salary_of_its_year_v12';
  if (shouldRun(eidiId, 'v12', 'payroll', 'eidi', 'salary')) {
    await runCase(results, eidiId, 'v12: the labor-law eidi of a year takes the last fixed salary of that year, on the preview and in the yearly report, not the salary of today', async () => inFiscalSandbox(async () => {
      const problems: string[] = [];
      const admin = await sandboxAdminClient();
      for (const year of [1404, 1405]) {
        const saved = await admin.put(`/api/piecework/eidi-rates/${year}`, { method: 'labor_law', laborDays: '60', laborCapDays: '90', minDailyWage: '1000000' });
        if (saved.status !== 200) throw new Error(`the eidi rates of ${year} answered ${brief(saved)}`);
      }
      const worker = await newWorker('v12 eidi', { salaryType: 'monthly_fixed', monthlySalary: 30 * M });
      const [person] = await q('SELECT full_name AS "fullName" FROM personnel WHERE id = $1', [worker]);
      const dated = await admin.put(`/api/personnel/${worker}`, { version: await personnelVersion(worker), fullName: person.fullName,
        salaryTerms: [{ effectiveFrom: '', salaryType: 'monthly_fixed', monthlySalary: 30 * M }, { effectiveFrom: '1405/02/01', salaryType: 'monthly_fixed', monthlySalary: 42 * M }] });
      if (dated.status !== 200) throw new Error(`the dated salaries answered ${brief(dated)}`);
      // one whose salary became piecework inside the year keeps the last fixed one
      const moved = await newWorker('v12 eidi moved', { salaryType: 'monthly_fixed', monthlySalary: 30 * M });
      const [movedPerson] = await q('SELECT full_name AS "fullName" FROM personnel WHERE id = $1', [moved]);
      const toPiecework = await admin.put(`/api/personnel/${moved}`, { version: await personnelVersion(moved), fullName: movedPerson.fullName,
        salaryTerms: [{ effectiveFrom: '', salaryType: 'monthly_fixed', monthlySalary: 30 * M }, { effectiveFrom: '1405/09/30', salaryType: 'piecework', monthlySalary: 0 }] });
      if (toPiecework.status !== 200) throw new Error(`the move to piecework answered ${brief(toPiecework)}`);
      const kept = (await admin.get(`/api/piecework/eidi-preview?personnelId=${moved}&year=1405`)).body as { suggestion?: { entitlement?: unknown } } | undefined;
      const keptReport = (await admin.get('/api/piecework/reports/eidi?year=1405')).body as { rows?: Array<{ personnelId: number; due: unknown }> } | undefined;
      const keptDue = Number(keptReport?.rows?.find(r => r.personnelId === moved)?.due);
      if (Number(kept?.suggestion?.entitlement) !== 60 * M || keptDue !== 60 * M) problems.push(`after the move to piecework the eidi of 1405 is ${JSON.stringify(kept?.suggestion)} and ${keptDue} in the report, expected 60M`);
      // 60 days of 30M / 30 and of 42M / 30, below the cap of 90M
      for (const [year, expected] of [[1404, 60 * M], [1405, 84 * M]] as const) {
        const preview = (await admin.get(`/api/piecework/eidi-preview?personnelId=${worker}&year=${year}`)).body as { suggestion?: { entitlement?: unknown } } | undefined;
        if (Number(preview?.suggestion?.entitlement) !== expected) problems.push(`the eidi preview of ${year} is ${JSON.stringify(preview?.suggestion)}, expected ${expected}`);
        const report = (await admin.get(`/api/piecework/reports/eidi?year=${year}`)).body as { rows?: Array<{ personnelId: number; due: unknown }> } | undefined;
        const due = Number(report?.rows?.find(r => r.personnelId === worker)?.due);
        if (due !== expected) problems.push(`the eidi report of ${year} shows ${due}, expected ${expected}`);
      }
      assertNoProblems(problems);
      return '1404: 60M at the salary of 30M; 1405: 84M at 42M; 60M for one who moved to piecework in Azar; the same in the report.';
    }));
  }

  return results;
}
