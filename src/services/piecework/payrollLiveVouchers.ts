import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import type { DbExecutor } from '../../db/drizzle.js';
import { journalVoucherItems, journalVouchers } from '../../db/schema.js';
import { ConflictError } from '../../errors/customErrors.js';
import { toPersianDigits } from '../../utils/persianNumber.js';
import { isLegacyPayrollVoucher, payrollVouchersWhere } from '../accounting/payrollVoucherLink.js';
import { VoucherService } from '../accounting/voucher.service.js';

type PayrollRef = { id: number; payrollNumber: string };

/** The reference prefixes of a voucher that takes another one out of the books, and of one that stands in its place */
const REVERSAL_PREFIXES = ['REV-V', 'VOID-REPOST-V', 'RE-REV-V'];
const CORRECTION_PREFIXES = ['CORR-V', 'REPOST-V'];

interface VoucherNode {
  id: number;
  voucherNumber: number;
  reversals: VoucherNode[];
  corrections: VoucherNode[];
}

/**
 * The vouchers a payslip issued, locked, oldest first; read after the payslip row lock by its void and its return to draft.
 *
 * TD-242: سند فیش فقط از پیوند صریح source_payroll_id (یا سند قدیمی بدون پیوند با الگوی دقیق VoucherSync)؛ پیش‌تر
 * (reference_module = 'payroll', reference_id = شناسه فیش) سند معکوس/اصلاحیِ سند فیش دیگری را — که reference_id آن شناسه
 * «سند حسابداری مبدأ» است — برمی‌گرداند و ابطال فیش آن را معکوس یا حذف می‌کرد.
 */
async function lockPayrollVouchers(tx: DbExecutor, payroll: PayrollRef) {
  const candidates = await tx
    .select()
    .from(journalVouchers)
    .where(payrollVouchersWhere(payroll.id, payroll.payrollNumber))
    .orderBy(asc(journalVouchers.id))
    .for('update');
  return candidates.filter(v => v.sourcePayrollId === payroll.id || isLegacyPayrollVoucher(v, payroll.id, payroll.payrollNumber));
}

/** Each voucher with the live vouchers that reverse or correct it, followed to the end (a correction may be corrected too) */
async function voucherTree(tx: DbExecutor, roots: Array<{ id: number; voucherNumber: number }>): Promise<VoucherNode[]> {
  const nodes = new Map<number, VoucherNode>(roots.map(v => [v.id, { id: v.id, voucherNumber: v.voucherNumber, reversals: [], corrections: [] }]));
  let frontier = Array.from(nodes.keys());
  while (frontier.length > 0) {
    const rows = await tx.select({
      id: journalVouchers.id, voucherNumber: journalVouchers.voucherNumber,
      referenceId: journalVouchers.referenceId, referenceNumber: journalVouchers.referenceNumber,
    }).from(journalVouchers)
      .where(and(inArray(journalVouchers.referenceId, frontier), eq(journalVouchers.isDeleted, 0)))
      .orderBy(asc(journalVouchers.id));
    frontier = [];
    for (const row of rows) {
      const parent = nodes.get(row.referenceId ?? 0);
      if (!parent || nodes.has(row.id)) continue;
      const refersBy = (prefixes: string[]) => prefixes.some(prefix => row.referenceNumber === `${prefix}${parent.voucherNumber}`);
      const reverses = refersBy(REVERSAL_PREFIXES);
      if (!reverses && !refersBy(CORRECTION_PREFIXES)) continue;
      const node: VoucherNode = { id: row.id, voucherNumber: row.voucherNumber, reversals: [], corrections: [] };
      nodes.set(row.id, node);
      (reverses ? parent.reversals : parent.corrections).push(node);
      frontier.push(row.id);
    }
  }
  return roots.map(v => nodes.get(v.id) as VoucherNode);
}

/** A voucher no live reversal has taken out of the books */
const isLive = (node: VoucherNode): boolean => !node.reversals.some(isLive);

const withDescendants = (node: VoucherNode): VoucherNode[] => [node, ...[...node.reversals, ...node.corrections].flatMap(withDescendants)];

