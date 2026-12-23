import { and, eq } from 'drizzle-orm';
import type { DbExecutor } from '../../db/drizzle.js';
import { productionProjects, projectStages } from '../../db/schema.js';
import { NotFoundError } from '../../errors/customErrors.js';
import { logMatrixStatusChange } from './projectAudit.js';
import { systemNowUtcIso } from '../../lib/businessClock.js';
import { nextVersion } from '../../lib/occHelper.js';
import { keptVersion } from '../../db/schema/recordVersion.js';
import { hasMatrixProducts } from '../../lib/projects/progressMatrix.js';
import { matrixProjectStatus, workSyncHoldsProject, workSyncProjectStatus, workSyncStageStatus } from '../../lib/projects/projectStatus.js';
import { loadProjectProgressMatrix } from './projectProgressMatrix.js';

type ProjectRow = typeof productionProjects.$inferSelect;
type StageRow = typeof projectStages.$inferSelect;

/** کاربر نوشتن برای ردیف ممیزی (`req` کاربر و IP را می‌دهد) */
export interface ProjectActor {
  req?: unknown;
  userId?: number;
  username?: string;
  userFullName?: string;
}

export const actorName = (actor: ProjectActor): string => {
  const reqUser = (actor.req as { user?: { username?: string } } | undefined)?.user;
  return actor.username || reqUser?.username || 'سیستم';
};

/** ردیف پروژه زنده با قفل `FOR UPDATE`؛ نوشتن‌های مرحله و ماتریس پشت هم اجرا می‌شوند */
export async function lockLiveProject(tx: DbExecutor, projectId: number): Promise<ProjectRow> {
  const [project] = await tx.select().from(productionProjects)
    .where(and(eq(productionProjects.id, projectId), eq(productionProjects.isDeleted, 0)))
    .for('update');
  if (!project) throw new NotFoundError('پروژه یافت نشد');
  return project;
}

/**
 * v9.0.382 (TD-756): زمان تکمیل مرحله پس از یک نوشتن. یک ساعت برای همه مسیرها، ساعت UTC سرور با Z (`systemNowUtcIso`)؛
 * مرحله‌ای که تکمیل‌شده بود زمانش را نگه می‌دارد و مرحله تکمیل‌نشده زمان تکمیل ندارد.
 */
export function stageCompletedAt(stage: Pick<StageRow, 'status' | 'completedAt'>, nextStatus: string, nowUtc: string): string | null {
  if (nextStatus !== 'completed') return null;
  return stage.status === 'completed' && stage.completedAt ? stage.completedAt : nowUtc;
}

export interface SyncedStage extends StageRow {
  completedSkusCount?: number;
  applicableSkusCount?: number;
}

export interface ProjectStatusSyncResult {
  project: ProjectRow;
  stages: SyncedStage[];
  weightedProgress: number;
}

/**
 * v9.0.365 (TD-738، تصمیم ت۱ الف): درصد و وضعیت مراحل و وضعیت پروژه از ماتریس پیشرفت، فقط درون تراکنش یک نوشتن و پس
 * از قفل ردیف پروژه (`lockLiveProject`). «متوقف‌شده» و «لغوشده» تغییر نمی‌کنند و هر تغییر وضعیت پروژه یک ردیف ممیزی با
 * پیش و پس در همان تراکنش دارد. خواندن پروژه هرگز این تابع را اجرا نمی‌کند.
 */
