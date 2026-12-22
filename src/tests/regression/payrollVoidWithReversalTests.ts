import { fin } from '../../lib/financialDecimal.js';
import { VoucherService } from '../../services/accounting/voucher.service.js';
import { payrollVersion } from '../fixtures/payrollVersion.js';
import { addLog, newTask, newWorker, personNet } from '../invariants/payrollScenarios.js';
import { checkPayrollInvariants } from '../invariants/payrollInvariants.js';
import { TestCaseResult } from '../types.js';
import { type ShouldRun, assertNoProblems, inFiscalSandbox, runCase, sandboxAdminClient } from './fiscalClosingTests.js';
import { q } from './projectStageIntegrityTests.js';

/**
 * Full review fixes, package 2 piece 2: voiding a payslip follows the void rule every other source has
 * (docs/rules/accounting.md, «Draft Vouchers at Closing and Void»): an approved or permanent voucher gets a reversal. And a
 * payslip leaves «approved» for «draft» only while its voucher is still a draft.
 */

type Res = { status: number; body?: unknown };
const brief = (res: Res) => `${res.status} ${JSON.stringify(res.body ?? null).slice(0, 220)}`;
const codeOf = (res: Res) => String((res.body as { code?: unknown } | undefined)?.code ?? '');
const PERIOD = { startDate: '2026-04-01', endDate: '2026-04-30' };

