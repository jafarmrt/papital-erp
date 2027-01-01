import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { orm, type DbExecutor } from '../../../db/drizzle.js';
import { cheques, creditPurchases, documents, settlementAllocations, treasuryTransactions } from '../../../db/schema.js';
import { ConflictError, NotFoundError, ValidationError } from '../../../errors/customErrors.js';
import { logActivity } from '../../../lib/auditLogger.js';
import { fin, type DecimalValue } from '../../../lib/financialDecimal.js';
import { assertSettlementOutsideClosedYears, changedSettlementDocuments } from './settlementClosedYear.js';
import { LockHierarchyLevel, validateLockOrder } from '../../../lib/lockOrder.js';
import { money } from '../../../lib/money.js';
import {
  LAPSED_CHEQUE_STATUSES, MAX_SETTLEMENT_PARTS, SETTLEABLE_DOCUMENT_STATUSES, settlementTargetKey,
  type SettlementAllocationInput, type SettlementAllocationView, type SettlementTarget, type SourceAllocations,
} from '../../../lib/treasury/settlementAllocation.js';
import { idempotentTransaction } from '../../../middleware/idempotency.js';
import { formatPersianCode, formatPersianNumber } from '../../../utils/persianNumber.js';
import type { TreasuryAuditActor } from './treasuryAudit.js';
import { assertWithinDocumentRemaining, lockSettlementDocument } from './documentRemaining.js';
import { assertTreasuryDocumentLink, resolveTreasuryPartyName } from './treasuryLinks.js';
import { exactTreasuryAmount } from './treasuryAmount.js';
import { assertNoOpenSiteOrderSettlement } from './siteOrderSettlement.js';
import { creditPurchaseTitle } from '../../../lib/treasury/creditPurchase.js';
import { lockAndCheckCreditPurchasePart, lockCreditPurchase } from './creditPurchaseSettlement.js';
import { settlingSide } from '../../../lib/treasury/foreignSettlement.js';

/**
 * v11 phase 6.1t (M11 / U2, decision ت۵۲-۵): a receipt or payment of the treasury form, or a cheque, settles one or more
 * documents of its party in parts (`settlement_allocations`). The voucher of the receipt or cheque does not change: the
 * party's account takes the whole amount either way; only what each document counts as paid changes.
 *
 * - The source: a live receipt from a customer or payment to a supplier (completed, not a reversal, not a payslip), or a
 *   cheque received from a customer or paid to a supplier that has not bounced or come back. A receipt settles sales
 *   invoices and proformas, a payment purchase documents, with the party and currency rule of a direct link
 *   (`assertTreasuryDocumentLink`).
 * - Each part is above zero, one per document, at most the document's remaining amount (`assertWithinDocumentRemaining`,
 *   the document locked `FOR NO KEY UPDATE` first, in id order), and all parts together at most the source's amount; the
 *   rest stays on account.
 * - A rial receipt or payment that settles a foreign balance (v12, `settlingSide`) is put on documents of that currency, in
 *   that currency: its parts together are at most the units its rials came to.
 * - v12 request 20: a payment or a paid cheque also sits on a purchase on credit (`credit_purchases`), as on a document, by the
 *   rule of `lockAndCheckCreditPurchasePart`; at the same lock level, after the documents.
 * - Writing a new set replaces the old one (old rows keep `is_deleted = 1`); a treasury row linked to one document
 *   directly leaves that link in the same transaction. An empty set puts the whole amount on account.
 * - Lock order: a treasury source locks its documents (60) and then its row (80); a cheque source its cheque (20) and
 *   then its documents (60). The create of a receipt or cheque locks its bank account (10) first.
 */

export type AllocationDirection = 'receipt' | 'payment';

/** What a part needs from its source to check its documents */
export interface AllocationSourceParty {
  direction: AllocationDirection;
  partyType: string;
  partyId: number | null;
  partyName: string;
  currency: string;
}

function notAllocatable(message: string): ConflictError {
  return new ConflictError(message, undefined, 'SETTLEMENT_SOURCE_NOT_ALLOCATABLE');
}

