import { PrivateRefusalError } from '../../errors/customErrors.js';
import { fin } from '../../lib/financialDecimal.js';
import { FinancialHealthService } from '../../services/accounting/financialHealth.service.js';
import { PieceworkPayrollService } from '../../services/piecework/payroll.service.js';
import { editDraftPayroll } from '../../services/piecework/payrollDraftEdit.js';
import { payrollVersion } from '../fixtures/payrollVersion.js';
import { addLog, newTask, newWorker, personNet } from '../invariants/payrollScenarios.js';
import { checkPayrollInvariants } from '../invariants/payrollInvariants.js';
import { TestCaseResult } from '../types.js';
import { type ShouldRun, assertNoProblems, inFiscalSandbox, runCase, sandboxAdminClient } from './fiscalClosingTests.js';
import { q } from './projectStageIntegrityTests.js';

/**
 * Full review fixes, package 2: insurance and payroll tax are calculated on the total of the payslips of a Jalali month, and
 * the health check lists the months whose issued payslips do not agree. The rule itself is in `statutoryMonthTotal.test.ts`.
 */

type Res = { status: number; body?: unknown };
const brief = (res: Res) => `${res.status} ${JSON.stringify(res.body ?? null).slice(0, 300)}`;
const field = (res: Res, key: string) => (res.body as Record<string, unknown> | undefined)?.[key];
const M = 1_000_000;
/** Mehr 1405 (30 days) and Aban 1405 */
const MEHR = { startDate: '2026-09-23', endDate: '2026-10-22' };
const ABAN = { startDate: '2026-10-23', endDate: '2026-11-21' };
/** Pay periods from the 26th to the 25th: the second one starts in the month the first one ends in */
const TO_SHAHRIVAR_25 = { startDate: '2026-08-17', endDate: '2026-09-16' };
const TO_MEHR_25 = { startDate: '2026-09-17', endDate: '2026-10-17' };
const RATES = {
  employeeInsurancePercent: '7', employerInsurancePercent: '23', insuranceWageCap: '1163788500', deductInsuranceFromTax: true,
  taxBrackets: [{ from: '0', to: '400000000', rate: '0' }, { from: '400000000', to: '800000000', rate: '10' }, { from: '800000000', to: null, rate: '15' }],
};

async function amountsOf(res: Res): Promise<string> {
  const [row] = await q('SELECT employee_insurance::text AS ee, employer_insurance::text AS er, income_tax::text AS tax FROM piecework_payrolls WHERE id = $1', [Number(field(res, 'id'))]);
  return row ? [row.ee, row.er, row.tax].map(v => fin(String(v)).toString()).join(' / ') : brief(res);
}

const saveRates = async (admin: { put: (url: string, body: object) => Promise<Res> }) => {
  const saved = await admin.put('/api/piecework/statutory-rates/1405', RATES);
  if (saved.status !== 200) throw new Error(`the rates answered ${brief(saved)}`);
};

/** What the insurance and tax cases do in their sandbox; `withRates` false leaves the year without rates */
async function payslipTools(problems: string[], withRates = true) {
  const admin = await sandboxAdminClient();
  if (withRates) await saveRates(admin);
  const task = await newTask();
  const cover = (id: number, covered: number) => q('UPDATE personnel SET is_insurance_covered = $2, is_tax_covered = $2 WHERE id = $1', [id, covered]);
  return {
    admin, task, cover,
    worker: async (name: string, covered = 1) => {
      const id = await newWorker(name);
      await cover(id, covered);
      return id;
    },
    issue: async (id: number, amount: number, extra: object = {}, period = MEHR) => {
      await addLog(id, task, period.startDate, amount * M);
      return admin.post('/api/piecework/payrolls/generate', { personnelId: id, ...period, ...extra });
    },
    edit: async (res: Res, body: object) => {
      const id = Number(field(res, 'id'));
      const edited = await admin.put(`/api/piecework/payrolls/${id}`, { version: await payrollVersion(id), ...body });
      if (edited.status !== 200) problems.push(`the edit ${JSON.stringify(body)} answered ${brief(edited)}`);
      return edited;
    },
    expectAmounts: async (label: string, res: Res, expected: string) => {
      const got = await amountsOf(res);
      if (got !== expected) problems.push(`${label} holds ${got}, expected ${expected}`);
    },
  };
}

