import { useState } from 'react';
import { BadgePercent } from 'lucide-react';
import { JalaliMonthSelect } from '../components/common/JalaliMonthSelect';
import { ListState, ReadNotice } from '../components/common/ListState';
import { SellerMonthPanel } from '../components/salesCommission/SellerMonthPanel';
import { useSellerMonthQuery } from '../hooks/queries/useSalesCommissionQueries';
import { readStateOf } from '../lib/readState';
import { currentJalaliMonth } from '../utils';

/** v12 evaluation: «پورسانت فروش من», the signed-in seller's own months; nobody else's are on it */
export default function MyCommissionPage() {
  const [{ year, month }, setMonth] = useState(currentJalaliMonth);
  const query = useSellerMonthQuery('mine', year, month);
  const read = readStateOf(query);
  return (
    <div className="space-y-4 max-w-6xl mx-auto" dir="rtl">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="flex items-center gap-2 text-xl font-black text-slate-900 dark:text-white"><BadgePercent className="w-6 h-6 text-emerald-600" aria-hidden="true" />پورسانت فروش من</h1>
        <div className="flex items-center gap-2"><JalaliMonthSelect year={year} month={month} onChange={(y, m) => setMonth({ year: y, month: m ?? month })} /></div>
      </div>
      {query.data ? <><ReadNotice read={read} title="این عددها تازه نشد" /><SellerMonthPanel own detail={query.data} /></>
        : <ListState read={read} failedTitle="پورسانت شما خوانده نشد" empty="" />}
    </div>
  );
}