/** The lock order of the targets: the documents by id, then the credit purchases by id */
const byLockOrder = (a: SettlementTarget, b: SettlementTarget): number =>
  Number(a.creditPurchaseId !== undefined) - Number(b.creditPurchaseId !== undefined)
  || Number(a.documentId ?? a.creditPurchaseId) - Number(b.documentId ?? b.creditPurchaseId);

/**
 * The parts as sent: an array of `{ documentId | creditPurchaseId, amount }` with exact amounts above zero, one per target, at
 * most `MAX_SETTLEMENT_PARTS`, together at most the source's amount. Sorted in the lock order.
 */
export function normalizeAllocations(input: readonly SettlementAllocationInput[] | null | undefined, sourceAmount: number | string): SettlementAllocationInput[] {
  const parts = Array.isArray(input) ? input : [];
  if (parts.length > MAX_SETTLEMENT_PARTS) {
    throw new ValidationError(`یک دریافت یا چک حداکثر روی ${formatPersianNumber(MAX_SETTLEMENT_PARTS)} سند می‌نشیند.`, undefined, 'SETTLEMENT_ALLOCATION_INVALID');
  }
  const seen = new Set<string>();
  const normalized = parts.map((part): SettlementAllocationInput => {
    const id = Number(part?.creditPurchaseId ?? part?.documentId);
    if (!Number.isInteger(id) || id <= 0 || (part.creditPurchaseId && part.documentId)) {
      throw new ValidationError('سند هر سهم را از فهرست انتخاب کنید.', undefined, 'SETTLEMENT_ALLOCATION_INVALID');
    }
    const target: SettlementTarget = part.creditPurchaseId ? { creditPurchaseId: id } : { documentId: id };
    if (seen.has(settlementTargetKey(target))) {
      throw new ValidationError('هر سند فقط یک سهم از این دریافت یا چک می‌گیرد.', undefined, 'SETTLEMENT_ALLOCATION_INVALID');
    }
    seen.add(settlementTargetKey(target));
    const amount = exactTreasuryAmount(part.amount, 'مبلغ سهم');
    if (!(amount > 0)) {
      throw new ValidationError('مبلغ هر سهم باید بزرگتر از صفر باشد.', undefined, 'SETTLEMENT_ALLOCATION_INVALID');
    }
    return { ...target, amount };
  });
  const total = normalized.reduce((sum, p) => sum.add(p.amount), fin(0));
  if (total.greaterThan(fin(sourceAmount))) {
    throw new ValidationError(
      `جمع سهم‌ها (${formatPersianNumber(total.toNumber(), 4)}) از مبلغ دریافت یا چک (${formatPersianNumber(fin(sourceAmount).toNumber(), 4)}) بیشتر است.`,
      { total: total.toNumber(), amount: fin(sourceAmount).toNumber() },
      'SETTLEMENT_ALLOCATION_EXCEEDS_SOURCE',
    );
  }
  return normalized.sort(byLockOrder);
}

/** A receipt settles sales documents of a customer, a payment purchase documents of a supplier */
export function assertAllocatableParty(direction: AllocationDirection, partyType: string): void {
  const expected = direction === 'receipt' ? 'customer' : 'supplier';
  if (partyType !== expected) {
    throw new ValidationError(
      direction === 'receipt'
        ? 'فقط دریافت از مشتری روی فاکتورهای فروش می‌نشیند.'
        : 'فقط پرداخت به تأمین‌کننده روی سندهای خرید می‌نشیند.',
      undefined,
      'SETTLEMENT_ALLOCATION_PARTY_INVALID',
    );
  }
}

/**
 * Under the caller's earlier locks: each document is locked in id order and checked against the source (live, the right
 * side, the same party and currency) and its remaining amount. The caller has already released any old parts of this
 * source, so they do not count against the new ones; `kept` is what the source put on each document before (its parts,
 * or its direct link), so a draft it already settles may keep that part or a smaller one.
 */
