import { createHash } from 'node:crypto';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import type { DbExecutor } from '../../db/drizzle.js';
import { pieceworkPersonnelRates, pieceworkTasks, taskCategories } from '../../db/schema.js';
import { BadRequestError, ConflictError, ValidationError } from '../../errors/customErrors.js';
import { fin } from '../../lib/financialDecimal.js';
import { money } from '../../lib/money.js';
import { DECIMAL_INPUT_MAX_WHOLE_DIGITS, decimalTextScaleIssue } from '../../lib/numericInput.js';
import { parsePieceworkRate } from '../../lib/piecework/pieceworkRate.js';
import {
  NEW_TASK_DEFAULTS, readTaskImportCells, replaceNeedsWholeFile, type TaskImportCells, type TaskImportChange, type TaskImportField, type TaskImportMode,
  type TaskImportPlanRow, type TaskImportPreview, type TaskImportRemoval,
} from '../../lib/piecework/taskImport.js';
import { formatPersianNumber } from '../../utils/persianNumber.js';
import {
  allocatePieceworkTaskCode, loadTakenPieceworkTaskNumbers, markPieceworkTaskCodeTaken, pieceworkTaskCodeConflictError, pieceworkTaskCodeKey,
  toPieceworkTaskCodeError,
} from './taskCode.js';
import { recordTaskRateHistory } from './taskRateHistory.js';

/**
 * v12 full review, package 5: the piecework task Excel import as a plan. The preview shows the plan and the import carries
 * out the same plan, so the user reads «از … به …» and the tasks a full replacement removes before anything is saved.
 *
 * Before, a full replacement deleted every task and made new ones: the tasks got new ids, so the personal rate of every
 * colleague was lost (work went on at the base rate) and the project schedules pointed at removed tasks. And an empty cell
 * was a value: an empty rate cell set the base rate of an existing task to zero, an empty unit to «عدد».
 */

type TaskRow = typeof pieceworkTasks.$inferSelect;
type TaskValues = Record<TaskImportField, string>;

/** A task as the rows of the file see it: a live one, or one an earlier row of the file makes */
interface PlannedTask {
  id: number | null;
  code: string;
  values: TaskValues;
  personalRates: number;
  rows: number[];
}

interface PlannedRow {
  shown: TaskImportPlanRow;
  task: PlannedTask | null;
}

export interface TaskImportFile {
  rows: ReadonlyArray<Record<string, unknown>>;
  mode?: TaskImportMode;
  /** the sheet's own number of each row, which the messages name; an empty row of the sheet is not sent */
  rowNumbers?: readonly number[];
}

export interface TaskImportPlan {
  rows: PlannedRow[];
  removed: TaskImportRemoval[];
}

const rateText = (rate: { toString(): string } | null | undefined): string => fin((rate ?? 0).toString()).round(4).toString();
const titleKey = (title: string): string => title.trim().toLowerCase();
/** a stored text as the export writes it and `readTaskImportCells` reads it back, so an untouched row changes nothing */
const storedText = (value: string | null, whenEmpty = ''): string => String(value ?? '').replace(/\r\n?/g, '\n').trim() || whenEmpty;
const FIELDS: readonly TaskImportField[] = ['title', 'category', 'defaultRate', 'unit', 'description'];

async function liveTasks(tx: DbExecutor, lock: boolean): Promise<TaskRow[]> {
  const query = tx.select().from(pieceworkTasks).where(eq(pieceworkTasks.isDeleted, 0)).orderBy(asc(pieceworkTasks.id));
  return await (lock ? query.for('update') : query);
}

async function personalRateCounts(tx: DbExecutor): Promise<Map<number, number>> {
  const rows = await tx.select({ taskId: pieceworkPersonnelRates.taskId, count: sql<number>`count(*)::int` }).from(pieceworkPersonnelRates)
    .where(eq(pieceworkPersonnelRates.isDeleted, 0)).groupBy(pieceworkPersonnelRates.taskId);
  return new Map(rows.map(r => [r.taskId, Number(r.count)]));
}

/** The tasks a row can name, growing with the tasks the file itself makes */
class TaskIndex {
  readonly tasks: PlannedTask[] = [];
  private readonly byCode = new Map<string, PlannedTask[]>();
  private readonly byTitle = new Map<string, PlannedTask[]>();

  constructor(
    rows: readonly TaskRow[],
    personalRates: ReadonlyMap<number, number>,
    /** every code written in the file (`pieceworkTaskCodeKey`) */
    readonly fileCodes: ReadonlySet<string>,
  ) {
    for (const t of rows) {
      this.add({
        id: t.id,
        code: t.code,
        values: {
          title: storedText(t.title), category: storedText(t.category, NEW_TASK_DEFAULTS.category), defaultRate: rateText(t.defaultRate),
          unit: storedText(t.unit, NEW_TASK_DEFAULTS.unit), description: storedText(t.description),
        },
        personalRates: personalRates.get(t.id) ?? 0,
        rows: [],
      });
    }
  }

