import { eq } from 'drizzle-orm';
import type { DbExecutor } from '../../db/drizzle.js';
import { personnel, users } from '../../db/schema.js';
import { SYSTEM_ADMIN_ROLE } from '../../lib/permissions/permissionCatalog.js';
import { ConflictError, ForbiddenError } from '../../errors/customErrors.js';
import { payrollDutyRefusal, type PayrollDuty } from '../../lib/payroll/payrollDuties.js';

/**
 * v10.0.193 (TD-1084, payroll duties plan decisions t2 / t3 «الف»), v11 and v12: who does not approve or pay a payslip
 * (its issuer, the last user who changed its amounts, the person it pays; the rule and its messages are in
 * `src/lib/payroll/payrollDuties.ts`). Read inside the caller's transaction, after the payslip row lock. Every path that
 * approves a payslip, pays it (the treasury history import too) or voids its payment calls it.
 */
export async function assertPayrollDuty(
  tx: DbExecutor,
  payroll: {
    id: number; personnelId: number; createdById: number | null; amountsEditedById: number | null;
    approvedById?: number | null; status?: string | null;
  },
  actorId: number | undefined | null,
  duty: PayrollDuty,
): Promise<void> {
  if (!actorId) return;
  const [person] = await tx.select({ userId: personnel.userId }).from(personnel).where(eq(personnel.id, payroll.personnelId));
  const facts = { ...payroll, personnelUserId: person?.userId ?? null };
  if (!payrollDutyRefusal(facts, { id: actorId, isAdmin: false }, duty)) return;
  const [actor] = await tx.select({ role: users.role }).from(users).where(eq(users.id, actorId));
  const refusal = payrollDutyRefusal(facts, { id: actorId, isAdmin: actor?.role === SYSTEM_ADMIN_ROLE }, duty);
  if (refusal) throw new ForbiddenError(refusal.message, { payrollId: payroll.id }, refusal.code);
}

/**
 * v12 (migration 0056, AGENTS.md §2.7): an edit, an approval or a return to draft made from an older copy of the payslip is
 * refused, under the payslip row lock, instead of being written over a colleague's change.
 */
export function assertPayrollVersion(payroll: { version: number; payrollNumber: string }, expected: number | undefined): void {
  if (expected === undefined || Number(expected) === payroll.version) return;
  throw new ConflictError(
    `فیش ${payroll.payrollNumber} پس از باز کردن آن عوض شده است؛ دوباره آن را باز کنید و ببینید.`,
    { currentVersion: payroll.version },
    'OCC_CONFLICT',
  );
}
