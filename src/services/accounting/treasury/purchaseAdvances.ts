import { and, asc, eq, inArray, isNull, ne, notExists, or, sql } from 'drizzle-orm';
import { orm, type DbExecutor } from '../../../db/drizzle.js';
import { customers, documents, historyImportPurchaseRefs, purchaseAdvanceRefs, settlementAllocations, treasuryTransactions } from '../../../db/schema.js';
import { logActivity } from '../../../lib/auditLogger.js';
import { fin, type DecimalValue, type FinancialDecimal } from '../../../lib/financialDecimal.js';
import { settlingSide } from '../../../lib/treasury/foreignSettlement.js';
import type { PurchaseAdvance } from '../../../lib/treasury/purchaseAdvance.js';
import { purchaseRefKeys } from '../../../lib/treasury/purchaseRef.js';
import { MAX_SETTLEMENT_PARTS, SETTLEABLE_DOCUMENT_STATUSES, type SettlementTarget } from '../../../lib/treasury/settlementAllocation.js';
import { formatPersianNumber } from '../../../utils/persianNumber.js';
import { FiscalPeriodService } from '../fiscalPeriod.service.js';
import { documentRemainingAmount } from './documentRemaining.js';
import { insertAllocations, lockAndCheckAllocationTargets } from './settlementAllocationWrite.js';
import { assertSettlementOutsideClosedYears } from './settlementClosedYear.js';
import type { TreasuryAuditActor } from './treasuryAudit.js';
import { resolveTreasuryPartyName } from './treasuryLinks.js';

/**
 * v12 request 18 (owner's order of 10 Dey 1405): money paid to a supplier before the goods came in. The history import records
 * the payment on account with the supplier's invoice numbers it named (`purchase_advance_refs`), and the purchase receipt it
 * records later with one of them is settled from the payment, up to what the receipt owes. Only a part on the document
 * changes, as with «نشاندن روی فاکتورها»; no voucher does. What waits is never stored: a payment waits while it is live and
 * has money no document took, so a voided payment, a part put on by hand and a voided receipt all read right by themselves.
 * v12 request 20: a purchase on credit recorded with a number is settled the same way from the payments whose own reference is
 * that number (`settleCreditPurchaseFromPayments`).
 */

type TreasuryRow = typeof treasuryTransactions.$inferSelect;

export interface NumberedReceipt { supplierId: number; refs: readonly string[] }
export interface AdvanceActor { userId?: number | null; username?: string; userFullName?: string; req?: TreasuryAuditActor['req'] }

/** A purchase receipt that counts as the arrival of a numbered purchase: live, issued and in rials, as the import records it */
export const liveNumberedReceipt = and(
  eq(documents.isDeleted, 0),
  eq(documents.type, 'receipt'),
  inArray(documents.status, [...SETTLEABLE_DOCUMENT_STATUSES]),
  sql`coalesce(nullif(trim(${documents.currency}), ''), 'IRR') = 'IRR'`,
);

/** A supplier payment whose money may still go to a document: completed, not a reversal, not linked to one document whole */
const livePayment = and(
  eq(treasuryTransactions.isDeleted, 0),
  eq(treasuryTransactions.status, 'completed'),
  eq(treasuryTransactions.type, 'payment'),
  eq(treasuryTransactions.partyType, 'supplier'),
  isNull(treasuryTransactions.reversalOfId),
  isNull(treasuryTransactions.documentId),
);

/** Keeps the numbers a payment on account waits for */
export async function recordPurchaseAdvance(tx: DbExecutor, advance: { treasuryId: number; supplierId: number; refs: readonly string[] }): Promise<void> {
  await tx.insert(purchaseAdvanceRefs)
    .values([...new Set(advance.refs)].map(excelRef => ({ treasuryTransactionId: advance.treasuryId, supplierId: advance.supplierId, excelRef })))
    .onConflictDoNothing();
}

/** The payments that named one of the numbers of these receipts, whatever they still have on account */
async function paymentsNaming(tx: DbExecutor, receipts: readonly NumberedReceipt[]): Promise<number[]> {
  const named = receipts.filter(r => r.refs.length > 0)
    .map(r => and(eq(purchaseAdvanceRefs.supplierId, r.supplierId), inArray(purchaseAdvanceRefs.excelRef, [...r.refs])));
  if (named.length === 0) return [];
  const rows = await tx.selectDistinct({ id: purchaseAdvanceRefs.treasuryTransactionId }).from(purchaseAdvanceRefs).where(or(...named));
  return rows.map(r => r.id);
}

