import { useSearchParams } from 'react-router-dom';
import { Megaphone, Plus } from 'lucide-react';
import toast from 'react-hot-toast';
import { useHasPermission } from '../contexts/AuthContext';
import { useCreateNoticeMutation, useNoticeListQuery, useNoticeQuery } from '../hooks/queries/useStorefrontNoticeQueries';
import type { NoticeListRow } from '../lib/storefront/storefrontNoticeContracts';
import { NOTICE_KINDS, NOTICE_KIND_TITLES, NOTICE_STATE_TITLES, type NoticeKind } from '../lib/storefront/storefrontNoticeRules';
import { NoticeEditor } from '../components/storefront/notices/NoticeEditor';
import { errorMessageOf } from '../utils';
import { isoToJalaliDate } from '../utils/calendarDate';

/**
 * v12 phase 10g (docs/roadmap/V12_SITE_NEXT_START_PLAN.md §7.2 «۱۰ز»): «اعلان‌های سایت» of the sidebar's «فروشگاه
 * سایت»: the «نوار اعلان» above every page of the site and the «پاپ‌آپ». `site_content.view` sees,
 * `site_content.manage` changes; the open notice is in the address (`/site-notices?notice=3`). A notice is on the site
 * only while its own switch is on (off for a new one) and today is inside its days; of each kind the site shows one.
 */
const STATE_STYLES: Readonly<Record<NoticeListRow['state'], string>> = {
  live: 'bg-emerald-50 text-emerald-800', waiting: 'bg-sky-50 text-sky-800', behind: 'bg-amber-50 text-amber-800', held: 'bg-rose-50 text-rose-800', ended: 'bg-slate-100 text-slate-700', off: 'bg-slate-100 text-slate-700',
};
export const noticeDays = (row: { startsOn: string; endsOn: string }): string => (
  [row.startsOn ? `از ${isoToJalaliDate(row.startsOn)}` : '', row.endsOn ? `تا ${isoToJalaliDate(row.endsOn)}` : ''].filter(Boolean).join(' ') || 'بی تاریخ'
);

export default function StorefrontNoticesPage() {
  const canManage = useHasPermission('site_content.manage');
  const [params, setParams] = useSearchParams();
  const asked = Number(params.get('notice'));
  const openId = Number.isInteger(asked) && asked > 0 ? asked : null;
  const list = useNoticeListQuery();
  const detail = useNoticeQuery(openId);
  const create = useCreateNoticeMutation();
  const rows = Array.isArray(list.data?.data) ? list.data.data : [];
  const full = rows.length >= (list.data?.max ?? 0);
  const open = (id: number | null) => setParams(id === null ? {} : { notice: String(id) }, { replace: false });
  const add = (kind: NoticeKind) => {
    if (create.isPending) return;
    create.mutate({ kind }, {
      onSuccess: (made) => { toast.success(`${NOTICE_KIND_TITLES[kind]} ساخته شد (خاموش).`); open(made.id); },
      onError: err => toast.error(errorMessageOf(err)),
    });
  };

  return (
    <div className="mx-auto max-w-5xl space-y-4 px-3 py-4 sm:px-6">
      <header className="space-y-1">
        <h1 className="flex items-center gap-2 text-lg font-black text-slate-800">
          <Megaphone className="h-5 w-5 text-violet-600" />
          اعلان‌های سایت
        </h1>
        <p className="text-xs leading-6 text-slate-500">
          «نوار اعلان» یک خط بالای همهٔ صفحه‌های سایت است و «پاپ‌آپ» پنجره‌ای کوچک که چند ثانیه پس از باز شدن صفحه می‌آید. اعلان تازه خاموش است و تا روشن نشود روی سایت نمی‌آید.
          از هر نوع، سایت در هر روز یکی را نشان می‌دهد: آن که روز آغازش دیرتر است.
          {!canManage && ' شما فقط می‌توانید ببینید.'}
        </p>
      </header>

      {openId === null ? (
        <>
          {list.isLoading && <p className="text-xs text-slate-500">در حال خواندن…</p>}
          {list.isError && <p role="alert" className="text-xs text-rose-700">{errorMessageOf(list.error)}</p>}
          {list.data && rows.length === 0 && <p className="rounded-2xl border border-dashed border-slate-300 bg-white p-5 text-xs text-slate-500">هنوز اعلانی ساخته نشده است.</p>}
          {rows.length > 0 && (
            <ul aria-label="اعلان‌ها" className="divide-y divide-slate-100 rounded-2xl border border-slate-200 bg-white">
              {rows.map(row => (
                <li key={row.id} className="flex flex-wrap items-center gap-2 px-4 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-bold text-slate-800">{row.name}</p>
                    <p className="truncate text-xs text-slate-500">{`${NOTICE_KIND_TITLES[row.kind]}، ${noticeDays(row)}`}</p>
                  </div>
                  <span className={`rounded-full px-2.5 py-1 text-xs font-bold ${STATE_STYLES[row.state] ?? STATE_STYLES.off}`}>{NOTICE_STATE_TITLES[row.state] ?? ''}</span>
                  <button type="button" onClick={() => open(row.id)} aria-label={`${canManage ? 'ویرایش' : 'دیدن'} ${row.name}`}
                    className="inline-flex min-h-10 items-center rounded-xl border border-slate-300 bg-white px-3 text-xs font-bold text-slate-700">
                    {canManage ? 'ویرایش' : 'دیدن'}
                  </button>
                </li>
              ))}
            </ul>
          )}
          {canManage && list.data && (
            <div className="space-y-2 rounded-2xl border border-slate-200 bg-white p-5">
              <h2 className="text-sm font-black text-slate-800">اعلان تازه</h2>
              <div className="flex flex-wrap gap-2">
                {NOTICE_KINDS.map(kind => (
                  <button key={kind} type="button" disabled={create.isPending || full} onClick={() => add(kind)}
                    className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-slate-900 px-4 text-sm font-bold text-white disabled:opacity-50">
                    <Plus className="h-4 w-4" />
                    {`ساختن ${NOTICE_KIND_TITLES[kind]}`}
                  </button>
                ))}
              </div>
              {full && <p className="text-xs text-amber-800">شمار اعلان‌ها به سقف رسیده است؛ اعلانی را که لازم نیست حذف کنید.</p>}
            </div>
          )}
        </>
      ) : (
        <>
          {detail.isLoading && <p className="text-xs text-slate-500">در حال خواندن…</p>}
          {detail.isError && (
            <div className="space-y-2">
              <p role="alert" className="text-xs text-rose-700">{errorMessageOf(detail.error)}</p>
              <button type="button" onClick={() => open(null)} className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-700">همهٔ اعلان‌ها</button>
            </div>
          )}
          {detail.data && <NoticeEditor key={detail.data.id} detail={detail.data} canManage={canManage} onBack={() => open(null)} onDeleted={() => open(null)} />}
        </>
      )}
    </div>
  );
}
