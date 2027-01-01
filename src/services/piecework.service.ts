import { eq, and } from 'drizzle-orm';
import { checkOccVersion, nextVersion } from '../lib/occHelper.js';
import { orm, type DbExecutor, type DbTransaction } from '../db/drizzle.js';
import { pieceworkTasks, pieceworkLogs, pieceworkPayrolls, productionProjects, taskCategories, workshopTaskReports } from '../db/schema.js';
import { NotFoundError, BadRequestError, ConflictError, ForbiddenError, ValidationError } from '../errors/customErrors.js';
import { requireStorageDate } from '../lib/storageDate.js';
import { PieceworkPayrollService } from './piecework/payroll.service.js';
import { lockEditableWorkLog, workLogFreeOfLivePayroll } from './piecework/workLogPayrollLink.js';
import { auditTaskCreated, auditTaskDeleted, auditTaskRestored, auditTasksCleared, auditTasksImported, auditTaskUpdated, auditWorkLogCreated, auditWorkLogDeleted, auditWorkLogUpdated, type AuditActor } from './piecework/pieceworkAudit.js';
import { activePersonnelRate, savePersonnelRate, type PersonnelRateInput, type RateActor } from './piecework/personnelRate.js';
import { assertLinkedRowQuantity, assertScheduleRowsFree, isScheduleLinkedLog, linkScheduleRows, lockProjectsOfLogMove, lockScheduleProjects, unlinkScheduleRow } from './piecework/scheduleRowLink.js';
import { syncScheduleProgress } from './piecework/scheduleProgressSync.js';
import { revertWorkshopReportsOfLog } from './piecework/workshopReportRevert.js';
import type { ScheduleRowRef } from '../lib/projects/scheduleWorkLog.js';
import { assertWorkLogParentsLive, assertWorkLogsWithinService, normalizeWorkLogEntries, workLogId, workLogManualRate, workLogQuantity, type WorkLogEntryInput } from './piecework/workLogEntry.js';
import {
  allocatePieceworkTaskCode,
  assertPieceworkTaskCodeAvailable,
  toPieceworkTaskCodeError,
} from './piecework/taskCode.js';
import { money } from '../lib/money.js';
import { fin, type DecimalValue, type FinancialDecimal } from '../lib/financialDecimal.js';
import { parsePieceworkRate } from '../lib/piecework/pieceworkRate.js';
import { taskImportCounts, type TaskImportPreview } from '../lib/piecework/taskImport.js';
import { applyTaskImport, planTaskImport, previewOfTaskImport, type TaskImportFile } from './piecework/taskExcelImport.js';
import { recordTaskRateHistory } from './piecework/taskRateHistory.js';
import { idempotentTransaction } from '../middleware/idempotency.js';
import { assertRecordVersion, recordVersionConflict } from './recordVersion.js';

// خواندن‌ها و چرخه فیش حقوقی در src/services/piecework/ (لایه سرویس روت piecework.routes.ts)
export { PieceworkReadService, type TaskListFilters, type WorkLogListFilters } from './piecework/pieceworkRead.service.js';
export { PayrollReadService, type PayrollListFilters, type PayrollLogItem } from './piecework/payrollRead.service.js';
export { PieceworkPayrollService, type GeneratePayrollInput } from './piecework/payroll.service.js';

export interface CreatePieceworkTaskInput {
  code?: string;
  title: string;
  category?: string;
  defaultRate?: number | string;
  unit?: string;
  description?: string;
  userId?: number;
  username?: string;
}

export interface UpdatePieceworkTaskInput {
  /** TD-246: کد جدید؛ خالی یا undefined یعنی کد فعلی بماند */
  code?: string;
  title?: string;
  category?: string;
  defaultRate?: number | string;
  unit?: string;
  description?: string;
  isActive?: boolean;
  version?: number;
  reason?: string;
  userId?: number;
  username?: string;
}

export interface CreatePieceworkLogInput extends WorkLogEntryInput {
  createdById?: number;
  createdByUsername?: string;
}

/** v9.0.279 (TD-813): نرخ پایه نامعتبر یا منفی ۴۲۲ است (سرویس هم بی طرح route آن را می‌سنجد)؛ خالی یعنی «داده نشده» */
function requireTaskRate(raw: unknown): string | undefined {
  const parsed = parsePieceworkRate(raw, 'نرخ پایه');
  if (!parsed.ok) throw new ValidationError(parsed.message, undefined, 'PIECEWORK_RATE_INVALID');
  return parsed.value;
}

export interface TaskImportResult {
  createdCount: number;
  updatedCount: number;
  unchangedCount: number;
  removedCount: number;
  totalProcessed: number;
  /** ردیفی از فایل اکسل که ثبت نشد، با شماره ردیف (از ۱) و دلیل فارسی */
  errors: Array<{ row: number; title: string; message: string }>;
}

