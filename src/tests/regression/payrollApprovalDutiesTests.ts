import { payrollVersion } from '../fixtures/payrollVersion.js';
import { addLog, fundedBank, newTask, newWorker } from '../invariants/payrollScenarios.js';
import { TestCaseResult } from '../types.js';
import { type ShouldRun, assertNoProblems, inFiscalSandbox, runCase, sandboxAdminClient, sandboxClientWith } from './fiscalClosingTests.js';
import { q } from './projectStageIntegrityTests.js';

/**
 * Payroll duties plan PR 3 (D-02 / D-14, decisions t1 to t3 «الف»): a payslip is issued as a draft, approved with its own
 * key, and its issuer neither approves nor pays it. Real Express routes on PostgreSQL in an isolated schema; each case is
 * red on v10.0.181, where a payslip was approved at issue and piecework.payroll alone changed its status.
 */

type Res = { status: number; body?: unknown };

const brief = (res: Res) => `${res.status} ${JSON.stringify(res.body ?? null).slice(0, 220)}`;
const codeOf = (res: Res) => String((res.body as { code?: unknown } | undefined)?.code ?? '');
const idOf = (res: Res) => Number((res.body as { id?: unknown } | undefined)?.id);

const VIEW = 'piecework.view';
const ISSUE = 'piecework.payroll';
const APPROVE = 'piecework.payroll_approve';
const PAY = 'piecework.pay';

const payrollState = async (payrollId: number) => {
  const [pay] = await q('SELECT status, paid_amount::text AS paid FROM piecework_payrolls WHERE id = $1', [payrollId]);
  const logs = await q('SELECT DISTINCT status FROM piecework_logs WHERE payroll_id = $1 ORDER BY status', [payrollId]);
  return `${String(pay?.status)} paid=${Number(pay?.paid ?? 0)} logs=${logs.map(l => String(l.status)).join(',')}`;
};

async function workerWithLog(name: string, amount: number): Promise<number> {
  const worker = await newWorker(name);
  await addLog(worker, await newTask(), '2026-04-08', amount);
  return worker;
}