export async function lockAndCheckAllocationTargets(
  tx: DbExecutor,
  source: AllocationSourceParty,
  parts: readonly SettlementAllocationInput[],
  kept: ReadonlyMap<number, DecimalValue> = new Map(),
): Promise<void> {
  for (const part of parts) {
    if (part.creditPurchaseId !== undefined) {
      await lockAndCheckCreditPurchasePart(tx, source, part);
      continue;
    }
    await lockSettlementDocument(tx, part.documentId);
    await assertTreasuryDocumentLink(tx, {
      type: source.direction,
      documentId: part.documentId,
      partyType: source.partyType,
      partyId: source.partyId,
      partyName: source.partyName,
      currency: source.currency,
    });
    await assertSettleableDocumentStatus(tx, part, kept.get(part.documentId));
    await assertWithinDocumentRemaining(tx, { documentId: part.documentId, amount: part.amount }, { exact: true });
  }
}

/**
 * A draft is still changed freely, so no new part sits on it (422 `SETTLEMENT_DOCUMENT_NOT_ISSUED`). A draft this source
 * already settles (a proforma sent back to draft, or an old direct link) keeps its part or a smaller one, so the window
 * still saves the set it opened on (review of M11). v12 phase 10 (TD-1393): the proforma of an open site order takes no
 * new part either (409 `SETTLEMENT_SITE_ORDER_OPEN`, `assertNoOpenSiteOrderSettlement`).
 */
export async function assertSettleableDocumentStatus(tx: DbExecutor, part: { documentId: number; amount: DecimalValue }, keptAmount: DecimalValue | undefined): Promise<void> {
  await assertNoOpenSiteOrderSettlement(tx, part, keptAmount);
  const [doc] = await tx.select({ refNumber: documents.refNumber, status: documents.status }).from(documents).where(eq(documents.id, part.documentId));
  if (!doc || SETTLEABLE_DOCUMENT_STATUSES.includes(doc.status ?? '')) return;
  if (keptAmount !== undefined && fin(part.amount).lessThanOrEqual(keptAmount)) return;
  throw new ValidationError(
    keptAmount !== undefined
      ? `سند «${formatPersianCode(doc.refNumber ?? part.documentId)}» پیش‌نویس است و صادر نشده؛ سهم کنونی آن می‌ماند یا کم می‌شود اما بیشتر نمی‌شود.`
      : `سند «${formatPersianCode(doc.refNumber ?? part.documentId)}» پیش‌نویس است و صادر نشده؛ دریافت و چک فقط روی فاکتور نهایی یا پیش‌فاکتور می‌نشیند.`,
    { documentId: part.documentId, status: doc.status, kept: keptAmount === undefined ? null : fin(keptAmount).toNumber() },
    'SETTLEMENT_DOCUMENT_NOT_ISSUED',
  );
}

/** Locks the targets of a new set in the lock order, before the source's own row */
async function lockTargets(tx: DbExecutor, parts: readonly SettlementAllocationInput[]): Promise<void> {
  for (const part of parts) {
    if (part.creditPurchaseId !== undefined) await lockCreditPurchase(tx, part.creditPurchaseId);
    else await lockSettlementDocument(tx, part.documentId);
  }
}

/** What a source put on each document before a new set replaces it: its live parts, or its direct link */
function keptAmounts(before: readonly SettlementAllocationView[], direct: { documentId: number | null; amount: DecimalValue } | null): Map<number, DecimalValue> {
  const kept = new Map<number, DecimalValue>(before.flatMap(p => (p.documentId === null ? [] : [[p.documentId, p.amount] as const])));
  if (direct?.documentId) kept.set(direct.documentId, direct.amount);
  return kept;
}

export async function insertAllocations(
  tx: DbExecutor,
  source: { treasuryTransactionId: number } | { chequeId: number } | { colleagueExpenseId: number },
  parts: readonly SettlementAllocationInput[],
  userId: number | null | undefined,
): Promise<void> {
  if (parts.length === 0) return;
  await tx.insert(settlementAllocations).values(parts.map(part => ({
    documentId: part.documentId ?? null,
    creditPurchaseId: part.creditPurchaseId ?? null,
    treasuryTransactionId: 'treasuryTransactionId' in source ? source.treasuryTransactionId : null,
    chequeId: 'chequeId' in source ? source.chequeId : null,
    colleagueExpenseId: 'colleagueExpenseId' in source ? source.colleagueExpenseId : null,
    amount: money(part.amount),
    createdById: userId ?? null,
  })));
}