// v10.2.35: its own transaction completes the request's resubmission key in the same commit (`idempotentTransaction`)
async function inTransaction<T>(externalTx: DbExecutor | undefined, fn: (tx: DbExecutor) => Promise<T>): Promise<T> {
  return externalTx ? fn(externalTx) : idempotentTransaction(fn);
}

/** A write that notifies (a reverted workshop report) runs only in a transaction, the caller's or its own */
async function inWriteTransaction<T>(externalTx: DbTransaction | undefined, fn: (tx: DbTransaction) => Promise<T>): Promise<T> {
  return externalTx ? fn(externalTx) : idempotentTransaction(fn);
}

export class PieceworkService {
  /** The task rate history row; written by `recordTaskRateHistory` in `./piecework/taskRateHistory.ts` */
  static readonly recordTaskRateHistory = recordTaskRateHistory;

  /**
   * Creates a new piecework task
   */
  static async createTask(
    input: CreatePieceworkTaskInput,
    executor?: DbExecutor,
    actor: AuditActor = {}
  ): Promise<typeof pieceworkTasks.$inferSelect> {
    // OBS-R2-50: the task and its history row in one transaction (a history error no longer leaves a task without history);
    // closing sweep (#294 review): its audit row too
    return inTransaction(executor, async (tx) => {
      const created = await PieceworkService.createTaskIn(input, tx);
      await auditTaskCreated(tx, created, { ...actor, userId: actor.userId ?? input.userId, username: actor.username || input.username });
      return created;
    });
  }

  private static async createTaskIn(
    input: CreatePieceworkTaskInput,
    executor: DbExecutor
  ): Promise<typeof pieceworkTasks.$inferSelect> {
    let taskCode = input.code ? String(input.code).trim() : '';
    if (!taskCode) {
      // TD-243: توالی اتمیک به‌جای COUNT(*)+1؛ شماره‌ای که کد موجودی دارد رد می‌شود
      taskCode = await allocatePieceworkTaskCode(executor);
    } else {
      // TD-246: کد دستی تکراری بین عناوین فعال پذیرفته نمی‌شود (ایندکس uq_ptask_code_active پشتیبان رقابت هم‌زمان است)
      await assertPieceworkTaskCodeAvailable(executor, taskCode);
    }

    let newTask: typeof pieceworkTasks.$inferSelect;
    try {
      [newTask] = await executor.insert(pieceworkTasks).values({
        code: taskCode,
        title: input.title.trim(),
        category: input.category ? String(input.category).trim() : 'سایر',
        defaultRate: money(requireTaskRate(input.defaultRate) ?? 0),
        unit: input.unit ? String(input.unit).trim() : 'عدد',
        description: input.description ? String(input.description).trim() : '',
        isActive: 1,
        isDeleted: 0
      }).returning();
    } catch (err) {
      throw toPieceworkTaskCodeError(err, taskCode);
    }

    await PieceworkService.recordTaskRateHistory({
      taskId: newTask.id,
      taskCode: newTask.code,
      taskTitle: newTask.title,
      oldRate: 0,
      newRate: newTask.defaultRate ?? 0,
      changeType: 'create',
      reason: 'تعریف اولیه عنوان کاری',
      userId: input.userId,
      username: input.username
    }, executor);

    return newTask;
  }

  /**
   * Updates an existing piecework task.
   * OBS-R2-50: the task row (locked), its rate history row and its audit row are written in one transaction, so a history or
   * audit error refuses the edit (the route wrote the audit row after commit and the history error was swallowed).
   */
  static async updateTask(
    id: number,
    input: UpdatePieceworkTaskInput,
    executor?: DbExecutor,
    actor: AuditActor = {}
  ): Promise<{ previous: typeof pieceworkTasks.$inferSelect; current: typeof pieceworkTasks.$inferSelect }> {
    return inTransaction(executor, async (tx) => {
      const [existing] = await tx.select().from(pieceworkTasks)
        .where(and(eq(pieceworkTasks.id, id), eq(pieceworkTasks.isDeleted, 0)))
        .for('update');
      if (!existing) {
        throw new NotFoundError('عنوان کاری یافت نشد');
      }

      assertRecordVersion(existing, input.version, `عنوان کاری «${existing.title}»`);

      const oldRate = money(existing.defaultRate ?? 0);
      const requestedRate = requireTaskRate(input.defaultRate);
      const newRate = requestedRate !== undefined ? money(requestedRate) : oldRate;
      const newTitle = input.title !== undefined ? String(input.title).trim() : existing.title;
      const requestedCode = input.code !== undefined ? String(input.code).trim() : '';
      const newCode = requestedCode || existing.code;
      // TD-246: تغییر کد به کدی که عنوان فعال دیگری دارد رد می‌شود
      if (newCode !== existing.code) await assertPieceworkTaskCodeAvailable(tx, newCode, id);

      let updated: typeof pieceworkTasks.$inferSelect | undefined;
      try {
        [updated] = await tx.update(pieceworkTasks).set({
          code: newCode,
          title: newTitle,
          category: input.category !== undefined ? String(input.category).trim() : existing.category,
          defaultRate: newRate,
          unit: input.unit !== undefined ? String(input.unit).trim() : existing.unit,
          description: input.description !== undefined ? String(input.description).trim() : existing.description,
          isActive: input.isActive !== undefined ? (input.isActive ? 1 : 0) : existing.isActive
        }).where(eq(pieceworkTasks.id, id)).returning();
      } catch (err) {
        throw toPieceworkTaskCodeError(err, newCode);
      }
      const current = updated || { ...existing, code: newCode, defaultRate: newRate, title: newTitle };

      if (!oldRate.equals(newRate)) {
        await PieceworkService.recordTaskRateHistory({
          taskId: id,
          taskCode: newCode,
          taskTitle: newTitle,
          oldRate,
          newRate,
          changeType: 'rate_change',
          reason: input.reason || `تغییر نرخ پایه از ${oldRate.toLocaleString()} به ${newRate.toLocaleString()}`,
          userId: input.userId,
          username: input.username
        }, tx);
      } else if (existing.title !== newTitle) {
        await PieceworkService.recordTaskRateHistory({
          taskId: id,
          taskCode: newCode,
          taskTitle: newTitle,
          oldRate,
          newRate,
          changeType: 'title_change',
          reason: `تغییر عنوان از «${existing.title}» به «${newTitle}»`,
          userId: input.userId,
          username: input.username
        }, tx);
      }

      await auditTaskUpdated(tx, existing, current, { req: actor.req, userId: actor.userId ?? input.userId, username: actor.username || input.username });
      return { previous: existing, current };
    });
  }

