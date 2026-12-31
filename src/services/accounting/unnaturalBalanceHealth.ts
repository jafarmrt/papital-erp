import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { orm } from '../../db/drizzle.js';
import { accounts, journalVoucherItems, journalVouchers } from '../../db/schema.js';
import { fin, type FinancialDecimal } from '../../lib/financialDecimal.js';
import { codeInText, formatPersianNumber, formatPersianPrice } from '../../utils.js';
import type { HealthCheckIssueItem, HealthCheckTestResult } from '../../types.js';
import { countedVoucherStatusSql, reportedVoucherStatusSql, voucherItemReportAmountSql } from './voucherItemAmount.js';

/**
 * Test 2 of the health check: the accounts whose balance is on the wrong side of their nature (a cash box in credit, a debt in
 * debit). Rials by the rule of the trial balance (TD-260): a foreign row at its own rate.
 *
 * v12: the drafts are judged too, apart. Automatic vouchers wait as drafts for the accountant, so a ledger of drafts only passed
 * this test with nothing measured. An account on the wrong side in the approved vouchers takes points as before; one that is
 * wrong only once the drafts are counted is listed as such and takes none, since those vouchers may still change.
 */
export interface AccountBalances {
  id: number;
  code: string;
  name: string;
  nature: string;
  /** rial turnovers as decimal text: of the approved and permanent vouchers, and of these with the drafts */
  approved: { debit: string; credit: string };
  withDrafts: { debit: string; credit: string };
}

export async function readAccountBalances(): Promise<AccountBalances[]> {
  const sums = (column: typeof journalVoucherItems.debit | typeof journalVoucherItems.credit) => ({
    approved: sql<string>`COALESCE(SUM(${voucherItemReportAmountSql(column)}) FILTER (WHERE ${reportedVoucherStatusSql}), 0)::text`,
    withDrafts: sql<string>`COALESCE(SUM(${voucherItemReportAmountSql(column)}), 0)::text`,
  });
  const [debit, credit] = [sums(journalVoucherItems.debit), sums(journalVoucherItems.credit)];
  const rows = await orm.select({
    id: accounts.id, code: accounts.code, name: accounts.name, nature: accounts.nature,
    approvedDebit: debit.approved, approvedCredit: credit.approved, draftedDebit: debit.withDrafts, draftedCredit: credit.withDrafts,
  })
    .from(journalVoucherItems)
    .innerJoin(journalVouchers, eq(journalVouchers.id, journalVoucherItems.voucherId))
    .innerJoin(accounts, eq(accounts.id, journalVoucherItems.accountId))
    .where(and(
      eq(journalVoucherItems.isDeleted, 0), eq(journalVouchers.isDeleted, 0), countedVoucherStatusSql(true),
      eq(accounts.isDeleted, 0), inArray(accounts.level, ['subsidiary', 'general']),
    ))
    .groupBy(accounts.id)
    .orderBy(asc(accounts.code), asc(accounts.id));
  return rows.map(({ id, code, name, nature, ...sum }) => ({
    id, code, name, nature: nature ?? '',
    approved: { debit: sum.approvedDebit, credit: sum.approvedCredit },
    withDrafts: { debit: sum.draftedDebit, credit: sum.draftedCredit },
  }));
}

/** how far a balance is on the wrong side of the account's nature; zero when it is not, or by less than 100 rials of rounding */
function wrongSide({ nature }: Pick<AccountBalances, 'nature'>, { debit, credit }: AccountBalances['approved']): FinancialDecimal {
  if (nature !== 'debit' && nature !== 'credit') return fin(0);
  const over = nature === 'debit' ? fin(credit).subtract(debit) : fin(debit).subtract(credit);
  return over.greaterThan(100) ? over : fin(0);
}

/** of each of the two groups */
const LISTED_ACCOUNTS = 50;