export async function runStatutoryMonthTotalTests(shouldRun: ShouldRun): Promise<TestCaseResult[]> {
  const results: TestCaseResult[] = [];
  const healthOf = async (testId: string) => (await FinancialHealthService.runHealthCheck()).tests.find(t => t.id === testId);

  const totalId = 'reg_payroll_statutory_month_total_v12';
  if (shouldRun(totalId, 'v12', 'payroll', 'statutory', 'health')) {
    await runCase(results, totalId, 'v12: insurance and tax of a payslip are what the total of its month still lacks after the other payslips of the month (issue, preview and draft edit); a void leaves the other payslip as it is and the health check lists the month until the payslip is recalculated', async () => inFiscalSandbox(async () => {
      const problems: string[] = [];
      const { admin, task, cover, worker, issue, edit, expectAmounts } = await payslipTools(problems);
      const retitle = (res: Res) => edit(res, { title: 'v12 title' });
      const preview = async (id: number, amount: number, payrollId?: number) => admin.get(`/api/piecework/statutory-preview?personnelId=${id}&startDate=${MEHR.startDate}&endDate=${MEHR.endDate}&gross=${amount * M}${payrollId ? `&payrollId=${payrollId}` : ''}`);

      // 600M + 300M of one month pay the tax of 900M: 45,550,000
      const a = await worker('v12 two payslips');
      const first = await issue(a, 600);
      await expectAmounts('the first payslip of 600M', first, '42000000 / 138000000 / 15800000');
      const shown = await preview(a, 300);
      const suggestion = field(shown, 'suggestion') as { incomeTax?: string; counted?: { payslips?: string[]; gross?: string; incomeTax?: string } } | undefined;
      if (suggestion?.incomeTax !== '29750000' || suggestion.counted?.payslips?.join() !== String(field(first, 'payrollNumber')) || suggestion.counted.gross !== String(600 * M) || suggestion.counted.incomeTax !== '15800000') {
        problems.push(`the preview of the second payslip answered ${brief(shown)}, expected a tax of 29,750,000 counted with the first payslip`);
      }
      const second = await issue(a, 300);
      await expectAmounts('the second payslip of 300M', second, '21000000 / 69000000 / 29750000');
      if (!String(field(second, 'notes') ?? '').includes(String(field(first, 'payrollNumber')))) problems.push(`the notes of the second payslip are ${JSON.stringify(field(second, 'notes'))}, expected the first payslip by its number`);
      if (field(second, 'statutoryWarning')) problems.push(`the second payslip warned: ${String(field(second, 'statutoryWarning'))}`);
      if (!fin(await personNet('3206', a)).equals(-45_550_000)) problems.push(`the payable tax is ${await personNet('3206', a)}, expected −45,550,000`);
      await expectAmounts('a payslip of 300M in another month', await issue(a, 300, {}, ABAN), '21000000 / 69000000 / 0');

      // 1,100M + 500M reach the monthly wage cap once
      const b = await worker('v12 wage cap');
      await issue(b, 1_100);
      const capped = await issue(b, 500);
      if (!(await amountsOf(capped)).startsWith('4465195 / 14671355 / ')) problems.push(`the payslip over the wage cap holds ${await amountsOf(capped)}, expected 4,465,195 and 14,671,355`);

      // a draft edit recalculates with the other payslip counted and itself left out
      const firstId = Number(field(first, 'id'));
      const secondId = Number(field(second, 'id'));
      const editShown = field(await preview(a, 700, firstId), 'suggestion') as { incomeTax?: string } | undefined;
      const edited = await admin.put(`/api/piecework/payrolls/${firstId}`, { version: await payrollVersion(firstId), bonuses: 100 * M });
      if (edited.status !== 200) problems.push(`the draft edit answered ${brief(edited)}`);
      await expectAmounts('the first payslip with a bonus of 100M', first, '49000000 / 161000000 / 29750000');
      if (editShown?.incomeTax !== '29750000') problems.push(`the preview of the edit shows a tax of ${editShown?.incomeTax}, expected 29,750,000`);

      // payslips of consecutive pay periods end in different months, so each is calculated alone
      const chain = await worker('v12 pay periods');
      const alone = async (gross: number, period: typeof MEHR) => {
        const other = await worker('v12 alone');
        return amountsOf(await issue(other, gross, {}, period));
      };
      const chainFirst = await issue(chain, 1_500, {}, TO_SHAHRIVAR_25);
      const chainAmounts = await amountsOf(chainFirst);
      const chained = await issue(chain, 600, {}, TO_MEHR_25);
      await expectAmounts('the payslip of the next pay period', chained, await alone(600, TO_MEHR_25));
      await retitle(chainFirst);
      await expectAmounts('the payslip of the earlier pay period after an edit of its title', chainFirst, chainAmounts);

      // the other payslips took more than the month: told, never negative
      const c = await worker('v12 more than the month');
      const half = await issue(c, 450, {}, { ...MEHR, endDate: '2026-10-07' });
      const none = await issue(c, 10, {}, { ...MEHR, startDate: '2026-10-08' });
      await expectAmounts('the payslip after half a month with more tax', none, '700000 / 2300000 / 0');
      if (![String(field(half, 'payrollNumber')), '۱۹٬۹۹۵٬۰۰۰'].every(text => String(field(none, 'statutoryWarning') ?? '').includes(text))) problems.push(`the payslip after half a month with more tax warned ${JSON.stringify(field(none, 'statutoryWarning'))}`);

      // an amount changed with a reason stands: no other payslip makes up for it, however often it is saved, voided or issued again
      const d = await worker('v12 letter');
      const kept = await issue(d, 300);
      const letter = await issue(d, 300, { incomeTax: '0', statutoryOverrideReason: 'v12 letter' });
      await expectAmounts('the payslip changed with a reason', letter, '21000000 / 69000000 / 0');
      if (String(field(letter, 'notes') ?? '').includes('PAY-')) problems.push(`a payslip with typed amounts says they were calculated: ${JSON.stringify(field(letter, 'notes'))}`);
      const third = await issue(d, 200);
      await expectAmounts('the payslip after the changed one', third, '14000000 / 46000000 / 18600000');
      const keptId = Number(field(kept, 'id'));
      await admin.put(`/api/piecework/payrolls/${keptId}`, { version: await payrollVersion(keptId), bonuses: 200 * M });
      for (const round of ['the bonus', 'one more save', 'another save']) {
        await expectAmounts(`the first payslip after ${round}`, kept, '35000000 / 115000000 / 25100000');
        await retitle(kept);
      }
      const reissued = await admin.del(`/api/piecework/payrolls/${Number(field(third, 'id'))}`);
      if (reissued.status !== 200) problems.push(`the void of the third payslip answered ${brief(reissued)}`);
      const again = await admin.post('/api/piecework/payrolls/generate', { personnelId: d, ...MEHR });
      await expectAmounts('the third payslip issued again', again, '14000000 / 46000000 / 18600000');

      // covered only after the first payslip: the next one takes what is missing and says how much of it that is
      const late = await worker('v12 covered later', 0);
      const before = await issue(late, 600);
      await cover(late, 1);
      const after = await issue(late, 300);
      await expectAmounts('the payslip after the coverage', after, '63000000 / 207000000 / 45550000');
      if (![String(field(before, 'payrollNumber')), '۴۲٬۰۰۰٬۰۰۰', '۱۵٬۸۰۰٬۰۰۰'].every(text => String(field(after, 'statutoryWarning') ?? '').includes(text))) problems.push(`the payslip after the coverage warned ${JSON.stringify(field(after, 'statutoryWarning'))}`);

      // the total of the month can ask more than a small payslip holds (here two payslips issued before this rule): said by name
      const e = await worker('v12 small payslip');
      const old = [await issue(e, 600), await issue(e, 600)];
      const oldId = Number(field(old[1], 'id'));
      await admin.put(`/api/piecework/payrolls/${oldId}`, { version: await payrollVersion(oldId), incomeTax: '15800000', statutoryOverrideReason: 'v12 alone' });
      await q("UPDATE piecework_payrolls SET statutory_override_reason = '' WHERE id = $1", [oldId]);
      const small = await issue(e, 50);
      if (small.status !== 400 || field(small, 'code') !== 'PAYROLL_NET_NEGATIVE' || !String(field(small, 'error') ?? field(small, 'message') ?? '').includes(String(field(old[0], 'payrollNumber')))) problems.push(`the small payslip answered ${brief(small)}, expected PAYROLL_NET_NEGATIVE with the counted payslips`);

      // two issues at once for one personnel end at the total of the month
      const f = await worker('v12 at once');
      await addLog(f, task, MEHR.startDate, 600 * M);
      await addLog(f, task, '2026-10-08', 300 * M);
      const atOnce = await Promise.all([{ ...MEHR, endDate: '2026-10-07' }, { ...MEHR, startDate: '2026-10-08' }].map(period => admin.post('/api/piecework/payrolls/generate', { personnelId: f, ...period })));
      const taxOfBoth = await q('SELECT SUM(income_tax)::text AS tax, SUM(employee_insurance)::text AS ee FROM piecework_payrolls WHERE personnel_id = $1', [f]);
      if (atOnce.some(res => res.status !== 201) || !fin(String(taxOfBoth[0]?.ee)).equals(63 * M) || !fin(String(taxOfBoth[0]?.tax)).equals(45_550_000)) problems.push(`two issues at once hold ${JSON.stringify(taxOfBoth[0])} (${atOnce.map(brief).join(' | ')})`);

      // a personnel without coverage has nothing to count
      const free = await worker('v12 not covered', 0);
      await issue(free, 600);
      const freeSecond = await issue(free, 300);
      await expectAmounts('a payslip without coverage', freeSecond, '0 / 0 / 0');
      if (String(field(freeSecond, 'notes') ?? '').includes('PAY-')) problems.push('a payslip without coverage names another payslip');

      // a void changes no other payslip; the month is listed until the payslip is recalculated
      const gaps = await healthOf('payroll_statutory_month_total');
      if (gaps?.items?.map(i => Number(i.id)).join() !== [c, e].join()) problems.push(`the health check lists ${JSON.stringify(gaps?.items ?? null).slice(0, 400)}, expected only the half month with more tax and the two older payslips`);
      await q('UPDATE personnel SET is_insurance_covered = 0, is_tax_covered = 0 WHERE id = ANY($1)', [[c, e]]);
      const clean = await healthOf('payroll_statutory_month_total');
      if (clean?.status !== 'healthy') problems.push(`the health check lists ${JSON.stringify(clean?.items ?? null).slice(0, 300)} before the void`);
      const voided = await admin.del(`/api/piecework/payrolls/${firstId}`);
      if (voided.status !== 200) problems.push(`the void answered ${brief(voided)}`);
      await expectAmounts('the second payslip after the void', second, '21000000 / 69000000 / 29750000');
      const listed = await healthOf('payroll_statutory_month_total');
      if (listed?.status !== 'warning' || listed.items?.map(i => Number(i.id)).join() !== String(a) || !listed.items[0].subtitle?.includes('۲۹٬۷۵۰٬۰۰۰')) problems.push(`the health check after the void is ${JSON.stringify(listed ?? null).slice(0, 400)}, expected the month of Mehr with 29,750,000 more`);
      const recalculated = await admin.put(`/api/piecework/payrolls/${secondId}`, { version: await payrollVersion(secondId), title: 'v12 recalculated' });
      if (recalculated.status !== 200) problems.push(`the recalculation answered ${brief(recalculated)}`);
      await expectAmounts('the second payslip after its edit', second, '21000000 / 69000000 / 0');
      if ((await healthOf('payroll_statutory_month_total'))?.status !== 'healthy') problems.push('the health check still lists the month after the recalculation');
      const violations = await checkPayrollInvariants(0);
      if (violations.length > 0) problems.push(`I10 reports ${JSON.stringify(violations).slice(0, 300)}`);

      assertNoProblems(problems);
      return '600M + 300M hold 15,800,000 + 29,750,000 tax; 1,100M + 500M reach the cap once; pay periods stand alone; a changed amount stands; edit, warning, refusal, void and health check agree; I10 clean.';
    }));
  }

  const typedId = 'reg_payroll_statutory_typed_part_v12';
  if (shouldRun(typedId, 'v12', 'payroll', 'statutory')) {
    await runCase(results, typedId, 'v12: only the part somebody changed with a reason stays in a draft edit; an amount typed while nothing was calculated counts for the month as it is, and the texts of a typed payslip say only what it does', async () => inFiscalSandbox(async () => {
      const problems: string[] = [];
      const { admin, task, cover, worker, issue, edit, expectAmounts } = await payslipTools(problems, false);
      const typed = { employeeInsurance: 42 * M, employerInsurance: 138 * M, incomeTax: 15_800_000, statutoryOverrideReason: 'v12 typed' };

      // typed before the rates of the year, and before the coverage: the next payslip takes its own part alone
      const early = await worker('v12 before the rates');
      const uncovered = await worker('v12 before the coverage', 0);
      await expectAmounts('the payslip typed before the rates', await issue(early, 600, typed), '42000000 / 138000000 / 15800000');
      await saveRates(admin);
      await issue(uncovered, 600, typed);
      await cover(uncovered, 1);
      for (const [label, id] of [['rates', early], ['coverage', uncovered]] as const) {
        const next = await issue(id, 300);
        await expectAmounts(`the payslip after the ${label}`, next, '21000000 / 69000000 / 29750000');
        if (field(next, 'statutoryWarning')) problems.push(`the payslip after the ${label} warned: ${String(field(next, 'statutoryWarning'))}`);
      }

      // the tax was changed, the insurance was not: after the other payslip was voided an edit calculates the insurance again
      const cap = await worker('v12 wage cap');
      const big = await issue(cap, 1_100);
      const letter = await issue(cap, 500, { incomeTax: '0', statutoryOverrideReason: 'v12 letter' });
      await expectAmounts('the payslip with a changed tax', letter, '4465195 / 14671355 / 0');
      await admin.del(`/api/piecework/payrolls/${Number(field(big, 'id'))}`);
      const edited = await edit(letter, { title: 'v12 title' });
      await expectAmounts('the payslip with a changed tax after its edit', letter, '35000000 / 115000000 / 0');
      if (field(edited, 'statutoryOverrideReason') !== 'v12 letter') problems.push(`the reason after the edit is ${JSON.stringify(field(edited, 'statutoryOverrideReason'))}`);
      await expectAmounts('the voided payslip issued again', await admin.post('/api/piecework/payrolls/generate', { personnelId: cap, ...MEHR }), '46465195 / 152671355 / 141280221');
      const listed = await admin.get(`/api/piecework/payrolls?personnelId=${cap}`);
      const row = ((field(listed, 'data') ?? listed.body) as Array<Record<string, unknown>>).find(p => p.id === field(letter, 'id'));
      if ((row?.statutoryCalculated as { employeeInsurance?: string } | undefined)?.employeeInsurance !== '35000000') problems.push(`the payslip list gives the calculated amounts ${JSON.stringify(row?.statutoryCalculated)}`);
      const back = await edit(letter, { incomeTax: null });
      await expectAmounts('the payslip with its tax calculated again', letter, '35000000 / 115000000 / 6500000');
      if (field(back, 'statutoryOverrideReason') !== '') problems.push(`the reason of a payslip without a changed amount is ${JSON.stringify(field(back, 'statutoryOverrideReason'))}`);

      // typed amounts do not take what an earlier payslip lacks, and nothing says that they do
      const late = await worker('v12 covered later', 0);
      await issue(late, 600);
      await cover(late, 1);
      const own = await issue(late, 300, { employeeInsurance: 21 * M, employerInsurance: 69 * M, statutoryOverrideReason: 'v12 own part' });
      await expectAmounts('the payslip with typed insurance', own, '21000000 / 69000000 / 45550000');
      const warning = String(field(own, 'statutoryWarning') ?? '');
      if (!warning.includes('۱۵٬۸۰۰٬۰۰۰') || warning.includes('بیمه سهم')) problems.push(`the payslip with typed insurance warned ${JSON.stringify(warning)}, expected the tax alone`);
      const refusal = async (typedParts: object) => {
        const res = await admin.post('/api/piecework/payrolls/generate', { personnelId: late, ...MEHR, statutoryOverrideReason: 'v12 own part', deductions: 90 * M, deductionsDescription: 'v12', ...typedParts });
        return `${String(field(res, 'code'))} ${String(field(res, 'error') ?? field(res, 'message') ?? '')}`;
      };
      await addLog(late, task, MEHR.startDate, 10 * M);
      const oneTyped = await refusal({ incomeTax: '1' });
      if (!oneTyped.startsWith('PAYROLL_NET_NEGATIVE') || !oneTyped.includes(String(field(own, 'payrollNumber'))) || !oneTyped.includes('بیمه سهم کارگر ۷۰۰٬۰۰۰') || oneTyped.includes('مالیات حقوق')) problems.push(`the refusal with a typed tax is ${JSON.stringify(oneTyped)}, expected the calculated insurance alone`);
      const bothTyped = await refusal({ incomeTax: '1', employeeInsurance: '1' });
      if (!bothTyped.startsWith('PAYROLL_NET_NEGATIVE') || bothTyped.includes('PAY-')) problems.push(`the refusal of typed amounts is ${JSON.stringify(bothTyped)}, expected no counted payslip in it`);
      // the refusal names amounts of the person, so it is the kind whose text the error log leaves out (issue and draft edit)
      const ownId = Number(field(own, 'id'));
      for (const [label, status, part, call] of [
        ['issue', 400, 'بیمه سهم کارگر', () => PieceworkPayrollService.generatePayroll({ personnelId: late, ...MEHR, deductions: 90 * M, deductionsDescription: 'v12', username: 'v12' })],
        ['draft edit', 422, 'مالیات حقوق', async () => editDraftPayroll(ownId, { version: await payrollVersion(ownId), deductions: 300 * M, deductionsDescription: 'v12', username: 'v12' })],
      ] as const) {
        const error = await call().then(() => null, (thrown: unknown) => thrown);
        if (!(error instanceof PrivateRefusalError) || error.statusCode !== status || error.code !== 'PAYROLL_NET_NEGATIVE' || !error.message.includes(part)) problems.push(`the ${label} refusal with calculated amounts is ${String(error)}, expected a private one naming «${part}»`);
      }

      // changed before the calculated amounts were kept: it counts with what it holds and is not named as left alone
      const older = await worker('v12 older change');
      const old = await issue(older, 900, { incomeTax: '0', statutoryOverrideReason: 'v12 older' });
      await q('UPDATE piecework_payrolls SET statutory_calculated = NULL WHERE id = $1', [Number(field(old, 'id'))]);
      const shownRes = await admin.get(`/api/piecework/statutory-preview?personnelId=${older}&startDate=${MEHR.startDate}&endDate=${MEHR.endDate}&gross=${100 * M}`);
      const shown = field(shownRes, 'suggestion') as { incomeTax?: string; shortfall?: { incomeTax?: string }; counted?: { decided?: string[] } } | undefined;
      const previewWarning = String(field(shownRes, 'warning') ?? '');
      if (!previewWarning.includes('مبلغ محاسبه‌شده این فیش آن را هم دارد')) problems.push(`the preview after the older change warned ${JSON.stringify(previewWarning)}, expected it to speak of the calculated amount`);
      if (shown?.incomeTax !== '59500000' || shown.shortfall?.incomeTax !== '45550000' || shown.counted?.decided?.length !== 0) problems.push(`the preview after the older change is ${JSON.stringify(shown)}`);
      await edit(old, { title: 'v12 title' });
      await expectAmounts('the older change after an edit of its title', old, '63000000 / 207000000 / 0');

      assertNoProblems(problems);
      return 'Amounts typed before the rates or the coverage are taken once; an edit keeps the changed tax and calculates the insurance again; null calculates a changed part again; warning, refusal and preview say only what the payslip does.';
    }));
  }

  const sharedId = 'reg_payroll_shared_days_health_v12';
  if (shouldRun(sharedId, 'v12', 'payroll', 'health')) {
    await runCase(results, sharedId, 'v12: the health check lists the personnel whose live payslips share days and together pay more fixed salary than the days of the month earn, and changes nothing', async () => inFiscalSandbox(async () => {
      const problems: string[] = [];
      const admin = await sandboxAdminClient();
      const issue = (personnelId: number, startDate: string, endDate: string) => admin.post('/api/piecework/payrolls/generate', { personnelId, startDate, endDate });
      const pair = async (name: string): Promise<{ id: number; second: Res }> => {
        const id = await newWorker(name);
        await q("UPDATE personnel SET salary_type = 'mixed', monthly_salary = $2 WHERE id = $1", [id, 300 * M]);
        await issue(id, '2026-09-23', '2026-10-07');
        return { id, second: await issue(id, '2026-09-28', '2026-10-22') };
      };
      const fair = await pair('v12 shared days once');
      const twice = await pair('v12 shared days twice');
      if (fair.second.status !== 201 || !fin(String(field(fair.second, 'totalFixedAmount'))).equals(150 * M)) throw new Error(`the second payslip answered ${brief(fair.second)}, expected the 15 days left`);
      const healthy = await healthOf('payroll_shared_days');
      if (healthy?.status !== 'healthy') problems.push(`payslips that count a shared day once are listed: ${JSON.stringify(healthy?.items ?? null).slice(0, 300)}`);

      // as an older version issued it: 25 of 30 days although 10 of them were paid before
      await q(`UPDATE piecework_payrolls SET total_fixed_amount = $2, fixed_salary_months = $3 WHERE id = $1`,
        [Number(field(twice.second, 'id')), 250 * M, JSON.stringify([{ month: '1405/07', days: 25, monthDays: 30, amount: String(250 * M) }])]);
      const before = JSON.stringify(await q('SELECT * FROM piecework_payrolls ORDER BY id'));
      const listed = await healthOf('payroll_shared_days');
      if (listed?.status !== 'warning' || listed.items?.map(i => Number(i.id)).join() !== String(twice.id) || !listed.items[0].subtitle?.includes('۱۰۰٬۰۰۰٬۰۰۰')) problems.push(`the health check is ${JSON.stringify(listed ?? null).slice(0, 400)}, expected the one personnel with 100M more`);
      if (JSON.stringify(await q('SELECT * FROM piecework_payrolls ORDER BY id')) !== before) problems.push('the health check changed a payslip');

      assertNoProblems(problems);
      return 'Two payslips that count a shared day once are clean; one issued with the shared days paid twice is listed with 100,000,000 more; nothing is changed.';
    }));
  }

  return results;
}
