import { and, asc, eq, sql } from 'drizzle-orm';
import { orm } from '../../db/drizzle.js';
import { activityLogs, pieceworkTaskRateHistory, pieceworkTasks } from '../../db/schema.js';
import { fin } from '../../lib/financialDecimal.js';
import { money } from '../../lib/money.js';
import type { TaskImportMode, TaskImportPlanRow, TaskImportPreview } from '../../lib/piecework/taskImport.js';
import { PieceworkService } from '../../services/piecework.service.js';
import { savePersonnelRate } from '../../services/piecework/personnelRate.js';
import { TASK_IMPORT_URL, importTaskFile } from '../fixtures/taskImport.js';
import { newWorker } from '../invariants/payrollScenarios.js';
import type { TestCaseResult } from '../types.js';
import { type ShouldRun, assertNoProblems, inFiscalSandbox, runCase, sandboxAdminClient } from './fiscalClosingTests.js';

/**
 * Full review fixes, package 5: the piecework task Excel import on real Express routes and PostgreSQL. On v12.6.3 a full
 * replacement gave every task a new id, so the personal rates were lost, and an empty cell overwrote the stored value.
 */

let seq = 0;
const tag = (prefix: string) => `ERP-TEST-MARKER ${prefix} ${Date.now().toString(36)}${++seq}`;
const codeTag = () => `TI-${Date.now().toString(36)}${++seq}`.toUpperCase();
type Row = Record<string, unknown>;
type Task = typeof pieceworkTasks.$inferSelect;

async function newTask(values: Partial<typeof pieceworkTasks.$inferInsert> = {}): Promise<Task> {
  const [row] = await orm.insert(pieceworkTasks).values({
    code: codeTag(), title: tag('task'), category: 'مونتاژ', defaultRate: money(35000), unit: 'جفت', description: 'شرح کار', ...values,
  }).returning();
  return row;
}

const taskOf = async (id: number): Promise<Task> => (await orm.select().from(pieceworkTasks).where(eq(pieceworkTasks.id, id)))[0];
const said = (t: Task) => `${t.title}|${t.category}|${fin(t.defaultRate ?? 0).toString()}|${t.unit}|${t.description}|${t.isActive}|${t.isDeleted}`;
/** the row the export writes for a task (`exportPieceworkTasksToExcel`) */
const exported = (t: Task): Row => ({
  'کد کار': t.code, 'عنوان کار': t.title, 'دسته‌بندی': t.category || 'سایر', 'نرخ پایه': fin(t.defaultRate ?? 0).toNumber(), 'واحد سنجش': t.unit || 'عدد', 'توضیحات': t.description || '', 'وضعیت': 'فعال',
});

async function setup() {
  const admin = await sandboxAdminClient();
  const preview = async (rows: Row[], mode: TaskImportMode = 'upsert'): Promise<TaskImportPreview> => {
    const res = await admin.post(`${TASK_IMPORT_URL}/preview`, { rows, mode });
    if (res.status !== 200) throw new Error(`the preview answered ${res.status} ${JSON.stringify(res.body).slice(0, 300)}`);
    return res.body as TaskImportPreview;
  };
  return { admin, preview, problems: [] as string[] };
}

const changesOf = (row: TaskImportPlanRow | undefined) => (row?.changes ?? []).map(c => `${c.field}: ${c.from ?? '-'} → ${c.to}`).join(', ');

