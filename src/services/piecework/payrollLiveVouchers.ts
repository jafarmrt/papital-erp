import { and, asc, eq, inArray } from 'drizzle-orm';
import type { DbExecutor } from '../../db/drizzle.js';
import { journalVouchers } from '../../db/schema.js';
import { ConflictError } from '../../errors/customErrors.js';
import { toPersianDigits } from '../../utils/persianNumber.js';
import { isLegacyPayrollVoucher, payrollVouchersWhere } from '../accounting/payrollVoucherLink.js';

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

function liveCorrectionOf(node: VoucherNode): VoucherNode | null {
  for (const correction of node.corrections) {
    if (isLive(correction)) return correction;
    const next = liveCorrectionOf(correction);
    if (next) return next;
  }
  return null;
}

/** The voucher to void so that `node` leaves the books: itself, or the one that brought it back by reversing its reversal */
function voidTargetOf(node: VoucherNode): VoucherNode | null {
  if (!isLive(node)) return null;
  const broughtBack = node.reversals.flatMap(r => r.reversals).find(isLive);
  return broughtBack ? voidTargetOf(broughtBack) : node;
}

/**
 * The vouchers the void of a payslip undoes: one the accountant has already reversed is out of the books and is left as it
 * is (as TD-193 does for stock documents). One that a live correction voucher replaced is refused (409
 * `PAYROLL_VOUCHER_CORRECTED`): that correction is a voucher of its own and is undone first.
 */
export async function lockVoidablePayrollVouchers(tx: DbExecutor, payroll: PayrollRef): Promise<Array<{ id: number }>> {
  const tree = await voucherTree(tx, await lockPayrollVouchers(tx, payroll));
  const correction = tree.map(liveCorrectionOf).find(node => node !== null);
  if (correction) {
    throw new ConflictError(
      `سند فیش ${payroll.payrollNumber} پیش‌تر با سند ${toPersianDigits(correction.voucherNumber)} اصلاح شده است؛ اول آن سند را در «اسناد حسابداری» برگردانید (یا اگر پیش‌نویس است حذف کنید)، سپس فیش را باطل کنید.`,
      { voucherId: correction.id },
      'PAYROLL_VOUCHER_CORRECTED',
    );
  }
  return tree.flatMap(node => voidTargetOf(node) ?? []);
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