/** The voucher to void so that `node` leaves the books: itself, or the one that brought it back by reversing its reversal */
function voidTargetOf(node: VoucherNode): VoucherNode | null {
  if (!isLive(node)) return null;
  const broughtBack = node.reversals.flatMap(r => r.reversals).find(isLive);
  return broughtBack ? voidTargetOf(broughtBack) : node;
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
  const corrections = tree.flatMap(withDescendants).flatMap(node => node.corrections).filter(isLive);
  // a correction that was reversed and brought back cannot be reversed again on the voucher page: it goes with the payslip
  const standing = corrections.find(node => node.reversals.length === 0);
  if (standing) {
    throw new ConflictError(
      `سند فیش ${payroll.payrollNumber} پیش‌تر با سند ${toPersianDigits(standing.voucherNumber)} اصلاح شده است؛ اول آن سند را در «اسناد حسابداری» برگردانید (یا اگر پیش‌نویس است حذف کنید)، سپس فیش را باطل کنید.`,
      { voucherId: standing.id },
      'PAYROLL_VOUCHER_CORRECTED',
    );
  }
  const targets = [...tree, ...corrections].flatMap(node => voidTargetOf(node) ?? []);
  // تأییدشده یا قطعی: سند معکوس؛ پیش‌نویس: حذف نرم با کنترل سال مالی باز — v8.0.2 (TD-251) همان قاعده مشترک همه ابطال‌ها
  for (const target of targets) {
    await VoucherService.voidSourceVoucher({ voucherId: target.id, ...by, externalTx: tx, allowReversalOfReversal: true });
  }
  await assertPayrollVouchersCleared(tx, payroll, issued);
  return targets.map(target => target.id);
}

/** After the void no voucher of the payslip waits as a draft (it would count once approved) and together they are zero on every account */
async function assertPayrollVouchersCleared(tx: DbExecutor, payroll: PayrollRef, issued: Array<{ id: number; voucherNumber: number }>): Promise<void> {
  const nodes = (await voucherTree(tx, issued)).flatMap(withDescendants);
  if (nodes.length === 0) return;
  const ofPayslip = and(inArray(journalVouchers.id, nodes.map(node => node.id)), eq(journalVouchers.isDeleted, 0));
  const [waiting] = await tx.select({ id: journalVouchers.id, voucherNumber: journalVouchers.voucherNumber }).from(journalVouchers)
    .where(and(ofPayslip, eq(journalVouchers.status, 'draft'))).orderBy(asc(journalVouchers.id)).limit(1);
  if (waiting) {
    throw new ConflictError(
      `سند ${toPersianDigits(waiting.voucherNumber)} از سندهای فیش ${payroll.payrollNumber} هنوز پیش‌نویس است؛ اول آن را در «اسناد حسابداری» تأیید کنید، سپس فیش را باطل کنید.`,
      { voucherId: waiting.id },
      'PAYROLL_VOUCHER_WAITING',
    );
  }
  const net = sql`SUM(${journalVoucherItems.debit} - ${journalVoucherItems.credit})`;
  const [left] = await tx.select({ accountId: journalVoucherItems.accountId }).from(journalVoucherItems)
    .innerJoin(journalVouchers, eq(journalVouchers.id, journalVoucherItems.voucherId))
    .where(and(ofPayslip, eq(journalVoucherItems.isDeleted, 0)))
    .groupBy(journalVoucherItems.accountId, journalVoucherItems.detailedType, journalVoucherItems.detailedId)
    .having(sql`${net} <> 0`)
    .limit(1);
  if (!left) return;
  const numbers = nodes.map(node => toPersianDigits(node.voucherNumber)).join('، ');
  throw new ConflictError(
    `سندهای فیش ${payroll.payrollNumber} در گذشته بیش از یک بار برگردانده شده‌اند و با ابطال فیش صفر نمی‌شوند؛ فیش باطل نشد. این سندها را در «اسناد حسابداری» با حسابدار بررسی کنید: ${numbers}`,
    { voucherIds: nodes.map(node => node.id) },
    'PAYROLL_VOUCHERS_NOT_CLEARED',
  );
}

/** v12: a payslip goes back to draft only while its voucher is a draft; an approved or permanent one is undone by voiding the payslip */
export async function assertPayrollVoucherStillDraft(tx: DbExecutor, payroll: PayrollRef): Promise<void> {
  const issued = (await lockPayrollVouchers(tx, payroll)).find(v => v.status !== 'draft');
  if (!issued) return;
  throw new ConflictError(
    `سند حسابداری ${toPersianDigits(issued.voucherNumber)} فیش ${payroll.payrollNumber} تأیید شده است و فیش به پیش‌نویس برنمی‌گردد؛ برای اصلاح، فیش را باطل و دوباره صادر کنید.`,
    undefined,
    'PAYROLL_VOUCHER_NOT_DRAFT',
  );
}