async function replaceCase(): Promise<string> {
  const { admin, preview, problems } = await setup();
  const worker = await newWorker('task import worker');
  const [kept, dropped, inactive] = [await newTask(), await newTask({ defaultRate: money(8000) }), await newTask({ isActive: 0 })];
  for (const task of [kept, dropped]) {
    await orm.transaction(tx => savePersonnelRate(tx, { personnelId: worker, taskId: task.id, customRate: '50000' }, {}));
  }
  const rows: Row[] = [{ ...exported(kept), 'نرخ پایه': 40000 }, exported(inactive), { 'عنوان کار': tag('new task'), 'نرخ پایه': 1000 }];
  const shown = await preview(rows, 'replace');
  if (changesOf(shown.rows[0]) !== 'defaultRate: 35000 → 40000' || !shown.rows[0].notes.join().includes('نرخ شخصی')) problems.push(`the preview of the kept task: ${JSON.stringify(shown.rows[0])}`);
  if (JSON.stringify(shown.removed.map(t => [t.id, t.personalRates])) !== JSON.stringify([[dropped.id, 1]])) problems.push(`the preview removes ${JSON.stringify(shown.removed)}, expected only ${dropped.id} with one personal rate`);

  const res = await importTaskFile(admin, { rows, mode: 'replace' });
  if (res.status !== 200 || res.body.createdCount !== 1 || res.body.updatedCount !== 1 || res.body.removedCount !== 1) problems.push(`the replacement answered ${res.status} ${JSON.stringify(res.body)}`);
  const live = await orm.select({ id: pieceworkTasks.id }).from(pieceworkTasks).where(eq(pieceworkTasks.isDeleted, 0)).orderBy(asc(pieceworkTasks.id));
  if (live.length !== 3 || live[0].id !== kept.id || live[1].id !== inactive.id) problems.push(`the live tasks are ${live.map(t => t.id).join(',')}, expected ${kept.id}, ${inactive.id} and a new one`);
  if (fin((await taskOf(kept.id)).defaultRate ?? 0).toNumber() !== 40000) problems.push(`the kept task: ${said(await taskOf(kept.id))}`);
  if ((await taskOf(inactive.id)).isActive !== 0) problems.push('the import switched an inactive task on');
  const rate = fin(await PieceworkService.serverRate(orm, worker, kept.id)).toNumber();
  if (rate !== 50000) problems.push(`work of the colleague now goes at ${rate}, expected their own rate 50000`);
  const history = await orm.select().from(pieceworkTaskRateHistory).where(and(eq(pieceworkTaskRateHistory.taskId, dropped.id), eq(pieceworkTaskRateHistory.changeType, 'archived')));
  if (history.length !== 1) problems.push(`the removed task has ${history.length} «archived» history rows, expected 1`);
  const logs = await orm.select({ details: activityLogs.details, description: activityLogs.description }).from(activityLogs).where(eq(activityLogs.action, 'IMPORT'));
  const log = JSON.stringify(logs[0]);
  if (logs.length !== 1 || !log.includes(dropped.code) || !log.includes('40000')) problems.push(`the audit row does not name the changes: ${log}`);
  assertNoProblems(problems);
  return `task ${kept.id} kept its id and the personal rate 50000; only the task outside the file was removed`;
}

async function emptyCellsCase(): Promise<string> {
  const { admin, preview, problems } = await setup();
  const [task, zero, plain] = [await newTask(), await newTask(), await newTask({ category: null, unit: null, description: 'یک\r\nدو' })];
  const untouched = await preview([task, zero, plain].map(exported));
  if (untouched.rows.some(r => r.action !== 'none' || r.error)) problems.push(`an untouched export changes something: ${JSON.stringify(untouched.rows)}`);

  const newTitle = tag('new task');
  const rows: Row[] = [
    { 'کد کار': task.code, 'عنوان کار': task.title, 'دسته‌بندی': '', 'نرخ پایه': '', 'واحد سنجش': ' ', 'توضیحات': 'شرح تازه' },
    { 'کد کار': zero.code.toLowerCase(), 'نرخ پایه': 0 },
    { 'عنوان کار': newTitle },
    {},
    { 'کد کار': codeTag() },
    { 'عنوان کار': tag('long rate'), 'نرخ پایه': '123456789012345' },
  ];
  const res = await importTaskFile(admin, { rows });
  if (res.status !== 200 || res.body.createdCount !== 1 || res.body.updatedCount !== 2) problems.push(`the import answered ${res.status} ${JSON.stringify(res.body)}`);
  if ((res.body.errors as Array<{ row: number }>).map(e => e.row).join(',') !== '5,6') problems.push(`refused rows ${JSON.stringify(res.body.errors)}, expected 5 (no title) and 6 (too long a rate)`);
  const [after, afterZero] = [await taskOf(task.id), await taskOf(zero.id)];
  if (said(after) !== said({ ...task, description: 'شرح تازه' })) problems.push(`the empty cells changed the task: ${said(after)}`);
  if (said(afterZero) !== said({ ...zero, defaultRate: money(0) })) problems.push(`an explicit 0: ${said(afterZero)}`);
  const [created] = await orm.select().from(pieceworkTasks).where(eq(pieceworkTasks.title, newTitle));
  if (!created || said(created) !== `${newTitle}|سایر|0|عدد||1|0`) problems.push(`the new task: ${created && said(created)}`);
  assertNoProblems(problems);
  return 'an empty cell changed nothing, 0 changed the rate, a new task took the defaults';
}