  /** more than one only in older data, where two live tasks already shared a code when the unique index came */
  ofCode(code: string): PlannedTask[] {
    return code ? this.byCode.get(pieceworkTaskCodeKey(code)) ?? [] : [];
  }

  ofTitle(title: string): PlannedTask[] {
    return title ? this.byTitle.get(titleKey(title)) ?? [] : [];
  }

  add(task: PlannedTask): void {
    this.tasks.push(task);
    if (task.code) this.byCode.set(pieceworkTaskCodeKey(task.code), [...this.ofCode(task.code), task]);
    this.byTitle.set(titleKey(task.values.title), [...this.ofTitle(task.values.title), task]);
  }

  /** The rows below see the task as this row leaves it */
  change(task: PlannedTask, changes: readonly TaskImportChange[]): void {
    this.byTitle.set(titleKey(task.values.title), this.ofTitle(task.values.title).filter(t => t !== task));
    for (const change of changes) task.values[change.field] = change.to;
    this.byTitle.set(titleKey(task.values.title), [...this.ofTitle(task.values.title), task]);
  }
}

function refused(row: number, cells: TaskImportCells, error: string): PlannedRow {
  return { shown: { row, code: cells.code, title: cells.title, action: 'refused', changes: [], error, notes: [] }, task: null };
}

/** v9.0.279 (TD-813): a text or negative rate refuses its row; an empty cell is no rate, and an explicit 0 is one */
function rateCell(cells: TaskImportCells): { value?: string; error?: string } {
  const parsed = parsePieceworkRate(cells.rate, 'نرخ پایه');
  if (!parsed.ok) return { error: parsed.message };
  if (parsed.value === undefined) return {};
  if (decimalTextScaleIssue(parsed.value) === 'size') return { error: `نرخ پایه حداکثر ${formatPersianNumber(DECIMAL_INPUT_MAX_WHOLE_DIGITS)} رقم دارد` };
  return { value: rateText(parsed.value) };
}

const personalRatesNote = (count: number) =>
  `${formatPersianNumber(count)} همکار برای این کار نرخ شخصی دارند؛ نرخ شخصی‌شان با این فایل عوض نمی‌شود.`;

function planExistingTask(row: number, cells: TaskImportCells, rate: string | undefined, task: PlannedTask, index: TaskIndex): PlannedRow {
  const filled: Partial<TaskValues> = {
    title: cells.title || undefined, category: cells.category || undefined, defaultRate: rate, unit: cells.unit || undefined, description: cells.description || undefined,
  };
  const changes: TaskImportChange[] = FIELDS.flatMap(field => {
    const to = filled[field];
    return to === undefined || to === task.values[field] ? [] : [{ field, from: task.values[field], to }];
  });
  const notes: string[] = [];
  if (task.rows.length > 0) notes.push(`این کار در ردیف ${task.rows.map(n => formatPersianNumber(n)).join(' و ')} همین فایل هم آمده است؛ ردیف پایین‌تر می‌ماند.`);
  if (task.personalRates > 0 && changes.some(c => c.field === 'defaultRate')) notes.push(personalRatesNote(task.personalRates));
  task.rows.push(row);
  index.change(task, changes);
  return { shown: { row, code: task.code, title: task.values.title, action: changes.length > 0 ? 'update' : 'none', changes, notes }, task };
}

function planNewTask(row: number, cells: TaskImportCells, rate: string | undefined, index: TaskIndex): PlannedRow {
  if (!cells.title) return refused(row, cells, 'عنوان کار خالی است');
  const values: TaskValues = {
    title: cells.title, category: cells.category || NEW_TASK_DEFAULTS.category, defaultRate: rate ?? '0', unit: cells.unit || NEW_TASK_DEFAULTS.unit,
    description: cells.description,
  };
  const task: PlannedTask = { id: null, code: cells.code, values, personalRates: 0, rows: [row] };
  index.add(task);
  return {
    shown: {
      row, code: cells.code, title: cells.title, action: 'create', changes: FIELDS.filter(f => values[f]).map(field => ({ field, from: null, to: values[field] })),
      notes: rate === undefined ? ['نرخ پایه خالی است و صفر ثبت می‌شود.'] : [],
    },
    task,
  };
}

/** A written code no task has is another task to the user; before, such a row changed the task that only shared its title. A
 * task the file names by its own code is certainly another one, so two tasks of one title come back from their export */