/** The current parts of one source with the numbers of what they sit on (a source that is live has only live parts) */
export async function sourceAllocationViews(
  tx: DbExecutor,
  source: { kind: 'treasury' | 'cheque'; id: number; number: string; date: string; status: string },
): Promise<SettlementAllocationView[]> {
  const rows = await tx.select({
    id: settlementAllocations.id, documentId: settlementAllocations.documentId, amount: settlementAllocations.amount, refNumber: documents.refNumber,
    creditPurchaseId: settlementAllocations.creditPurchaseId, reference: creditPurchases.reference,
  })
    .from(settlementAllocations)
    .leftJoin(documents, eq(documents.id, settlementAllocations.documentId))
    .leftJoin(creditPurchases, eq(creditPurchases.id, settlementAllocations.creditPurchaseId))
    .where(and(
      source.kind === 'treasury' ? eq(settlementAllocations.treasuryTransactionId, source.id) : eq(settlementAllocations.chequeId, source.id),
      eq(settlementAllocations.isDeleted, 0),
    ))
    .orderBy(asc(settlementAllocations.documentId), asc(settlementAllocations.creditPurchaseId));
  return rows.map(r => ({
    id: r.id, documentId: r.documentId, creditPurchaseId: r.creditPurchaseId, amount: fin(r.amount).toNumber(),
    refNumber: r.creditPurchaseId !== null ? purchaseTitle({ id: r.creditPurchaseId, reference: r.reference ?? '' }) : String(r.refNumber ?? r.documentId),
    source: source.kind, sourceId: source.id, sourceNumber: source.number, date: source.date, status: source.status,
  }));
}

function sourceSummary(kind: 'treasury' | 'cheque', id: number, amount: DecimalValue, allocations: SettlementAllocationView[], directDocumentId: number | null): SourceAllocations {
  const placed = allocations.reduce((sum, a) => sum.add(a.amount), fin(0)).add(directDocumentId ? fin(amount) : 0);
  const left = fin(amount).subtract(placed);
  return { source: kind, sourceId: id, amount: fin(amount).toNumber(), allocations, unallocated: left.isNegative() ? 0 : left.toNumber() };
}

/** The parts of a recorded receipt or cheque, read now (the window of «نشاندن روی فاکتورها») */
export function readSourceAllocations(source: { treasuryId: number } | { chequeId: number }): Promise<SourceAllocations & { directDocumentId: number | null }> {
  return readSourceAllocationsIn(orm, source);
}

async function readSourceAllocationsIn(tx: DbExecutor, source: { treasuryId: number } | { chequeId: number }): Promise<SourceAllocations & { directDocumentId: number | null }> {
  if ('treasuryId' in source) {
    const [row] = await tx.select().from(treasuryTransactions)
      .where(and(eq(treasuryTransactions.id, source.treasuryId), eq(treasuryTransactions.isDeleted, 0)));
    if (!row) throw new NotFoundError('تراکنش خزانه یافت نشد');
    // a voided row or a reversal settles nothing, whatever parts it kept (review of M11)
    const live = row.status === 'completed' && row.reversalOfId === null;
    const views = live
      ? await sourceAllocationViews(tx, { kind: 'treasury', id: row.id, number: row.transactionNumber, date: String(row.date).slice(0, 10), status: row.method })
      : [];
    return { ...sourceSummary('treasury', row.id, settlingSide(row).amount, views, row.documentId ?? null), directDocumentId: row.documentId ?? null };
  }
  const [cheque] = await tx.select().from(cheques).where(and(eq(cheques.id, source.chequeId), eq(cheques.isDeleted, 0)));
  if (!cheque) throw new NotFoundError('چک یافت نشد');
  // a bounced or returned cheque settles nothing, whatever parts it kept (review of M11)
  const views = (LAPSED_CHEQUE_STATUSES as readonly string[]).includes(cheque.status ?? '')
    ? []
    : await sourceAllocationViews(tx, { kind: 'cheque', id: cheque.id, number: cheque.chequeNumber, date: String(cheque.issueDate).slice(0, 10), status: cheque.status ?? '' });
  return { ...sourceSummary('cheque', cheque.id, cheque.amount, views, null), directDocumentId: null };
}