/** Older data can hold two live tasks of one code, where the unique index could not be made */
async function sharedCodeCase(): Promise<string> {
  const { admin, preview, problems } = await setup();
  await orm.execute(sql`DROP INDEX uq_ptask_code_active`);
  const [first, plain] = [await newTask(), await newTask()];
  const second = await newTask({ code: first.code.toLowerCase(), defaultRate: money(9000) });
  const rows = [{ ...exported(first), 'نرخ پایه': 41000 }, exported(second), exported(plain)];
  const shown = await preview(rows, 'replace');
  if (shown.removed.length > 0 || shown.rows.map(r => r.action).join() !== 'update,none,none') problems.push(`the two tasks of one code: ${JSON.stringify(shown)}`);
  const res = await importTaskFile(admin, { rows, mode: 'replace' });
  if (res.status !== 200 || fin((await taskOf(first.id)).defaultRate ?? 0).toNumber() !== 41000 || said(await taskOf(second.id)) !== said(second)) problems.push(`the replacement: ${res.status} ${JSON.stringify(res.body)}, ${said(await taskOf(first.id))}, ${said(await taskOf(second.id))}`);

  // the sheet's own numbers stand in the messages, and a written code no task has never changes the task of the same title
  const [title, uncoded] = [tag('one title'), tag('uncoded')];
  const file = {
    rows: [
      { 'کد کار': first.code, 'نرخ پایه': 1 }, { 'کد کار': codeTag(), 'عنوان کار': plain.title, 'نرخ پایه': 2 },
      // two tasks of one title with their own codes, as an export of them writes
      { 'کد کار': codeTag(), 'عنوان کار': title }, { 'کد کار': codeTag(), 'عنوان کار': title },
      { 'عنوان کار': uncoded }, { 'عنوان کار': uncoded, 'نرخ پایه': 3 }, { 'کد کار': codeTag(), 'عنوان کار': uncoded },
    ],
    rowNumbers: [3, 5, 8, 9, 12, 13, 14],
  };
  const asked = await admin.post(`${TASK_IMPORT_URL}/preview`, file);
  const read = asked.body as TaskImportPreview;
  if (read.rows?.map(r => `${r.row} ${r.action}`).join() !== '3 refused,5 refused,8 create,9 create,12 create,13 update,14 refused') problems.push(`the rows read ${JSON.stringify(read)}`);
  else if (!read.rows[1].error?.includes(plain.code) || !read.rows[5].notes.join().includes('۱۲') || !read.rows[6].error?.includes('۱۲ و ۱۳')) problems.push(`the messages read ${JSON.stringify(read.rows)}`);
  const beside = await preview([exported(plain), { 'کد کار': codeTag(), 'عنوان کار': plain.title }]);
  if (beside.rows.map(r => r.action).join() !== 'none,create') problems.push(`a new code beside a task the file names by its own: ${JSON.stringify(beside.rows)}`);
  const other = await admin.post(`${TASK_IMPORT_URL}/preview`, { ...file, rowNumbers: [3] });
  if (other.status !== 400) problems.push(`row numbers of another file answered ${other.status}`);
  assertNoProblems(problems);
  return 'each task of the shared code took its own row; a row that fits both, or a new code with a used title, was refused by its sheet number';
}