  /**
   * Soft deletes a piecework task
   */
  static async deleteTask(
    id: number,
    audit?: { userId?: number; username?: string },
    executor?: DbExecutor,
    actor: AuditActor = {}
  ): Promise<typeof pieceworkTasks.$inferSelect> {
    return inTransaction(executor, async (tx) => {
      const existing = await PieceworkService.deleteTaskIn(id, audit, tx);
      await auditTaskDeleted(tx, existing, { ...actor, ...audit });
      return existing;
    });
  }

  private static async deleteTaskIn(
    id: number,
    audit: { userId?: number; username?: string } | undefined,
    executor: DbExecutor
  ): Promise<typeof pieceworkTasks.$inferSelect> {
    const [existing] = await executor.select().from(pieceworkTasks).where(and(eq(pieceworkTasks.id, id), eq(pieceworkTasks.isDeleted, 0)));
    if (!existing) {
      throw new NotFoundError('عنوان کاری یافت نشد');
    }

    await executor.update(pieceworkTasks).set({ isDeleted: 1 }).where(eq(pieceworkTasks.id, id));

    await PieceworkService.recordTaskRateHistory({
      taskId: id,
      taskCode: existing.code,
      taskTitle: existing.title,
      oldRate: Number(existing.defaultRate) || 0,
      newRate: Number(existing.defaultRate) || 0,
      changeType: 'archived',
      reason: 'حذف/بایگانی عنوان کاری',
      userId: audit?.userId,
      username: audit?.username
    }, executor);

    return existing;
  }

  /**
   * Logs piecework work entries with rate auto-resolution
   * v9.0.280 (TD-812): every row is checked before anything is written (`normalizeWorkLogEntries`: positive ids, quantity above
   * zero or «hh:mm», non-negative manual rate, valid date) and personnel, task and project must be live; the whole batch is one
   * transaction, so a bad third row no longer leaves the first two saved.
   */
  static async logWorkEntries(
    items: CreatePieceworkLogInput[],
    executor?: DbExecutor,
    actor: AuditActor = {}
  ): Promise<number[]> {
    const entries = normalizeWorkLogEntries(items);
    return inTransaction(executor, async (tx) => {
      // v9.0.282 (TD-736): نخست ردیف پروژه‌های ردیف‌های برنامه FOR UPDATE، سپس والدها FOR SHARE
      const schedules = await lockScheduleProjects(tx, entries);
      const names = await assertWorkLogParentsLive(tx, entries);
      // v10.0.186 (TD-956): no log after the personnel's service end
      await assertWorkLogsWithinService(tx, entries);
      await assertScheduleRowsFree(tx, entries, schedules);
      const insertedIds: number[] = [];
      const links: Array<{ projectId: number; ref: ScheduleRowRef; logId: number }> = [];
      for (const [index, entry] of entries.entries()) {
        const { createdById, createdByUsername } = items[index];
        const finalRate: DecimalValue = entry.unitRate ?? await PieceworkService.serverRate(tx, entry.personnelId, entry.taskId);
        const totalAmt = fin(entry.quantity).multiply(finalRate);

        const [inserted] = await tx.insert(pieceworkLogs).values({
          personnelId: entry.personnelId,
          taskId: entry.taskId,
          projectId: entry.projectId,
          // v7.0.134 (TD-232): تاریخ کارکرد میلادی ISO در هر دو ستون
          date: entry.isoDate,
          dateIso: entry.isoDate,
          quantity: entry.quantity,
          unitRate: money(finalRate),
          totalAmount: money(totalAmt),
          notes: entry.notes,
          status: 'pending',
          createdById: createdById || null,
          createdByUsername: createdByUsername || 'سیستم',
          isDeleted: 0
        }).returning();

        insertedIds.push(inserted.id);
        // v9.0.285 (TD-810): یک ردیف ممیزی برای هر کارکرد، در همان تراکنش
        await auditWorkLogCreated(tx, inserted, { personnel: names.personnel.get(entry.personnelId), task: names.tasks.get(entry.taskId) }, actor);
        if (entry.scheduleRef && entry.projectId !== null) links.push({ projectId: entry.projectId, ref: entry.scheduleRef, logId: inserted.id });
      }
      await linkScheduleRows(tx, links, schedules);
      // 10.2 package 12 (D6): the linked rows' work now counts in each project's progress
      await syncScheduleProgress(tx, links.map(l => l.projectId), actor);
      return insertedIds;
    });
  }

