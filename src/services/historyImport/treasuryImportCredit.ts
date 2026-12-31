import { and, asc, eq, inArray, isNull, ne } from 'drizzle-orm';
import type { DbExecutor } from '../../db/drizzle.js';
import { accounts, colleagueExpenseLines, colleagueExpenses, creditPurchases, customers, documents, personnel, treasuryTransactions } from '../../db/schema.js';
import { ValidationError } from '../../errors/customErrors.js';
import { fin } from '../../lib/financialDecimal.js';
import { purchaseRefKeys } from '../../lib/treasury/purchaseRef.js';
import { treasuryImportDescription, type TreasuryImportRow, type TreasuryImportRowOutcome } from '../../lib/historyImport/treasuryHistoryImport.js';
import { SETTLEABLE_DOCUMENT_STATUSES, type SettlementAllocationInput } from '../../lib/treasury/settlementAllocation.js';
import { formatPersianDate, formatPersianNumber, toPersianDigits } from '../../utils.js';
import { createColleaguePurchase } from '../accounting/treasury/colleaguePurchase.service.js';
import { createCreditPurchase } from '../accounting/treasury/creditPurchase.service.js';
import { creditPurchaseRemaining } from '../accounting/treasury/creditPurchaseSettlement.js';
import { isPurchaseAccount } from '../accounting/treasury/expenseProject.js';
import { lockPaymentsOfCreditPurchases } from '../accounting/treasury/purchaseAdvances.js';
import type { TreasuryAuditActor } from '../accounting/treasury/treasuryAudit.js';
import { leftOfTarget, settledOutcome } from './treasuryImportParts.js';
import { purchaseReceiptsOfRef, receiptsOfRefs } from './treasuryImportPurchases.js';

/**
 * v12 request 20: the rows of «هزینه‌ها» that move no account of ours: a purchase on credit («حساب نقد و بانک» is the supplier),
 * and goods of a supplier a colleague paid themselves. Each goes through the service its own form calls.
 */

interface ImportActor { userId?: number; username?: string; audit?: TreasuryAuditActor }
interface PreparedCreditRow { row: TreasuryImportRow; isoDate: string; amount: string }
type RowResult = Pick<TreasuryImportRowOutcome, 'created' | 'settled' | 'notice'>;

export const creditKeyOf = (p: PreparedCreditRow): string => [p.isoDate, 'credit', Number(p.row.partyId), fin(p.amount).round(4).toString()].join('|');

/** The purchases on credit already recorded like one of these rows: same day, supplier and amount */
export async function bookedCreditKeys(tx: DbExecutor, prepared: readonly PreparedCreditRow[], days: string[]): Promise<string[]> {
  const suppliers = suppliersOf(prepared.map(p => p.row), ['credit_purchase']);
  if (suppliers.length === 0) return [];
  const booked = await tx.select({ supplierId: creditPurchases.supplierId, date: creditPurchases.date, amount: creditPurchases.amount }).from(creditPurchases)
    .where(and(inArray(creditPurchases.supplierId, suppliers), inArray(creditPurchases.date, days), eq(creditPurchases.status, 'active')));
  return booked.map(b => [b.date, 'credit', b.supplierId, fin(b.amount).round(4).toString()].join('|'));
}

const suppliersOf = (rows: readonly TreasuryImportRow[], kinds: ReadonlyArray<TreasuryImportRow['kind']>): number[] =>
  [...new Set(rows.filter(r => kinds.includes(r.kind)).map(r => Number(r.partyId)).filter(id => id > 0))];

/**
 * What the rows of this file lock, before the first of them takes a voucher number: the colleagues (level 30), then, for the
 * suppliers of the purchases on credit and of the goods a colleague paid, their open documents and purchases (60) and the payments such a purchase may be settled
 * from (80). A form that holds one of them never waits for another the import took later.
 */
export async function lockForCreditRows(tx: DbExecutor, rows: readonly TreasuryImportRow[]): Promise<void> {
  const colleagues = [...new Set(rows.filter(r => r.kind === 'colleague_expense' || r.kind === 'colleague_purchase').map(r => Number(r.personnelId)).filter(id => id > 0))];
  if (colleagues.length > 0) await tx.select({ id: personnel.id }).from(personnel).where(inArray(personnel.id, colleagues)).orderBy(asc(personnel.id)).for('update');
  const suppliers = suppliersOf(rows, ['credit_purchase', 'colleague_purchase']);
  if (suppliers.length === 0) return;
  await tx.select({ id: documents.id }).from(documents)
    .where(and(inArray(documents.partyId, suppliers), eq(documents.isDeleted, 0), inArray(documents.type, ['purchase', 'receipt']), inArray(documents.status, [...SETTLEABLE_DOCUMENT_STATUSES])))
    .orderBy(asc(documents.id)).for('no key update');
  await tx.select({ id: creditPurchases.id }).from(creditPurchases)
    .where(and(inArray(creditPurchases.supplierId, suppliers), eq(creditPurchases.status, 'active'))).orderBy(asc(creditPurchases.id)).for('no key update');
  await lockPaymentsOfCreditPurchases(tx, rows.filter(r => r.kind === 'credit_purchase').map(r => ({ supplierId: Number(r.partyId), refs: purchaseRefKeys(r.invoiceRef) })));
}

