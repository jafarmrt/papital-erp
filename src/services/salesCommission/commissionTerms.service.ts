import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { orm, type DbExecutor } from '../../db/drizzle.js';
import { personnel, salesCommissionTerms } from '../../db/schema.js';
import { ConflictError, NotFoundError, ValidationError } from '../../errors/customErrors.js';
import { logActivity } from '../../lib/auditLogger.js';
import { fin, type DecimalValue } from '../../lib/financialDecimal.js';
import { money } from '../../lib/money.js';
import { commissionTermsRefusal, sortedCommissionTerms, type CommissionTermsView, type CommissionTermView } from '../../lib/salesCommission/commissionTerms.js';
import { requireStorageDate } from '../../lib/storageDate.js';
import { idempotentTransaction } from '../../middleware/idempotency.js';
import { isoToJalaliDate } from '../../utils/calendarDate.js';
import { toPersianDigits } from '../../utils/persianNumber.js';

/** v12 evaluation: the percent, monthly target and bonus of a seller by start day: read, and written as a whole list. */
export const COMMISSION_TERMS_AUDIT_ENTITY = 'هدف و پورسانت فروش';

type TermRow = typeof salesCommissionTerms.$inferSelect;
type ComparedTerm = { effectiveFrom: string; percent: DecimalValue; monthlyTarget: DecimalValue; targetBonus: DecimalValue };

const viewOf = (row: ComparedTerm): CommissionTermView => ({
  effectiveFrom: row.effectiveFrom, percent: fin(row.percent).toString(), monthlyTarget: fin(row.monthlyTarget).toString(), targetBonus: fin(row.targetBonus).toString(),
});

/** The stored numbers of some personnel, oldest first; one who earns no commission has none */
export async function commissionTermsOf(db: DbExecutor, personnelIds: number[]): Promise<Map<number, CommissionTermView[]>> {
  const byPersonnel = new Map<number, CommissionTermView[]>();
  if (personnelIds.length === 0) return byPersonnel;
  const rows = await db.select().from(salesCommissionTerms)
    .where(and(inArray(salesCommissionTerms.personnelId, personnelIds), eq(salesCommissionTerms.isDeleted, 0)))
    .orderBy(asc(salesCommissionTerms.personnelId), asc(salesCommissionTerms.effectiveFrom));
  for (const row of rows) byPersonnel.set(row.personnelId, [...(byPersonnel.get(row.personnelId) ?? []), viewOf(row)]);
  return byPersonnel;
}

/** Everyone who has numbers, or had: whom the page and the month's payslips bring */
export async function personnelWithCommissionTerms(db: DbExecutor): Promise<number[]> {
  const rows = await db.selectDistinct({ id: salesCommissionTerms.personnelId }).from(salesCommissionTerms).where(eq(salesCommissionTerms.isDeleted, 0));
  return rows.map(row => row.id);
}

/** Changes with every write: an added row raises the last id, a removed one lowers the count */
async function termsVersion(db: DbExecutor, personnelId: number): Promise<string> {
  const [row] = await db.select({
    last: sql<number>`COALESCE(MAX(${salesCommissionTerms.id}), 0)::int`, live: sql<number>`(COUNT(*) FILTER (WHERE ${salesCommissionTerms.isDeleted} = 0))::int`,
  }).from(salesCommissionTerms).where(eq(salesCommissionTerms.personnelId, personnelId));
  return `${row?.last ?? 0}.${row?.live ?? 0}`;
}

/** What the window reads */
export const readCommissionTerms = (personnelId: number): Promise<CommissionTermsView> => termsViewOf(orm, personnelId);

async function termsViewOf(db: DbExecutor, personnelId: number): Promise<CommissionTermsView> {
  const [person] = await db.select({ fullName: personnel.fullName }).from(personnel).where(and(eq(personnel.id, personnelId), eq(personnel.isDeleted, 0)));
  if (!person) throw new NotFoundError('پرسنل انتخاب‌شده یافت نشد');
  const terms = (await commissionTermsOf(db, [personnelId])).get(personnelId) ?? [];
  return { personnelId, fullName: person.fullName, terms, version: await termsVersion(db, personnelId) };
}

