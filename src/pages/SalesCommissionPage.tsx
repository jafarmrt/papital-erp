import { useState } from 'react';
import { BadgePercent, Plus } from 'lucide-react';
import { CommissionMonthTable } from '../components/salesCommission/CommissionMonthTable';
import { CommissionTermsModal } from '../components/salesCommission/CommissionTermsModal';
import { SellerMonthModal } from '../components/salesCommission/SellerMonthModal';
import { SellerPicker } from '../components/salesCommission/SellerPicker';
import { UnplacedReceipts } from '../components/salesCommission/UnplacedReceipts';
import { JalaliMonthSelect } from '../components/common/JalaliMonthSelect';
import { ReadNotice } from '../components/common/ListState';
import { useHasPermission } from '../contexts/AuthContext';
import { useCommissionMonthQuery } from '../hooks/queries/useSalesCommissionQueries';
import { COMMISSION_MANAGE_PERMISSION } from '../lib/salesCommission/commissionReport';
import { readStateOf } from '../lib/readState';
import { currentJalaliMonth, formatPersianDate } from '../utils';
import { PageHeader } from '../components/common/PageHeader';
import { HEADER_PRIMARY_BUTTON } from '../components/common/pageHeaderStyles';

type Person = { personnelId: number; fullName: string };

/** v12 evaluation: «پورسانت فروش», every seller of a month; a seller's own page is `MyCommissionPage` */
export default function SalesCommissionPage() {
  const canManage = useHasPermission(COMMISSION_MANAGE_PERMISSION);
  const [{ year, month }, setMonth] = useState(currentJalaliMonth);
  const query = useCommissionMonthQuery(year, month);
  const read = readStateOf(query);
  const [detail, setDetail] = useState<Person | null>(null);
  const [terms, setTerms] = useState<Person | null>(null);
  const [picking, setPicking] = useState(false);
  const data = query.data;
  return (
    <div className="space-y-4" dir="rtl">
      <PageHeader icon={BadgePercent} title="پورسانت فروش" description="پورسانت، هدف ماهانه و پاداش هر فروشنده"
        actions={(
          <>
            <JalaliMonthSelect year={year} month={month} onChange={(y, m) => setMonth({ year: y, month: m ?? month })} />
            {canManage && (
              <button type="button" onClick={() => setPicking(true)} className={HEADER_PRIMARY_BUTTON}><Plus size={14} aria-hidden="true" />فروشندهٔ تازه</button>
            )}
          </>
        )} />
      <p className="text-xs font-bold leading-6 text-slate-500 dark:text-slate-400">
        پورسانت از پولی حساب می‌شود که برای فاکتورهای هر فروشنده رسیده است: پس از تخفیف، بی مالیات و هزینهٔ ارسال، و پس از کم کردن برگشتی‌ها. چک روز وصول حساب می‌شود. خرید همکاران و شرکا و فاکتور بی فروشنده پورسانت ندارد.
        {data && !data.monthOver && ` این ماه هنوز تمام نشده است؛ عددها تا ${formatPersianDate(data.countedTo)} است و پاداش هدف روز آخر ماه می‌آید.`}
      </p>
      {data && <ReadNotice read={read} title="پورسانت این ماه تازه نشد" />}
      <CommissionMonthTable sellers={data?.sellers ?? []} read={read} onDetail={setDetail} onTerms={canManage ? setTerms : undefined} />
      {data && <UnplacedReceipts unplaced={data.unplaced} unplacedCount={data.unplacedCount} />}
      {detail && <SellerMonthModal {...detail} year={year} month={month} onClose={() => setDetail(null)} />}
      {picking && <SellerPicker onClose={() => setPicking(false)} onPick={person => { setPicking(false); setTerms(person); }} />}
      {terms && <CommissionTermsModal personnelId={terms.personnelId} fullName={terms.fullName} onClose={() => setTerms(null)} />}
    </div>
  );
}