  /** نرخ سرور برای کارکرد بی نرخ دستی: نرخ اختصاصی پرسنل برای آن کار، وگرنه نرخ پایه عنوان کار */
  static async serverRate(executor: DbExecutor, personnelId: number, taskId: number): Promise<DecimalValue> {
    // v9.0.284 (TD-809): تازه‌ترین نرخ فعال، همان که صفحه نرخ‌ها نشان می‌دهد (پیش‌تر نخستین ردیف بی ترتیب)
    const custom = await activePersonnelRate(executor, personnelId, taskId);
    if (custom) return custom.customRate;
    const [taskDef] = await executor.select().from(pieceworkTasks).where(eq(pieceworkTasks.id, taskId));
    return (taskDef && taskDef.defaultRate != null) ? taskDef.defaultRate : 0;
  }

  /** v12 full review, package 5: what the task Excel file would do, row by row; nothing is written */
  static async previewTaskImport(file: TaskImportFile): Promise<TaskImportPreview> {
    return previewOfTaskImport(await planTaskImport(orm, file, false), file.mode ?? 'upsert');
  }

  /** Imports piecework tasks from Excel rows (the plan in `./piecework/taskExcelImport.ts`) */
  static async importTasksFromExcel(
    data: TaskImportFile & {
      /** the fingerprint of the preview the user confirmed; a file that would now do something else is refused */
      previewed?: string;
      userId?: number;
      username?: string;
    },
    executor: DbExecutor = orm,
    actor: AuditActor = {}
  ): Promise<TaskImportResult> {
    const { rows, mode = 'upsert', rowNumbers, previewed, userId, username } = data;
    if (!Array.isArray(rows) || rows.length === 0) {
      throw new BadRequestError('فهرست ردیف‌های فایل اکسل خالی است');
    }

    // TD-246: ورود اکسل یکجاست؛ ردیفی که کد تکراری دارد کل فایل را رد می‌کند و هیچ ردیفی ثبت نمی‌شود
    // (روی تراکنش فراخواننده، savepoint)
    const importRows = async (tx: DbTransaction) => {
      const plan = await planTaskImport(tx, { rows, mode, rowNumbers }, true);
      const preview = previewOfTaskImport(plan, mode);
      if (previewed !== undefined && previewed !== preview.fingerprint) {
        throw new ConflictError('پس از پیش‌نمایش، عناوین کاری در سامانه عوض شده است. چیزی ثبت نشد؛ پیش‌نمایش تازه را ببینید و دوباره تأیید کنید.', undefined, 'PIECEWORK_TASK_IMPORT_CHANGED');
      }
      await applyTaskImport(tx, plan, mode, { userId, username });
      const counts = taskImportCounts(preview);
      await auditTasksImported(tx, preview, mode, { ...actor, userId: actor.userId ?? userId, username: actor.username || username });
      return {
        createdCount: counts.created,
        updatedCount: counts.updated,
        unchangedCount: counts.unchanged,
        removedCount: counts.removed,
        totalProcessed: counts.created + counts.updated,
        errors: preview.rows.filter(r => r.action === 'refused').map(r => ({ row: r.row, title: r.title, message: r.error ?? '' })),
      };
    };
    // v10.2.35 (#353 review L1): its own transaction completes the request's resubmission key in the same commit
    return executor === orm ? await idempotentTransaction(importRows) : await executor.transaction(importRows);
  }

  /**
   * Soft deletes all piecework tasks
   */
  static async clearAllTasks(
    audit?: { userId?: number; username?: string },
    executor?: DbExecutor,
    actor: AuditActor = {}
  ): Promise<number> {
    return inTransaction(executor, async (tx) => {
      const taskIds = await PieceworkService.clearAllTasksIn(audit, tx);
      await auditTasksCleared(tx, taskIds, { ...actor, ...audit });
      return taskIds.length;
    });
  }

