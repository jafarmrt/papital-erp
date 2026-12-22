import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import type { DbExecutor } from '../../db/drizzle.js';
import { journalVoucherItems, journalVouchers } from '../../db/schema.js';
import { ConflictError } from '../../errors/customErrors.js';
import { toPersianDigits } from '../../utils/persianNumber.js';
import { isLegacyPayrollVoucher, payrollVoucherLinkWhere } from '../accounting/payrollVoucherLink.js';
import { VoucherService } from '../accounting/voucher.service.js';

type PayrollRef = { id: number; payrollNumber: string };

/** The reference prefixes of a voucher that takes another one out of the books, and of one that stands in its place */
const REVERSAL_PREFIXES = ['REV-V', 'VOID-REPOST-V', 'RE-REV-V'];
const CORRECTION_PREFIXES = ['CORR-V', 'REPOST-V'];

interface VoucherRow {
  id: number;
  voucherNumber: number;
  status: string | null;
  isDeleted: number | null;
}

/** A voucher with the ones that reverse or correct it; a deleted one is in the tree only for the vouchers that hang from it */
interface VoucherNode extends VoucherRow {
  reversals: VoucherNode[];
  corrections: VoucherNode[];
}

/**
 * The vouchers a payslip issued, deleted ones too, locked, oldest first; read after the payslip row lock by its void and its
 * return to draft.
 *
 * TD-242: سند فیش فقط از پیوند صریح source_payroll_id (یا سند قدیمی بدون پیوند با الگوی دقیق VoucherSync)؛ پیش‌تر
 * (reference_module = 'payroll', reference_id = شناسه فیش) سند معکوس/اصلاحیِ سند فیش دیگری را — که reference_id آن شناسه
 * «سند حسابداری مبدأ» است — برمی‌گرداند و ابطال فیش آن را معکوس یا حذف می‌کرد.
 */
async function lockPayrollVouchers(tx: DbExecutor, payroll: PayrollRef) {
  const candidates = await tx
    .select()
    .from(journalVouchers)
    .where(payrollVoucherLinkWhere(payroll.id, payroll.payrollNumber))
    .orderBy(asc(journalVouchers.id))
    .for('update');
  return candidates.filter(v => v.sourcePayrollId === payroll.id || isLegacyPayrollVoucher(v, payroll.id, payroll.payrollNumber));
}

/** Each voucher with the vouchers that reverse or correct it, followed to the end (a correction may be corrected too) */
async function voucherTree(tx: DbExecutor, roots: VoucherRow[]): Promise<VoucherNode[]> {
  const nodeOf = ({ id, voucherNumber, status, isDeleted }: VoucherRow): VoucherNode => ({ id, voucherNumber, status, isDeleted, reversals: [], corrections: [] });
  const nodes = new Map<number, VoucherNode>(roots.map(v => [v.id, nodeOf(v)]));
  let frontier = Array.from(nodes.keys());
  while (frontier.length > 0) {
    const rows = await tx.select({
      id: journalVouchers.id, voucherNumber: journalVouchers.voucherNumber, status: journalVouchers.status, isDeleted: journalVouchers.isDeleted,
      referenceId: journalVouchers.referenceId, referenceNumber: journalVouchers.referenceNumber,
    }).from(journalVouchers)
      .where(inArray(journalVouchers.referenceId, frontier))
      .orderBy(asc(journalVouchers.id));
    frontier = [];
    for (const row of rows) {
      const parent = nodes.get(row.referenceId ?? 0);
      if (!parent || nodes.has(row.id)) continue;
      const refersBy = (prefixes: string[]) => prefixes.some(prefix => row.referenceNumber === `${prefix}${parent.voucherNumber}`);
      const reverses = refersBy(REVERSAL_PREFIXES);
      if (!reverses && !refersBy(CORRECTION_PREFIXES)) continue;
      const node = nodeOf(row);
      nodes.set(row.id, node);
      (reverses ? parent.reversals : parent.corrections).push(node);
      frontier.push(row.id);
    }
  }
  return roots.map(v => nodes.get(v.id) as VoucherNode);
}

const isLive = (voucher: VoucherRow): boolean => voucher.isDeleted === 0;
const childrenOf = (node: VoucherNode): VoucherNode[] => [...node.reversals, ...node.corrections];
const withDescendants = (node: VoucherNode): VoucherNode[] => [node, ...childrenOf(node).flatMap(withDescendants)];

/**
 * The vouchers to void so that `node` and everything under it come to zero: a voucher and one of its reversals cancel each
 * other, and whatever is left without a partner is voided (the voucher itself, one that brought it back, a second reversal).
 */
function unpairedVouchers(node: VoucherNode): VoucherNode[] {
  if (!isLive(node)) return childrenOf(node).flatMap(unpairedVouchers);
  const reversals = node.reversals.filter(isLive);
  const partner = reversals.find(r => r.status !== 'draft') ?? reversals[0];
  if (!partner) return [node, ...childrenOf(node).flatMap(unpairedVouchers)];
  return [...childrenOf(node).filter(child => child !== partner), ...childrenOf(partner)].flatMap(unpairedVouchers);
}