/** The list as the activity log shows it, one start day a line */
const auditText = (terms: readonly CommissionTermView[]): string => terms.map(term =>
  `از ${toPersianDigits(isoToJalaliDate(term.effectiveFrom))}: ${toPersianDigits(term.percent)} درصد، هدف ماهانه ${fin(term.monthlyTarget).toNumber().toLocaleString('fa-IR')} ریال، پاداش هدف ${fin(term.targetBonus).toNumber().toLocaleString('fa-IR')} ریال`,
).join(' | ') || 'ندارد';

const sameTerm = (a: ComparedTerm, b: ComparedTerm): boolean =>
  a.effectiveFrom === b.effectiveFrom && fin(a.percent).equals(b.percent) && fin(a.monthlyTarget).equals(b.monthlyTarget) && fin(a.targetBonus).equals(b.targetBonus);

export interface SaveCommissionTermsInput {
  personnelId: number;
  terms: ComparedTerm[];
  /** the version the window was opened with */
  version: string;
  userId?: number;
  req?: unknown;
}

export async function saveCommissionTerms(input: SaveCommissionTermsInput): Promise<CommissionTermsView> {
  const wanted = sortedCommissionTerms(input.terms.map(term => ({
    effectiveFrom: requireStorageDate(term.effectiveFrom, 'تاریخ شروع') ?? '',
    percent: fin(term.percent).round(4).toString(), monthlyTarget: fin(term.monthlyTarget).round(4).toString(), targetBonus: fin(term.targetBonus).round(4).toString(),
  })));
  const refusal = commissionTermsRefusal(wanted);
  if (refusal) throw new ValidationError(refusal.message, undefined, refusal.code);
  return idempotentTransaction(async (tx) => {
    // the same row a payslip of this person locks, so no payslip is worked out from half a change
    const [person] = await tx.select({ id: personnel.id, fullName: personnel.fullName }).from(personnel)
      .where(and(eq(personnel.id, input.personnelId), eq(personnel.isDeleted, 0))).for('update');
    if (!person) throw new NotFoundError('پرسنل انتخاب‌شده یافت نشد');
    if (await termsVersion(tx, person.id) !== input.version) {
      throw new ConflictError(`هدف و پورسانت ${person.fullName} از وقتی این پنجره باز شد عوض شده است؛ پنجره را ببندید و دوباره باز کنید.`, undefined, 'OCC_CONFLICT');
    }
    const rows: TermRow[] = await tx.select().from(salesCommissionTerms)
      .where(and(eq(salesCommissionTerms.personnelId, person.id), eq(salesCommissionTerms.isDeleted, 0))).orderBy(asc(salesCommissionTerms.effectiveFrom));
    const replaced = rows.filter(row => !wanted.some(term => sameTerm(term, row)));
    const added = wanted.filter(term => !rows.some(row => sameTerm(term, row)));
    if (replaced.length > 0) {
      await tx.update(salesCommissionTerms).set({ isDeleted: 1 }).where(inArray(salesCommissionTerms.id, replaced.map(row => row.id)));
    }
    if (added.length > 0) {
      await tx.insert(salesCommissionTerms).values(added.map(term => ({
        personnelId: person.id, effectiveFrom: term.effectiveFrom, percent: term.percent,
        monthlyTarget: money(term.monthlyTarget), targetBonus: money(term.targetBonus), createdById: input.userId ?? null,
      })));
    }
    if (replaced.length > 0 || added.length > 0) {
      await logActivity({
        tx, req: input.req, action: 'UPDATE', entity: COMMISSION_TERMS_AUDIT_ENTITY, entityId: person.id,
        description: `تغییر هدف و پورسانت فروش ${person.fullName}`,
        details: { before: { commissionTerms: auditText(rows.map(viewOf)) }, after: { commissionTerms: auditText(wanted) } },
      });
    }
    return termsViewOf(tx, person.id);
  });
}