  private static async clearAllTasksIn(
    audit: { userId?: number; username?: string } | undefined,
    executor: DbExecutor
  ): Promise<number[]> {
    const deleted = await executor.update(pieceworkTasks)
      .set({ isDeleted: 1 })
      .where(eq(pieceworkTasks.isDeleted, 0))
      .returning({ id: pieceworkTasks.id, title: pieceworkTasks.title, code: pieceworkTasks.code, defaultRate: pieceworkTasks.defaultRate });

    for (const d of deleted) {
      await PieceworkService.recordTaskRateHistory({
        taskId: d.id,
        taskCode: d.code,
        taskTitle: d.title,
        oldRate: Number(d.defaultRate) || 0,
        newRate: Number(d.defaultRate) || 0,
        changeType: 'archived',
        reason: 'پاکسازی کلی عناوین کاری',
        userId: audit?.userId,
        username: audit?.username
      }, executor);
    }

    return deleted.map(d => d.id);
  }

  /**
   * Restores an archived piecework task
   */
  static async restoreTask(
    id: number,
    audit?: { userId?: number; username?: string },
    executor?: DbExecutor,
    actor: AuditActor = {}
  ): Promise<typeof pieceworkTasks.$inferSelect> {
    return inTransaction(executor, async (tx) => {
      const existing = await PieceworkService.restoreTaskIn(id, audit, tx);
      await auditTaskRestored(tx, existing, { ...actor, ...audit });
      return existing;
    });
  }

  private static async restoreTaskIn(
    id: number,
    audit: { userId?: number; username?: string } | undefined,
    executor: DbExecutor
  ): Promise<typeof pieceworkTasks.$inferSelect> {
    const [existing] = await executor.select().from(pieceworkTasks).where(eq(pieceworkTasks.id, id));
    if (!existing) {
      throw new NotFoundError('عنوان کاری یافت نشد');
    }

    // TD-246: عنوان حذف‌شده‌ای که کدش اکنون مال عنوان فعال دیگری است بازیابی نمی‌شود
    await assertPieceworkTaskCodeAvailable(executor, existing.code, id);
    try {
      await executor.update(pieceworkTasks).set({ isDeleted: 0, isActive: 1 }).where(eq(pieceworkTasks.id, id));
    } catch (err) {
      throw toPieceworkTaskCodeError(err, existing.code);
    }

    await PieceworkService.recordTaskRateHistory({
      taskId: id,
      taskCode: existing.code,
      taskTitle: existing.title,
      oldRate: Number(existing.defaultRate) || 0,
      newRate: Number(existing.defaultRate) || 0,
      changeType: 'restored',
      reason: 'بازیابی عنوان کاری از بایگانی',
      userId: audit?.userId,
      username: audit?.username
    }, executor);

    return existing;
  }

  /**
   * Creates a new task category or reactivates existing soft-deleted one
   */
  static async createCategory(
    data: { name: string; description?: string },
    executor: DbExecutor = orm
  ): Promise<typeof taskCategories.$inferSelect> {
    const catName = String(data.name).trim();
    if (!catName) {
      throw new BadRequestError('نام دسته‌بندی کاری الزامی است');
    }

    const [existing] = await executor.select().from(taskCategories).where(and(eq(taskCategories.name, catName), eq(taskCategories.isDeleted, 0)));
    if (existing) {
      throw new BadRequestError('این دسته‌بندی کاری قبلاً ثبت شده است');
    }

    const [deletedExisting] = await executor.select().from(taskCategories).where(and(eq(taskCategories.name, catName), eq(taskCategories.isDeleted, 1)));
    if (deletedExisting) {
      const [reactivated] = await executor.update(taskCategories).set({
        isDeleted: 0,
        description: data.description ? String(data.description).trim() : deletedExisting.description
      }).where(eq(taskCategories.id, deletedExisting.id)).returning();
      return reactivated;
    }

    const [newRow] = await executor.insert(taskCategories).values({
      name: catName,
      description: data.description ? String(data.description).trim() : ''
    }).returning();
    return newRow;
  }