function titleTakenMessage(code: string, sameTitle: readonly PlannedTask[]): string {
  const holders = sameTitle.map(t => (t.code ? `کد «${t.code}»` : t.id === null ? `ردیف ${t.rows.map(n => formatPersianNumber(n)).join(' و ')} همین فایل` : 'بی کد')).join('، ');
  const same = sameTitle.every(t => t.code) ? 'کد خودش را بنویسید' : 'خانهٔ کد را خالی بگذارید';
  return `کد «${code}» ثبت نشده است، ولی کاری با همین عنوان هست (${holders}). اگر همان کار است، ${same}؛ اگر کار دیگری است، عنوان دیگری بنویسید`;
}

function planRow(row: number, cells: TaskImportCells, mode: TaskImportMode, index: TaskIndex): PlannedRow {
  const rate = rateCell(cells);
  if (rate.error) return refused(row, cells, rate.error);
  const owners = index.ofCode(cells.code);
  if (mode === 'append') {
    const [owner] = owners;
    if (!owner) return planNewTask(row, cells, rate.value, index);
    // TD-246: append never writes over a task; one used code refuses the whole file
    const where = owner.id === null ? ' (در ردیف دیگری از همین فایل)' : '';
    const base = pieceworkTaskCodeConflictError(cells.code, owner.values.title);
    throw new ConflictError(`ردیف ${row} فایل اکسل${where}: ${base.message} هیچ ردیفی ثبت نشد.`, { code: cells.code, row });
  }
  if (owners.length > 1) {
    const ofTitle = owners.filter(t => titleKey(t.values.title) === titleKey(cells.title));
    if (ofTitle.length === 1) return planExistingTask(row, cells, rate.value, ofTitle[0], index);
    return refused(row, cells, `${formatPersianNumber(owners.length)} کار با کد «${cells.code}» ثبت شده است و این ردیف معلوم نمی‌کند کدام است؛ اول کد یکی از آن‌ها را در فهرست کارها عوض کنید و خروجی تازه بگیرید`);
  }
  const named = owners.length === 1 ? owners : index.ofTitle(cells.title);
  if (cells.code && owners.length === 0) {
    const unnamed = named.filter(t => !t.code || !index.fileCodes.has(pieceworkTaskCodeKey(t.code)));
    return unnamed.length > 0 ? refused(row, cells, titleTakenMessage(cells.code, unnamed)) : planNewTask(row, cells, rate.value, index);
  }
  if (named.length > 1) {
    return refused(row, cells, `${formatPersianNumber(named.length)} کار با این عنوان ثبت شده است؛ کد کار را هم بنویسید تا معلوم شود کدام است`);
  }
  return named.length === 1 ? planExistingTask(row, cells, rate.value, named[0], index) : planNewTask(row, cells, rate.value, index);
}

/**
 * What the file would do, without writing anything:
 * - `upsert`: a row changes the live task of its code, or without one the task of its title; else it makes a task.
 * - `replace`: the same, and the live tasks no row names leave the list. The named ones stay the same tasks.
 * - `append`: every row makes a task; a code in use refuses the file.
 */
export async function planTaskImport(tx: DbExecutor, file: TaskImportFile, lock: boolean): Promise<TaskImportPlan> {
  const { rows, mode = 'upsert', rowNumbers } = file;
  const cellsOf = rows.map(readTaskImportCells);
  const fileCodes = new Set(cellsOf.filter(c => c.code).map(c => pieceworkTaskCodeKey(c.code)));
  const index = new TaskIndex(await liveTasks(tx, lock), await personalRateCounts(tx), fileCodes);
  const planned: PlannedRow[] = [];
  cellsOf.forEach((cells, i) => {
    if (!cells.isEmpty) planned.push(planRow(rowNumbers?.[i] ?? i + 1, cells, mode, index));
  });
  if (planned.length === 0) throw new BadRequestError('فایل اکسل ردیفی برای ثبت ندارد.');
  const removed = mode === 'replace' && !replaceNeedsWholeFile(mode, planned.map(p => p.shown))
    ? index.tasks.filter(t => t.id !== null && t.rows.length === 0).map(t => ({ id: Number(t.id), code: t.code, title: t.values.title, personalRates: t.personalRates }))
    : [];
  return { rows: planned, removed };
}

export function previewOfTaskImport(plan: TaskImportPlan, mode: TaskImportMode): TaskImportPreview {
  const rows = plan.rows.map(r => r.shown);
  const done = [mode, plan.rows.map(r => [r.task?.id ?? null, r.shown.row, r.shown.code, r.shown.title, r.shown.action, r.shown.changes]), plan.removed.map(t => t.id)];
  return { rows, removed: plan.removed, fingerprint: createHash('sha256').update(JSON.stringify(done)).digest('hex').slice(0, 32) };
}

interface ImportUser {
  userId?: number;
  username?: string;
}