export async function syncProjectFromMatrix(tx: DbExecutor, project: ProjectRow, actor: ProjectActor = {}): Promise<ProjectStatusSyncResult> {
  const { stages: rawStages, matrix } = await loadProjectProgressMatrix(tx, project);
  if (rawStages.length === 0) return { project, stages: [], weightedProgress: matrix.weightedProgress };

  const now = systemNowUtcIso();
  let anyProgress = false;
  let allStagesCompleted = true;
  const stages: SyncedStage[] = [];

  for (const [index, stg] of rawStages.entries()) {
    const { applicableCount, completedCount, percent: matrixPercent } = matrix.stageCounts[index];
    let percent = Number(stg.progressPercent || 0);
    let status = stg.status || 'pending';
    if (applicableCount > 0) {
      // 10.2 package 12 (D6, ت۴۲ الف): the percent counts the schedule work of cells not yet ticked; only ticks complete,
      // and only a tick unblocks a blocked stage (work alone leaves it blocked, review M1 of the delta)
      percent = matrixPercent;
      status = completedCount === applicableCount ? 'completed'
        : completedCount > 0 ? 'in_progress'
        : stg.status === 'blocked' ? 'blocked'
        : matrixPercent > 0 ? 'in_progress' : 'pending';
    }
    if (completedCount > 0 || percent > 0) anyProgress = true;
    if (status !== 'completed') allStagesCompleted = false;

    const completedAt = stageCompletedAt(stg, status, now);
    if (stg.progressPercent !== percent || stg.status !== status) {
      await tx.update(projectStages).set({ progressPercent: percent, status, completedAt, version: keptVersion }).where(eq(projectStages.id, stg.id));
    }
    stages.push({ ...stg, progressPercent: percent, status, completedAt, completedSkusCount: completedCount, applicableSkusCount: applicableCount });
  }

  const nextStatus = matrixProjectStatus(project.status, {
    allDone: matrix.allProductsDone || allStagesCompleted,
    anyProgress: anyProgress || matrix.weightedProgress > 0,
  });
  let current = project;
  if (nextStatus !== project.status) {
    // v9.0.385 (TD-742): تغییر وضعیت با ماتریس هم نسخه پروژه را بالا می‌برد تا فرمی که پیش از آن باز شده وضعیت را برنگرداند
    [current] = await tx.update(productionProjects).set({ status: nextStatus, version: nextVersion(project.version) }).where(eq(productionProjects.id, project.id)).returning();
    await logMatrixStatusChange(tx, actor, project, nextStatus, matrix);
  }

  return { project: current, stages, weightedProgress: matrix.weightedProgress };
}

/**
 * 10.2 package 12, item 3 (D6, owner decision ت۴۲ الف): a work log linked to a workshop schedule row was written,
 * deleted, moved or given another quantity, so each project's stage percents are synced in the log's transaction, under
 * the project row lock (already held by the schedule link). A deleted project is skipped, and so is a project without a
 * progress matrix, whose stages the work never reaches (their status stays the stage form's). Registered for the
 * piecework package by the composition root (`registerScheduleProgressSync`).
 *
 * Review H1: a log never decides a project's course (`workSyncHoldsProject`, `workSyncStageStatus`,
 * `workSyncProjectStatus`). A completed, cancelled or paused project is left as it is; elsewhere a completed stage keeps
 * its percent, status and completion time, a blocked stage stays blocked, a waiting stage with work starts and a planned
 * project with progress starts. Completing, reopening and unblocking stay with the matrix tick and the forms.
 */
export async function syncProjectsAfterScheduleWork(tx: DbExecutor, projectIds: readonly number[], actor: ProjectActor = {}): Promise<void> {
  for (const projectId of [...projectIds].sort((a, b) => a - b)) {
    const [project] = await tx.select().from(productionProjects)
      .where(and(eq(productionProjects.id, projectId), eq(productionProjects.isDeleted, 0)))
      .for('update');
    if (project && hasMatrixProducts(project) && !workSyncHoldsProject(project.status)) await syncProjectWork(tx, project, actor);
  }
}

async function syncProjectWork(tx: DbExecutor, project: ProjectRow, actor: ProjectActor): Promise<void> {
  const { stages, matrix } = await loadProjectProgressMatrix(tx, project);
  let anyProgress = matrix.weightedProgress > 0;
  for (const [index, stg] of stages.entries()) {
    const { applicableCount, completedCount, percent } = matrix.stageCounts[index];
    if (completedCount > 0 || percent > 0) anyProgress = true;
    if (applicableCount === 0 || stg.status === 'completed') continue;
    const status = workSyncStageStatus(stg.status, percent);
    if (stg.progressPercent !== percent || stg.status !== status) {
      await tx.update(projectStages).set({ progressPercent: percent, status, version: keptVersion }).where(eq(projectStages.id, stg.id));
    }
  }
  const nextStatus = workSyncProjectStatus(project.status, anyProgress);
  if (nextStatus === project.status) return;
  await tx.update(productionProjects).set({ status: nextStatus, version: nextVersion(project.version) }).where(eq(productionProjects.id, project.id));
  await logMatrixStatusChange(tx, actor, project, nextStatus, matrix);
}