async function previewCase(): Promise<string> {
  const { admin, preview, problems } = await setup();
  const [task, twinA, twinB] = [await newTask(), await newTask(), await newTask()];
  await orm.update(pieceworkTasks).set({ title: twinA.title }).where(eq(pieceworkTasks.id, twinB.id));
  const footprint = async () => JSON.stringify([
    (await orm.select().from(pieceworkTasks).orderBy(asc(pieceworkTasks.id))).map(said), (await orm.select({ id: pieceworkTaskRateHistory.id }).from(pieceworkTaskRateHistory)).length,
    (await orm.select({ id: activityLogs.id }).from(activityLogs).where(eq(activityLogs.action, 'IMPORT'))).length,
  ]);
  const before = await footprint();
  const rows: Row[] = [{ 'کد کار': task.code, 'نرخ پایه': '۴۱٬۰۰۰' }, { 'عنوان کار': twinA.title, 'نرخ پایه': 1 }];
  const shown = await preview(rows);
  if (changesOf(shown.rows[0]) !== 'defaultRate: 35000 → 41000') problems.push(`the preview: ${JSON.stringify(shown.rows[0])}`);
  if (shown.rows[1].action !== 'refused' || !shown.rows[1].error?.includes('کد کار')) problems.push(`a title of two tasks: ${JSON.stringify(shown.rows[1])}`);

  // a window from before the update sends no preview; a preview of an earlier moment is no longer true
  const blind = await admin.post(TASK_IMPORT_URL, { rows });
  if (blind.status !== 400) problems.push(`an import without the preview answered ${blind.status}`);
  const whole = await importTaskFile(admin, { rows, mode: 'replace' });
  if (whole.status !== 422) problems.push(`a full replacement with an unreadable row answered ${whole.status} ${JSON.stringify(whole.body).slice(0, 200)}`);
  if (await footprint() !== before) problems.push('a preview or a refused import wrote something');
  await orm.update(pieceworkTasks).set({ defaultRate: money(36000) }).where(eq(pieceworkTasks.id, task.id));
  const stale = await admin.post(TASK_IMPORT_URL, { rows, previewed: shown.fingerprint });
  if (stale.status !== 409 || stale.body.code !== 'PIECEWORK_TASK_IMPORT_CHANGED') problems.push(`a rate changed after the preview: ${stale.status} ${JSON.stringify(stale.body).slice(0, 200)}`);
  if (fin((await taskOf(task.id)).defaultRate ?? 0).toNumber() !== 36000) problems.push('the refused import wrote its rate');

  // the automatic code of a row never meets the code a later row of the file names
  const auto = await PieceworkService.createTask({ title: tag('last automatic code'), defaultRate: 1 });
  const next = `PW-${String(Number(auto.code.replace(/\D/g, '')) + 1).padStart(3, '0')}`;
  const titles = [tag('automatic'), tag('named')];
  const codes = await importTaskFile(admin, { rows: [{ 'عنوان کار': titles[0] }, { 'عنوان کار': titles[1], 'کد کار': next }] });
  const made = await orm.select({ title: pieceworkTasks.title, code: pieceworkTasks.code }).from(pieceworkTasks).where(eq(pieceworkTasks.isDeleted, 0));
  if (codes.status !== 200 || codes.body.createdCount !== 2 || made.find(t => t.title === titles[1])?.code !== next) problems.push(`an automatic code beside the named ${next}: ${codes.status} ${JSON.stringify(codes.body).slice(0, 200)}`);
  assertNoProblems(problems);
  return 'nothing written before the confirmation; a changed list, an unreadable row in a replacement and an import without preview were refused';
}

export async function runPieceworkTaskImportTests(shouldRun: ShouldRun): Promise<TestCaseResult[]> {
  const results: TestCaseResult[] = [];
  const cases: Array<[string, string, () => Promise<string>]> = [
    ['reg_piecework_import_replace_keeps_tasks_v12', 'v12 full review (package 5): a full replacement from Excel keeps the tasks the file names, with their ids and personal rates, and removes only the others', replaceCase],
    ['reg_piecework_import_empty_cells_v12', 'v12 full review (package 5): an empty cell of the task Excel file changes nothing, an explicit 0 is a rate, and an untouched export is no change', emptyCellsCase],
    ['reg_piecework_import_preview_v12', 'v12 full review (package 5): the task import saves only what its preview showed; without a preview or after a change it is refused', previewCase],
    ['reg_piecework_import_shared_code_v12', 'v12 full review (package 5): two older tasks of one code each take the row of their title and no replacement removes them; a new code beside a used title is refused', sharedCodeCase],
  ];
  for (const [id, name, run] of cases) {
    if (shouldRun(id, 'piecework', 'excel', 'package5', 'full-review')) await runCase(results, id, name, () => inFiscalSandbox(run));
  }
  return results;
}