/**
 * Locks the payments these receipts may be settled from (level 80), in id order. The stock import calls it once, before its
 * first document and after the items of all its rows (level 40): the void of a receipt takes the items and then the payments,
 * and the void of a payment takes its row and then a voucher number, so neither waits in a circle with an import.
 */
export async function lockPurchaseAdvances(tx: DbExecutor, receipts: readonly NumberedReceipt[]): Promise<void> {
  await lockPayments(tx, await paymentsNaming(tx, receipts));
}

async function lockPayments(tx: DbExecutor, ids: readonly number[]): Promise<void> {
  if (ids.length === 0) return;
  await tx.select({ id: treasuryTransactions.id }).from(treasuryTransactions)
    .where(inArray(treasuryTransactions.id, [...ids])).orderBy(asc(treasuryTransactions.id)).for('update');
}

/**
 * Request 20: the payments a purchase on credit with these numbers may be settled from: the supplier's live payments whose own
 * reference («شماره پیگیری») is one of them. One that waits for goods (`purchase_advance_refs`) stays theirs: the freight of
 * the goods may carry the same number.
 */
async function paymentsForCreditPurchases(tx: DbExecutor, purchases: readonly NumberedReceipt[]): Promise<number[]> {
  const numbered = purchases.filter(p => p.refs.length > 0);
  if (numbered.length === 0) return [];
  const own = await tx.select({ id: treasuryTransactions.id, supplierId: treasuryTransactions.partyId, reference: treasuryTransactions.trackingNumber })
    .from(treasuryTransactions)
    .where(and(
      inArray(treasuryTransactions.partyId, [...new Set(numbered.map(p => p.supplierId))]), livePayment, ne(treasuryTransactions.trackingNumber, ''),
      notExists(tx.select({ one: sql`1` }).from(purchaseAdvanceRefs).where(eq(purchaseAdvanceRefs.treasuryTransactionId, treasuryTransactions.id))),
    ));
  return own.filter(row => {
    const keys = purchaseRefKeys(row.reference);
    return numbered.some(p => p.supplierId === row.supplierId && p.refs.some(ref => keys.includes(ref)));
  }).map(row => row.id);
}

/** `lockPurchaseAdvances` for purchases on credit: before the first voucher of the form or the import, for the same reason */
export async function lockPaymentsOfCreditPurchases(tx: DbExecutor, purchases: readonly NumberedReceipt[]): Promise<void> {
  await lockPayments(tx, await paymentsForCreditPurchases(tx, purchases));
}

/** The parts a payment has on documents: how many, and their sum */
async function placedOf(tx: DbExecutor, treasuryId: number): Promise<{ count: number; sum: FinancialDecimal }> {
  const [row] = await tx.select({ n: sql<number>`count(*)::int`, total: sql<string>`COALESCE(SUM(${settlementAllocations.amount}), 0)::text` })
    .from(settlementAllocations)
    .where(and(eq(settlementAllocations.treasuryTransactionId, treasuryId), eq(settlementAllocations.isDeleted, 0)));
  return { count: Number(row?.n ?? 0), sum: fin(row?.total ?? 0) };
}

export interface SettledAdvance { treasuryId: number; transactionNumber: string; date: string; amount: string; left: string }

/**
 * Settles a purchase receipt just recorded from the payments that named one of its numbers, the oldest payment first, up to
 * what the receipt owes; the rest of a payment stays on account and waits on. A payment dated in a closed year is left as it
 * is (what it settles no longer changes), and so is one that is not in rials.
 */
export async function settleReceiptFromAdvances(tx: DbExecutor, receipt: NumberedReceipt & { documentId: number; refNumber: string }, actor: AdvanceActor): Promise<SettledAdvance[]> {
  return settleFromPayments(tx, await paymentsNaming(tx, [receipt]), {
    supplierId: receipt.supplierId,
    owed: await documentRemainingAmount(tx, receipt.documentId),
    target: { documentId: receipt.documentId },
    title: `رسید خرید ${receipt.refNumber}`,
  }, actor);
}

/** Request 20: the same for a purchase on credit just recorded; `lockPaymentsOfCreditPurchases` ran before its voucher */
export async function settleCreditPurchaseFromPayments(tx: DbExecutor, purchase: NumberedReceipt & { id: number; amount: DecimalValue; title: string }, actor: AdvanceActor): Promise<SettledAdvance[]> {
  return settleFromPayments(tx, await paymentsForCreditPurchases(tx, [purchase]), {
    supplierId: purchase.supplierId,
    owed: fin(purchase.amount),
    target: { creditPurchaseId: purchase.id },
    title: `خرید نسیهٔ ${purchase.title}`,
  }, actor);
}