async function updateTask(tx: DbExecutor, task: PlannedTask, changes: readonly TaskImportChange[], user: ImportUser): Promise<void> {
  const to = Object.fromEntries(changes.map(c => [c.field, c.to])) as Partial<TaskValues>;
  const { defaultRate, ...texts } = to;
  const [saved] = await tx.update(pieceworkTasks).set({ ...texts, ...(defaultRate === undefined ? {} : { defaultRate: money(defaultRate) }) })
    .where(eq(pieceworkTasks.id, Number(task.id))).returning();
  const rate = changes.find(c => c.field === 'defaultRate');
  if (!rate && to.title === undefined) return;
  const oldRate = rate ? money(rate.from ?? 0) : money(saved.defaultRate ?? 0);
  await recordTaskRateHistory({
    taskId: saved.id, taskCode: saved.code, taskTitle: saved.title, oldRate, newRate: money(saved.defaultRate ?? 0), changeType: 'excel_import',
    reason: rate ? `تغییر نرخ پایه از اکسل (از ${oldRate.toLocaleString()} به ${money(rate.to).toLocaleString()})` : 'به‌روزرسانی عنوان از اکسل',
    ...user,
  }, tx);
}

async function createTask(tx: DbExecutor, task: PlannedTask, changes: readonly TaskImportChange[], takenNumbers: Set<string>, user: ImportUser): Promise<void> {
  // the values of the task's first row; a later row of the file for the same task updates it after this
  const values = { ...NEW_TASK_DEFAULTS, description: '', defaultRate: '0', title: '', ...Object.fromEntries(changes.map(c => [c.field, c.to])) } as TaskValues;
  // TD-243: an automatic code comes from the atomic sequence, only for a row that really makes a task
  if (!task.code) task.code = await allocatePieceworkTaskCode(tx, takenNumbers);
  let saved: TaskRow;
  try {
    [saved] = await tx.insert(pieceworkTasks).values({ ...values, code: task.code, defaultRate: money(values.defaultRate), isActive: 1, isDeleted: 0 }).returning();
  } catch (err) {
    throw toPieceworkTaskCodeError(err, task.code);
  }
  task.id = saved.id;
  await recordTaskRateHistory({
    taskId: saved.id, taskCode: saved.code, taskTitle: saved.title, oldRate: 0, newRate: saved.defaultRate ?? 0, changeType: 'excel_import', reason: 'ورود از فایل اکسل', ...user,
  }, tx);
}

async function removeTasks(tx: DbExecutor, removed: readonly TaskImportRemoval[], user: ImportUser): Promise<void> {
  if (removed.length === 0) return;
  const rows = await tx.update(pieceworkTasks).set({ isDeleted: 1 })
    .where(and(inArray(pieceworkTasks.id, removed.map(t => t.id)), eq(pieceworkTasks.isDeleted, 0))).returning();
  for (const row of rows) {
    await recordTaskRateHistory({
      taskId: row.id, taskCode: row.code, taskTitle: row.title, oldRate: row.defaultRate ?? 0, newRate: row.defaultRate ?? 0, changeType: 'archived',
      reason: 'در فایل جایگزینی کامل اکسل نبود', ...user,
    }, tx);
  }
}

/** Carries out the plan in the caller's transaction; a file that would now do something else than the preview is refused */
export async function applyTaskImport(tx: DbExecutor, plan: TaskImportPlan, mode: TaskImportMode, user: ImportUser): Promise<void> {
  if (replaceNeedsWholeFile(mode, plan.rows.map(r => r.shown))) {
    throw new ValidationError('جایگزینی کامل با فایلی که ردیف نادرست دارد انجام نمی‌شود؛ ردیف‌های نادرست را اصلاح کنید.', undefined, 'PIECEWORK_TASK_IMPORT_REPLACE_REFUSED_ROWS');
  }
  await removeTasks(tx, plan.removed, user);
  // the codes the file itself names are taken too, so an automatic code never meets a later row
  const takenNumbers = await loadTakenPieceworkTaskNumbers(tx);
  for (const { task } of plan.rows) if (task?.code) markPieceworkTaskCodeTaken(takenNumbers, task.code);
  const categories = new Set<string>();
  for (const { shown, task } of plan.rows) {
    if (!task) continue;
    if (shown.action === 'create') await createTask(tx, task, shown.changes, takenNumbers, user);
    if (shown.action === 'update') await updateTask(tx, task, shown.changes, user);
    const category = shown.changes.find(c => c.field === 'category')?.to;
    if (category && category !== NEW_TASK_DEFAULTS.category) categories.add(category);
  }
  // OBS-R2-50: a category that cannot be written refuses the import (a swallowed error left the transaction aborted)
  for (const name of categories) {
    await tx.insert(taskCategories).values({ name, description: 'دسته‌بندی کاری ایجادشده از طریق واردات اکسل' }).onConflictDoNothing();
  }
}
