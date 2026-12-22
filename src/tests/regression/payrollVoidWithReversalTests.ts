import { fin } from '../../lib/financialDecimal.js';
import { VoucherService } from '../../services/accounting/voucher.service.js';
import { payrollVersion } from '../fixtures/payrollVersion.js';
import { addLog, fundedBank, newTask, newWorker, personNet } from '../invariants/payrollScenarios.js';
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
      const bankId = await fundedBank();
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

        // with a payment the refusal speaks of the payment, not of a void that is refused too
        const paid = await admin.post(`/api/piecework/payrolls/${id}/register-payment`, { bankAccountId: bankId, method: 'bank_transfer', amount: 100_000 });
        const withPayment = await admin.put(`/api/piecework/payrolls/${id}/status`, { version: await payrollVersion(id), status: 'draft' });
        if (paid.status !== 200 || withPayment.status !== 409 || codeOf(withPayment) === 'PAYROLL_VOUCHER_NOT_DRAFT') problems.push(`after a payment (${brief(paid)}) back to draft answered ${brief(withPayment)}, expected the 409 of a payslip with a payment`);
        await admin.post(`/api/piecework/payrolls/${id}/payments/${(paid.body as { transactionId?: number })?.transactionId}/void`, { reason: 'v12 test' });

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
    await runCase(results, reversedId, 'v12: a payslip whose voucher was already reversed from the voucher page is voided without a second reversal; while a correction voucher (or the correction of a correction) stands in its place the void is refused (409 PAYROLL_VOUCHER_CORRECTED) until it is deleted or reversed there; a voucher brought back by a reversed reversal leaves the books with the void', async () => inFiscalSandbox(async () => {
      const problems: string[] = [];
      const admin = await sandboxAdminClient();
      const task = await newTask();

      /** An approved payslip with the voucher reversed and, when asked, an approved correction in its place, as the voucher page wrote them before v9.0.294 */
      const setup = async (name: string, corrected: boolean) => {
        const worker = await newWorker(`v12 ${name}`);
        await addLog(worker, task, '2026-04-08', 600_000);
        const id = Number(((await admin.post('/api/piecework/payrolls/generate', { personnelId: worker, ...PERIOD })).body as { id?: number })?.id);
        await admin.put(`/api/piecework/payrolls/${id}/status`, { version: await payrollVersion(id), status: 'approved' });
        await q("UPDATE journal_vouchers SET status = 'approved' WHERE source_payroll_id = $1", [id]);
        const [voucher] = await q('SELECT id, voucher_number AS "number" FROM journal_vouchers WHERE source_payroll_id = $1', [id]);
        const reversal = await VoucherService.reverseVoucher({ voucherId: Number(voucher.id), reason: 'v12 test', username: 'inv' });
        let correctionId = 0;
        if (corrected) {
          const correction = await VoucherService.createJournalVoucher({
            date: '2026-04-30', voucherType: 'general', status: 'approved', description: 'v12 correction', currency: 'IRR', username: 'inv',
            referenceModule: 'payroll', referenceId: Number(voucher.id), referenceNumber: `CORR-V${voucher.number}`, items: await itemsOf(Number(voucher.id)),
          });
          correctionId = Number(correction?.id);
        }
        return { name, worker, id, voucherId: Number(voucher.id), reversalId: Number(reversal.id), correctionId };
      };
      const itemsOf = async (voucherId: number) => (await q('SELECT account_id AS "accountId", detailed_type AS "detailedType", detailed_id AS "detailedId", debit::text AS debit, credit::text AS credit FROM journal_voucher_items WHERE voucher_id = $1 AND is_deleted = 0 ORDER BY row_order', [voucherId]))
        .map(i => ({ accountId: Number(i.accountId), detailedType: String(i.detailedType ?? 'none'), detailedId: i.detailedId == null ? null : Number(i.detailedId), debit: String(i.debit), credit: String(i.credit), description: 'v12' }));
      const reversalsOf = async (voucherId: number) => Number((await q("SELECT count(*)::int AS n FROM journal_vouchers r JOIN journal_vouchers v ON v.id = r.reference_id AND r.reference_number = 'REV-V' || v.voucher_number WHERE v.id = $1 AND r.is_deleted = 0", [voucherId]))[0]?.n);
      const refusedNaming = async (label: string, slip: { id: number }, voucherId: number) => {
        const res = await admin.del(`/api/piecework/payrolls/${slip.id}`);
        const named = Number((res.body as { details?: { voucherId?: unknown } } | undefined)?.details?.voucherId);
        if (res.status !== 409 || codeOf(res) !== 'PAYROLL_VOUCHER_CORRECTED' || named !== voucherId) problems.push(`${label}: the void answered ${brief(res)}, expected 409 PAYROLL_VOUCHER_CORRECTED naming voucher ${voucherId}`);
      };
      const voidedClean = async (label: string, slip: { id: number; worker: number; voucherId: number }, reversals = 1) => {
        const res = await admin.del(`/api/piecework/payrolls/${slip.id}`);
        if (res.status !== 200) problems.push(`${label}: the void answered ${brief(res)}, expected 200`);
        const count = await reversalsOf(slip.voucherId);
        if (count !== reversals) problems.push(`${label}: the payslip voucher has ${count} reversals, expected ${reversals}`);
        const owed = await personNet('3201', slip.worker);
        if (!fin(owed).isZero()) problems.push(`${label}: after the void the wages payable of the worker are ${owed}, expected 0`);
      };

      // reversed only: no way back to draft, and the void leaves the books as they are
      const reversed = await setup('reversed', false);
      const back = await admin.put(`/api/piecework/payrolls/${reversed.id}/status`, { version: await payrollVersion(reversed.id), status: 'draft' });
      if (back.status !== 409 || codeOf(back) !== 'PAYROLL_VOUCHER_NOT_DRAFT') problems.push(`back to draft with a reversed voucher answered ${brief(back)}, expected 409 PAYROLL_VOUCHER_NOT_DRAFT`);
      await voidedClean('reversed', reversed);

      // an approved correction, corrected again on the voucher page: each one that stands in the place of the voucher is named
      const corrected = await setup('corrected', true);
      await refusedNaming('an approved correction', corrected, corrected.correctionId);
      const again = await admin.post(`/api/accounting/vouchers/${corrected.correctionId}/correct`, { date: '2026-04-30', reason: 'v12 second correction', newDescription: 'v12', newItems: await itemsOf(corrected.correctionId) });
      const [second] = await q("SELECT c.id, c.status FROM journal_vouchers c JOIN journal_vouchers v ON v.id = c.reference_id AND c.reference_number = 'CORR-V' || v.voucher_number WHERE v.id = $1 AND c.is_deleted = 0", [corrected.correctionId]);
      if (!second || second.status !== 'draft') throw new Error(`setup: the second correction answered ${brief(again)} and is ${second?.status}`);
      await refusedNaming('a draft correction of a correction', corrected, Number(second.id));
      const deleted = await admin.del(`/api/accounting/vouchers/${second.id}`);
      if (deleted.status !== 200) problems.push(`deleting the draft correction on the voucher page answered ${brief(deleted)}, expected 200`);
      await voidedClean('corrected twice, the draft deleted', corrected);

      // an approved correction reversed on the voucher page
      const undone = await setup('correction reversed', true);
      const reverse = await admin.post(`/api/accounting/vouchers/${undone.correctionId}/reverse`, { reason: 'v12 undo the correction' });
      if (reverse.status !== 201) problems.push(`reversing the correction on the voucher page answered ${brief(reverse)}, expected 201`);
      await voidedClean('correction reversed', undone);

      // the reversal itself was reversed: the voucher counts again, and the void takes it out
      const restored = await setup('restored', false);
      await VoucherService.reverseVoucher({ voucherId: restored.reversalId, reason: 'v12 test', username: 'inv', allowReversalOfReversal: true });
      if (fin(await personNet('3201', restored.worker)).isZero()) throw new Error('setup: the restored voucher does not count');
      await voidedClean('restored', restored);

      assertNoProblems(problems);
      return 'A reversed voucher kept its one reversal and did not go back to draft; an approved correction and the draft correction of a correction were named with 409, and once deleted or reversed on the voucher page the void answered 200; a restored voucher left the books; wages payable 0 each time.';
    }));
  }

  return results;
}
