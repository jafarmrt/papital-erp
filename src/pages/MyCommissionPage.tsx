import { useState } from 'react';
import { BadgePercent } from 'lucide-react';
import { JalaliMonthSelect } from '../components/common/JalaliMonthSelect';
import { ListState, ReadNotice } from '../components/common/ListState';
import { SellerMonthPanel } from '../components/salesCommission/SellerMonthPanel';
import { useSellerMonthQuery } from '../hooks/queries/useSalesCommissionQueries';
import { readStateOf } from '../lib/readState';
import { currentJalaliMonth } from '../utils';
import { PageHeader } from '../components/common/PageHeader';

/** v12 evaluation: «پورسانت فروش من», the signed-in seller's own months; nobody else's are on it */
export default function MyCommissionPage() {
  const [{ year, month }, setMonth] = useState(currentJalaliMonth);
  const query = useSellerMonthQuery('mine', year, month);
  const read = readStateOf(query);
  return (
    <div className="space-y-4" dir="rtl">
      <PageHeader icon={BadgePercent} title="پورسانت فروش من" description="پورسانت، هدف و پاداش هر ماه شما، از پولی که برای فاکتورهایتان رسیده است"
        actions={<JalaliMonthSelect year={year} month={month} onChange={(y, m) => setMonth({ year: y, month: m ?? month })} />} />
      {query.data ? <><ReadNotice read={read} title="این عددها تازه نشد" /><SellerMonthPanel own detail={query.data} /></>
        : <ListState read={read} failedTitle="پورسانت شما خوانده نشد" empty="" />}
    </div>
  );
}
