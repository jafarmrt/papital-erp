import type request from 'supertest';
import { and, eq, sql } from 'drizzle-orm';
import { orm } from '../../db/drizzle.js';
import { bankAccounts, documents, journalVouchers, workflowInstances } from '../../db/schema.js';
import { businessTodayIsoDate } from '../../lib/businessClock.js';
import { FinancialHealthService } from '../../services/accounting/financialHealth.service.js';
import { findStatutoryPaymentsWithoutPersonnel } from '../../services/accounting/statutoryRemittanceHealth.js';
import { unassignedPayments } from '../../services/accounting/treasury/statutoryRemittanceOptions.js';
import { DocumentService } from '../../services/document.service.js';
import { WorkflowDefinitionService } from '../../services/workflow/workflowDefinitionService.js';
import { createTestItem, createTestWarehouse, testSupplier } from '../fixtures/factories.js';
import { TestCaseResult } from '../types.js';
import { type ShouldRun, accountIdsByCode, assertNoProblems, inFiscalSandbox, runCase, sandboxAdminClient, sandboxClientWith } from './fiscalClosingTests.js';

/**
 * Full review fixes, package 2: a manual reversal by a user without «تأیید و قطعی کردن سند حسابداری» is a draft that another
 * user approves; the reversed voucher stays in the books until then. A holder of that key reverses at once, as before.
 */

const brief = (res: request.Response) => `${res.status} ${JSON.stringify(res.body ?? {}).slice(0, 240)}`;
const codeOf = (res: request.Response) => String(res.body?.code ?? '');
/** Words of the answers that say a reversal is a draft and waits */
const DRAFT_WORD = 'پیش‌نویس';
const WAITS_WORD = 'منتظر تأیید';
const RECORD = ['accounting.view', 'accounting.vouchers', 'workflow.view', 'workflow.approve'];
const APPROVE = [...RECORD, 'accounting.vouchers_approve'];