export async function runPayrollVoidWithReversalTests(shouldRun: ShouldRun): Promise<TestCaseResult[]> {
  const results: TestCaseResult[] = [];

  const voidId = 'reg_payroll_permanent_voucher_voided_with_reversal_v12';
  if (shouldRun(voidId, 'v12', 'payroll', 'voucher', 'permanent', 'reversal')) {
    await runCase(results, voidId, 'v12: a payslip whose voucher is approved or permanent does not go back to draft (409 PAYROLL_VOUCHER_NOT_DRAFT) and is voided with a reversal voucher; its work logs are free again and count once in the next payslip', async () => inFiscalSandbox(async () => {
      const problems: string[] = [];
      const admin = await sandboxAdminClient();
      const task = await newTask();
      for (const [index, voucherStatus] of (['approved', 'permanent'] as const).entries()) {
        const amount = 700_000 + index * 100_000;
        const worker = await newWorker(`v12 void ${voucherStatus}`);
        await addLog(worker, task, '2026-04-08', amount);
        const issue = async () => {
          const issued = await admin.post('/api/piecework/payrolls/generate', { personnelId: worker, ...PERIOD });
          const id = Number((issued.body as { id?: number })?.id);
          if (issued.status !== 201 || !id) throw new Error(`issuing for ${voucherStatus} answered ${brief(issued)}`);
          return id;
        };
        const id = await issue();
        await admin.put(`/api/piecework/payrolls/${id}/status`, { version: await payrollVersion(id), status: 'approved' });
        await q('UPDATE journal_vouchers SET status = $2 WHERE source_payroll_id = $1 AND is_deleted = 0', [id, voucherStatus]);

        const back = await admin.put(`/api/piecework/payrolls/${id}/status`, { version: await payrollVersion(id), status: 'draft' });
        if (back.status !== 409 || codeOf(back) !== 'PAYROLL_VOUCHER_NOT_DRAFT') problems.push(`back to draft with a voucher that is ${voucherStatus} answered ${brief(back)}, expected 409 PAYROLL_VOUCHER_NOT_DRAFT`);
        const [kept] = await q('SELECT p.status, (SELECT string_agg(DISTINCT l.status, $2) FROM piecework_logs l WHERE l.payroll_id = p.id) AS logs FROM piecework_payrolls p WHERE p.id = $1', [id, ',']);
        if (kept?.status !== 'approved' || kept?.logs !== 'approved') problems.push(`the refused return to draft (${voucherStatus}) left the payslip ${kept?.status} with logs ${kept?.logs}`);

        const voided = await admin.del(`/api/piecework/payrolls/${id}`);
        if (voided.status !== 200) {
          problems.push(`voiding a payslip with a voucher that is ${voucherStatus} answered ${brief(voided)}, expected 200`);
          continue;
        }
        const [state] = await q('SELECT p.is_deleted AS "deleted", (SELECT count(*)::int FROM piecework_logs l WHERE l.personnel_id = p.personnel_id AND l.payroll_id IS NULL AND l.status = \'pending\') AS "free" FROM piecework_payrolls p WHERE p.id = $1', [id]);
        if (Number(state?.deleted) !== 1 || Number(state?.free) !== 1) problems.push(`the voided payslip (${voucherStatus}) is deleted=${state?.deleted} with ${state?.free} free work logs, expected 1 and 1`);
        const [original] = await q('SELECT id, voucher_number AS "number", status, is_deleted AS "deleted" FROM journal_vouchers WHERE source_payroll_id = $1', [id]);
        const reversals = await q('SELECT status, total_debit::text AS debit FROM journal_vouchers WHERE reference_id = $1 AND reference_number = $2 AND is_deleted = 0', [Number(original?.id), `REV-V${original?.number}`]);
        if (original?.status !== voucherStatus || Number(original?.deleted) !== 0) problems.push(`the payslip voucher is ${original?.status} deleted=${original?.deleted}, expected ${voucherStatus} and kept`);
        if (reversals.length !== 1 || reversals[0].status !== 'approved' || !fin(String(reversals[0].debit)).equals(amount)) problems.push(`the reversals of the payslip voucher are ${JSON.stringify(reversals)}, expected one approved of ${amount}`);
        const owed = await personNet('3201', worker);
        if (!fin(owed).isZero()) problems.push(`after the void the wages payable of the worker are ${owed}, expected 0`);

        await issue();
        const owedAgain = await personNet('3201', worker);
        if (!fin(owedAgain).equals(-amount)) problems.push(`the next payslip left wages payable ${owedAgain}, expected -${amount} (once)`);
      }
      const violations = await checkPayrollInvariants(0);
      if (violations.length > 0) problems.push(`I10 reports ${JSON.stringify(violations).slice(0, 300)}`);
      assertNoProblems(problems);
      return 'For an approved and for a permanent voucher: back to draft 409 with nothing changed; the void answered 200, the voucher stayed and got one approved reversal, wages payable 0, the work log free; the next payslip counted it once.';
    }));
  }

  const reversedId = 'reg_payroll_void_with_voucher_already_reversed_v12';
  if (shouldRun(reversedId, 'v12', 'payroll', 'voucher', 'correction', 'reversal')) {
    await runCase(results, reversedId, 'v12: a payslip whose voucher was already reversed from the voucher page is voided without a second reversal; while a live correction voucher stands in its place the void is refused (409 PAYROLL_VOUCHER_CORRECTED) and goes through once that correction is undone', async () => inFiscalSandbox(async () => {
      const problems: string[] = [];
      const admin = await sandboxAdminClient();
      const task = await newTask();
      for (const corrected of [false, true]) {
        const worker = await newWorker(`v12 reversed ${corrected}`);
        await addLog(worker, task, '2026-04-08', 600_000);
        const id = Number(((await admin.post('/api/piecework/payrolls/generate', { personnelId: worker, ...PERIOD })).body as { id?: number })?.id);
        await admin.put(`/api/piecework/payrolls/${id}/status`, { version: await payrollVersion(id), status: 'approved' });
        await q("UPDATE journal_vouchers SET status = 'approved' WHERE source_payroll_id = $1", [id]);
        const [voucher] = await q('SELECT id, voucher_number AS "number" FROM journal_vouchers WHERE source_payroll_id = $1', [id]);
        // as the voucher page did before v9.0.294: a reversal, and with it perhaps a correction voucher
        await VoucherService.reverseVoucher({ voucherId: Number(voucher.id), reason: 'v12 test', username: 'inv' });
        if (corrected) {
          const items = await q('SELECT account_id AS "accountId", detailed_type AS "detailedType", detailed_id AS "detailedId", debit::text AS debit, credit::text AS credit FROM journal_voucher_items WHERE voucher_id = $1 AND is_deleted = 0 ORDER BY row_order', [Number(voucher.id)]);
          const correction = await VoucherService.createJournalVoucher({
            date: '2026-04-30', voucherType: 'general', status: 'approved', description: 'v12 correction', currency: 'IRR', username: 'inv',
            referenceModule: 'payroll', referenceId: Number(voucher.id), referenceNumber: `CORR-V${voucher.number}`,
            items: items.map(i => ({ accountId: Number(i.accountId), detailedType: String(i.detailedType ?? 'none'), detailedId: i.detailedId == null ? null : Number(i.detailedId), debit: String(i.debit), credit: String(i.credit), description: 'v12' })),
          });
          const refused = await admin.del(`/api/piecework/payrolls/${id}`);
          if (refused.status !== 409 || codeOf(refused) !== 'PAYROLL_VOUCHER_CORRECTED') problems.push(`voiding beside a live correction answered ${brief(refused)}, expected 409 PAYROLL_VOUCHER_CORRECTED`);
          await VoucherService.reverseVoucher({ voucherId: Number(correction?.id), reason: 'v12 test', username: 'inv' });
        }
        const voided = await admin.del(`/api/piecework/payrolls/${id}`);
        if (voided.status !== 200) problems.push(`voiding with a reversed voucher (correction ${corrected}) answered ${brief(voided)}, expected 200`);
        const [counts] = await q('SELECT count(*)::int AS n FROM journal_vouchers WHERE reference_id = $1 AND reference_number = $2 AND is_deleted = 0', [Number(voucher.id), `REV-V${voucher.number}`]);
        if (Number(counts?.n) !== 1) problems.push(`the payslip voucher has ${counts?.n} reversals, expected 1`);
        const owed = await personNet('3201', worker);
        if (!fin(owed).isZero()) problems.push(`after the void the wages payable of the worker are ${owed}, expected 0`);
      }
      assertNoProblems(problems);
      return 'The reversed voucher kept its one reversal and the payslip was voided with wages payable 0; with a live correction voucher 409, then 200 once the correction was reversed.';
    }));
  }

  return results;
}