/** What a live payment still has for a purchase in rials: nothing when it is foreign, split enough already, or of a closed year */
async function freeOf(tx: DbExecutor, payment: TreasuryRow): Promise<FinancialDecimal> {
  const side = settlingSide(payment);
  if (side.currency !== 'IRR') return fin(0);
  const placed = await placedOf(tx, payment.id);
  const free = fin(side.amount).subtract(placed.sum).round(4);
  if (placed.count >= MAX_SETTLEMENT_PARTS || !free.greaterThan(0) || await FiscalPeriodService.isClosedShared(String(payment.date).slice(0, 10), tx)) return fin(0);
  return free;
}

interface FreePayment { day: string; keys: string[]; free: FinancialDecimal }

/** Request 20: the payments a purchase on credit with one of these numbers would be settled from, in the order it takes them */
export async function freePaymentsOfNumbers(tx: DbExecutor, supplierId: number, refs: readonly string[]): Promise<FreePayment[]> {
  const ids = await paymentsForCreditPurchases(tx, [{ supplierId, refs }]);
  if (ids.length === 0) return [];
  const payments = await tx.select().from(treasuryTransactions).where(inArray(treasuryTransactions.id, ids))
    .orderBy(asc(treasuryTransactions.date), asc(treasuryTransactions.id));
  const found: FreePayment[] = [];
  for (const payment of payments) found.push({ day: String(payment.date).slice(0, 10), keys: purchaseRefKeys(payment.trackingNumber), free: await freeOf(tx, payment) });
  return found;
}

async function settleFromPayments(tx: DbExecutor, ids: readonly number[], purchase: { supplierId: number; owed: FinancialDecimal; target: SettlementTarget; title: string }, actor: AdvanceActor): Promise<SettledAdvance[]> {
  if (ids.length === 0) return [];
  const { supplierId, target } = purchase;
  const payments = await tx.select().from(treasuryTransactions)
    .where(and(inArray(treasuryTransactions.id, [...ids]), eq(treasuryTransactions.partyId, supplierId), livePayment))
    .orderBy(asc(treasuryTransactions.date), asc(treasuryTransactions.id)).for('update');
  const settled: SettledAdvance[] = [];
  let owed = purchase.owed;
  for (const payment of payments) {
    if (!owed.greaterThan(0)) break;
    const free = await freeOf(tx, payment);
    if (!free.greaterThan(0)) continue;
    const part = free.lessThan(owed) ? free : owed;
    const parts = [{ ...target, amount: part.toNumber() }];
    await lockAndCheckAllocationTargets(tx, {
      direction: 'payment', partyType: 'supplier', partyId: supplierId, currency: 'IRR',
      partyName: (await resolveTreasuryPartyName(tx, 'supplier', supplierId)) ?? payment.partyName,
    }, parts);
    await insertAllocations(tx, { treasuryTransactionId: payment.id }, parts, actor.userId);
    await logAdvance(tx, payment, actor, `نشاندن پیش‌پرداخت ${payment.transactionNumber} روی ${purchase.title}: ${formatPersianNumber(part.toNumber(), 4)}`,
      { target, before: 0, after: part.toNumber() });
    settled.push({ treasuryId: payment.id, transactionNumber: payment.transactionNumber, date: String(payment.date).slice(0, 10), amount: part.toString(), left: free.subtract(part).toString() });
    owed = owed.subtract(part);
  }
  return settled;
}

/**
 * The void of a purchase receipt: the parts of payments that wait for one of its numbers go back on account, so each waits
 * for the receipt recorded again. Any other payment on the receipt holds the void as before (`assertVoidHasNoTreasuryRows`).
 * The caller holds the document's lock (60); the payments are locked after it (80), in id order.
 */
