import { FileClock } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useHasPermission } from '../../../contexts/AuthContext';
import type { UncountedDrafts } from '../../../lib/accounting/uncountedDrafts';
import { draftVouchersAddress } from '../../../lib/accounting/voucherList';
import { formatPersianDate, formatPersianNumber } from '../../../utils';
import { Money } from '../../Money';

/** «از … تا …» of the notice; a report that adds up from the beginning of the books has only «تا …» */
function rangeText({ startDate, endDate }: UncountedDrafts): string {
  return [startDate && `از ${formatPersianDate(startDate)}`, endDate && `تا ${formatPersianDate(endDate)}`].filter(Boolean).join(' ');
}

const ROW_NAMES: Record<NonNullable<UncountedDrafts['rowsOf']>, string> = { account: 'این حساب', project: 'پروژه', cost: 'هزینه یا تولید' };

interface UncountedDraftsNoticeProps {
  drafts: UncountedDrafts | null | undefined;
  /** what does not hold them («در این گزارش»), or holds them once they are `counted` */
  missingFrom: string;
  /** which of the drafts matter to this page, when not every one does */
  remark?: string;
}

/**
 * v12: «N سند پیش‌نویس به مبلغ M …» above the trial balance, income statement, balance sheet, ratios and the accounting
 * overview. Automatic vouchers wait for the accountant's approval and these pages do not count them until then, so a page with
 * waiting vouchers says so itself, on paper too. A page read «با پیش‌نویس‌ها» holds them, and says that it is a preview. The link opens the voucher list with the same drafts, for whoever may open that page.
 */
export function UncountedDraftsNotice({ drafts, missingFrom, remark }: UncountedDraftsNoticeProps) {
  const canOpenVouchers = useHasPermission('accounting.vouchers');
  if (!drafts || !(drafts.count > 0)) return null;
  const range = rangeText(drafts);
  return (
    <div
      role="note"
      data-testid="uncounted-drafts"
      className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 rounded-2xl border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950 text-sm text-amber-900 dark:text-amber-200"
    >
      <FileClock className="w-5 h-5 shrink-0" aria-hidden="true" />
      <p className="flex-1 min-w-[220px] leading-6">
        {drafts.counted && <><strong>پیش‌نمایش:</strong> </>}
        <strong>{formatPersianNumber(drafts.count)} سند پیش‌نویس</strong>
        {drafts.rowsOf && ` با ردیف ${ROW_NAMES[drafts.rowsOf]}`}
        {range && ` ${range}`} به مبلغ <strong><Money amount={drafts.amount} currency={drafts.currency} /></strong>{' '}
        {drafts.counted
          ? `هنوز تأیید نشده ولی ${missingFrom} شمرده شده است؛ این عددها رسمی نیست و با ویرایش یا حذف پیش‌نویس‌ها عوض می‌شود.`
          : <>هنوز تأیید نشده و {missingFrom} نیامده است.{remark && ` ${remark}`}</>}
      </p>
      {/* the voucher list has no filter for the vouchers of an account or of projects */}
      {canOpenVouchers && !drafts.rowsOf && (
        <Link to={draftVouchersAddress(drafts)} className="no-print font-bold underline underline-offset-4 hover:no-underline">
          دیدن این سندها
        </Link>
      )}
    </div>
  );
}
