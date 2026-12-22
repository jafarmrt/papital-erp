import type request from 'supertest';
import { eq } from 'drizzle-orm';
import { orm } from '../../db/drizzle.js';
import { purchaseRequisitions, workflowInstances } from '../../db/schema.js';
import { ensureRequisitionApproved } from '../../services/procurement/requisitionApproval.js';
import { WorkflowEngineService } from '../../services/workflow/workflowEngineService.js';
import { WorkflowTransitionExecutor } from '../../services/workflow/workflowTransitionExecutor.js';
import { createTestRole, createTestUser } from '../fixtures/factories.js';
import { TestCaseResult } from '../types.js';
import { type ShouldRun, inFiscalSandbox, runCase } from './fiscalClosingTests.js';
import { clientWith, stepOf } from './purchaseWorkflowGuardTests.js';

const brief = (res: request.Response) => `${res.status} ${JSON.stringify(res.body ?? {}).slice(0, 220)}`;
const expect = (cond: boolean, message: string) => { if (!cond) throw new Error(message); };

/**
 * Full review fixes, package 2: the last user who changed what a requisition asks for does not approve it, like the user who
 * started it. Docs: docs/rules/procurement.md «The Last Editor Does Not Approve».
 */
export async function runRequisitionEditorTests(shouldRun: ShouldRun): Promise<TestCaseResult[]> {
  const results: TestCaseResult[] = [];

  if (shouldRun('reg_requisition_editor_excluded_v12', 'v12', 'workflow', 'procurement')) {
    await runCase(results, 'reg_requisition_editor_excluded_v12', 'v12: the last user who changed the rows or the estimate of a purchase requisition does not approve it (list mark, inbox, offered actions, approval and convert refused); a change of its title alone, or a later edit by another user, leaves them free, and the system admin stays exempt', () => inFiscalSandbox(async () => {
      await WorkflowEngineService.seedDefaultWorkflows();
      const keys = ['procurement.view', 'procurement.create', 'procurement.manage', 'procurement.approve', 'procurement.order', 'workflow.view', 'workflow.approve'];
      const maker = await clientWith(keys);
      const editor = await clientWith(keys);
      const other = await clientWith(keys);
      const problems: string[] = [];
      const check = (cond: boolean, message: string) => { if (!cond) problems.push(message); };
      const row = { itemName: 'Requisition editor test service', unit: 'عدد', requestedQty: 2, unitPriceEstimate: 1000 };
      const create = async (title: string) => {
        const res = await maker.post('/api/procurement/requisitions', { title, priority: 'normal', items: [row] });
        expect(res.status === 201, `requisition create returned ${brief(res)}`);
        return { id: Number(res.body.data.id), rowId: String(res.body.data.items[0].id) };
      };
      const edit = async (client: typeof maker, id: number, body: object) => {
        const res = await client.put(`/api/procurement/requisitions/${id}`, body);
        expect(res.status === 200, `requisition edit returned ${brief(res)}`);
      };
      const facts = async (client: typeof maker, id: number) => {
        const list = await client.get('/api/procurement/requisitions?search=Requisition%20editor&limit=50');
        const tasks = await client.get('/api/workflow/tasks/my-tasks?limit=100');
        const actions = await client.get(`/api/procurement/requisitions/${id}/workflow-actions`);
        expect(list.status === 200 && tasks.status === 200 && actions.status === 200, `reads returned ${brief(list)} / ${brief(tasks)} / ${brief(actions)}`);
        const listed = (list.body.data as Array<{ id: number; initiatorCannotApprove?: boolean }>).find(r => Number(r.id) === id);
        return {
          marked: listed?.initiatorCannotApprove === true,
          inbox: JSON.stringify(tasks.body).includes(`"entityId":"${id}"`),
          offered: JSON.stringify(actions.body).includes('approve_request'),
        };
      };
      const is = async (label: string, client: typeof maker, id: number, free: boolean) => {
        const seen = await facts(client, id);
        check(seen.marked === !free && seen.inbox === free && seen.offered === free, `${label}: ${JSON.stringify(seen)}, expected ${free ? 'free to approve' : 'left out'}`);
      };

      const { id, rowId } = await create('Requisition editor test');
      await is('before an edit', editor, id, true);
      await edit(editor, id, { title: 'Requisition editor test, renamed', items: [{ ...row, id: rowId }] });
      await is('after an edit of the title alone', editor, id, true);
      await edit(editor, id, { items: [{ ...row, id: rowId, unitPriceEstimate: 9000 }] });
      await is('after an edit of the estimate', editor, id, false);
      await is('another approver after that edit', other, id, true);
      const own = await editor.post(`/api/procurement/requisitions/${id}/workflow-action`, { actionKey: 'approve_request' });
      check(own.status === 403 && own.body?.code === 'WF_EDITOR_EXCLUDED', `the approval by the last editor returned ${brief(own)}`);
      await edit(other, id, { items: [{ ...row, id: rowId, requestedQty: 3 }] });
      await is('after a later edit by another user', editor, id, true);
      const approved = await editor.post(`/api/procurement/requisitions/${id}/workflow-action`, { actionKey: 'approve_request' });
      check(approved.status === 200 && await stepOf(id) === 'ordered', `the approval after a later edit by another user returned ${brief(approved)}`);

      // the convert path approves in the caller's name, so it asks the same; the system admin is exempt
      const second = await create('Requisition editor convert test');
      await edit(editor, second.id, { items: [{ ...row, id: second.rowId, unitPriceEstimate: 5000 }] });
      const [stored] = await orm.select().from(purchaseRequisitions).where(eq(purchaseRequisitions.id, second.id));
      check(stored?.contentEditedById === editor.userId, `the stored last editor is ${stored?.contentEditedById}, expected ${editor.userId}`);
      const convert = (user: { id: number; username: string; role?: string }) => orm.transaction(tx => ensureRequisitionApproved(
        tx, { id: second.id, code: stored.code, workflowInstanceId: stored.workflowInstanceId, requestedById: maker.userId },
        { ...user, permissions: keys }, { mayApprove: true, comment: 'Requisition editor convert test' }));
      const refused = await convert({ id: editor.userId, username: editor.username }).then(() => '', (error: { code?: string }) => String(error.code));
      check(refused === 'WF_EDITOR_EXCLUDED', `the convert by the last editor answered «${refused}»`);
      await convert({ id: editor.userId, username: editor.username, role: 'admin' });
      check(await stepOf(second.id) === 'ordered', 'the system admin did not approve what they edited');
      // a row typed by hand is known by its name, code and category
      const third = await create('Requisition editor signature test');
      await edit(other, third.id, { items: [{ ...row, id: third.rowId, itemCode: 'PUMP-90' }] });
      const editorOf = async (requisitionId: number) => (await orm.select({ id: purchaseRequisitions.contentEditedById }).from(purchaseRequisitions).where(eq(purchaseRequisitions.id, requisitionId)))[0]?.id;
      check(await editorOf(third.id) === other.userId, `another code of a row typed by hand left the last editor ${await editorOf(third.id)}, expected ${other.userId}`);

      // a step with several signers: a change of the content asks for every signature again, a title does not
      const stepWith = async (requisitionId: number, rule: Record<string, unknown>) => {
        const [flow] = await orm.select({ instanceId: workflowInstances.id, snapshot: workflowInstances.snapshotDsl }).from(purchaseRequisitions)
          .innerJoin(workflowInstances, eq(workflowInstances.id, purchaseRequisitions.workflowInstanceId)).where(eq(purchaseRequisitions.id, requisitionId));
        const snapshot = flow.snapshot as { transitions: Array<Record<string, unknown>> };
        const step = snapshot.transitions.find(t => t.actionKey === 'approve_request') as Record<string, unknown>;
        Object.assign(step, rule);
        await orm.update(workflowInstances).set({ snapshotDsl: snapshot as never }).where(eq(workflowInstances.id, flow.instanceId));
        return { instanceId: flow.instanceId, transitionId: Number(step.id) };
      };
      const sign = async (client: typeof maker, id = third.id) => {
        const res = await client.post(`/api/procurement/requisitions/${id}/workflow-action`, { actionKey: 'approve_request' });
        expect(res.status === 200, `a signature returned ${brief(res)}`);
      };
      const { instanceId } = await stepWith(third.id, { approvalRuleType: 'K_OF_N', kValue: 2 });
      const signatures = async (instance = instanceId) => {
        const [row] = await orm.select({ progress: workflowInstances.approvalProgressJson }).from(workflowInstances).where(eq(workflowInstances.id, instance));
        return Object.values((row.progress ?? {}) as Record<string, { signatures?: unknown[] }>).reduce((sum, p) => sum + (p.signatures?.length ?? 0), 0);
      };
      const before = await stepOf(third.id);
      await sign(editor);
      await edit(other, third.id, { title: 'Requisition editor signature test, renamed' });
      check(await signatures() === 1, `an edit of the title left ${await signatures()} signatures, expected 1`);
      await edit(editor, third.id, { items: [{ ...row, id: third.rowId, itemCode: 'PUMP-90', unitPriceEstimate: 7000 }] });
      check(await signatures() === 0, `an edit of the estimate left ${await signatures()} signatures, expected none`);
      await sign(other);
      check(await stepOf(third.id) === before, `a signature of the content before the edit completed the step (${await stepOf(third.id)})`);
      await sign(await clientWith(keys));
      check(await stepOf(third.id) === 'ordered', `two signatures after the edit left the step at ${await stepOf(third.id)}`);

      // an old instance without its own copy of the design is on the live design, and asks again as well
      const old = await create('Requisition editor old instance test');
      const { instanceId: oldInstance } = await stepWith(old.id, { approvalRuleType: 'K_OF_N', kValue: 2 });
      await sign(editor, old.id);
      await orm.update(workflowInstances).set({ snapshotDsl: null }).where(eq(workflowInstances.id, oldInstance));
      await edit(editor, old.id, { items: [{ ...row, id: old.rowId, unitPriceEstimate: 9000 }] });
      check(await signatures(oldInstance) === 0, `an edit left ${await signatures(oldInstance)} signatures on an instance without a snapshot, expected none`);

      // an «all members» step does not wait for a member it leaves out, also when the others had signed before
      const role = await createTestRole({ permissions: keys });
      const [first, last] = [await createTestUser({ role: role.code }), await createTestUser({ role: role.code })];
      const fourth = await create('Requisition editor all members test');
      const allMembers = await stepWith(fourth.id, { approvalRuleType: 'AND_ALL', requiredRole: role.code });
      const signAs = (user: { id: number; username: string }) => WorkflowTransitionExecutor.executeTransition({ ...allMembers, userId: user.id, userName: user.username, userRole: role.code });
      await signAs(first);
      check(await stepOf(fourth.id) === before, 'one of two members completed the step');
      await orm.update(purchaseRequisitions).set({ contentEditedById: last.id }).where(eq(purchaseRequisitions.id, fourth.id));
      await signAs(first);
      check(await stepOf(fourth.id) === 'ordered', `with the other member left out, the step stays at ${await stepOf(fourth.id)}`);
      expect(problems.length === 0, problems.join(' | '));
      return 'the last editor of the content is left out on every path; a title edit and a later edit by another user leave them free';
    }));
  }
  return results;
}