export async function runVoucherReversalApprovalTests(shouldRun: ShouldRun): Promise<TestCaseResult[]> {
  const results: TestCaseResult[] = [];

  const id = 'reg_manual_reversal_needs_approval_v12';
  if (shouldRun(id, 'v12', 'voucher', 'reversal')) {
    await runCase(results, id, 'v12: a manual reversal without the approval key is a draft: the original stays in the books, takes no second reversal, correction or return to draft, and its workflow ends when another user approves the reversal; the draft is deleted, never edited; the draft that replaces a corrected voucher is deleted by an approver', () => inFiscalSandbox(async () => {
      const problems: string[] = [];
      const check = (condition: boolean, message: string) => { if (!condition) problems.push(message); };
      const admin = await sandboxAdminClient();
      const maker = await sandboxClientWith(RECORD);
      const approver = await sandboxClientWith(APPROVE);
      const acc = await accountIdsByCode('7001', '7009');
      const date = await businessTodayIsoDate();
      const items = (amount: number) => [{ accountId: acc['7001'], debit: amount, credit: 0 }, { accountId: acc['7009'], debit: 0, credit: amount }];
      const approvedVoucher = async (amount: number) => {
        const res = await admin.post('/api/accounting/vouchers', { date, description: 'v12 reversal', status: 'approved', items: items(amount) });
        if (res.status !== 201) throw new Error(`the voucher answered ${brief(res)}`);
        return Number(res.body.id);
      };
      const inBooks = async () => Number(((await orm.execute(sql`SELECT COALESCE(SUM(i.debit - i.credit), 0)::text AS n FROM journal_voucher_items i
        JOIN journal_vouchers v ON v.id = i.voucher_id WHERE v.is_deleted = 0 AND i.is_deleted = 0 AND v.status <> 'draft' AND i.account_id = ${acc['7001']}`)).rows[0] as { n: string }).n);
      const rowOf = async (voucherId: number) => (await orm.select().from(journalVouchers).where(eq(journalVouchers.id, voucherId)))[0];
      const reason = { reason: 'v12 wrong account' };

      // a user who only records vouchers: the reversal waits as a draft
      const first = await approvedVoucher(1000);
      const asked = await maker.post(`/api/accounting/vouchers/${first}/reverse`, reason);
      const draftId = Number(asked.body?.voucher?.id);
      check(asked.status === 201 && asked.body?.voucher?.status === 'draft' && String(asked.body?.message).includes(DRAFT_WORD), `the reversal without the approval key answered ${brief(asked)}, expected a draft`);
      check(await inBooks() === 1000, `the books hold ${await inBooks()} while the reversal is a draft, expected 1000`);
      const read = await admin.get(`/api/accounting/vouchers/${first}`);
      check(read.body?.reversalPending === true && String(read.body?.reversedByVoucherNumber) === String(asked.body?.voucher?.voucherNumber), `the original reads ${JSON.stringify({ pending: read.body?.reversalPending, by: read.body?.reversedByVoucherNumber })}, expected its draft reversal`);
      const list = await admin.get('/api/accounting/vouchers?limit=100');
      check((list.body?.data as Array<Record<string, unknown>>).find(v => v.id === first)?.reversalPending === true, 'the list does not say that the reversal waits');

      const version = (await rowOf(draftId))?.version;
      const edited = await maker.put(`/api/accounting/vouchers/${draftId}`, { version, date, description: 'v12 changed', items: items(5) });
      check(edited.status === 409 && codeOf(edited) === 'VOUCHER_REVERSAL_LOCKED', `the edit of the draft reversal answered ${brief(edited)}`);
      for (const [label, res] of [
        ['a second reversal', await approver.post(`/api/accounting/vouchers/${first}/reverse`, reason)],
        ['a correction', await approver.post(`/api/accounting/vouchers/${first}/correct`, { ...reason, newItems: items(900) })],
        ['a return to draft', await admin.put(`/api/accounting/vouchers/${first}/status`, { status: 'draft' })],
        ['a delete', await admin.del(`/api/accounting/vouchers/${first}`)],
      ] as const) check(res.status >= 400, `${label} of the original answered ${brief(res)}, expected a refusal while its reversal waits`);
      const own = await maker.put(`/api/accounting/vouchers/${draftId}/status`, { status: 'approved' });
      check(own.status === 403, `the approval by the maker answered ${brief(own)}`);
      const approved = await approver.put(`/api/accounting/vouchers/${draftId}/status`, { status: 'approved' });
      check(approved.status === 200 && await inBooks() === 0, `the approval by another user answered ${brief(approved)}, the books hold ${await inBooks()}`);
      check((await admin.get(`/api/accounting/vouchers/${first}`)).body?.reversalPending === false, 'an approved reversal still reads as waiting');

      // withdrawn: the draft is deleted and the voucher can be reversed again, at once by a holder of the key
      const second = await approvedVoucher(2000);
      const withdrawn = Number((await maker.post(`/api/accounting/vouchers/${second}/reverse`, reason)).body?.voucher?.id);
      const deleted = await maker.del(`/api/accounting/vouchers/${withdrawn}`);
      check(deleted.status === 200, `the delete of the draft reversal answered ${brief(deleted)}`);
      const direct = await approver.post(`/api/accounting/vouchers/${second}/reverse`, reason);
      const directRow = await rowOf(Number(direct.body?.voucher?.id));
      check(direct.status === 201 && directRow?.status === 'approved' && directRow.approvedById === approver.userId, `the reversal by an approver answered ${brief(direct)}, stored ${JSON.stringify({ status: directRow?.status, by: directRow?.approvedById })}`);

      // a correction is in effect at once as before; only an approver leaves the voucher without its replacement
      const third = await approvedVoucher(3000);
      const corrected = await maker.post(`/api/accounting/vouchers/${third}/correct`, { ...reason, newItems: items(2500) });
      const replacement = Number(corrected.body?.correctedVoucher?.id);
      check(corrected.status === 201 && corrected.body?.reversalVoucher?.status === 'approved', `the correction answered ${brief(corrected)}`);
      const refused = await maker.del(`/api/accounting/vouchers/${replacement}`);
      check(refused.status === 403 && codeOf(refused) === 'VOUCHER_CORRECTION_DELETE_NEEDS_APPROVER', `the delete of the replacement by its maker answered ${brief(refused)}`);
      const removed = await approver.del(`/api/accounting/vouchers/${replacement}`);
      check(removed.status === 200, `the delete of the replacement by an approver answered ${brief(removed)}`);

      // with an active voucher workflow the draft reversal enters it, and the original leaves its own at the approval
      await WorkflowDefinitionService.seedDefaultWorkflows();
      const instanceOf = async (voucherId: number) => (await orm.select().from(workflowInstances)
        .where(and(eq(workflowInstances.entityType, 'journal_voucher'), eq(workflowInstances.entityId, String(voucherId)))))[0];
      const approveStep = async (voucherId: number) => {
        const instance = await instanceOf(voucherId);
        const transitions = (instance?.snapshotDsl as { transitions?: Array<Record<string, unknown>> } | null)?.transitions ?? [];
        const step = transitions.find(t => t.actionKey === 'approve_voucher' && t.fromStateId === instance?.currentStateId);
        return admin.post('/api/workflow/transition', { instanceId: instance?.id, transitionId: Number(step?.id ?? 0) });
      };
      const fourth = Number((await maker.post('/api/accounting/vouchers', { date, description: 'v12 workflow', items: items(4000) })).body?.id);
      const step = await approveStep(fourth);
      check(step.status === 200, `the workflow step of the voucher answered ${brief(step)}`);
      const waiting = Number((await maker.post(`/api/accounting/vouchers/${fourth}/reverse`, reason)).body?.voucher?.id);
      check((await instanceOf(waiting))?.status === 'IN_PROGRESS' && (await instanceOf(fourth))?.status === 'IN_PROGRESS', `the workflows while the reversal waits are ${String((await instanceOf(waiting))?.status)} and ${String((await instanceOf(fourth))?.status)}`);
      const reversalStep = await approveStep(waiting);
      check(reversalStep.status === 200 && (await rowOf(waiting))?.status === 'approved', `the workflow step of the reversal answered ${brief(reversalStep)}`);
      check((await instanceOf(fourth))?.status === 'TERMINATED', `the workflow of the reversed voucher is ${String((await instanceOf(fourth))?.status)}`);

      assertNoProblems(problems);
      return 'A reversal without the approval key waits as a draft and the original stays in the books; another user approves it, or it is deleted; an approver reverses at once; the replacement of a correction is deleted by an approver; workflows follow.';
    }));
  }

  const voidId = 'reg_void_with_waiting_reversal_v12';
  if (shouldRun(voidId, 'v12', 'voucher', 'reversal', 'void')) {
    await runCase(results, voidId, 'v12: a draft reversal does not count as done: voiding the document, or deleting the cheque or treasury account, that an older voucher names reverses that voucher now and removes the draft, a cheque with a permanent voucher is still kept, and the health lists keep the voucher', () => inFiscalSandbox(async () => {
      const problems: string[] = [];
      const check = (condition: boolean, message: string) => { if (!condition) problems.push(message); };
      const admin = await sandboxAdminClient();
      const maker = await sandboxClientWith(RECORD);
      const acc = await accountIdsByCode('7001', '7009', '3204', '1003');
      const date = await businessTodayIsoDate();
      const rowOf = async (voucherId: number) => (await orm.select().from(journalVouchers).where(eq(journalVouchers.id, voucherId)))[0];
      const inBooks = async (accountId: number) => Number(((await orm.execute(sql`SELECT COALESCE(SUM(i.debit - i.credit), 0)::text AS n FROM journal_voucher_items i
        JOIN journal_vouchers v ON v.id = i.voucher_id WHERE v.is_deleted = 0 AND i.is_deleted = 0 AND v.status <> 'draft' AND i.account_id = ${accountId}`)).rows[0] as { n: string }).n);
      /** A voucher that names its record only by the reference fields, as the ones before the source columns do */
      const posted = async (debit: number, credit: number, amount: number, status: string, reference: Record<string, unknown> = {}) => {
        const res = await admin.post('/api/accounting/vouchers', { date, description: 'v12 older voucher', items: [{ accountId: debit, debit: amount, credit: 0 }, { accountId: credit, debit: 0, credit: amount }], ...reference });
        const voucherId = Number(res.body?.id);
        const approved = await admin.put(`/api/accounting/vouchers/${voucherId}/status`, { status });
        if (approved.status !== 200) throw new Error(`setup voucher: ${brief(res)} / ${brief(approved)}`);
        return voucherId;
      };
      const waitingReversalOf = async (voucherId: number, client = maker) => {
        const res = await client.post(`/api/accounting/vouchers/${voucherId}/reverse`, { reason: 'v12' });
        if (res.body?.voucher?.status !== 'draft') throw new Error(`setup reversal: ${brief(res)}`);
        return Number(res.body.voucher.id);
      };

      const warehouse = await createTestWarehouse();
      const item = await createTestItem({ type: 'product', stocks: {}, weightedAverageCost: 0 });
      const document = (docType: string, inOut: 'in' | 'out', buyerName: string, quantity: number) => DocumentService.createDocument({
        docType, status: 'final', inOut, date, user: 'v12', buyerName, location: warehouse.code, items: [{ itemId: item.id, quantity, unitPrice: 1000, location: warehouse.code }],
      } as never);
      await document('receipt', 'in', await testSupplier('v12 reversal supplier'), 5);
      const invoiceId = Number(await document('invoice', 'out', 'v12 reversal buyer', 1));
      const [invoice] = await orm.select({ ref: documents.refNumber }).from(documents).where(eq(documents.id, invoiceId));
      const freight = await posted(acc['7001'], acc['7009'], 5000, 'approved', { referenceModule: 'invoice', referenceId: invoiceId, referenceNumber: invoice.ref });
      const waiting = await waitingReversalOf(freight);
      const second = await admin.post(`/api/accounting/vouchers/${freight}/reverse`, { reason: 'v12' });
      check(second.status === 409 && String(second.body?.error).includes(WAITS_WORD), `a second reversal while a draft waits answered ${brief(second)}`);
      for (const [label, res] of [
        ['a correction', await admin.post(`/api/accounting/vouchers/${freight}/correct`, { reason: 'v12', newItems: [{ accountId: acc['7001'], debit: 1, credit: 0 }, { accountId: acc['7009'], debit: 0, credit: 1 }] })],
        ['a return to draft', await admin.put(`/api/accounting/vouchers/${freight}/status`, { status: 'draft' })],
      ] as const) check(res.status >= 400 && String(res.body?.error).includes(WAITS_WORD), `${label} while a draft reversal waits answered ${brief(res)}`);
      const twice = async () => (await FinancialHealthService.runHealthCheck()).tests.find(t => t.id === 'duplicate_document_vouchers')?.count ?? -1;
      check(await twice() === 1, `the health list of second vouchers of a document counts ${await twice()}, expected the voucher whose reversal waits`);
      await DocumentService.deleteDocument(invoiceId, 'v12');
      const audit = await orm.execute(sql`SELECT details FROM activity_logs WHERE entity = 'journal_voucher' AND action = 'DELETE' AND entity_id = ${String(waiting)}`);
      check(audit.rows.length === 1, `the removed draft reversal has ${audit.rows.length} audit rows, expected 1`);
      check(await inBooks(acc['7001']) === 0, `the voided invoice leaves ${await inBooks(acc['7001'])} in the books`);
      check((await rowOf(waiting))?.isDeleted === 1, 'the draft reversal is still there after the void');

      const cheque = await admin.post('/api/accounting/cheques', { type: 'received', chequeNumber: '778899', bankName: 'melli', issueDate: date, dueDate: date, amount: 1000, partyType: 'other', partyName: 'v12', contraAccountId: acc['7009'], createVoucher: false });
      const chequeId = Number(cheque.body?.id ?? cheque.body?.cheque?.id ?? cheque.body?.data?.id);
      const permanent = await posted(acc['7001'], acc['7009'], 700, 'permanent', { referenceModule: 'cheque', referenceNumber: '778899' });
      await waitingReversalOf(permanent);
      const kept = await admin.del(`/api/accounting/cheques/${chequeId}`);
      check(kept.status === 409, `deleting a cheque whose permanent voucher has a draft reversal answered ${brief(kept)}, expected 409`);
      await orm.update(journalVouchers).set({ status: 'approved' }).where(eq(journalVouchers.id, permanent));
      const removed = await admin.del(`/api/accounting/cheques/${chequeId}`);
      check(removed.status === 200 && await inBooks(acc['7001']) === 0, `deleting the cheque whose approved voucher has a draft reversal answered ${brief(removed)}, the books hold ${await inBooks(acc['7001'])}`);

      // the opening voucher of a treasury account, as an older correction left it: a CORR-V number
      const made = await admin.post('/api/accounting/bank-accounts', { title: 'v12 bank with a waiting reversal', type: 'bank', accountId: acc['1003'], currency: 'IRR', initialBalance: 1000, openingDate: date });
      const [bank] = await orm.select().from(bankAccounts).where(eq(bankAccounts.id, Number(made.body?.id ?? made.body?.account?.id ?? made.body?.data?.id)));
      const [opening] = await orm.select().from(journalVouchers).where(eq(journalVouchers.referenceModule, 'treasury_opening'));
      await orm.update(journalVouchers).set({ status: 'approved', referenceNumber: 'CORR-V9999', referenceId: 9999 }).where(eq(journalVouchers.id, opening.id));
      await waitingReversalOf(opening.id, await sandboxClientWith([...RECORD, 'accounting.control_adjustment']));
      const closed = await admin.del(`/api/accounting/bank-accounts/${bank.id}`);
      check(closed.status === 200 && await inBooks(Number(bank.accountId)) === 0, `deleting the treasury account whose opening voucher has a draft reversal answered ${brief(closed)}, the books hold ${await inBooks(Number(bank.accountId))}`);

      const unnamed = await posted(acc['3204'], acc['7009'], 100, 'approved', { controlReason: 'v12 insurance paid without names' });
      const adjuster = await sandboxClientWith([...RECORD, 'accounting.control_adjustment']);
      await waitingReversalOf(unnamed, adjuster);
      const listed = await unassignedPayments(orm, acc['3204']);
      check(Number(listed.amount) === 100 && listed.vouchers.length === 1, `the payments without a person while the reversal is a draft: ${JSON.stringify(listed)}, expected the voucher of 100`);
      const health = await findStatutoryPaymentsWithoutPersonnel();
      check(health.some(row => row.voucherId === unnamed), `the health list left the voucher out: ${JSON.stringify(health)}`);

      assertNoProblems(problems);
      return 'The void of a document and the delete of a cheque reverse the voucher and remove its draft reversal; a permanent voucher still keeps its cheque; the lists of unnamed payments keep a voucher whose reversal waits.';
    }));
  }

  return results;
}