/** «خرید نسیه»: the account of the expense type is debited and the supplier credited; no account of ours moves */
export async function postCreditPurchase(tx: DbExecutor, p: PreparedCreditRow & { projectId: number | null }, actor: ImportActor): Promise<RowResult> {
  const { row } = p;
  const created = await createCreditPurchase({
    supplierId: Number(row.partyId),
    date: p.isoDate,
    reference: row.invoiceRef,
    accountId: Number(row.contraAccountId),
    projectId: p.projectId,
    amount: p.amount,
    // the number is a field of its own here
    description: treasuryImportDescription({ ...row, invoiceRef: '' }),
    ...actor,
  }, tx);
  const receipts: number[] = [];
  for (const key of purchaseRefKeys(row.invoiceRef)) receipts.push(...await purchaseReceiptsOfRef(tx, created.supplierId, key));
  const said = [
    receipts.length > 0 && 'رسید خریدی با همین شماره از این تأمین‌کننده در انبار هست؛ اگر این ردیف همان کالاست، بدهی دو بار حساب می‌شود و ردیف باید برداشته شود',
    await expensedAlready(tx, row) && 'هزینه‌ای با همین شماره روی همین حساب پیش‌تر پرداخت و ثبت شده است؛ اگر پرداخت همین خرید بوده، هزینه دو بار حساب شده است: آن را ابطال و در «دریافت و پرداخت» با طرف حساب همین تأمین‌کننده وارد کنید',
    created.settledFrom.length > 0 && `پرداخت قبلی با همین شماره (${[...new Set(created.settledFrom.map(s => formatPersianDate(s.date)))].join('، ')}) روی این خرید نشست`,
  ].filter(Boolean);
  return { created: created.voucherNumber ? [`سند ${created.voucherNumber}`] : [], ...(said.length > 0 ? { notice: `${said.join('؛ ')}.` } : {}) };
}

/** Goods a colleague paid: the receipt with the row's number is settled, up to the row's whole amount, and the colleague is owed */
export async function postColleaguePurchase(tx: DbExecutor, p: PreparedCreditRow & { description: string }, actor: ImportActor): Promise<RowResult> {
  const { row } = p;
  const supplierId = Number(row.partyId);
  const refs = purchaseRefKeys(row.purchaseRef);
  if (refs.length === 0) {
    throw new ValidationError('خرید مواد با پول همکار شمارهٔ فاکتور می‌خواهد: در «شماره مرجع-فاکتور» همین ردیف، عددی را بنویسید که «شماره فاکتور مرجع» رسید انبار آن دارد.', { rowNo: row.rowNo }, 'HISTORY_IMPORT_COLLEAGUE_PURCHASE_REF');
  }
  const named = await receiptsOfRefs(tx, supplierId, refs);
  const numbers = toPersianDigits(refs.join('، '));
  if (named.missing.length > 0) {
    throw new ValidationError(
      `رسید خریدی با «شماره فاکتور مرجع» ${toPersianDigits(named.missing.join('، '))} از این تأمین‌کننده در برنامه نیست. خرید مواد با پول همکار فقط روی رسید انبارش ثبت می‌شود: اول انبار آن ماه را وارد کنید یا شماره را درست کنید. اگر این خرید به انبار نمی‌آید، نوع هزینهٔ آن را به حساب هزینه یا دارایی‌اش وصل کنید.${named.hint && ' اگر همکار بدهی خرید نسیهٔ همین شماره را داده است، آن را با «خرید از تأمین‌کننده» در «هزینهٔ پرداختی همکار» ثبت کنید.'}`,
      { rowNo: row.rowNo }, 'HISTORY_IMPORT_COLLEAGUE_PURCHASE_RECEIPT',
    );
  }
  const parts: SettlementAllocationInput[] = [];
  let left = fin(p.amount);
  for (const target of named.targets) {
    const remaining = await leftOfTarget(tx, target);
    if (!left.greaterThan(0) || !remaining.greaterThan(0)) continue;
    const part = left.lessThan(remaining) ? left : remaining;
    parts.push({ ...target, amount: part.toNumber() });
    left = left.subtract(part);
  }
  if (left.greaterThan(0)) {
    throw new ValidationError(
      `مبلغ این ردیف ${formatPersianNumber(left.toNumber(), 4)} ریال از ماندهٔ رسید خرید ${numbers} بیشتر است؛ پول همکار فقط به اندازهٔ بدهی همان رسید ثبت می‌شود. مبلغ یا شماره را درست کنید.`,
      { rowNo: row.rowNo }, 'HISTORY_IMPORT_COLLEAGUE_PURCHASE_AMOUNT',
    );
  }
  const created = await createColleaguePurchase({ personnelId: Number(row.personnelId), supplierId, date: p.isoDate, amount: p.amount, allocations: parts, description: p.description, ...actor }, tx);
  return { created: created.voucherNumber ? [`سند ${created.voucherNumber}`] : [], settled: await settledOutcome(tx, parts, 'IRR') };
}