  /**
   * Updates an existing task category and cascades name change to piecework tasks
   */
  static async updateCategory(
    idOrName: string | number,
    data: { name: string; description?: string; version?: number | null },
    executor: DbExecutor = orm
  ): Promise<{ id: number | null; name: string }> {
    const newName = String(data.name).trim();
    if (!newName) {
      throw new BadRequestError('نام دسته‌بندی الزامی است');
    }
    if (executor === orm) return idempotentTransaction(tx => PieceworkService.updateCategory(idOrName, data, tx));

    let oldName = '';
    let targetId: number | null = null;

    if (!isNaN(Number(idOrName)) && Number(idOrName) > 0) {
      const numId = Number(idOrName);
      const [existing] = await executor.select().from(taskCategories).where(eq(taskCategories.id, numId)).for('update');
      if (existing) {
        assertRecordVersion(existing, data.version, `دسته‌بندی «${existing.name}»`);
        oldName = existing.name;
        targetId = existing.id;
        await executor.update(taskCategories).set({
          name: newName,
          description: data.description !== undefined ? String(data.description).trim() : existing.description
        }).where(eq(taskCategories.id, numId));
      }
    } else {
      oldName = decodeURIComponent(String(idOrName)).trim();
      const [existingByName] = await executor.select().from(taskCategories).where(eq(taskCategories.name, oldName)).for('update');
      if (existingByName) {
        // a deleted record is not in the list: its name comes from the titles that still use it (version null), and the save revives it
        const unseen = existingByName.isDeleted === 1 && data.version === null;
        if (!unseen) assertRecordVersion(existingByName, data.version, `دسته‌بندی «${existingByName.name}»`);
        targetId = existingByName.id;
        await executor.update(taskCategories).set({
          name: newName,
          description: data.description !== undefined ? String(data.description).trim() : existingByName.description,
          isDeleted: 0
        }).where(eq(taskCategories.id, existingByName.id));
      } else {
        // a name with no record is in the list only while a title uses it; none left: a colleague renamed it meanwhile
        const titles = await executor.select({ id: pieceworkTasks.id }).from(pieceworkTasks)
          .where(eq(pieceworkTasks.category, oldName)).orderBy(pieceworkTasks.id).for('update');
        if (data.version !== undefined && titles.length === 0) throw recordVersionConflict(`دسته‌بندی «${oldName}»`, { expectedVersion: data.version });
        const [inserted] = await executor.insert(taskCategories).values({
          name: newName,
          description: data.description ? String(data.description).trim() : ''
        }).returning();
        targetId = inserted.id;
      }
    }

    if (oldName && oldName !== newName) {
      await executor.update(pieceworkTasks).set({ category: newName }).where(eq(pieceworkTasks.category, oldName));
    }

    return { id: targetId, name: newName };
  }

  /**
   * Soft deletes a task category
   */
  static async deleteCategory(
    idOrName: string | number,
    executor: DbExecutor = orm
  ): Promise<{ name: string }> {
    let deletedName = '';
    if (!isNaN(Number(idOrName)) && Number(idOrName) > 0) {
      const numId = Number(idOrName);
      const [existing] = await executor.select().from(taskCategories).where(eq(taskCategories.id, numId));
      if (existing) {
        deletedName = existing.name;
        await executor.update(taskCategories).set({ isDeleted: 1 }).where(eq(taskCategories.id, numId));
      }
    } else {
      deletedName = decodeURIComponent(String(idOrName)).trim();
      const [existing] = await executor.select().from(taskCategories).where(eq(taskCategories.name, deletedName));
      if (existing) {
        await executor.update(taskCategories).set({ isDeleted: 1 }).where(eq(taskCategories.id, existing.id));
      } else {
        await executor.insert(taskCategories).values({
          name: deletedName,
          description: '',
          isDeleted: 1
        }).onConflictDoNothing();
      }
    }
    return { name: deletedName || String(idOrName) };
  }

  /**
   * Sets or updates custom personnel piecework rate
   */
  static async setPersonnelRate(
    data: PersonnelRateInput,
    actor: RateActor = {},
    executor?: DbExecutor
  ): Promise<{ id: number; changed: boolean }> {
    // v9.0.284 (TD-809): در تراکنش با قفل پرسنل، نرخ نامنفی، پرسنل و کار زنده، تاریخچه و ممیزی با همان tx
    return inTransaction(executor, tx => savePersonnelRate(tx, data, actor));
  }

