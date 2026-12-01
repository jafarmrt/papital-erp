import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Star } from 'lucide-react';
import toast from 'react-hot-toast';
import { useHasPermission } from '../contexts/AuthContext';
import { useReviewListQuery, useReviewsOnSiteMutation } from '../hooks/queries/useStorefrontReviewQueries';
import { REVIEW_STATUSES, REVIEW_STATUS_TITLES, isReviewStatus, type ReviewStatus } from '../lib/storefront/storefrontReviewContracts';
import { ReviewCard } from '../components/storefront/reviews/ReviewCard';
import { errorMessageOf } from '../utils';
import { formatPersianNumber } from '../utils/persianNumber';

/**
 * v12 phase 12e (docs/roadmap/V12_SITE_NEXT_START_PLAN.md §9.6): «نظرهای خریداران» of the sidebar's «فروشگاه سایت»: what
 * buyers wrote of the items their delivered orders held, the newest first, filtered and paged on the server. A review is
 * on the site only once accepted here, and only under the buyer's first name. `site_reviews.view` sees;
 * `site_reviews.manage` accepts, rejects, writes «پاسخ پاپیتال» and turns «نظر خریداران روی سایت باشد» on or off. The
 * filter and a review opened from a bell are in the address (`/site-reviews?status=pending`, `?review=12`).
 */
const pager = 'rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-700 disabled:opacity-40';

function ReviewsOnSite({ on, canManage }: { on: boolean; canManage: boolean }) {
  const turn = useReviewsOnSiteMutation();
  return (
    <section aria-label="نظر خریداران روی سایت" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4">
      <div className="space-y-1">
        <p className="text-sm font-black text-slate-800">{on ? 'نظر خریداران روی سایت است' : 'نظر خریداران روی سایت نیست'}</p>
        <p className="text-xs leading-6 text-slate-500">
          {on
            ? 'نظرهای پذیرفته با نام کوچک خریدار زیر هر کالا دیده می‌شوند و خریدارانی که سفارششان رسیده می‌توانند نظر بنویسند.'
            : 'تا روشن نشود، سایت هیچ نظری نشان نمی‌دهد و فرم نظر هم ندارد. نظرها در ERP می‌مانند.'}
        </p>
      </div>
      {canManage && (
        <label className="inline-flex min-h-10 cursor-pointer items-center gap-2 text-xs font-bold text-slate-700">
          <input type="checkbox" className="h-4 w-4" checked={on} disabled={turn.isPending}
            onChange={e => turn.mutate(e.target.checked, { onError: (error) => toast.error(errorMessageOf(error)) })} />
          نظر خریداران روی سایت باشد
        </label>
      )}
    </section>
  );
}

export default function StorefrontReviewsPage() {
  const canManage = useHasPermission('site_reviews.manage');
  const [params, setParams] = useSearchParams();
  const asked = Number(params.get('review'));
  const openId = Number.isInteger(asked) && asked > 0 ? asked : null;
  const askedStatus = params.get('status');
  const status: ReviewStatus | null = isReviewStatus(askedStatus) ? askedStatus : null;
  const [page, setPage] = useState(1);
  const list = useReviewListQuery(page, status, openId);
  const rows = Array.isArray(list.data?.data) ? list.data.data : [];
  const total = list.data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / (list.data?.pageSize ?? 30)));
  // the page being shown can end when its last review changes state: the list goes to its last page
  const lastPage = list.data && !list.isPlaceholderData && !list.isFetching ? pages : null;
  useEffect(() => { if (lastPage !== null && page > lastPage) setPage(lastPage); }, [lastPage, page]);
  const show = (next: ReviewStatus | null) => { setPage(1); setParams(next ? { status: next } : {}); };
  const counts = list.data?.counts;
  const all = counts ? REVIEW_STATUSES.reduce((sum, s) => sum + (counts[s] ?? 0), 0) : 0;
  const tab = (active: boolean) => `inline-flex min-h-10 items-center gap-1.5 rounded-xl border px-3 text-xs font-bold ${active ? 'border-slate-900 bg-slate-900 text-white' : 'border-slate-300 bg-white text-slate-700'}`;

  return (
    <div className="mx-auto max-w-5xl space-y-4 px-3 py-4 sm:px-6">
      <header className="space-y-1">
        <h1 className="flex items-center gap-2 text-lg font-black text-slate-800">
          <Star className="h-5 w-5 text-amber-500" />
          نظرهای خریداران
        </h1>
        <p className="text-xs leading-6 text-slate-500">
          فقط خریدارانی که سفارششان رسیده برای همان کالا نظر می‌نویسند. هر نظر تا این‌جا پذیرفته نشود روی سایت نمی‌آید، و روی سایت فقط نام کوچک خریدار زیر آن دیده می‌شود. اگر خریدار نظرش را ویرایش کند، دوباره «تازه» می‌شود.
          {!canManage && ' شما فقط می‌توانید ببینید.'}
        </p>
      </header>

      {list.data && <ReviewsOnSite on={list.data.siteOn} canManage={canManage} />}

      {openId === null ? (
        <nav aria-label="وضعیت نظرها" className="flex flex-wrap gap-2">
          <button type="button" aria-pressed={status === null} className={tab(status === null)} onClick={() => show(null)}>
            {`همه${counts ? ` (${formatPersianNumber(all)})` : ''}`}
          </button>
          {REVIEW_STATUSES.map(s => (
            <button key={s} type="button" aria-pressed={status === s} className={tab(status === s)} onClick={() => show(s)}>
              {`${REVIEW_STATUS_TITLES[s]}${counts ? ` (${formatPersianNumber(counts[s] ?? 0)})` : ''}`}
            </button>
          ))}
        </nav>
      ) : (
        <button type="button" onClick={() => show(null)} className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-700">همهٔ نظرها</button>
      )}

      {list.isLoading && <p className="text-xs text-slate-500">در حال خواندن…</p>}
      {list.isError && <p className="text-xs text-rose-700">{errorMessageOf(list.error)}</p>}
      {list.data && total === 0 && (
        <p className="rounded-2xl border border-dashed border-slate-300 bg-white p-5 text-xs text-slate-500">
          {openId ? 'این نظر پیدا نشد؛ شاید خریدار آن را پاک کرده باشد.' : status ? `نظری با وضعیت «${REVIEW_STATUS_TITLES[status]}» نیست.` : 'هنوز خریداری نظری ننوشته است.'}
        </p>
      )}
      {rows.length > 0 && (
        <ul aria-label="نظرها" className="divide-y divide-slate-100 rounded-2xl border border-slate-200 bg-white">
          {/* a review changed by the buyer or a colleague starts its reply box afresh */}
          {rows.map(row => <ReviewCard key={`${row.id}-${row.version}`} review={row} canManage={canManage} />)}
        </ul>
      )}
      {openId === null && pages > 1 && (
        <nav aria-label="صفحه‌های فهرست نظرها" className="flex items-center justify-center gap-2 text-xs text-slate-600">
          <button type="button" className={pager} disabled={page <= 1} onClick={() => setPage(page - 1)}>قبلی</button>
          <span>{`صفحهٔ ${formatPersianNumber(Math.min(page, pages))} از ${formatPersianNumber(pages)}`}</span>
          <button type="button" className={pager} disabled={page >= pages} onClick={() => setPage(page + 1)}>بعدی</button>
        </nav>
      )}
    </div>
  );
}