/**
 * Takes the vouchers of a payslip out of the books for its void and returns the ones it voided. One the accountant has already
 * reversed is left as it is (as TD-193 does for stock documents); one a live correction voucher replaced is 409
 * `PAYROLL_VOUCHER_CORRECTED`: that correction is a voucher of its own and is undone first. Whatever older vouchers the
 * payslip has, the void ends with all of them at zero or changes nothing (`assertPayrollVouchersCleared`).
 */
export async function voidPayrollVouchers(tx: DbExecutor, payroll: PayrollRef, by: { reason: string; userId?: number; username: string }): Promise<number[]> {
  const issued = await lockPayrollVouchers(tx, payroll);
  const tree = await voucherTree(tx, issued);
  const vouchers = tree.flatMap(withDescendants);
  const standing = vouchers.flatMap(node => node.corrections).find(node => isLive(node) && !node.reversals.some(isLive));
  if (standing) {
    throw new ConflictError(
      `سند فیش ${payroll.payrollNumber} پیش‌تر با سند ${toPersianDigits(standing.voucherNumber)} اصلاح شده است؛ اول آن سند را در «اسناد حسابداری» برگردانید (یا اگر پیش‌نویس است حذف کنید)، سپس فیش را باطل کنید.`,
      { voucherId: standing.id },
      'PAYROLL_VOUCHER_CORRECTED',
    );
  }
  const targets = tree.flatMap(unpairedVouchers);
  // تأییدشده یا قطعی: سند معکوس؛ پیش‌نویس: حذف نرم با کنترل سال مالی باز — v8.0.2 (TD-251) همان قاعده مشترک همه ابطال‌ها
  for (const target of targets) {
    await VoucherService.voidSourceVoucher({ voucherId: target.id, ...by, externalTx: tx, allowReversalOfReversal: true });
  }
  await assertPayrollVouchersCleared(tx, payroll, issued, vouchers.filter(isLive));
  return targets.map(target => target.id);
}

/** After the void no voucher of the payslip waits as a draft (it would count once approved) and together they are zero on every account */
async function assertPayrollVouchersCleared(tx: DbExecutor, payroll: PayrollRef, issued: VoucherRow[], before: VoucherRow[]): Promise<void> {
  const ids = (await voucherTree(tx, issued)).flatMap(withDescendants).map(node => node.id);
  if (ids.length === 0) return;
  const ofPayslip = and(inArray(journalVouchers.id, ids), eq(journalVouchers.isDeleted, 0));
  const [waiting] = await tx.select({ id: journalVouchers.id, voucherNumber: journalVouchers.voucherNumber }).from(journalVouchers)
    .where(and(ofPayslip, eq(journalVouchers.status, 'draft'))).orderBy(asc(journalVouchers.id)).limit(1);
  if (waiting) {
    throw new ConflictError(
      `سند ${toPersianDigits(waiting.voucherNumber)} از سندهای فیش ${payroll.payrollNumber} هنوز پیش‌نویس است؛ اول آن را در «اسناد حسابداری» تأیید کنید، سپس فیش را باطل کنید.`,
      { voucherId: waiting.id },
      'PAYROLL_VOUCHER_WAITING',
    );
  }
  const [left] = await tx.select({ accountId: journalVoucherItems.accountId }).from(journalVoucherItems)
    .innerJoin(journalVouchers, eq(journalVouchers.id, journalVoucherItems.voucherId))
    .where(and(ofPayslip, eq(journalVoucherItems.isDeleted, 0)))
    .groupBy(journalVoucherItems.accountId, sql`COALESCE(NULLIF(${journalVoucherItems.detailedType}, ''), 'none')`, sql`COALESCE(${journalVoucherItems.detailedId}, 0)`)
    .having(sql`SUM(${journalVoucherItems.debit} - ${journalVoucherItems.credit}) <> 0`)
    .limit(1);
  if (!left) return;
  const vouchers = [...before].sort((a, b) => a.voucherNumber - b.voucherNumber);
  throw new ConflictError(
    `جمع سندهای فیش ${payroll.payrollNumber} با ابطال آن صفر نمی‌شود، چون مبلغ، حساب یا شخص یکی از سندهای برگشتی با سند اصلی نمی‌خواند؛ فیش باطل نشد. شمارهٔ این سندها را به پشتیبانی برنامه بدهید: ${vouchers.map(v => toPersianDigits(v.voucherNumber)).join('، ')}`,
    { voucherIds: vouchers.map(v => v.id) },
    'PAYROLL_VOUCHERS_NOT_CLEARED',
  );
}

/** v12: a payslip goes back to draft only while its voucher is a draft; an approved or permanent one is undone by voiding the payslip */
export async function assertPayrollVoucherStillDraft(tx: DbExecutor, payroll: PayrollRef): Promise<void> {
  const issued = (await lockPayrollVouchers(tx, payroll)).find(v => isLive(v) && v.status !== 'draft');
  if (!issued) return;
  throw new ConflictError(
    `سند حسابداری ${toPersianDigits(issued.voucherNumber)} فیش ${payroll.payrollNumber} تأیید شده است و فیش به پیش‌نویس برنمی‌گردد؛ برای اصلاح، فیش را باطل و دوباره صادر کنید.`,
    undefined,
    'PAYROLL_VOUCHER_NOT_DRAFT',
  );
}