async function releaseSourceAllocations(tx: DbExecutor, source: { treasuryTransactionId: number } | { chequeId: number }): Promise<void> {
  await tx.update(settlementAllocations)
    .set({ isDeleted: 1 })
    .where(and(
      'treasuryTransactionId' in source
        ? eq(settlementAllocations.treasuryTransactionId, source.treasuryTransactionId)
        : eq(settlementAllocations.chequeId, source.chequeId),
      eq(settlementAllocations.isDeleted, 0),
    ));
}

/** Live parts a treasury row has (the move to another document refuses such a row) */
export async function hasLiveSourceAllocations(tx: DbExecutor, treasuryTransactionId: number): Promise<boolean> {
  const [row] = await tx.select({ id: settlementAllocations.id }).from(settlementAllocations)
    .where(and(eq(settlementAllocations.treasuryTransactionId, treasuryTransactionId), eq(settlementAllocations.isDeleted, 0)))
    .limit(1);
  return Boolean(row);
}

function partsText(parts: readonly SettlementAllocationView[]): string {
  if (parts.length === 0) return 'علی‌الحساب';
  return parts.map(p => `«${p.refNumber}» ${formatPersianNumber(p.amount, 4)}`).join('، ');
}

/** A part as the activity log keeps it */
const partOf = (p: SettlementAllocationView) => (p.creditPurchaseId ? { creditPurchaseId: p.creditPurchaseId, amount: p.amount } : { documentId: p.documentId, amount: p.amount });

/** The window replaces the whole set, so a set changed since it opened (another user, or an import that settled a receipt) is not overwritten unseen */
function assertOpenedParts(openedWith: readonly SettlementAllocationInput[] | undefined, now: readonly SettlementAllocationView[]): void {
  if (!openedWith) return;
  const key = (parts: ReadonlyArray<{ documentId?: number | null; creditPurchaseId?: number | null; amount: DecimalValue }>) => parts.map(p => `${settlementTargetKey(p)}:${fin(p.amount).round(4).toString()}`).sort().join(' ');
  if (key(openedWith) === key(now)) return;
  throw new ConflictError('سهم سندها از وقتی این پنجره باز شد عوض شده است؛ پنجره را ببندید، دوباره باز کنید و سهم‌ها را از نو ببینید.', undefined, 'SETTLEMENT_PARTS_CHANGED');
}

/**
 * `PUT /accounting/settlement/treasury/:id` and `/cheques/:id`: the new set of parts of one receipt or cheque, in place
 * of the old one (an empty set puts it all on account). Each change writes one activity row with the parts before and
 * after.
 */
export async function replaceSourceAllocations(params: {
  source: { treasuryId: number } | { chequeId: number };
  allocations: readonly SettlementAllocationInput[];
  /** the parts the window opened on, when it says them */
  openedWith?: readonly SettlementAllocationInput[];
  userId?: number;
  username?: string;
  audit?: TreasuryAuditActor;
}): Promise<SourceAllocations> {
  return idempotentTransaction(async (tx) => {
    if ('treasuryId' in params.source) return replaceTreasuryAllocations(tx, params.source.treasuryId, params);
    return replaceChequeAllocations(tx, params.source.chequeId, params);
  });
}