  /**
   * Updates a piecework work log entry
   */
  static async updateWorkLog(
    id: number,
    data: {
      date?: string;
      quantity?: number | string;
      unitRate?: number | string;
      notes?: string;
      projectId?: number | string | null;
      /** v12: another task title; without a manual rate the log takes the program's rate of the new task */
      taskId?: number | string;
      /** the user holds the rates key (`piecework.manage_tasks`); without it a log with a manual rate keeps its task */
      canSetRate?: boolean;
      /** v12 (migration 0039, AGENTS.md §2.7): the version the edit was made from; the route always sends it */
      version?: number;
    },
    executor?: DbTransaction,
    actor: AuditActor = {}
  ): Promise<typeof pieceworkLogs.$inferSelect> {
    return inWriteTransaction(executor, async (tx) => {
      // v12, request 22: a log that moves takes both projects before its own row, as every writer that holds a project and then
      // waits for a colleague or a log does; the call below repeats it for a log whose project changed after this read
      if (data.projectId !== undefined) {
        const [peek] = await tx.select({ projectId: pieceworkLogs.projectId }).from(pieceworkLogs).where(eq(pieceworkLogs.id, id));
        const target = workLogId(data.projectId, 'شناسه پروژه', '', true);
        if (peek && target !== peek.projectId) await lockProjectsOfLogMove(tx, peek.projectId, target);
      }
      // v8.0.76 (TD-328): قفل ردیف و گارد «در فیش است» در همان تراکنش (کارکرد فیش حذف‌شده آزاد است، مانند صدور فیش)
      const existing = await lockEditableWorkLog(tx, id, 'کارکردی که در فیش حقوقی درج شده قابل تغییر نیست');
      // v12: an edit made from an older copy of the log is refused (409 OCC_CONFLICT), not written over a colleague's edit
      if (data.version !== undefined) checkOccVersion(existing, { entityType: 'PieceworkLog', entityId: id, expectedVersion: data.version });

      const isoDate = data.date !== undefined ? requireStorageDate(data.date, 'تاریخ کارکرد') || existing.date : existing.date;
      // v10.0.186 (TD-956): a log is not moved past the personnel's service end
      if (isoDate !== existing.date) await assertWorkLogsWithinService(tx, [{ personnelId: existing.personnelId, isoDate }]);
      // v9.0.280 (TD-812): مقدار بزرگ‌تر از صفر، نرخ نامنفی و پروژه زنده، مانند ثبت کارکرد
      const newQty = data.quantity !== undefined ? workLogQuantity(data.quantity, '') : existing.quantity;
      // v12 (start plan V12_WORKLOG_IMPORT_START_PLAN.md part B): the task title of a free log can be changed; the new task
      // must be live (read `FOR SHARE` like on create), and a log of a workshop schedule row or of an approved workshop report
      // keeps its task, since that row or report names the worker and the task
      const newTaskId = data.taskId !== undefined ? workLogId(data.taskId, 'شناسه عنوان کار', '') as number : existing.taskId;
      const taskChanged = newTaskId !== existing.taskId;
      if (taskChanged) {
        const [report] = await tx.select({ id: workshopTaskReports.id }).from(workshopTaskReports)
          .where(and(eq(workshopTaskReports.pieceworkLogId, id), eq(workshopTaskReports.status, 'approved')));
        if (report || await isScheduleLinkedLog(tx, existing)) {
          throw new ConflictError('این کارکرد از برنامهٔ کارگاه پروژه یا گزارش پایان کار ثبت شده و عنوان کاری‌اش عوض نمی‌شود؛ کارکرد را حذف و از همان‌جا دوباره ثبت کنید.', undefined, 'PIECEWORK_LOG_TASK_LOCKED');
        }
        // review of #507: only the task is checked live; the personnel is the log's own and is not locked here, since a payslip
        // issue locks the personnel and then its logs (the other order would deadlock against it)
        const [task] = await tx.select({ id: pieceworkTasks.id }).from(pieceworkTasks)
          .where(and(eq(pieceworkTasks.id, newTaskId), eq(pieceworkTasks.isDeleted, 0))).for('share');
        if (!task) {
          throw new ValidationError(`عنوان کاری با شناسه ${newTaskId.toLocaleString('fa-IR')} وجود ندارد یا حذف شده است؛ کارکرد ویرایش نشد.`, { taskIds: [newTaskId] }, 'PIECEWORK_LOG_TASK_INVALID');
        }
        // a workshop report approval locks the project `FOR UPDATE` and compares the manual logs of the row's worker and task
        // with what the reviewer saw; a log turning into that task waits for it, as a new log does (`FOR SHARE`)
        // (a log that also moves project takes both projects `FOR UPDATE` below instead; a share lock first would deadlock two such edits)
        const movesProject = data.projectId !== undefined && workLogId(data.projectId, 'شناسه پروژه', '', true) !== existing.projectId;
        if (existing.projectId !== null && !movesProject) {
          await tx.select({ id: productionProjects.id }).from(productionProjects).where(eq(productionProjects.id, existing.projectId)).for('share');
        }
        // a rate typed by a rates manager is not dropped by someone without that key: changing the task gives the log the
        // program's rate, so it needs the key when the stored rate is not the program's rate of the current task
        if (!data.canSetRate) {
          const programRate = fin(await PieceworkService.serverRate(tx, existing.personnelId, existing.taskId));
          if (!programRate.equals(fin(existing.unitRate))) {
            throw new ForbiddenError('نرخ این کارکرد با نرخ امروز برنامه برای عنوان کاری‌اش فرق دارد (دستی گذاشته شده یا نرخ پس از ثبت عوض شده) و با عوض کردن عنوان کنار می‌رود؛ این کار مجوز «مدیریت عناوین کاری و نرخ‌های پایه» را می‌خواهد.', undefined, 'PIECEWORK_LOG_TASK_RATE_LOCKED');
          }
        }
      }
      const manualRate = data.unitRate !== undefined ? workLogManualRate(data.unitRate, '') : undefined;
      // a new task without a manual rate takes the program's rate for it (the personnel's custom rate, else the task's base
      // rate), as a new log would; the old task's rate would no longer match the title
      const newRate: FinancialDecimal = manualRate !== undefined
        ? fin(manualRate)
        : taskChanged ? fin(await PieceworkService.serverRate(tx, existing.personnelId, newTaskId)) : fin(existing.unitRate);
      // v12 (review of #506): the total is worked out again only when the quantity or the rate changes. The stored quantity
      // has four decimals, so 80 minutes (1.3333…) × 600,000 = 800,000 would become 799,980 on an edit of the notes or project
      const sameAmount = Number(newQty) === Number(existing.quantity) && fin(newRate).equals(fin(existing.unitRate));
      const newTotal = sameAmount ? fin(existing.totalAmount) : fin(newQty).multiply(newRate);
      const newProjectId = data.projectId !== undefined ? workLogId(data.projectId, 'شناسه پروژه', '', true) : existing.projectId;
      const projectMoved = newProjectId !== existing.projectId;
      // v9.0.282 (TD-736): کارکرد ردیف برنامه که به پروژه دیگر می‌رود پیوند ردیف پروژه پیشین را برمی‌دارد
      if (projectMoved) await lockProjectsOfLogMove(tx, existing.projectId, newProjectId);
      if (newProjectId !== null && projectMoved) {
        // the personnel is the log's own and is only read, for the reason above: a payslip issue holds them and waits for this log
        await assertWorkLogParentsLive(tx, [{ personnelId: existing.personnelId, taskId: newTaskId, projectId: newProjectId }], { lockPersonnel: false });
      }
      // 10.2 package 12 (TD-1346): a new quantity of a schedule-linked log stays within its row, as on create (TD-955)
      const quantityChanged = Number(newQty) !== Number(existing.quantity);
      const scheduleLinked = !projectMoved && quantityChanged && await assertLinkedRowQuantity(tx, existing.projectId, id, Number(newQty), Number(existing.quantity));

      const [updated] = await tx.update(pieceworkLogs).set({
        date: isoDate,
        dateIso: isoDate,
        quantity: newQty,
        taskId: newTaskId,
        unitRate: money(newRate),
        totalAmount: money(newTotal),
        projectId: newProjectId,
        notes: data.notes !== undefined ? String(data.notes).trim() : existing.notes,
        version: nextVersion(existing.version),
      }).where(and(eq(pieceworkLogs.id, id), eq(pieceworkLogs.isDeleted, 0), workLogFreeOfLivePayroll())).returning();
      if (!updated) {
        throw new ConflictError('کارکرد هم‌زمان در فیش حقوقی درج یا حذف شد؛ فهرست را دوباره بارگذاری کنید');
      }
      if (projectMoved) {
        // 10.2 package 12 (D6): the row's work leaves the earlier project's progress
        if (await unlinkScheduleRow(tx, existing.projectId, id)) await syncScheduleProgress(tx, [existing.projectId], actor);
        await revertWorkshopReportsOfLog(tx, id, actor);
      } else if (scheduleLinked) {
        await syncScheduleProgress(tx, [existing.projectId], actor);
      }
      // v9.0.285 (TD-810): فقط فیلدهای تغییرکرده با قبل و بعد
      await auditWorkLogUpdated(tx, existing, updated, actor);
      return updated;
    });
  }

