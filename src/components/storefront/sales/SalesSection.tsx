import { useState } from 'react';
import { BadgePercent, Pencil, Plus, Trash2 } from 'lucide-react';
import toast from 'react-hot-toast';
import { useDeleteSaleMutation, useSalesQuery } from '../../../hooks/queries/useStorefrontSaleQueries';
import type { SaleRow } from '../../../lib/storefront/storefrontSaleContracts';
import { SALE_SCOPE_TITLES, SALE_STATUS_TITLES, type SaleStatus } from '../../../lib/storefront/storefrontSaleRules';
import { formatPersianNumber } from '../../../utils/persianNumber';
import { isoToJalaliDate } from '../../../utils/calendarDate';
import { errorMessageOf } from '../../../utils';
import { confirmAction } from '../../ConfirmDialogHost';
import { SaleEditor } from './SaleEditor';

/**
 * v12 phase 11a (docs/roadmap/V12_SITE_NEXT_START_PLAN.md §8.2): the timed sales of the site. Each takes a whole percent
 * off the items of its scope between two days. Of two sales on one item the one with the lower price applies, and a
 * discount code never applies to an item on sale (§8.3). Until phase 11b the site does not show them yet.
 */
const TONES: Readonly<Record<SaleStatus, string>> = {
  live: 'bg-emerald-50 text-emerald-700', scheduled: 'bg-amber-50 text-amber-700', ended: 'bg-slate-100 text-slate-500', off: 'bg-slate-100 text-slate-500',
};

export function SalesSection({ canManage }: { canManage: boolean }) {
  const sales = useSalesQuery();
  const remove = useDeleteSaleMutation();
  const [editing, setEditing] = useState<SaleRow | 'new' | null>(null);
  const groupTitle = new Map((sales.data?.groups ?? []).map(g => [g.id, g.title]));

  const askRemove = async (s: SaleRow) => {
    const ok = await confirmAction({ title: 'حذف حراج', message: `حراج «${s.title}» حذف شود؟ سفارش‌هایی که با آن ثبت شده‌اند دست نمی‌خورند.`, confirmText: 'حذف' });
    if (!ok) return;
    remove.mutate({ id: s.id, version: s.version }, {
      onSuccess: () => toast.success(`حراج «${s.title}» حذف شد.`),
      onError: (err) => toast.error(errorMessageOf(err)),
    });
  };

  const scopeOf = (s: SaleRow) => (s.scope === 'items' ? `${formatPersianNumber(s.itemIds.length)} کالای برگزیده`
    : s.scope === 'category' ? `دستهٔ «${s.category}»` : s.scope === 'collection' ? `کالکشن «${s.collection}»` : SALE_SCOPE_TITLES.all);
  const rules = (s: SaleRow) => [
    `${formatPersianNumber(s.percent)}٪ تخفیف`, scopeOf(s), `از ${isoToJalaliDate(s.startsOn)} تا ${isoToJalaliDate(s.endsOn)}`,
    ['خریداران تکی', ...s.groupIds.map(id => groupTitle.get(id) ?? '')].filter(Boolean).join(' و '),
  ].join('، ');

  return (
    <section aria-label="حراج‌ها" className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
      <div className="flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-sm font-black text-slate-800">
          <BadgePercent className="h-4 w-4 text-violet-600" />
          حراج‌ها
        </h3>
        {canManage && editing === null && (
          <button type="button" onClick={() => setEditing('new')} className="inline-flex min-h-11 items-center gap-1 rounded-xl bg-slate-900 px-3 text-xs font-bold text-white">
            <Plus className="h-4 w-4" />
            حراج تازه
          </button>
        )}
      </div>
      <p className="text-xs leading-6 text-slate-500">
        حراج درصدی از قیمت کالاهایش کم می‌کند، از روز آغاز تا پایان روز آخر. اگر دو حراج روی یک کالا باشند، قیمت کمتر به کار می‌رود. کد تخفیف روی کالای حراجی کار نمی‌کند.
      </p>
      {editing !== null && sales.data && (
        <SaleEditor key={editing === 'new' ? 'new' : editing.id} sale={editing === 'new' ? null : editing} view={sales.data} onClose={() => setEditing(null)} />
      )}
      {sales.isLoading && <p className="text-xs text-slate-500">در حال خواندن…</p>}
      {sales.isError && <p className="text-xs text-rose-700">{errorMessageOf(sales.error)}</p>}
      {sales.data && sales.data.sales.length === 0 && <p className="text-xs text-slate-500">هنوز حراجی نیست.</p>}
      <ul className="divide-y divide-slate-100">
        {(sales.data?.sales ?? []).map(s => (
          <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
            <div className="min-w-0 space-y-0.5">
              <p className="text-sm font-bold text-slate-800">
                {s.title}
                <span className={`ms-2 rounded-full px-2 py-0.5 text-xs font-bold ${TONES[s.status]}`}>{SALE_STATUS_TITLES[s.status]}</span>
              </p>
              <p className="text-xs leading-5 text-slate-500">{rules(s)}</p>
              <p className="text-xs text-slate-500">{`امروز روی ${formatPersianNumber(s.itemsOnSite)} کالای سایت`}</p>
            </div>
            {canManage && (
              <div className="flex gap-1">
                <button type="button" aria-label={`ویرایش ${s.title}`} onClick={() => setEditing(s)} className="rounded-lg p-2.5 text-slate-600 hover:bg-slate-100"><Pencil className="h-4 w-4" /></button>
                <button type="button" aria-label={`حذف ${s.title}`} onClick={() => { void askRemove(s); }} className="rounded-lg p-2.5 text-rose-600 hover:bg-rose-50"><Trash2 className="h-4 w-4" /></button>
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
