import { createHash } from 'node:crypto';
import { and, asc, eq, isNull, ne, sql } from 'drizzle-orm';
import { orm, type DbExecutor } from '../../db/drizzle.js';
import { fiscalPeriods, journalVouchers, notifications } from '../../db/schema.js';
import { ConflictError } from '../../errors/customErrors.js';
import { DRAFT_NUMBERING_CHANGED, DRAFT_NUMBERING_SAMPLE, type DraftNumberChange, type DraftNumberingPreview } from '../../lib/accounting/draftNumbering.js';
import { logActivity } from '../../lib/auditLogger.js';
import { idempotentTransaction } from '../../middleware/idempotency.js';
import { workflowEntityTypeLabel } from '../../lib/workflow/workflowEntityLabels.js';
import { formatPersianNumber, toEnglishDigits } from '../../utils/persianNumber.js';
import { lockDateOf } from './accountingLock.service.js';
import { FiscalPeriodService } from './fiscalPeriod.service.js';

interface NumberingPlan extends Omit<DraftNumberingPreview, 'sample' | 'confirmed' | 'moved'> {
  changes: DraftNumberChange[];
}

/** The numbers a notice of a refused voucher names («سند حسابداری ۱۲۵۰ تأیید نشد»); its text and link know no id */
async function numbersInNotices(db: DbExecutor): Promise<Set<number>> {
  const label = `${workflowEntityTypeLabel('journal_voucher')} `;
  const rows = await db.selectDistinct({ message: notifications.message }).from(notifications)
    .where(and(eq(notifications.type, 'workflow_rejected'), isNull(notifications.dismissedAt), sql`starts_with(${notifications.message}, ${label})`));
  return new Set(rows.map(({ message }) => parseInt(toEnglishDigits(message.slice(label.length)), 10)));
}

/**
 * v12: the drafts, oldest day first (drafts of one day in the order they have now), get their own numbers back in ascending order.
 * No number is made or lost, so the numbers of approved, permanent and deleted vouchers and the sequence stay as they are. Two kinds
 * of draft keep their number: one on a locked day or in a closed year, where nothing is recorded any more, and one that another
 * voucher (`REV-V12`) or a notice names by its number, which would then name another voucher.
 */
async function numberingPlan(db: DbExecutor, { hold }: { hold: boolean }): Promise<NumberingPlan> {
  const query = db.select({
    id: journalVouchers.id,
    from: journalVouchers.voucherNumber,
    date: journalVouchers.date,
    description: journalVouchers.description,
  }).from(journalVouchers)
    .where(and(eq(journalVouchers.isDeleted, 0), eq(journalVouchers.status, 'draft')))
    .orderBy(asc(journalVouchers.id));
  // the rows are locked in the order the batch approval locks them
  const drafts = await (hold ? query.for('update') : query);
  const named = new Set((await db.execute<{ id: number }>(sql`
    SELECT DISTINCT o.id FROM journal_vouchers o JOIN journal_vouchers r ON r.reference_id = o.id AND r.reference_number LIKE '%V' || o.voucher_number
     WHERE o.is_deleted = 0 AND o.status = 'draft'`)).rows.map(row => Number(row.id)));
  const inNotices = await numbersInNotices(db);
  const lockDate = await lockDateOf(db, { hold });
  const closedYears = new Set((await db.select({ year: fiscalPeriods.fiscalYear }).from(fiscalPeriods).where(eq(fiscalPeriods.status, 'closed'))).map(row => row.year));
  const isClosed = (date: string) => Boolean(lockDate && date.slice(0, 10) <= lockDate) || closedYears.has(FiscalPeriodService.yearOf(date));
  const isNamed = (v: { id: number; from: number }) => named.has(v.id) || inNotices.has(v.from);

  const open = drafts.filter(v => !isClosed(v.date));
  const free = open.filter(v => !isNamed(v))
    .sort((a, b) => a.date.slice(0, 10).localeCompare(b.date.slice(0, 10)) || a.from - b.from || a.id - b.id);
  const numbers = free.map(v => v.from).sort((a, b) => a - b);
  const changes = free.map(({ id, from, date, description }, i) => ({ id, from, to: numbers[i], date, description })).filter(c => c.from !== c.to);
  return {
    drafts: free.length,
    changes,
    kept: { closedDay: drafts.length - open.length, named: open.length - free.length },
    fingerprint: createHash('sha256').update(JSON.stringify(free.map((v, i) => [v.id, v.from, numbers[i]]))).digest('hex').slice(0, 32),
  };
}

/** What a run would do now; it writes and holds nothing */
export async function previewDraftNumbering(): Promise<DraftNumberingPreview> {
  const { changes, ...plan } = await numberingPlan(orm, { hold: false });
  const [{ confirmed }] = await orm.select({ confirmed: sql<number>`COUNT(*)::int` }).from(journalVouchers)
    .where(and(eq(journalVouchers.isDeleted, 0), ne(journalVouchers.status, 'draft')));
  return { ...plan, moved: changes.length, sample: changes.slice(0, DRAFT_NUMBERING_SAMPLE), confirmed };
}

/** Below every number in use, also below the placeholders of a dry run: the unique index checks each row as it is written */
const PARKED = 1_000_000_000;

/** Runs the plan the user saw, or refuses with 409 when it would now be another one. The log keeps every old and new number. */
export async function runDraftNumbering(
  fingerprint: string, by: { userId?: number; username?: string; userFullName?: string; ipAddress?: string },
): Promise<{ moved: number }> {
  return idempotentTransaction(async (tx) => {
    const { changes, fingerprint: now } = await numberingPlan(tx, { hold: true });
    if (now !== fingerprint) {
      throw new ConflictError('پس از خلاصه‌ای که دیدید سندهای پیش‌نویس عوض شده‌اند و هیچ شماره‌ای تغییر نکرد. خلاصه را دوباره ببینید.', undefined, DRAFT_NUMBERING_CHANGED);
    }
    if (changes.length === 0) return { moved: 0 };
    // one parameter for the whole plan: thousands of drafts would pass the limit of a list of parameters
    const plan = JSON.stringify(Object.fromEntries(changes.map(({ id, to }) => [id, to])));
    const planned = sql`${journalVouchers.id} IN (SELECT jsonb_object_keys(${plan}::jsonb)::int)`;
    await tx.update(journalVouchers).set({ voucherNumber: sql`-${sql.raw(String(PARKED))} - ${journalVouchers.id}` }).where(planned);
    await tx.update(journalVouchers).set({ voucherNumber: sql`(${plan}::jsonb ->> ${journalVouchers.id}::text)::int` }).where(planned);
    await logActivity({
      tx,
      ...by,
      action: 'UPDATE',
      entity: 'journal_voucher',
      entityId: 'draft-numbering',
      description: `مرتب کردن شماره ${formatPersianNumber(changes.length, 0)} سند پیش‌نویس به ترتیب تاریخ`,
      details: { moved: changes.length, changes: changes.map(({ id, from, to }) => ({ id, from, to })) },
    });
    return { moved: changes.length };
  });
}