/** Whether a payment of ours or of a colleague with this purchase's number is already an expense on the same account */
async function expensedAlready(tx: DbExecutor, row: TreasuryImportRow): Promise<boolean> {
  const keys = purchaseRefKeys(row.invoiceRef);
  if (keys.length === 0) return false;
  const named = (text: string | null) => purchaseRefKeys(text).some(key => keys.includes(key));
  const paid = await tx.select({ reference: treasuryTransactions.trackingNumber }).from(treasuryTransactions).where(and(
    eq(treasuryTransactions.type, 'payment'), eq(treasuryTransactions.partyType, 'other'), eq(treasuryTransactions.contraAccountId, Number(row.contraAccountId)),
    eq(treasuryTransactions.status, 'completed'), eq(treasuryTransactions.isDeleted, 0), isNull(treasuryTransactions.reversalOfId), ne(treasuryTransactions.trackingNumber, ''),
  ));
  if (paid.some(p => named(p.reference))) return true;
  const own = await tx.select({ reference: colleagueExpenseLines.invoiceNumber }).from(colleagueExpenseLines)
    .innerJoin(colleagueExpenses, eq(colleagueExpenses.id, colleagueExpenseLines.colleagueExpenseId))
    .where(and(eq(colleagueExpenses.status, 'active'), eq(colleagueExpenseLines.accountId, Number(row.contraAccountId)), ne(colleagueExpenseLines.invoiceNumber, '')));
  return own.some(line => named(line.reference));
}

/**
 * An expense row (paid by us or by a colleague) with the number of a supplier's open purchase on credit: it is recorded as the
 * new expense it says it is, and the user is told, since the payment of a debt is another kind of row. The supplier is the
 * row's own when its party is mapped to one; an expense's party is often not mapped, and then any supplier's number counts.
 */
export async function creditDebtNotice(tx: DbExecutor, row: TreasuryImportRow): Promise<string | undefined> {
  const keys = purchaseRefKeys(row.invoiceRef);
  if (keys.length === 0 || !(row.kind === 'colleague_expense' || (row.kind === 'payment' && row.partyType === 'other'))) return undefined;
  const [account] = await tx.select({ code: accounts.code, accountType: accounts.accountType, nature: accounts.nature }).from(accounts).where(eq(accounts.id, Number(row.contraAccountId)));
  if (!account || !isPurchaseAccount(account)) return undefined;
  const named = await tx.select({ purchase: creditPurchases, supplierName: customers.name }).from(creditPurchases)
    .innerJoin(customers, eq(customers.id, creditPurchases.supplierId))
    .where(and(inArray(creditPurchases.referenceKey, keys), eq(creditPurchases.status, 'active'), row.namedSupplierId ? eq(creditPurchases.supplierId, row.namedSupplierId) : undefined))
    .orderBy(asc(creditPurchases.id));
  for (const { purchase, supplierName } of named) {
    if (!(await creditPurchaseRemaining(tx, purchase)).greaterThan(0)) continue;
    return `خرید نسیه‌ای با شمارهٔ ${toPersianDigits(purchase.reference)} از «${supplierName}» باز است و این ردیف هزینهٔ تازه‌ای ثبت می‌کند. اگر پرداخت همان بدهی است، آن را در «دریافت و پرداخت» با طرف حساب همان تأمین‌کننده بنویسید تا هزینه دو بار حساب نشود.`;
  }
  return undefined;
}