export async function runPayrollApprovalDutiesTests(shouldRun: ShouldRun): Promise<TestCaseResult[]> {
  const results: TestCaseResult[] = [];

  const draftId = 'reg_payroll_issued_as_draft_td_1083';
  if (shouldRun(draftId, 'td1083', 'payroll', 'approve', 'permission', 'duties')) {
    await runCase(results, draftId, 'v10.0.193: a payslip is issued as a draft with its work logs; only piecework.payroll_approve approves it or puts it back to draft, and a draft is not paid (TD-1083)', async () => inFiscalSandbox(async () => {
      const problems: string[] = [];
      const issuer = await sandboxClientWith([VIEW, ISSUE]);
      const approver = await sandboxClientWith([VIEW, APPROVE]);
      const payer = await sandboxClientWith([VIEW, PAY]);
      const worker = await workerWithLog('TD-1083 worker', 700_000);
      const issued = await issuer.post('/api/piecework/payrolls/generate', { personnelId: worker, startDate: '2026-04-01', endDate: '2026-04-30' });
      const payrollId = idOf(issued);
      if (issued.status !== 201 || !payrollId) throw new Error(`setup: payslip ${brief(issued)}`);
      if (await payrollState(payrollId) !== 'draft paid=0 logs=draft') problems.push(`the issued payslip is ${await payrollState(payrollId)}, expected draft with its logs in draft`);
      const [voucher] = await q('SELECT status FROM journal_vouchers WHERE source_payroll_id = $1 AND is_deleted = 0', [payrollId]);
      if (voucher?.status !== 'draft') problems.push(`the draft payslip voucher is ${String(voucher?.status)}, expected a draft voucher`);

      const bankId = await fundedBank();
      const early = await payer.post(`/api/piecework/payrolls/${payrollId}/register-payment`, { bankAccountId: bankId, method: 'bank_transfer' });
      if (early.status !== 409 || codeOf(early) !== 'PAYROLL_NOT_APPROVED') problems.push(`paying the draft answered ${brief(early)}, expected 409 PAYROLL_NOT_APPROVED`);

      const byIssuer = await issuer.put(`/api/piecework/payrolls/${payrollId}/status`, { version: await payrollVersion(payrollId), status: 'approved' });
      if (byIssuer.status !== 403 || codeOf(byIssuer) !== 'PAYROLL_APPROVE_PERMISSION_REQUIRED') problems.push(`approving with piecework.payroll alone answered ${brief(byIssuer)}, expected 403 PAYROLL_APPROVE_PERMISSION_REQUIRED`);
      const notes = await issuer.put(`/api/piecework/payrolls/${payrollId}/status`, { version: await payrollVersion(payrollId), notes: 'TD-1083 note' });
      if (notes.status !== 200) problems.push(`a notes-only edit by the issuer answered ${brief(notes)}, expected 200`);
      const notesByApprover = await approver.put(`/api/piecework/payrolls/${payrollId}/status`, { version: await payrollVersion(payrollId), notes: 'TD-1083 approver note' });
      if (notesByApprover.status !== 403) problems.push(`a notes-only edit with the approve key alone answered ${brief(notesByApprover)}, expected 403`);
      if (await payrollState(payrollId) !== 'draft paid=0 logs=draft') problems.push(`the refused approval changed the payslip to ${await payrollState(payrollId)}`);

      const approved = await approver.put(`/api/piecework/payrolls/${payrollId}/status`, { version: await payrollVersion(payrollId), status: 'approved' });
      if (approved.status !== 200) problems.push(`approving with piecework.payroll_approve answered ${brief(approved)}, expected 200`);
      if (await payrollState(payrollId) !== 'approved paid=0 logs=approved') problems.push(`the approved payslip is ${await payrollState(payrollId)}, expected approved`);
      const back = await approver.put(`/api/piecework/payrolls/${payrollId}/status`, { version: await payrollVersion(payrollId), status: 'draft' });
      if (back.status !== 200 || await payrollState(payrollId) !== 'draft paid=0 logs=draft') problems.push(`back to draft answered ${brief(back)} and left ${await payrollState(payrollId)}, expected draft`);
      const again = await approver.put(`/api/piecework/payrolls/${payrollId}/status`, { version: await payrollVersion(payrollId), status: 'approved' });
      if (again.status !== 200) problems.push(`approving again answered ${brief(again)}, expected 200`);
      const paid = await payer.post(`/api/piecework/payrolls/${payrollId}/register-payment`, { bankAccountId: bankId, method: 'bank_transfer' });
      if (paid.status !== 200 || await payrollState(payrollId) !== 'paid paid=700000 logs=paid') problems.push(`paying the approved payslip answered ${brief(paid)} and left ${await payrollState(payrollId)}, expected paid`);

      assertNoProblems(problems);
      return 'Issued as a draft with draft logs and a draft voucher; paying the draft 409; piecework.payroll alone may not approve (403) but edits notes; the approve key approves, puts back to draft and approves again; then it is paid.';
    }));
  }

  const dutiesId = 'reg_payroll_issuer_cannot_approve_or_pay_td_1084';
  if (shouldRun(dutiesId, 'td1084', 'payroll', 'approve', 'pay', 'duties')) {
    await runCase(results, dutiesId, 'v10.0.193: the issuer of a payslip does not approve it (403 PAYROLL_ISSUER_CANNOT_APPROVE), another user does; v11: once approved by another user the issuer pays it and voids that payment; the system admin is exempt (TD-1084)', async () => inFiscalSandbox(async () => {
      const problems: string[] = [];
      const all = [VIEW, ISSUE, APPROVE, PAY];
      const issuer = await sandboxClientWith(all);
      const colleague = await sandboxClientWith(all);
      const bankId = await fundedBank();
      const worker = await workerWithLog('TD-1084 worker', 800_000);
      const issued = await issuer.post('/api/piecework/payrolls/generate', { personnelId: worker, startDate: '2026-04-01', endDate: '2026-04-30' });
      const payrollId = idOf(issued);
      if (issued.status !== 201 || !payrollId) throw new Error(`setup: payslip ${brief(issued)}`);
      const listed = await issuer.get(`/api/piecework/payrolls/${payrollId}`);
      if (Number((listed.body as { createdById?: unknown } | undefined)?.createdById) !== issuer.userId) problems.push(`the payslip detail does not carry its issuer: ${brief(listed)}`);

      const selfApprove = await issuer.put(`/api/piecework/payrolls/${payrollId}/status`, { version: await payrollVersion(payrollId), status: 'approved' });
      if (selfApprove.status !== 403 || codeOf(selfApprove) !== 'PAYROLL_ISSUER_CANNOT_APPROVE') problems.push(`the issuer approving answered ${brief(selfApprove)}, expected 403 PAYROLL_ISSUER_CANNOT_APPROVE`);
      if (await payrollState(payrollId) !== 'draft paid=0 logs=draft') problems.push(`the refused approval left ${await payrollState(payrollId)}`);
      const approved = await colleague.put(`/api/piecework/payrolls/${payrollId}/status`, { version: await payrollVersion(payrollId), status: 'approved' });
      if (approved.status !== 200) problems.push(`a colleague approving answered ${brief(approved)}, expected 200`);

      // v11 (owner's decision 7 Aban 1405): once a colleague approved it, the issuer pays it and voids that payment
      const selfPay = await issuer.post(`/api/piecework/payrolls/${payrollId}/register-payment`, { bankAccountId: bankId, method: 'bank_transfer', amount: 300_000 });
      const transactionId = Number((selfPay.body as { transactionId?: unknown } | undefined)?.transactionId);
      if (selfPay.status !== 200 || !transactionId) problems.push(`the issuer paying the approved payslip answered ${brief(selfPay)}, expected 200`);
      if (await payrollState(payrollId) !== 'partially_paid paid=300000 logs=approved') problems.push(`the issuer's payment left ${await payrollState(payrollId)}`);
      const selfVoid = await issuer.post(`/api/piecework/payrolls/${payrollId}/payments/${transactionId}/void`, { reason: 'issuer void after approval' });
      if (selfVoid.status !== 200) problems.push(`the issuer voiding that payment answered ${brief(selfVoid)}, expected 200`);
      if (await payrollState(payrollId) !== 'approved paid=0 logs=approved') problems.push(`the issuer's void left ${await payrollState(payrollId)}`);
      const paid = await colleague.post(`/api/piecework/payrolls/${payrollId}/register-payment`, { bankAccountId: bankId, method: 'bank_transfer', amount: 300_000 });
      if (paid.status !== 200) problems.push(`a colleague paying answered ${brief(paid)}, expected 200`);

      // the system admin issues, approves and pays their own payslip
      const admin = await sandboxAdminClient();
      const adminWorker = await workerWithLog('TD-1084 admin worker', 400_000);
      const adminIssued = await admin.post('/api/piecework/payrolls/generate', { personnelId: adminWorker, startDate: '2026-04-01', endDate: '2026-04-30' });
      const adminPayroll = idOf(adminIssued);
      const adminApprove = await admin.put(`/api/piecework/payrolls/${adminPayroll}/status`, { version: await payrollVersion(adminPayroll), status: 'approved' });
      const adminPay = await admin.post(`/api/piecework/payrolls/${adminPayroll}/register-payment`, { bankAccountId: bankId, method: 'bank_transfer' });
      if (adminApprove.status !== 200 || adminPay.status !== 200 || await payrollState(adminPayroll) !== 'paid paid=400000 logs=paid') {
        problems.push(`the system admin's own payslip: approve ${brief(adminApprove)}, pay ${brief(adminPay)}, state ${await payrollState(adminPayroll)}; expected both 200 and paid`);
      }

      assertNoProblems(problems);
      return 'The issuer was refused approval with 403 and nothing changed; a colleague approved; the issuer then paid and voided the payment; the system admin approved and paid their own payslip.';
    }));
  }

  const approverId = 'reg_payroll_issuer_pays_only_what_another_approved_v11';
  if (shouldRun(approverId, 'v11', 'payroll', 'approve', 'pay', 'duties')) {
    await runCase(results, approverId, 'v11: the payslip keeps who approved it; its issuer pays only a payslip another user approved, not one with no approver (approved before v11) or one they approved themselves (as system admin, since demoted); an approval names the net the approver saw and is refused with 409 when the payslip has another; back to draft forgets the approver', async () => inFiscalSandbox(async () => {
      const problems: string[] = [];
      const all = [VIEW, ISSUE, APPROVE, PAY];
      const issuer = await sandboxClientWith(all);
      const colleague = await sandboxClientWith(all);
      const bankId = await fundedBank();
      const issue = async (name: string) => {
        const res = await issuer.post('/api/piecework/payrolls/generate', { personnelId: await workerWithLog(name, 500_000), startDate: '2026-04-01', endDate: '2026-04-30' });
        const id = idOf(res);
        if (res.status !== 201 || !id) throw new Error(`setup: payslip ${brief(res)}`);
        return id;
      };
      const approverOf = async (payrollId: number) => {
        const [row] = await q('SELECT approved_by_id AS "approvedById", net_payable::text AS net FROM piecework_payrolls WHERE id = $1', [payrollId]);
        return { approvedById: row?.approvedById == null ? null : Number(row.approvedById), net: String(row?.net) };
      };
      const pay = (client: typeof issuer, payrollId: number) => client.post(`/api/piecework/payrolls/${payrollId}/register-payment`, { bankAccountId: bankId, method: 'bank_transfer', amount: 100_000 });

      // the approval names the net the approver saw
      const a = await issue('v11 approver A');
      const { net } = await approverOf(a);
      const stale = await colleague.put(`/api/piecework/payrolls/${a}/status`, { version: await payrollVersion(a), status: 'approved', expectedNetPayable: Number(net) + 1_000_000 });
      if (stale.status !== 409 || codeOf(stale) !== 'PAYROLL_CHANGED_SINCE_VIEWED') problems.push(`an approval of another net answered ${brief(stale)}, expected 409 PAYROLL_CHANGED_SINCE_VIEWED`);
      if (!(await payrollState(a)).startsWith('draft')) problems.push(`the refused approval left ${await payrollState(a)}`);
      const approved = await colleague.put(`/api/piecework/payrolls/${a}/status`, { version: await payrollVersion(a), status: 'approved', expectedNetPayable: net });
      if (approved.status !== 200 || (await approverOf(a)).approvedById !== colleague.userId) problems.push(`a colleague approving the net they saw answered ${brief(approved)}, approver ${(await approverOf(a)).approvedById}, expected 200 and ${colleague.userId}`);
      const detail = await issuer.get(`/api/piecework/payrolls/${a}`);
      if (Number((detail.body as { approvedById?: unknown } | undefined)?.approvedById) !== colleague.userId) problems.push(`the payslip detail does not carry its approver: ${brief(detail)}`);
      const issuerPays = await pay(issuer, a);
      if (issuerPays.status !== 200) problems.push(`the issuer paying what a colleague approved answered ${brief(issuerPays)}, expected 200`);

      // approved before v11 (no approver kept), or approved by the issuer themselves: the issuer does not pay it
      for (const [name, approvedBy] of [['no approver', null], ['issuer approved', issuer.userId]] as const) {
        const id = await issue(`v11 approver ${name}`);
        await q(`UPDATE piecework_payrolls SET status = 'approved', approved_by_id = $2 WHERE id = $1`, [id, approvedBy]);
        await q(`UPDATE piecework_logs SET status = 'approved' WHERE payroll_id = $1`, [id]);
        const refused = await pay(issuer, id);
        if (refused.status !== 403 || codeOf(refused) !== 'PAYROLL_ISSUER_CANNOT_PAY') problems.push(`the issuer paying a payslip with ${name} answered ${brief(refused)}, expected 403 PAYROLL_ISSUER_CANNOT_PAY`);
        if (!(await payrollState(id)).startsWith('approved paid=0')) problems.push(`the refused payment of ${name} left ${await payrollState(id)}`);
        const byColleague = await pay(colleague, id);
        if (byColleague.status !== 200) problems.push(`a colleague paying the payslip with ${name} answered ${brief(byColleague)}, expected 200`);
      }

      // back to draft forgets the approver
      const c = await issue('v11 approver C');
      await colleague.put(`/api/piecework/payrolls/${c}/status`, { version: await payrollVersion(c), status: 'approved' });
      const back = await colleague.put(`/api/piecework/payrolls/${c}/status`, { version: await payrollVersion(c), status: 'draft' });
      if (back.status !== 200 || (await approverOf(c)).approvedById !== null) problems.push(`back to draft answered ${brief(back)} and kept approver ${(await approverOf(c)).approvedById}, expected 200 and none`);

      assertNoProblems(problems);
      return 'An approval of another net was refused with 409; the colleague who approved is kept and the issuer paid; with no approver or a self approval the issuer was refused with 403 and a colleague paid; back to draft cleared the approver.';
    }));
  }

  const editorId = 'reg_payroll_amounts_editor_does_not_approve_v12';
  if (shouldRun(editorId, 'v12', 'payroll', 'approve', 'pay', 'duties')) {
    await runCase(results, editorId, 'v12: the last user who changed an amount of a draft payslip does not approve it, and pays it only once another user approved it; an edit of the title alone does not make its user the editor, and the issuer writing the amounts again frees the first editor', async () => inFiscalSandbox(async () => {
      const problems: string[] = [];
      const all = [VIEW, ISSUE, APPROVE, PAY];
      const [issuer, editor, third] = [await sandboxClientWith(all), await sandboxClientWith(all), await sandboxClientWith(all)];
      const bankId = await fundedBank();
      const issue = async (name: string) => {
        const res = await issuer.post('/api/piecework/payrolls/generate', { personnelId: await workerWithLog(name, 500_000), startDate: '2026-04-01', endDate: '2026-04-30' });
        const id = idOf(res);
        if (res.status !== 201 || !id) throw new Error(`setup: payslip ${brief(res)}`);
        return id;
      };
      const edit = async (client: typeof issuer, id: number, body: Record<string, unknown>) =>
        client.put(`/api/piecework/payrolls/${id}`, { version: await payrollVersion(id), ...body });
      const setStatus = async (client: typeof issuer, id: number, status: string) =>
        client.put(`/api/piecework/payrolls/${id}/status`, { version: await payrollVersion(id), status });
      const pay = (client: typeof issuer, id: number) => client.post(`/api/piecework/payrolls/${id}/register-payment`, { bankAccountId: bankId, method: 'bank_transfer', amount: 100_000 });
      const editorOf = async (id: number) => {
        const [row] = await q('SELECT amounts_edited_by_id AS "editedBy" FROM piecework_payrolls WHERE id = $1', [id]);
        return row?.editedBy == null ? null : Number(row.editedBy);
      };

      // the title alone leaves the figures with the issuer: the user who changed it may approve
      const titled = await issue('v12 editor title');
      const title = await edit(editor, titled, { title: 'v12 title' });
      if (title.status !== 200 || await editorOf(titled) !== null) problems.push(`a title edit answered ${brief(title)} and kept editor ${await editorOf(titled)}, expected 200 and none`);
      const titledApproval = await setStatus(editor, titled, 'approved');
      if (titledApproval.status !== 200) problems.push(`approving after a title edit answered ${brief(titledApproval)}, expected 200`);

      // an amount: its user neither approves nor pays until another user approves
      const a = await issue('v12 editor amount');
      const bonus = await edit(editor, a, { bonuses: 50_000 });
      if (bonus.status !== 200 || await editorOf(a) !== editor.userId) problems.push(`a bonus edit answered ${brief(bonus)} and kept editor ${await editorOf(a)}, expected 200 and ${editor.userId}`);
      const selfApprove = await setStatus(editor, a, 'approved');
      if (selfApprove.status !== 403 || codeOf(selfApprove) !== 'PAYROLL_EDITOR_CANNOT_APPROVE') problems.push(`the amounts editor approving answered ${brief(selfApprove)}, expected 403 PAYROLL_EDITOR_CANNOT_APPROVE`);
      // a later title edit, by the editor or by anyone, does not take the figures from the editor
      for (const [who, client] of [['the editor', editor], ['a third user', third]] as const) {
        const retitled = await edit(client, a, { title: `v12 title by ${who}` });
        const retry = await setStatus(editor, a, 'approved');
        if (retitled.status !== 200 || await editorOf(a) !== editor.userId || codeOf(retry) !== 'PAYROLL_EDITOR_CANNOT_APPROVE') problems.push(`after a title edit by ${who} (${retitled.status}) the editor is ${await editorOf(a)} and their approval answered ${brief(retry)}, expected ${editor.userId} and 403 PAYROLL_EDITOR_CANNOT_APPROVE`);
      }
      const byIssuer = await setStatus(issuer, a, 'approved');
      if (byIssuer.status !== 403 || codeOf(byIssuer) !== 'PAYROLL_ISSUER_CANNOT_APPROVE') problems.push(`the issuer approving answered ${brief(byIssuer)}, expected 403 PAYROLL_ISSUER_CANNOT_APPROVE`);
      if (await payrollState(a) !== 'draft paid=0 logs=draft') problems.push(`the refused approvals left ${await payrollState(a)}`);
      const byThird = await setStatus(third, a, 'approved');
      const editorPays = await pay(editor, a);
      if (byThird.status !== 200 || editorPays.status !== 200) problems.push(`a third user approving answered ${brief(byThird)} and the editor then paying ${brief(editorPays)}, expected 200 for both`);

      // approved with no other user on record: the editor does not pay it
      const b = await issue('v12 editor alone');
      await edit(editor, b, { deductions: 50_000, deductionsDescription: 'v12' });
      if (await editorOf(b) !== editor.userId) problems.push(`an edit of the deductions kept editor ${await editorOf(b)}, expected ${editor.userId}`);
      await q(`UPDATE piecework_payrolls SET status = 'approved', approved_by_id = $2 WHERE id = $1`, [b, editor.userId]);
      await q(`UPDATE piecework_logs SET status = 'approved' WHERE payroll_id = $1`, [b]);
      const refusedPay = await pay(editor, b);
      if (refusedPay.status !== 403 || codeOf(refusedPay) !== 'PAYROLL_EDITOR_CANNOT_PAY') problems.push(`the editor paying what they approved answered ${brief(refusedPay)}, expected 403 PAYROLL_EDITOR_CANNOT_PAY`);
      const thirdPays = await pay(third, b);
      const refusedVoid = await editor.post(`/api/piecework/payrolls/${b}/payments/${(thirdPays.body as { transactionId?: number })?.transactionId}/void`, { reason: 'v12 editor' });
      if (thirdPays.status !== 200 || refusedVoid.status !== 403 || codeOf(refusedVoid) !== 'PAYROLL_EDITOR_CANNOT_PAY') problems.push(`a third user paying answered ${brief(thirdPays)} and the editor voiding that payment ${brief(refusedVoid)}, expected 200 and 403 PAYROLL_EDITOR_CANNOT_PAY`);

      // the issuer writes the amount themselves: the figures are theirs again, and the first editor may approve
      const c = await issue('v12 editor handed back');
      await edit(editor, c, { bonuses: 50_000 });
      const rewritten = await edit(issuer, c, { bonuses: 60_000 });
      const handedBack = await setStatus(editor, c, 'approved');
      if (rewritten.status !== 200 || handedBack.status !== 200) problems.push(`the issuer writing the amount again answered ${brief(rewritten)} and the first editor approving ${brief(handedBack)}, expected 200 for both`);

      assertNoProblems(problems);
      return 'A title edit did not move the figures; the amounts editor was refused approval (403) and, with no other approver, payment and its void (403), whatever title edits followed; a third user approved and the editor paid; after the issuer wrote the amount again the first editor approved.';
    }));
  }

  const ownId = 'reg_payroll_own_payslip_approved_and_paid_by_another_v12';
  if (shouldRun(ownId, 'v12', 'payroll', 'approve', 'pay', 'duties', 'own')) {
    await runCase(results, ownId, 'v12: nobody approves, pays or voids the payment of the payslip of the personnel linked to them (403 PAYROLL_OWN_PAYSLIP); another user does, and the system admin is exempt', async () => inFiscalSandbox(async () => {
      const problems: string[] = [];
      const all = [VIEW, ISSUE, APPROVE, PAY];
      const [issuer, owner, third] = [await sandboxClientWith(all), await sandboxClientWith(all), await sandboxClientWith(all)];
      const bankId = await fundedBank();
      const worker = await workerWithLog('v12 own payslip', 500_000);
      await q('UPDATE personnel SET user_id = $2 WHERE id = $1', [worker, owner.userId]);
      const issued = await issuer.post('/api/piecework/payrolls/generate', { personnelId: worker, startDate: '2026-04-01', endDate: '2026-04-30' });
      const id = idOf(issued);
      if (issued.status !== 201 || !id) throw new Error(`setup: payslip ${brief(issued)}`);
      const listed = await owner.get(`/api/piecework/payrolls?personnelId=${worker}`);
      const [row] = (Array.isArray(listed.body) ? listed.body : []) as Array<{ personnelUserId?: unknown; version?: unknown }>;
      if (Number(row?.personnelUserId) !== owner.userId || Number(row?.version) !== 1) problems.push(`the payslip list does not carry the linked user and the version: ${brief(listed)}`);

      const own = async (label: string, res: Res) => {
        if (res.status !== 403 || codeOf(res) !== 'PAYROLL_OWN_PAYSLIP') problems.push(`${label} answered ${brief(res)}, expected 403 PAYROLL_OWN_PAYSLIP`);
      };
      await own('approving their own payslip', await owner.put(`/api/piecework/payrolls/${id}/status`, { version: await payrollVersion(id), status: 'approved' }));
      if (await payrollState(id) !== 'draft paid=0 logs=draft') problems.push(`the refused approval left ${await payrollState(id)}`);
      const approved = await third.put(`/api/piecework/payrolls/${id}/status`, { version: await payrollVersion(id), status: 'approved' });
      if (approved.status !== 200) problems.push(`another user approving answered ${brief(approved)}, expected 200`);
      const payment = { bankAccountId: bankId, method: 'bank_transfer', amount: 200_000 };
      await own('paying their own payslip', await owner.post(`/api/piecework/payrolls/${id}/register-payment`, payment));
      const paid = await issuer.post(`/api/piecework/payrolls/${id}/register-payment`, payment);
      const transactionId = Number((paid.body as { transactionId?: unknown } | undefined)?.transactionId);
      if (paid.status !== 200 || !transactionId) problems.push(`the issuer paying what another user approved answered ${brief(paid)}, expected 200`);
      await own('voiding a payment of their own payslip', await owner.post(`/api/piecework/payrolls/${id}/payments/${transactionId}/void`, { reason: 'v12 own payslip' }));
      if (await payrollState(id) !== 'partially_paid paid=200000 logs=approved') problems.push(`the refused void left ${await payrollState(id)}`);

      // the system admin is exempt, as for the issuer's rule
      const admin = await sandboxAdminClient();
      const adminWorker = await workerWithLog('v12 own payslip of the admin', 300_000);
      const [adminUser] = await q(`SELECT id FROM users WHERE role = 'admin' ORDER BY id LIMIT 1`);
      await q('UPDATE personnel SET user_id = $2 WHERE id = $1', [adminWorker, Number(adminUser?.id)]);
      const adminId = idOf(await issuer.post('/api/piecework/payrolls/generate', { personnelId: adminWorker, startDate: '2026-04-01', endDate: '2026-04-30' }));
      const adminApprove = await admin.put(`/api/piecework/payrolls/${adminId}/status`, { version: await payrollVersion(adminId), status: 'approved' });
      const adminPay = await admin.post(`/api/piecework/payrolls/${adminId}/register-payment`, { bankAccountId: bankId, method: 'bank_transfer' });
      if (adminApprove.status !== 200 || adminPay.status !== 200) problems.push(`the system admin's own payslip: approve ${brief(adminApprove)}, pay ${brief(adminPay)}, expected 200 for both`);

      assertNoProblems(problems);
      return 'The linked user was refused approval, payment and the void of a payment of their own payslip with 403; other users did each; the system admin approved and paid their own.';
    }));
  }

  const versionId = 'reg_payroll_version_refuses_stale_edit_and_approval_v12';
  if (shouldRun(versionId, 'v12', 'payroll', 'occ', 'version')) {
    await runCase(results, versionId, 'v12: a payslip edit, approval or return to draft sends the version it was made from: without it 400, from an older copy 409 OCC_CONFLICT with nothing written; an edit, a status change, a payment and its void each raise it', async () => inFiscalSandbox(async () => {
      const problems: string[] = [];
      const all = [VIEW, ISSUE, APPROVE, PAY];
      const [issuer, editor, approver] = [await sandboxClientWith(all), await sandboxClientWith(all), await sandboxClientWith(all)];
      const bankId = await fundedBank();
      const id = idOf(await issuer.post('/api/piecework/payrolls/generate', { personnelId: await workerWithLog('v12 version', 500_000), startDate: '2026-04-01', endDate: '2026-04-30' }));
      if (!id) throw new Error('setup: no payslip');
      const state = async () => {
        const [row] = await q('SELECT version, total_bonuses::text AS bonuses, total_deductions::text AS deductions, status FROM piecework_payrolls WHERE id = $1', [id]);
        return `v${row?.version} bonuses=${Number(row?.bonuses)} deductions=${Number(row?.deductions)} ${row?.status}`;
      };
      const expectState = async (label: string, expected: string) => {
        const now = await state();
        if (now !== expected) problems.push(`${label} left ${now}, expected ${expected}`);
      };
      const refused = (label: string, res: Res, status: number, code?: string) => {
        if (res.status !== status || (code && codeOf(res) !== code)) problems.push(`${label} answered ${brief(res)}, expected ${status} ${code ?? ''}`);
      };

      refused('an edit without a version', await issuer.put(`/api/piecework/payrolls/${id}`, { bonuses: 1 }), 400);
      refused('an approval without a version', await approver.put(`/api/piecework/payrolls/${id}/status`, { status: 'approved' }), 400);
      await expectState('requests without a version', 'v1 bonuses=0 deductions=0 draft');

      // two users opened version 1: the second save does not take back the first
      refused('the first edit', await editor.put(`/api/piecework/payrolls/${id}`, { version: 1, bonuses: 70_000 }), 200);
      refused('the second edit of the same copy', await issuer.put(`/api/piecework/payrolls/${id}`, { version: 1, bonuses: 0, deductions: 10_000, deductionsDescription: 'v12' }), 409, 'OCC_CONFLICT');
      refused('an approval of the older copy', await approver.put(`/api/piecework/payrolls/${id}/status`, { version: 1, status: 'approved' }), 409, 'OCC_CONFLICT');
      await expectState('the stale edit and approval', 'v2 bonuses=70000 deductions=0 draft');

      refused('an approval of the current copy', await approver.put(`/api/piecework/payrolls/${id}/status`, { version: 2, status: 'approved' }), 200);
      await expectState('the approval', 'v3 bonuses=70000 deductions=0 approved');
      const paid = await issuer.post(`/api/piecework/payrolls/${id}/register-payment`, { bankAccountId: bankId, method: 'bank_transfer', amount: 100_000 });
      refused('the payment', paid, 200);
      await expectState('the payment', 'v4 bonuses=70000 deductions=0 partially_paid');
      refused('its void', await issuer.post(`/api/piecework/payrolls/${id}/payments/${(paid.body as { transactionId?: number })?.transactionId}/void`, { reason: 'v12 version' }), 200);
      await expectState('the void', 'v5 bonuses=70000 deductions=0 approved');
      // two edits of one copy at the same moment: the row lock lets one of them write
      const other = idOf(await issuer.post('/api/piecework/payrolls/generate', { personnelId: await workerWithLog('v12 version race', 500_000), startDate: '2026-04-01', endDate: '2026-04-30' }));
      const race = await Promise.all([editor, issuer].map((client, i) => client.put(`/api/piecework/payrolls/${other}`, { version: 1, bonuses: 10_000 * (i + 1) }).then((res: Res) => res)));
      if (race.map(res => res.status).sort().join(',') !== '200,409') problems.push(`two edits of one copy at once answered ${race.map(brief).join(' and ')}, expected one 200 and one 409`);
      refused('a return to draft from the copy before the payment', await approver.put(`/api/piecework/payrolls/${id}/status`, { version: 3, status: 'draft' }), 409, 'OCC_CONFLICT');
      await expectState('the stale return to draft', 'v5 bonuses=70000 deductions=0 approved');

      assertNoProblems(problems);
      return 'Without a version 400; a second edit, an approval and a return to draft from an older copy 409 with nothing written; the edit, the approval, the payment and its void raised the version from 1 to 5.';
    }));
  }

  return results;
}
