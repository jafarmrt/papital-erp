import type { DbExecutor } from '../../db/drizzle.js';
import { pieceworkTaskRateHistory } from '../../db/schema.js';
import { businessTodayIsoDate } from '../../lib/businessClock.js';
import type { DecimalValue } from '../../lib/financialDecimal.js';
import { money } from '../../lib/money.js';

export interface TaskRateHistoryInput {
  taskId: number;
  taskCode?: string;
  taskTitle?: string;
  oldRate?: DecimalValue;
  newRate: DecimalValue;
  changeType: 'create' | 'rate_change' | 'excel_import' | 'title_change' | 'archived' | 'restored';
  reason?: string;
  userId?: number;
  username?: string;
}

/** One row of a piecework task's rate history, written with the caller's `tx` */
export async function recordTaskRateHistory(data: TaskRateHistoryInput, tx: DbExecutor): Promise<void> {
  // v7.0.134 (TD-232): تاریخ اعمال نرخ میلادی ISO (پیش‌تر «۱۴۰۵/۰۷/۱۱» با ارقام فارسی و ساعت سرور)
  const today = await businessTodayIsoDate();
  // OBS-R2-50: a history row that cannot be written refuses the write it records (it was swallowed in a savepoint)
  await tx.insert(pieceworkTaskRateHistory).values({
    taskId: data.taskId,
    taskCode: data.taskCode || '',
    taskTitle: data.taskTitle || '',
    oldRate: money(data.oldRate || 0),
    newRate: money(data.newRate || 0),
    changeType: data.changeType,
    reason: data.reason || '',
    changedByUserId: data.userId || null,
    changedByUsername: data.username || 'سیستم',
    effectiveDate: today,
  });
}