async function replaceTreasuryAllocations(
  tx: DbExecutor,
  id: number,
  params: { allocations: readonly SettlementAllocationInput[]; openedWith?: readonly SettlementAllocationInput[]; userId?: number; audit?: TreasuryAuditActor },
): Promise<SourceAllocations> {
  validateLockOrder([
    { name: 'document', hierarchyLevel: LockHierarchyLevel.DOCUMENTS },
    { name: 'treasuryTransaction', hierarchyLevel: LockHierarchyLevel.TREASURY_TRANSACTIONS },
  ]);
  const [peek] = await tx.select().from(treasuryTransactions)
    .where(and(eq(treasuryTransactions.id, id), eq(treasuryTransactions.isDeleted, 0)));
  if (!peek) throw new NotFoundError('تراکنش خزانه یافت نشد');
  const parts = normalizeAllocations(params.allocations, fin(settlingSide(peek).amount).toString());
  // the documents first (level 60), then the row (level 80); a void of the row waits here or is seen below
  await lockTargets(tx, parts);
  const [row] = await tx.select().from(treasuryTransactions)
    .where(and(eq(treasuryTransactions.id, id), eq(treasuryTransactions.isDeleted, 0)))
    .for('update');
  if (!row) throw new NotFoundError('تراکنش خزانه یافت نشد');
  if (row.status !== 'completed' || row.reversalOfId !== null || row.payrollId) {
    throw notAllocatable(`تراکنش «${row.transactionNumber}» باطل‌شده، ردیف ابطال یا پرداخت فیش حقوق است و روی سندی نمی‌نشیند.`);
  }
  const direction: AllocationDirection = row.type === 'payment' ? 'payment' : 'receipt';
  if (row.type !== 'receipt' && row.type !== 'payment') throw notAllocatable(`تراکنش «${row.transactionNumber}» دریافت یا پرداخت نیست.`);
  assertAllocatableParty(direction, row.partyType || 'other');
  // the row's own currency and amount, or the foreign units a rial row settles
  const side = settlingSide(row);

  const before = await sourceAllocationViews(tx, { kind: 'treasury', id: row.id, number: row.transactionNumber, date: String(row.date).slice(0, 10), status: row.method });
  const previousDocumentId = row.documentId ?? null;
  // v11 phase 7.2 (F2): what a row dated in a closed year settles does not change
  const beforeParts = previousDocumentId !== null ? [...before, { documentId: previousDocumentId, amount: side.amount }] : before;
  // a direct link may be to a document the window does not list, so only the parts are compared
  assertOpenedParts(params.openedWith?.filter(p => p.documentId !== previousDocumentId), before);
  const changedTreasuryDocuments = changedSettlementDocuments(beforeParts, parts);
  if (changedTreasuryDocuments.length > 0) {
    await assertSettlementOutsideClosedYears(tx, { sourceDate: String(row.date), action: `نشاندن تراکنش «${row.transactionNumber}» روی سندها` });
  }
  await releaseSourceAllocations(tx, { treasuryTransactionId: row.id });
  if (previousDocumentId !== null) {
    // the direct link to one document gives way to the parts, in the same transaction
    await tx.update(treasuryTransactions)
      .set({ documentId: null, version: (row.version ?? 1) + 1, updatedAt: sql`now()` })
      .where(eq(treasuryTransactions.id, row.id));
  }
  const partyName = (await resolveTreasuryPartyName(tx, row.partyType || 'other', row.partyId)) ?? row.partyName;
  await lockAndCheckAllocationTargets(tx, {
    direction, partyType: row.partyType || 'other', partyId: row.partyId ?? null, partyName, currency: side.currency,
  }, parts, keptAmounts(before, { documentId: previousDocumentId, amount: side.amount }));
  await insertAllocations(tx, { treasuryTransactionId: row.id }, parts, params.userId);

  const after = await sourceAllocationViews(tx, { kind: 'treasury', id: row.id, number: row.transactionNumber, date: String(row.date).slice(0, 10), status: row.method });
  const refs = await documentRefs(tx, previousDocumentId ? [previousDocumentId] : []);
  const beforeText = previousDocumentId !== null
    ? `«${refs.get(previousDocumentId) ?? previousDocumentId}» ${formatPersianNumber(fin(side.amount).toNumber(), 4)}`
    : partsText(before);
  await logActivity({
    tx,
    req: params.audit?.req,
    userFullName: params.audit?.userFullName,
    action: 'UPDATE',
    entity: 'treasury_transaction',
    entityId: String(row.id),
    description: `نشاندن تراکنش ${row.transactionNumber} روی سندها: از ${beforeText} به ${partsText(after)}`,
    details: {
      before: { documentId: previousDocumentId, allocations: before.map(partOf) },
      after: { documentId: null, allocations: after.map(partOf) },
    },
  });
  return sourceSummary('treasury', row.id, side.amount, after, null);
}

