import React, { useState } from 'react';
import { Plus } from 'lucide-react';
import { useFixedAssets, useOpenAssetVouchers } from '../../../hooks/accounting/useFixedAssetQueries';
import { useRialDisplay } from '../../../hooks/useAppCurrency';
import { useDebounce } from '../../../hooks/useDebounce';
import { usefulLifeText, type FixedAssetGroup, type FixedAssetOpenVoucher, type FixedAssetSetup, type FixedAssetStatus } from '../../../lib/accounting/fixedAssets';
import { knownCount, readStateOf } from '../../../lib/readState';
import { formatPersianCode, formatPersianDate, formatPersianNumber } from '../../../utils';
import { ListPager } from '../../common/ListPager';
import { ListStateRow, ReadNotice, REFRESH_FAILED_TITLE } from '../../common/ListState';
import { FixedAssetDetailModal } from './FixedAssetDetailModal';
import { FixedAssetFormModal } from './FixedAssetFormModal';
import { cardClass, fieldClass, headClass, primaryClass } from './fixedAssetParts';

const PAGE_SIZE = 25;
const NEWEST_SHOWN = 3;

/** v12 evaluation: the register: every asset with its cost, its depreciation so far and what is left of it */
export const FixedAssetList: React.FC<{ setup?: FixedAssetSetup }> = ({ setup }) => {
  const rial = useRialDisplay();
  const [filter, setFilter] = useState<{ status: FixedAssetStatus | ''; groupId: number | null; search: string; page: number }>({ status: 'active', groupId: null, search: '', page: 1 });
  const [registering, setRegistering] = useState<{ from?: FixedAssetOpenVoucher } | null>(null);
  const [openId, setOpenId] = useState<number | null>(null);
  const search = useDebounce(filter.search, 300);
  const query = useFixedAssets({ ...filter, search, limit: PAGE_SIZE });
  const read = readStateOf(query);
  const free = useOpenAssetVouchers('purchase');
  const data = query.data;
  const change = (part: Partial<typeof filter>) => setFilter(prev => ({ ...prev, page: 1, ...part }));
  const isFiltered = filter.groupId !== null || search.trim() !== '' || filter.status !== 'active';
  const sums: Array<[string, number | undefined]> = [['بهای خرید', data?.totals.cost], ['استهلاک تا امروز', data?.totals.accumulated], ['ارزش باقی‌مانده', data?.totals.bookValue]];

  return (
    <div className="space-y-4">
      {(free.data?.length ?? 0) > 0 && setup && <FreePayments vouchers={free.data ?? []} groups={setup.groups} onRegister={from => setRegistering({ from })} />}
      <section aria-label="فهرست دارایی‌ها" className={`${cardClass} space-y-4`}>
        <div className="flex flex-wrap items-end gap-3">
          <div className="grow basis-48">
            <label htmlFor="asset-search" className="sr-only">جست‌وجوی دارایی</label>
            <input id="asset-search" type="search" value={filter.search} onChange={e => change({ search: e.target.value })} placeholder="جست‌وجو در نام و توضیح" className={fieldClass} />
          </div>
          <select aria-label="گروه" value={filter.groupId ?? ''} onChange={e => change({ groupId: e.target.value ? Number(e.target.value) : null })} className={`${fieldClass} sm:w-auto`}>
            <option value="">همهٔ گروه‌ها</option>
            {setup?.groups.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
          </select>
          <select aria-label="وضعیت" value={filter.status} onChange={e => change({ status: e.target.value as FixedAssetStatus | '' })} className={`${fieldClass} sm:w-auto`}>
            <option value="active">در دفتر</option>
            <option value="disposed">فروخته یا کنار گذاشته</option>
            <option value="">همه</option>
          </select>
          <button type="button" onClick={() => setRegistering({})} disabled={!setup} className={`${primaryClass} flex items-center gap-1.5`}><Plus className="w-4 h-4" />ثبت دارایی</button>
        </div>
        <ReadNotice read={read} title={REFRESH_FAILED_TITLE} />
        <dl className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          {sums.map(([label, value]) => (
            <div key={label} className="rounded-xl bg-slate-50 dark:bg-slate-900/40 p-3">
              <dt className="text-[11px] text-slate-500 dark:text-slate-400">{label}</dt>
              <dd className="text-sm font-black text-slate-900 dark:text-white">{knownCount(read, 0) === '—' || value === undefined ? '—' : rial.amount(value)}</dd>
            </div>
          ))}
        </dl>
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-right">
            <thead className={headClass}>
              <tr><th className="p-2.5">دارایی</th><th className="p-2.5">تاریخ خرید</th><th className="p-2.5">عمر مفید</th><th className="p-2.5">بهای خرید</th><th className="p-2.5">استهلاک تا امروز</th><th className="p-2.5">ارزش باقی‌مانده</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-700">
              {(data?.rows.length ?? 0) === 0 && <ListStateRow colSpan={6} read={read} empty={isFiltered ? 'دارایی‌ای با این پالایه پیدا نشد.' : 'هنوز دارایی ثابتی ثبت نشده است. با «ثبت دارایی» شروع کنید.'} />}
              {data?.rows.map(a => (
                <tr key={a.id} className={a.status === 'disposed' ? 'opacity-60' : ''}>
                  <td className="p-2.5 min-w-40">
                    <button type="button" onClick={() => setOpenId(a.id)} className="font-bold text-start text-indigo-700 dark:text-indigo-300 hover:underline underline-offset-2">{a.name}</button>
                    <span className="block text-[11px] text-slate-500 dark:text-slate-400">{a.groupName}{a.disposal && `، ${a.disposal.kind === 'sale' ? 'فروخته‌شده' : 'کنار گذاشته‌شده'} در ${formatPersianDate(a.disposal.date)}`}</span>
                  </td>
                  <td className="p-2.5 whitespace-nowrap">{formatPersianDate(a.purchaseDate)}</td>
                  <td className="p-2.5 whitespace-nowrap">{usefulLifeText(a.usefulLifeMonths)}</td>
                  <td className="p-2.5 whitespace-nowrap">{rial.amount(a.cost)}</td>
                  <td className="p-2.5 whitespace-nowrap">{rial.amount(a.accumulated)}</td>
                  <td className="p-2.5 whitespace-nowrap font-bold">{a.status === 'disposed' ? '—' : rial.amount(a.bookValue)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {data && <ListPager page={filter.page} totalPages={Math.max(1, Math.ceil(data.total / PAGE_SIZE))} total={data.total} limit={PAGE_SIZE} onPage={page => setFilter(prev => ({ ...prev, page }))} />}
        <p className="text-[11px] leading-6 text-slate-500 dark:text-slate-400">استهلاک تا امروز، سندهای پیش‌نویس را هم دارد؛ گزارش‌های مالی فقط سندهای تأییدشده را می‌شمارند.</p>
      </section>
      {registering && setup && <FixedAssetFormModal setup={setup} from={registering.from} onClose={() => setRegistering(null)} />}
      {openId !== null && <FixedAssetDetailModal id={openId} accountName={groupId => setup?.groups.find(g => g.id === groupId)?.assetAccountName ?? ''} onClose={() => setOpenId(null)} />}
    </div>
  );
};

/** Money that sits on a fixed asset account while no asset names it: it would never be depreciated */
const FreePayments: React.FC<{ vouchers: FixedAssetOpenVoucher[]; groups: FixedAssetGroup[]; onRegister: (voucher: FixedAssetOpenVoucher) => void }> = ({ vouchers, groups, onRegister }) => {
  const rial = useRialDisplay();
  const [isAll, setIsAll] = useState(false);
  // below the least cost of every group of the account it is no asset by itself: counted, not listed
  const leastCost = (accountId: number) => Math.min(...groups.filter(g => g.isActive && g.assetAccountId === accountId).map(g => g.minCost));
  const dear = vouchers.filter(v => v.remaining >= leastCost(v.accountId));
  const cheap = vouchers.filter(v => v.remaining < leastCost(v.accountId));
  const shown = isAll ? dear : dear.slice(0, NEWEST_SHOWN);
  return (
    <section aria-label="خریدهای بی دارایی" className="rounded-2xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-900/20 p-4 space-y-2 text-xs">
      {dear.length > 0 && <h3 className="font-bold text-amber-900 dark:text-amber-200">{formatPersianNumber(dear.length)} سند روی حساب دارایی ثابت هست که هنوز دارایی‌اش ثبت نشده است</h3>}
      <ul className="divide-y divide-amber-200/60 dark:divide-amber-800/60">
        {shown.map(v => (
          <li key={`${v.voucherId}-${v.accountId}`} className="py-2 flex flex-wrap items-center justify-between gap-2">
            <span className="min-w-0 break-words">سند {formatPersianCode(String(v.voucherNumber))}، {formatPersianDate(v.date)}، {v.description || v.accountName}</span>
            <span className="flex items-center gap-3"><b className="whitespace-nowrap">{rial.amount(v.remaining)}</b>
              <button type="button" onClick={() => onRegister(v)} className="font-bold text-indigo-700 dark:text-indigo-300 whitespace-nowrap">ثبت دارایی</button></span>
          </li>
        ))}
      </ul>
      {cheap.length > 0 && (
        <p className="leading-6 text-slate-600 dark:text-slate-300">
          {formatPersianNumber(cheap.length)} خرید ارزان‌تر از کمترین بهای گروه هم روی این حساب‌هاست، جمعاً {rial.amount(cheap.reduce((sum, v) => sum + v.remaining, 0))}. اگر چند پرداخت یک دارایی نیست، حسابدار آن‌ها را به حساب هزینه ببرد.
        </p>
      )}
      {dear.length > NEWEST_SHOWN && !isAll && <button type="button" onClick={() => setIsAll(true)} className="font-bold text-amber-900 dark:text-amber-200">دیدن همه</button>}
    </section>
  );
};
