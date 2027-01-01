import { eq, inArray } from 'drizzle-orm';
import { orm } from '../../db/drizzle.js';
import {
  cheques, crmActivities, documentItems, documents, items, journalVouchers, personnel, pieceworkTasks, productionProjects, projectStages, purchaseRequisitions, workflowInstances, workflowTasks,
  workshopTaskReports,
} from '../../db/schema.js';
import { chequeFiltersFromAddress, chequeMatchesStatusFilter } from '../../lib/treasury/chequeList.js';
import { businessTodayIsoDate } from '../../lib/businessClock.js';
import { MY_WORK_ROWS } from '../../lib/dashboard/myWork.js';
import { canReportTask, showsOnlyToReport } from '../../lib/workshop/workshopView.js';
import type { WorkshopTaskCard } from '../../lib/workshop/workshopContract.js';
import { COUNTS, myWork } from '../../services/dashboard/myWork.service.js';
import { money } from '../../lib/money.js';
import { createTestItem, createTestVoucher } from '../fixtures/factories.js';
import { TestCaseResult, makeTestCase } from '../types.js';
import { createHarness, draftSalesDocument, type Harness, type Session } from '../security/workflowTestHarness.js';

/**
 * Full review fixes, package 8: `GET /dashboard/my-work`. Each role gets the rows its keys do, with the number the list
 * behind the row holds, and nothing of the others' work.
 */
const ID = 'reg_my_work_by_permission';
const NAME = 'package 8: my work today holds only the rows a role does, and each number is the number of the list it opens';

interface WorkRow { key: string; count: number | null; path: string; toSend?: number }
type User = Session & { userId: number };