export async function releaseAdvancesOfReceipt(tx: DbExecutor, doc: { id: number; refNumber: string | null }, actor: AdvanceActor): Promise<void> {
  const own = await tx.select({ supplierId: historyImportPurchaseRefs.supplierId, excelRef: historyImportPurchaseRefs.excelRef })
    .from(historyImportPurchaseRefs).where(eq(historyImportPurchaseRefs.documentId, doc.id));
  const ids = await paymentsNaming(tx, own.map(r => ({ supplierId: r.supplierId, refs: [r.excelRef] })));
  if (ids.length === 0) return;
  const payments = await tx.select().from(treasuryTransactions)
    .where(and(inArray(treasuryTransactions.id, ids), livePayment)).orderBy(asc(treasuryTransactions.id)).for('update');
  for (const payment of payments) {
    const ofReceipt = and(eq(settlementAllocations.treasuryTransactionId, payment.id), eq(settlementAllocations.documentId, doc.id), eq(settlementAllocations.isDeleted, 0));
    const [part] = await tx.select({ amount: settlementAllocations.amount }).from(settlementAllocations).where(ofReceipt);
    if (!part) continue;
    await assertSettlementOutsideClosedYears(tx, { sourceDate: String(payment.date), action: `برداشتن پیش‌پرداخت «${payment.transactionNumber}» از رسید «${doc.refNumber ?? doc.id}»` });
    await tx.update(settlementAllocations).set({ isDeleted: 1 }).where(ofReceipt);
    await logAdvance(tx, payment, actor, `ابطال رسید خرید ${doc.refNumber ?? doc.id}: پیش‌پرداخت ${payment.transactionNumber} دوباره علی‌الحساب و منتظر رسید شد`,
      { target: { documentId: doc.id }, before: fin(part.amount).toNumber(), after: 0 });
  }
}

async function logAdvance(tx: DbExecutor, payment: TreasuryRow, actor: AdvanceActor, description: string, change: { target: SettlementTarget; before: number; after: number }): Promise<void> {
  await logActivity({
    tx,
    req: actor.req,
    userId: actor.userId ?? undefined,
    username: actor.username,
    userFullName: actor.userFullName,
    action: 'UPDATE',
    entity: 'treasury_transaction',
    entityId: String(payment.id),
    description,
    details: { before: { ...change.target, amount: change.before }, after: { ...change.target, amount: change.after } },
  });
}

/** «پیش‌پرداخت‌های منتظر رسید»: the payments recorded before their goods that still have money no document took, oldest first */
export async function listPurchaseAdvances(): Promise<PurchaseAdvance[]> {
  const placed = orm.select({
    treasuryId: sql<number>`${settlementAllocations.treasuryTransactionId}`.as('treasury_id'),
    total: sql<string>`SUM(${settlementAllocations.amount})`.as('total'),
  }).from(settlementAllocations)
    .where(eq(settlementAllocations.isDeleted, 0)).groupBy(settlementAllocations.treasuryTransactionId).as('placed');
  const rows = await orm.select({
    payment: treasuryTransactions, supplierName: customers.name, excelRef: purchaseAdvanceRefs.excelRef, placed: placed.total,
    arrived: sql<boolean>`EXISTS (${orm.select({ one: sql`1` }).from(historyImportPurchaseRefs)
      .innerJoin(documents, eq(documents.id, historyImportPurchaseRefs.documentId))
      .where(and(
        eq(historyImportPurchaseRefs.supplierId, purchaseAdvanceRefs.supplierId),
        eq(historyImportPurchaseRefs.excelRef, purchaseAdvanceRefs.excelRef),
        eq(documents.partyId, purchaseAdvanceRefs.supplierId),
        liveNumberedReceipt,
      ))})`,
  }).from(purchaseAdvanceRefs)
    .innerJoin(treasuryTransactions, eq(treasuryTransactions.id, purchaseAdvanceRefs.treasuryTransactionId))
    .leftJoin(customers, eq(customers.id, purchaseAdvanceRefs.supplierId))
    .leftJoin(placed, eq(placed.treasuryId, treasuryTransactions.id))
    .where(livePayment)
    .orderBy(asc(treasuryTransactions.date), asc(treasuryTransactions.id), asc(purchaseAdvanceRefs.excelRef));
  const advances = new Map<number, PurchaseAdvance>();
  for (const row of rows) {
    const side = settlingSide(row.payment);
    const left = fin(side.amount).subtract(row.placed ?? 0).round(4);
    if (!left.greaterThan(0)) continue;
    const advance = advances.get(row.payment.id) ?? {
      treasuryId: row.payment.id, transactionNumber: row.payment.transactionNumber, date: String(row.payment.date).slice(0, 10),
      supplierName: row.supplierName ?? row.payment.partyName, refs: [], missingRefs: [],
      currency: side.currency, amount: fin(side.amount).toNumber(), left: left.toNumber(),
    };
    advance.refs.push(row.excelRef);
    if (!row.arrived) advance.missingRefs.push(row.excelRef);
    advances.set(row.payment.id, advance);
  }
  return [...advances.values()];
}