export function buildUnnaturalBalanceHealthTest(
  balances: AccountBalances[],
  scanned: { totalAccounts: number; totalVouchers: number; draftVouchers: number },
): HealthCheckTestResult {
  const judged = balances.map(account => ({ account, approved: wrongSide(account, account.approved), withDrafts: wrongSide(account, account.withDrafts) }));
  const largestFirst = (of: 'approved' | 'withDrafts') => judged
    .filter(row => !row[of].isZero() && (of === 'approved' || row.approved.isZero()))
    .sort((a, b) => b[of].compareTo(a[of]));
  const inBooks = largestFirst('approved');
  const onlyWithDrafts = largestFirst('withDrafts');

  const issue = ({ account, ...row }: typeof judged[number], of: 'approved' | 'withDrafts'): HealthCheckIssueItem => {
    const amount = row[of];
    const [expected, actual] = account.nature === 'debit' ? ['بدهکار', 'بستانکار'] : ['بستانکار', 'بدهکار'];
    const afterApproval = of === 'withDrafts' || row.withDrafts.equals(amount) ? ''
      : row.withDrafts.isZero() ? ' | با تأیید سندهای پیش‌نویس درست می‌شود'
      : ` | با احتساب سندهای پیش‌نویس: ${formatPersianPrice(row.withDrafts.toString())} ریال`;
    return {
      id: account.id,
      code: account.code,
      title: `حساب ${codeInText(account.code)} - ${account.name}`,
      subtitle: `${of === 'withDrafts' ? 'با احتساب سندهای پیش‌نویس | ' : ''}ماهیت استاندارد: ${expected} | مانده: ${actual} (${formatPersianPrice(amount.toString())} ریال)${afterApproval}`,
      amount: amount.toNumber(),
      details: `گردش بدهکار: ${formatPersianPrice(account[of].debit)} | گردش بستانکار: ${formatPersianPrice(account[of].credit)}`,
      linkType: 'account',
      linkId: account.id,
    };
  };

  const hasCash = inBooks.some(({ account }) => account.code.startsWith('10'));
  const penalty = inBooks.length > 0 ? Math.min(25, (hasCash ? 15 : 5) + (inBooks.length - 1) * 3) : 0;
  const count = inBooks.length + onlyWithDrafts.length;

  // what was measured comes first: a pass over no approved voucher is not a pass of the books
  const drafts = `${formatPersianNumber(scanned.draftVouchers)} سند پیش‌نویس`;
  const measured = scanned.totalVouchers === 0 ? 'هنوز سند حسابداری ثبت نشده و چیزی برای سنجش نیست.'
    : scanned.draftVouchers === scanned.totalVouchers ? `هنوز هیچ سندی تأیید نشده است؛ این آزمون ${drafts} را سنجید.`
    : '';
  const found = [
    inBooks.length > 0 && `${formatPersianNumber(inBooks.length)} حساب با مانده خلاف ماهیت شناسایی شد.${hasCash ? ' (شامل حساب‌های نقد و بانک)' : ''}`,
    onlyWithDrafts.length > 0 && `${formatPersianNumber(onlyWithDrafts.length)} حساب ${inBooks.length > 0 ? 'دیگر ' : ''}با احتساب ${drafts} مانده خلاف ماهیت دارد؛ پیش از تأیید این سندها بررسی شود.`,
    count === 0 && scanned.totalVouchers > 0 && `هیچ حسابی با مانده خلاف ماهیت (مانند صندوق یا بانک منفی یا بدهی با مانده بدهکار) مشاهده نشد${scanned.draftVouchers > 0 ? '، نه در سندهای تأییدشده و نه با احتساب پیش‌نویس‌ها' : ''}.`,
  ];

  return {
    id: 'unnatural_balances',
    category: 'accounts',
    title: `صحت ماهیت مانده حساب‌ها (${count > 0 ? 'مانده خلاف ماهیت' : 'عدم مانده خلاف ماهیت'})`,
    description: 'بررسی بدهکار یا بستانکار بودن حساب‌ها مطابق ماهیت تعریف‌شده دارایی، بدهی، درآمد و هزینه؛ سندهای تأییدشده و دائم، و جدا با احتساب پیش‌نویس‌ها',
    status: hasCash ? 'error' : count > 0 ? 'warning' : 'healthy',
    scoreImpact: penalty > 0 ? -penalty : 0,
    count,
    message: [measured, ...found].filter(Boolean).join(' '),
    ...(count > 0 ? {
      quickFixHint: 'بررسی کارت حساب و صدور اسناد اصلاحی یا ثبت واریزی‌های معوق',
      items: [
        ...inBooks.slice(0, LISTED_ACCOUNTS).map(row => issue(row, 'approved')),
        ...onlyWithDrafts.slice(0, LISTED_ACCOUNTS).map(row => issue(row, 'withDrafts')),
      ],
    } : {}),
    metrics: { accountsChecked: scanned.totalAccounts, unnaturalCount: inBooks.length, unnaturalWithDraftsCount: onlyWithDrafts.length },
  };
}