const dayAfter = (iso: string, days: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
const rowsOf = (body: unknown): Array<Record<string, unknown>> => {
  const list = Array.isArray(body) ? body : (body as { data?: unknown } | null)?.data;
  return Array.isArray(list) ? list as Array<Record<string, unknown>> : [];
};

export async function runMyWorkTests(shouldRun: (id: string, ...extra: string[]) => boolean): Promise<TestCaseResult[]> {
  if (!shouldRun(ID, 'dashboard', 'my-work', 'package8')) return [];
  const started = Date.now();
  const h = await createHarness();
  const made = { cheques: [] as number[], vouchers: [] as number[], requisitions: [] as number[], items: [] as number[], personnel: [] as number[], projects: [] as number[], tasks: [] as number[], documents: [] as number[], flows: [] as number[], activities: [] as number[] };
  let error: string | undefined;
  try {
    const wrong = await check(h, made);
    if (wrong.length > 0) error = wrong.join('; ');
  } catch (err) {
    error = err instanceof Error ? err.message : String(err);
  } finally {
    if (made.projects.length) {
      await orm.delete(workshopTaskReports).where(inArray(workshopTaskReports.projectId, made.projects)).catch(() => undefined);
      await orm.delete(projectStages).where(inArray(projectStages.projectId, made.projects)).catch(() => undefined);
      await orm.delete(productionProjects).where(inArray(productionProjects.id, made.projects)).catch(() => undefined);
    }
    if (made.tasks.length) await orm.delete(pieceworkTasks).where(inArray(pieceworkTasks.id, made.tasks)).catch(() => undefined);
    if (made.personnel.length) await orm.delete(personnel).where(inArray(personnel.id, made.personnel)).catch(() => undefined);
    if (made.activities.length) await orm.delete(crmActivities).where(inArray(crmActivities.id, made.activities)).catch(() => undefined);
    if (made.cheques.length) await orm.delete(cheques).where(inArray(cheques.id, made.cheques)).catch(() => undefined);
    if (made.vouchers.length) await orm.delete(journalVouchers).where(inArray(journalVouchers.id, made.vouchers)).catch(() => undefined);
    if (made.requisitions.length) await orm.delete(purchaseRequisitions).where(inArray(purchaseRequisitions.id, made.requisitions)).catch(() => undefined);
    if (made.documents.length) {
      const lines = await orm.select({ id: documentItems.itemId }).from(documentItems).where(inArray(documentItems.documentId, made.documents)).catch(() => []);
      made.items.push(...lines.map(line => line.id).filter((id): id is number => id !== null));
      await orm.update(workflowTasks).set({ status: 'canceled' }).where(inArray(workflowTasks.instanceId, made.flows)).catch(() => undefined);
      await orm.update(workflowInstances).set({ status: 'CANCELED' }).where(inArray(workflowInstances.id, made.flows)).catch(() => undefined);
    }
    if (made.documents.length) await orm.update(documents).set({ isDeleted: 1 }).where(inArray(documents.id, made.documents)).catch(() => undefined);
    if (made.items.length) await orm.update(items).set({ isDeleted: 1 }).where(inArray(items.id, made.items)).catch(() => undefined);
    await h.cleanup();
  }
  return [makeTestCase({
    id: ID, name: NAME, layer: 'regression', executionType: 'real_database', passed: !error, durationMs: Date.now() - started,
    ...(error ? { error } : { details: 'nine rows, each with its role, its number and its address; a role without the keys has none' }),
  })];
}

async function check(h: Harness, made: Record<'cheques' | 'vouchers' | 'requisitions' | 'items' | 'personnel' | 'projects' | 'tasks' | 'documents' | 'flows' | 'activities', number[]>): Promise<string[]> {
  const wrong: string[] = [];
  const work = async (user?: User): Promise<WorkRow[]> => {
    const res = await h.get('/api/dashboard/my-work', user);
    if (res.status !== 200) throw new Error(`my-work answered ${res.status} ${JSON.stringify(res.body).slice(0, 160)}`);
    return res.body.rows as WorkRow[];
  };
  const only = async (user: User, keys: string[], who: string): Promise<Record<string, WorkRow>> => {
    const rows = await work(user);
    const got = rows.map(r => r.key).join(',');
    if (got !== keys.join(',')) wrong.push(`${who} got the rows [${got}], expected [${keys.join(',')}]`);
    return Object.fromEntries(rows.map(r => [r.key, r]));
  };
  const grew = (who: string, before: WorkRow | undefined, after: WorkRow | undefined, by: number) => {
    if (typeof before?.count !== 'number' || typeof after?.count !== 'number' || after.count - before.count !== by) {
      wrong.push(`${who}: the number went from ${before?.count} to ${after?.count}, expected ${by} more`);
    }
  };
  const today = await businessTodayIsoDate();

  const accountant = await h.sessionWith(['accounting.view', 'accounting.vouchers', 'accounting.vouchers_approve']);
  const treasurer = await h.sessionWith(['accounting.view', 'accounting.cheques']);
  const buyer = await h.sessionWith(['procurement.view', 'procurement.approve']);
  const reader = await h.sessionWith(['procurement.view', 'procurement.manage', 'procurement.order', 'warehouse.view', 'warehouse.manage', 'products.view', 'workflow.view', 'projects.view', 'accounting.vouchers']);
  const pageless = await h.sessionWith(['procurement.approve', 'warehouse.in', 'accounting.vouchers_approve']);
  const keeper = await h.sessionWith(['warehouse.view', 'warehouse.in']);
  const approver = await h.sessionWith(['documents.view', 'workflow.view', 'workflow.execute', 'warehouse.out']);
  const worker = await h.sessionWith(['workshop.self']);
  const unlinked = await h.sessionWith(['workshop.self']);
  const before = {
    vouchers: (await only(accountant, ['draft_vouchers'], 'the accountant')).draft_vouchers,
    cheques: (await only(treasurer, ['due_cheques'], 'the treasurer')).due_cheques,
    requisitions: (await only(buyer, ['open_requisitions'], 'a buyer without stock pages')).open_requisitions,
    items: (await only(keeper, ['reorder_items'], 'the keeper')).reorder_items,
    approvals: (await only(approver, ['approvals'], 'the approver')).approvals,
  };
  const salesperson = await h.sessionWith(['crm.view', 'crm.manage']);
  const crmReader = await h.sessionWith(['crm.view']);
  await only(reader, [], 'a reader of the lists');
  await only(crmReader, [], 'a reader of the sales files');
  await only(pageless, [], 'a role with the keys of the work and no page');
  await only(unlinked, [], 'a workshop user without a personnel file');

  // drafts: one more, an approved one does not count
  for (const status of ['draft', 'approved']) made.vouchers.push((await createTestVoucher({ status })).voucher.id);
  const drafts = (await only(accountant, ['draft_vouchers'], 'the accountant')).draft_vouchers;
  grew('draft vouchers', before.vouchers, drafts, 1);
  if (drafts?.path !== '/accounting/vouchers?status=draft') wrong.push(`the draft vouchers open ${drafts?.path}`);
  const draftList = await h.get('/api/accounting/vouchers?status=draft', accountant);
  if (draftList.body.total !== drafts?.count) wrong.push(`the list holds ${draftList.body.total} drafts, the card says ${drafts?.count}`);

  // cheques: past due, on the last day and in collection count; the day after, a settled one and a returned one do not
  const cheque = async (type: 'received' | 'paid', status: string, days: number) => {
    const [row] = await orm.insert(cheques).values({
      type, status, chequeNumber: `MW${h.tag}${made.cheques.length}`, bankName: 'MW bank', issueDate: dayAfter(today, -30), dueDate: dayAfter(today, days),
      amount: money(1000), partyName: 'MW party',
    }).returning({ id: cheques.id });
    made.cheques.push(row.id);
  };
  await cheque('received', 'received', -20);
  await cheque('received', 'in_collection', 7);
  await cheque('paid', 'in_treasury', 0);
  await cheque('received', 'received', 8);
  await cheque('received', 'passed', -1);
  await cheque('received', 'bounced', -1);
  const due = (await only(treasurer, ['due_cheques'], 'the treasurer')).due_cheques;
  grew('due cheques', before.cheques, due, 3);
  const filters = chequeFiltersFromAddress(new URLSearchParams(String(due?.path).split('?')[1]));
  const listed = rowsOf((await h.get('/api/accounting/cheques', treasurer)).body)
    .filter(c => chequeMatchesStatusFilter(String(c.status), filters.status) && String(c.dueDate) <= filters.dueTo);
  if (filters.status !== 'open' || filters.dueTo !== dayAfter(today, 7)) wrong.push(`the due cheques open ${due?.path}`);
  if (listed.length !== due?.count) wrong.push(`the cheque list holds ${listed.length} with those filters, the card says ${due?.count}`);

  // requisitions: the three steps before approval count
  for (const status of ['pending', 'under_review', 'manager_approval', 'ordered', 'rejected']) {
    const [row] = await orm.insert(purchaseRequisitions).values({ code: `MW-${h.tag}-${status}`, title: 'my work', status, items: [] }).returning({ id: purchaseRequisitions.id });
    made.requisitions.push(row.id);
  }
  const open = (await only(buyer, ['open_requisitions'], 'the buyer')).open_requisitions;
  grew('open requisitions', before.requisitions, open, 3);
  if (open?.path !== '/procurement?status=open') wrong.push(`the open requisitions open ${open?.path}`);
  const openList = await h.get('/api/procurement/requisitions?status=open&limit=1', buyer);
  if (Number(openList.body.total) !== open?.count) wrong.push(`the desk holds ${String(openList.body.total)} open requisitions, the card says ${open?.count}`);

  // stock under and above the reorder point
  made.items.push((await createTestItem({ reorderPoint: 10, currentStock: 4 })).id, (await createTestItem({ reorderPoint: 10, currentStock: 40 })).id);
  const low = (await only(keeper, ['reorder_items'], 'the keeper')).reorder_items;
  grew('items under the reorder point', before.items, low, 1);
  const lowList = rowsOf((await h.get('/api/items/reorder-alerts', keeper)).body).length;
  if (lowList !== low?.count) wrong.push(`the reorder page holds ${lowList} items, the card says ${low?.count}`);

  // follow-ups: the user's own, due today or before; a later one, a finished one and a colleague's do not count
  const [seat] = await orm.insert(personnel).values({ fullName: `MW seller ${h.tag}`, userId: salesperson.userId }).returning({ id: personnel.id });
  const [colleague] = await orm.insert(personnel).values({ fullName: `MW colleague ${h.tag}` }).returning({ id: personnel.id });
  made.personnel.push(seat.id, colleague.id);
  for (const [days, who, done] of [[0, seat.id, 0], [-3, seat.id, 0], [4, seat.id, 0], [-1, seat.id, 1], [-2, colleague.id, 0]]) {
    const [row] = await orm.insert(crmActivities).values({
      type: 'call', title: `MW ${h.tag}`, loggedBy: 'my work', assignedPersonnelId: who, activityDate: today, activityDateIso: today,
      nextFollowUpDate: dayAfter(today, days), nextFollowUpDateIso: dayAfter(today, days), isFollowUpCompleted: done,
    }).returning({ id: crmActivities.id });
    made.activities.push(row.id);
  }
  const followups = (await only(salesperson, ['due_followups'], 'the salesperson')).due_followups;
  if (followups?.count !== 2 || followups.path !== '/crm?tab=followups&due=due') wrong.push(`the salesperson's follow-ups are ${followups?.count} at ${followups?.path}, expected 2`);
  // v12: everyone's due follow-ups, for who also reads the sales of the whole shop; left out when they are all the reader's own
  const lead = await h.sessionWith(['crm.view', 'crm.manage', 'reports.sales']);
  const team = (await only(lead, ['due_followups', 'team_followups'], 'the sales manager')).team_followups;
  const teamList = (await h.get('/api/crm/followups?status=pending&due=due&scope=all&limit=1', lead)).body;
  if (!(Number(team?.count) >= 3) || teamList.total !== team?.count || team?.path !== '/crm?tab=followups&due=due&scope=all') {
    wrong.push(`the follow-ups of everyone are ${team?.count} at ${team?.path}, the list holds ${teamList.total}, expected the same and at least 3`);
  }
  const own = (await h.get(`/api/crm/followups?status=pending&due=due&limit=1`, salesperson)).body;
  if (own.total !== 2 || own.scope !== 'mine') wrong.push(`the follow-up list holds ${own.total} of ${own.scope}`);
  if (!(Number(own.everyoneDueCount) >= 3)) wrong.push(`the due follow-ups of everyone are ${own.everyoneDueCount}, expected at least 3`);
  const readerList = (await h.get(`/api/crm/followups?status=pending&due=due&scope=all&limit=1`, crmReader)).body;
  if (readerList.total !== 0 || readerList.everyoneDueCount !== undefined) wrong.push(`a reader got ${readerList.total} follow-ups and ${readerList.everyoneDueCount} of everyone`);
  // the sales page: the tab counts the user's own; the card everyone's for who may see them, else the user's own
  const [ownStats, readerStats] = [(await h.get('/api/crm/stats', salesperson)).body, (await h.get('/api/crm/stats', crmReader)).body];
  if (ownStats.openFollowupsCount !== 3) wrong.push(`the tab of the salesperson says ${ownStats.openFollowupsCount} open follow-ups, expected 3`);
  if (ownStats.pendingFollowupsScope !== 'all' || ownStats.pendingFollowupsCount !== own.everyoneDueCount) wrong.push(`the card of the salesperson says ${ownStats.pendingFollowupsCount} of ${ownStats.pendingFollowupsScope}`);
  if (readerStats.pendingFollowupsScope !== 'mine' || readerStats.pendingFollowupsCount !== 0 || readerStats.openFollowupsCount !== 0) wrong.push(`the reader's follow-ups are ${JSON.stringify([readerStats.pendingFollowupsScope, readerStats.pendingFollowupsCount, readerStats.openFollowupsCount])}`);

  // v12 late projects: planned or running past the last day; that day itself, a stopped or finished one and one without a day are not late
  const planner = await h.sessionWith(['projects.view', 'projects.create']);
  const lateBefore = (await only(planner, ['late_projects'], 'the planner')).late_projects;
  for (const [status, endDate] of [['in_progress', dayAfter(today, -1)], ['planned', dayAfter(today, -40)], ['in_progress', today], ['in_progress', ''], ['paused', dayAfter(today, -1)], ['completed', dayAfter(today, -1)], ['cancelled', dayAfter(today, -1)]]) {
    const [late] = await orm.insert(productionProjects).values({ projectCode: `MW-L-${h.tag}-${made.projects.length}`, title: `late ${h.tag}`, status, endDate }).returning({ id: productionProjects.id });
    made.projects.push(late.id);
  }
  const late = (await only(planner, ['late_projects'], 'the planner')).late_projects;
  grew('late projects', lateBefore, late, 2);
  if (late?.path !== '/projects?status=late') wrong.push(`the late projects open ${late?.path}`);
  const lateList = (await h.get('/api/projects?status=late&limit=1', planner)).body;
  if (lateList.total !== late?.count) wrong.push(`the project list holds ${lateList.total} late ones, the card says ${late?.count}`);
  const lateSearched = (await h.get(`/api/projects?status=late&search=${encodeURIComponent(`late ${h.tag}`)}`, planner)).body;
  if (lateSearched.total !== 2 || lateSearched.data.length !== 2 || lateSearched.statusCounts.paused !== 1) wrong.push(`the late ones of a search are ${lateSearched.total} of ${JSON.stringify(lateSearched.statusCounts)}, expected 2`);

  // approvals: a proforma sent to the warehouse step waits for the keeper of that step
  const seller = await h.sessionWith(['documents.view', 'documents.create', 'documents.edit', 'workflow.view', 'workflow.execute']);
  // steps other tests left open for anyone with these keys
  const waitedFor = (await work(seller)).find(r => r.key === 'approvals')?.count ?? 0;
  const proforma = await draftSalesDocument(h, 'proforma');
  made.documents.push(proforma);
  const flow = await h.start({ workflowCode: 'DOC_APPROVAL_WORKFLOW', entityType: 'document', entityId: proforma }, seller);
  made.flows.push(Number(flow.body?.data?.id));
  // before it is sent it waits for its maker, who sends it and approves nothing
  const toSend = (await only(seller, ['approvals'], 'the seller')).approvals;
  if (toSend?.count !== waitedFor + 1 || toSend.toSend !== 1) wrong.push(`the seller has ${toSend?.count} in the inbox and ${toSend?.toSend} to send, expected ${waitedFor + 1} and 1`);
  // who may also approve that step directly still only has to send their own
  const manager = await h.sessionWith(['documents.view', 'documents.create', 'documents.edit', 'documents.finalize', 'workflow.view', 'workflow.execute', 'workflow.admin']);
  const managed = await draftSalesDocument(h, 'proforma');
  made.documents.push(managed);
  const managedFlow = await h.start({ workflowCode: 'DOC_APPROVAL_WORKFLOW', entityType: 'document', entityId: managed }, manager);
  made.flows.push(Number(managedFlow.body?.data?.id));
  const managerRow = (await work(manager)).find(r => r.key === 'approvals');
  if (managerRow?.toSend !== 1) wrong.push(`a workflow admin has ${managerRow?.toSend} of ${managerRow?.count} to send, expected their own proforma`);
  const walked = await h.walk(Number(flow.body?.data?.id), ['submit_to_warehouse'], seller);
  if (walked[0] !== 200) throw new Error(`the proforma was not sent to the warehouse: ${flow.status} ${walked.join(',')}`);
  const waiting = (await only(approver, ['approvals'], 'the approver')).approvals;
  grew('approvals', before.approvals, waiting, 1);
  if (waiting?.toSend) wrong.push(`the approver has ${waiting.toSend} to send`);
  const inbox = await h.get('/api/workflow/tasks/my-tasks?status=pending', approver);
  if (inbox.body.total !== waiting?.count) wrong.push(`the inbox holds ${inbox.body.total}, the card says ${waiting?.count}`);

  // workshop: the worker's own open rows without a report under review
  const [person] = await orm.insert(personnel).values({ fullName: `MW worker ${h.tag}`, userId: worker.userId }).returning({ id: personnel.id });
  made.personnel.push(person.id);
  const [project] = await orm.insert(productionProjects).values({ projectCode: `MW-${h.tag}`, title: 'my work', status: 'in_progress' }).returning({ id: productionProjects.id });
  made.projects.push(project.id);
  const [stage] = await orm.insert(projectStages).values({ projectId: project.id, title: 'my work', stageOrder: 1 }).returning({ id: projectStages.id });
  const [task] = await orm.insert(pieceworkTasks).values({ code: `MW-${h.tag}`, title: `MW task ${h.tag}` }).returning({ id: pieceworkTasks.id });
  made.tasks.push(task.id);
  const row = (id: string, assignedPersonnelId: number) => ({ id, taskId: task.id, taskTitle: id, assignedPersonnelId, quantity: 2 });
  await orm.update(productionProjects).set({
    stageSchedules: { [stage.id]: { p: { productId: 'p', productName: 'p', tasks: [row('a', person.id), row('b', person.id), row('c', person.id), row('d', person.id + 1), { ...row('e', person.id), quantity: 0 }] } } },
  }).where(eq(productionProjects.id, project.id));
  await orm.insert(workshopTaskReports).values({ projectId: project.id, stageId: stage.id, productId: 'p', rowId: 'b', personnelId: person.id, taskId: task.id, quantity: 1, createdById: worker.userId });
  const mine = (await only(worker, ['workshop_tasks'], 'the worker')).workshop_tasks;
  const cards = (await h.get('/api/workshop/my-tasks', worker)).body.tasks as WorkshopTaskCard[];
  const toReport = cards.filter(canReportTask).length;
  if (mine?.count !== 2 || toReport !== 2 || !showsOnlyToReport(String(mine.path).slice('/workshop'.length))) {
    wrong.push(`the worker has ${mine?.count} rows at ${mine?.path}, the page holds ${toReport} to report, expected 2`);
  }

  // a number that cannot be read leaves the other rows
  const all = new Set(MY_WORK_ROWS.map(r => r.key));
  const broken = await myWork({ id: -1, role: 'admin' }, all, { ...COUNTS, due_cheques: () => Promise.reject(new Error('my-work test')) });
  const missing = broken.filter(r => r.count === null).map(r => `${r.key} ${r.path}`).join(',');
  if (missing !== 'due_cheques /accounting/cheques' || broken.length !== 8) wrong.push(`with one failing number the rows were ${JSON.stringify(broken)}`);

  // the system admin sees every number of the office, and no workshop row without a personnel file
  const admin = (await work()).map(r => r.key).join(',');
  if (admin !== 'approvals,due_followups,team_followups,late_projects,draft_vouchers,due_cheques,open_requisitions,reorder_items') wrong.push(`the system admin got [${admin}]`);
  return wrong;
}