async function replaceChequeAllocations(
  tx: DbExecutor,
  id: number,
  params: { allocations: readonly SettlementAllocationInput[]; openedWith?: readonly SettlementAllocationInput[]; userId?: number; audit?: TreasuryAuditActor },
): Promise<SourceAllocations> {
  validateLockOrder([
    { name: 'cheque', hierarchyLevel: LockHierarchyLevel.CHEQUES },
    { name: 'document', hierarchyLevel: LockHierarchyLevel.DOCUMENTS },
  ]);
  const [cheque] = await tx.select().from(cheques)
    .where(and(eq(cheques.id, id), eq(cheques.isDeleted, 0)))
    .for('update');
  if (!cheque) throw new NotFoundError('چک یافت نشد');
  if ((LAPSED_CHEQUE_STATUSES as readonly string[]).includes(cheque.status ?? '')) {
    throw notAllocatable(`چک «${cheque.chequeNumber}» برگشت خورده یا عودت شده است و روی سندی نمی‌نشیند.`);
  }
  const direction: AllocationDirection = cheque.type === 'paid' ? 'payment' : 'receipt';
  const partyType = cheque.partyType || (cheque.type === 'paid' ? 'supplier' : 'customer');
  assertAllocatableParty(direction, partyType);
  const parts = normalizeAllocations(params.allocations, cheque.amount.toString());

  const view = { kind: 'cheque' as const, id: cheque.id, number: cheque.chequeNumber, date: String(cheque.issueDate).slice(0, 10), status: cheque.status ?? '' };
  const before = await sourceAllocationViews(tx, view);
  assertOpenedParts(params.openedWith, before);
  // v11 phase 7.2 (F2): as for a treasury row, with the cheque's issue date
  const changedChequeDocuments = changedSettlementDocuments(before, parts);
  if (changedChequeDocuments.length > 0) {
    await assertSettlementOutsideClosedYears(tx, { sourceDate: cheque.issueDate, action: `نشاندن چک «${cheque.chequeNumber}» روی سندها` });
  }
  await releaseSourceAllocations(tx, { chequeId: cheque.id });
  const partyName = (await resolveTreasuryPartyName(tx, partyType, cheque.partyId)) ?? cheque.partyName;
  await lockAndCheckAllocationTargets(tx, {
    direction, partyType, partyId: cheque.partyId ?? null, partyName, currency: cheque.currency || 'IRR',
  }, parts, keptAmounts(before, null));
  await insertAllocations(tx, { chequeId: cheque.id }, parts, params.userId);

  const after = await sourceAllocationViews(tx, view);
  await logActivity({
    tx,
    req: params.audit?.req,
    userFullName: params.audit?.userFullName,
    action: 'UPDATE',
    entity: 'cheque',
    entityId: String(cheque.id),
    description: `نشاندن چک ${cheque.chequeNumber} روی سندها: از ${partsText(before)} به ${partsText(after)}`,
    details: {
      before: { allocations: before.map(partOf) },
      after: { allocations: after.map(partOf) },
    },
  });
  return sourceSummary('cheque', cheque.id, cheque.amount, after, null);
}

/** What each part sits on, as a person reads it: the document's number, or the credit purchase with its number */
export async function partTitles(tx: DbExecutor, parts: readonly SettlementTarget[]): Promise<string[]> {
  const refs = await documentRefs(tx, parts.flatMap(p => (p.documentId !== undefined ? [p.documentId] : [])));
  const purchaseIds = parts.flatMap(p => (p.creditPurchaseId !== undefined ? [p.creditPurchaseId] : []));
  const purchases = purchaseIds.length === 0 ? [] : await tx.select({ id: creditPurchases.id, reference: creditPurchases.reference }).from(creditPurchases).where(inArray(creditPurchases.id, purchaseIds));
  const titles = new Map(purchases.map(p => [p.id, purchaseTitle(p)]));
  return parts.map(p => (p.creditPurchaseId !== undefined ? titles.get(p.creditPurchaseId) : refs.get(p.documentId)) ?? '');
}

const purchaseTitle = (purchase: { id: number; reference: string }) => `خرید نسیهٔ ${creditPurchaseTitle(purchase)}`;

async function documentRefs(tx: DbExecutor, ids: number[]): Promise<Map<number, string>> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return new Map();
  const rows = await tx.select({ id: documents.id, refNumber: documents.refNumber }).from(documents).where(inArray(documents.id, unique));
  return new Map(rows.map(r => [r.id, String(r.refNumber ?? r.id)]));
}
