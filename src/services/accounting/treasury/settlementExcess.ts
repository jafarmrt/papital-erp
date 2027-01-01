import { and, asc, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import type { DbExecutor } from '../../../db/drizzle.js';
import { cheques, settlementAllocations, treasuryTransactions } from '../../../db/schema.js';
import { ConflictError } from '../../../errors/customErrors.js';
import { logActivity } from '../../../lib/auditLogger.js';
import { fin, type DecimalValue, type FinancialDecimal } from '../../../lib/financialDecimal.js';
import { money } from '../../../lib/money.js';
import { LAPSED_CHEQUE_STATUSES } from '../../../lib/treasury/settlementAllocation.js';
import { formatPersianNumber } from '../../../utils/persianNumber.js';
import { FiscalPeriodService } from '../fiscalPeriod.service.js';

/**
 * v12 request 9: a sales invoice whose price was corrected down after the customer paid it. What was paid beyond the new amount
 * leaves the invoice and stays on account, so that it can be put on another one: the parts of its receipts and cheques shrink,
 * the newest first, and a receipt linked to the invoice alone keeps a part of its own there. No voucher changes, because the
 * customer's account has the whole receipt either way. What a receipt of a closed year settles does not change
 * (`settlementClosedYear.ts`), so that part stays on the invoice.
 */
interface SettlingPart {
  kind: 'direct' | 'treasury' | 'cheque';
  /** the treasury row or the cheque */
  sourceId: number;
  allocationId: number | null;
  number: string;
  date: string;
  /** settles the order of a cheque and a receipt of one day */
  recordedAt: string;
  amount: FinancialDecimal;
}

export interface ExcessPlan {
  parts: Array<SettlingPart & { release: FinancialDecimal }>;
  released: FinancialDecimal;
  /** in receipts of a closed year */
  kept: FinancialDecimal;
}

const day = (value: unknown): string => String(value ?? '').slice(0, 10);

async function settlingParts(tx: DbExecutor, documentId: number): Promise<SettlingPart[]> {
  const direct = await tx.select({ id: treasuryTransactions.id, number: treasuryTransactions.transactionNumber, date: treasuryTransactions.date, amount: treasuryTransactions.amount, recordedAt: treasuryTransactions.createdAt })
    .from(treasuryTransactions)
    .where(and(
      eq(treasuryTransactions.documentId, documentId), eq(treasuryTransactions.type, 'receipt'), eq(treasuryTransactions.isDeleted, 0),
      eq(treasuryTransactions.status, 'completed'), isNull(treasuryTransactions.reversalOfId),
    ));
  const allocated = await tx.select({
    allocationId: settlementAllocations.id, amount: settlementAllocations.amount,
    treasuryId: treasuryTransactions.id, transactionNumber: treasuryTransactions.transactionNumber, treasuryDate: treasuryTransactions.date, treasuryCreatedAt: treasuryTransactions.createdAt, treasuryStatus: treasuryTransactions.status,
    treasuryDeleted: treasuryTransactions.isDeleted, reversalOfId: treasuryTransactions.reversalOfId,
    chequeId: cheques.id, chequeNumber: cheques.chequeNumber, issueDate: cheques.issueDate, chequeCreatedAt: cheques.createdAt, chequeStatus: cheques.status, chequeDeleted: cheques.isDeleted,
  }).from(settlementAllocations)
    .leftJoin(treasuryTransactions, eq(treasuryTransactions.id, settlementAllocations.treasuryTransactionId))
    .leftJoin(cheques, eq(cheques.id, settlementAllocations.chequeId))
    .where(and(eq(settlementAllocations.documentId, documentId), eq(settlementAllocations.isDeleted, 0), isNull(settlementAllocations.runningAccountPersonnelId)));
  const parts: SettlingPart[] = direct.map(r => ({ kind: 'direct', sourceId: r.id, allocationId: null, number: r.number, date: day(r.date), recordedAt: r.recordedAt ?? '', amount: fin(r.amount) }));
  for (const r of allocated) {
    if (r.treasuryId !== null) {
      if (r.treasuryDeleted === 0 && r.treasuryStatus === 'completed' && r.reversalOfId === null) {
        parts.push({ kind: 'treasury', sourceId: r.treasuryId, allocationId: r.allocationId, number: r.transactionNumber ?? '', date: day(r.treasuryDate), recordedAt: r.treasuryCreatedAt ?? '', amount: fin(r.amount) });
      }
    } else if (r.chequeId !== null && r.chequeDeleted === 0 && !(LAPSED_CHEQUE_STATUSES as readonly string[]).includes(r.chequeStatus ?? '')) {
      parts.push({ kind: 'cheque', sourceId: r.chequeId, allocationId: r.allocationId, number: r.chequeNumber ?? '', date: day(r.issueDate), recordedAt: r.chequeCreatedAt ?? '', amount: fin(r.amount) });
    }
  }
  // the newest money first: what paid the invoice first keeps paying it
  return parts.sort((a, b) => b.date.localeCompare(a.date) || b.recordedAt.localeCompare(a.recordedAt) || b.sourceId - a.sourceId);
}

/** What of `excess` can leave the invoice, and from which receipts and cheques; nothing is written */
export async function planSettlementExcess(tx: DbExecutor, documentId: number, excess: DecimalValue): Promise<ExcessPlan> {
  let left = fin(excess);
  const plan: ExcessPlan = { parts: [], released: fin(0), kept: fin(0) };
  if (!left.isPositive()) return plan;
  for (const part of await settlingParts(tx, documentId)) {
    if (!left.isPositive()) break;
    if (!part.amount.isPositive() || await FiscalPeriodService.isClosedShared(part.date, tx)) continue;
    const release = part.amount.lessThan(left) ? part.amount : left;
    plan.parts.push({ ...part, release });
    plan.released = plan.released.add(release);
    left = left.subtract(release);
  }
  plan.kept = left;
  return plan;
}

/** The cheques whose parts settle the document, locked before the document itself (their level is lower) */
export async function lockSettlingCheques(tx: DbExecutor, documentId: number): Promise<Set<number>> {
  const parts = await tx.selectDistinct({ chequeId: settlementAllocations.chequeId }).from(settlementAllocations)
    .where(and(eq(settlementAllocations.documentId, documentId), eq(settlementAllocations.isDeleted, 0), isNotNull(settlementAllocations.chequeId)));
  const ids = parts.map(p => Number(p.chequeId));
  if (ids.length > 0) await tx.select({ id: cheques.id }).from(cheques).where(inArray(cheques.id, ids)).orderBy(asc(cheques.id)).for('update');
  return new Set(ids);
}

/** The receipts that settle the document, locked after it and its voucher: a void of one, or a new set of its parts, waits here */
export async function lockSettlingReceipts(tx: DbExecutor, documentId: number): Promise<Set<number>> {
  const ids = (await settlingParts(tx, documentId)).filter(p => p.kind !== 'cheque').map(p => p.sourceId);
  if (ids.length > 0) await tx.select({ id: treasuryTransactions.id }).from(treasuryTransactions).where(inArray(treasuryTransactions.id, ids)).orderBy(asc(treasuryTransactions.id)).for('update');
  return new Set(ids);
}

/**
 * Takes the excess off the invoice. The caller holds the document, before it the cheques of `lockSettlingCheques` and after it
 * the receipts of `lockSettlingReceipts`, and works the excess out under those locks.
 */
export async function releaseSettlementExcess(
  tx: DbExecutor,
  input: { documentId: number; refNumber: string; excess: DecimalValue; lockedCheques: ReadonlySet<number>; lockedReceipts: ReadonlySet<number>; reason: string; userId?: number | null; username: string; userFullName?: string },
): Promise<ExcessPlan> {
  const plan = await planSettlementExcess(tx, input.documentId, input.excess);
  const moved = plan.parts.some(p => !(p.kind === 'cheque' ? input.lockedCheques : input.lockedReceipts).has(p.sourceId));
  if (moved) throw new ConflictError('دریافت‌ها یا چک‌های این فاکتور همین حالا عوض شد؛ دوباره تلاش کنید.', { documentId: input.documentId }, 'SETTLEMENT_PARTS_CHANGED');
  for (const part of plan.parts) {
    const stays = part.amount.subtract(part.release);
    if (part.allocationId !== null) await tx.update(settlementAllocations).set({ isDeleted: 1 }).where(eq(settlementAllocations.id, part.allocationId));
    if (part.kind === 'direct') {
      await tx.update(treasuryTransactions).set({ documentId: null, version: sql`COALESCE(${treasuryTransactions.version}, 1) + 1`, updatedAt: sql`now()` })
        .where(eq(treasuryTransactions.id, part.sourceId));
    }
    if (stays.isPositive()) {
      await tx.insert(settlementAllocations).values({
        documentId: input.documentId, amount: money(stays), createdById: input.userId ?? null,
        treasuryTransactionId: part.kind === 'cheque' ? null : part.sourceId, chequeId: part.kind === 'cheque' ? part.sourceId : null,
      });
    }
    await logActivity({
      tx, userId: input.userId ?? undefined, username: input.username, userFullName: input.userFullName,
      action: 'UPDATE', entity: part.kind === 'cheque' ? 'cheque' : 'treasury_transaction', entityId: String(part.sourceId),
      description: `${part.kind === 'cheque' ? 'چک' : 'تراکنش'} ${part.number}: ${formatPersianNumber(part.release.toNumber(), 4)} از فاکتور «${input.refNumber}» برداشته شد و علی‌الحساب ماند (${input.reason})`,
      details: { before: { documentId: input.documentId, amount: part.amount.toString() }, after: { documentId: stays.isPositive() ? input.documentId : null, amount: stays.toString() } },
    });
  }
  return plan;
}