  /**
   * Soft deletes a piecework work log
   */
  static async deleteWorkLog(
    id: number,
    executor?: DbTransaction,
    actor: AuditActor = {}
  ): Promise<typeof pieceworkLogs.$inferSelect> {
    return inWriteTransaction(executor, async (tx) => {
      // v8.0.76 (TD-328): همان قفل و گارد ویرایش
      const existing = await lockEditableWorkLog(tx, id, 'امکان حذف کارکردی که در فیش حقوقی درج شده وجود ندارد');
      const [deleted] = await tx.update(pieceworkLogs).set({ isDeleted: 1 })
        .where(and(eq(pieceworkLogs.id, id), eq(pieceworkLogs.isDeleted, 0), workLogFreeOfLivePayroll()))
        .returning({ id: pieceworkLogs.id });
      if (!deleted) {
        throw new ConflictError('کارکرد هم‌زمان در فیش حقوقی درج یا حذف شد؛ فهرست را دوباره بارگذاری کنید');
      }
      // v9.0.282 (TD-736): ردیف برنامه کارکرد حذف‌شده دوباره ثبت‌شدنی است؛ 10.2 بستهٔ ۱۲ (D6): پیشرفت پروژه هم
      if (await unlinkScheduleRow(tx, existing.projectId, id)) await syncScheduleProgress(tx, [existing.projectId], actor);
      // v10.1.39 (TD-1284): the workshop report approved into this log is undone, so its row takes a new report
      await revertWorkshopReportsOfLog(tx, id, actor);
      await auditWorkLogDeleted(tx, existing, actor);
      return existing;
    });
  }

  /**
   * Cancels and soft-deletes a piecework payroll (moved to PieceworkPayrollService; kept here for existing callers).
   */
  static deletePayroll(
    payrollId: number,
    options?: Parameters<typeof PieceworkPayrollService.deletePayroll>[1]
  ): Promise<typeof pieceworkPayrolls.$inferSelect> {
    return PieceworkPayrollService.deletePayroll(payrollId, options);
  }
}

