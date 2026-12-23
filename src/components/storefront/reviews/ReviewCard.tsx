import { useState } from 'react';
import { Check, X } from 'lucide-react';
import toast from 'react-hot-toast';
import { useReviewDecisionMutation, useReviewReplyMutation } from '../../../hooks/queries/useStorefrontReviewQueries';
import { REVIEW_REPLY_MAX, REVIEW_STATUS_TITLES, type ReviewAdminRow, type ReviewStatus } from '../../../lib/storefront/storefrontReviewContracts';
import { errorMessageOf } from '../../../utils';
import { formatPersianDateTime } from '../../../utils/dateUtils';
import { formatPersianCode, formatPersianNumber } from '../../../utils/persianNumber';
import { CodeText } from '../../common/CodeText';

/**
 * v12 phase 12e (docs/roadmap/V12_SITE_NEXT_START_PLAN.md §9.6): one buyer's review in «نظرهای خریداران»: the stars and
 * the words as the buyer wrote them (plain text, never changed here), the first name the site shows, and for the colleague
 * alone the account's name and the order it stands on. A holder of `site_reviews.manage` accepts or rejects it (the
 * reasons a rejection is for are written beside it: never a low rating) and writes «پاسخ پاپیتال».
 */
const STATUS_TONES: Readonly<Record<ReviewStatus, string>> = { pending: 'bg-sky-50 text-sky-800', accepted: 'bg-emerald-50 text-emerald-800', rejected: 'bg-rose-50 text-rose-800' };
export const reviewChip = (status: ReviewStatus) => `rounded-full px-2.5 py-1 text-xs font-bold ${STATUS_TONES[status]}`;
const action = 'inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 text-xs font-bold text-slate-700 disabled:opacity-40';

export function ReviewStars({ stars }: { stars: number }) {
  return (
    <span role="img" aria-label={`${formatPersianNumber(stars)} ستاره از ۵`} className="text-base leading-none tracking-tight">
      <span className="text-amber-500">{'★'.repeat(stars)}</span>
      <span className="text-slate-300">{'★'.repeat(5 - stars)}</span>
    </span>
  );
}

export function ReviewCard({ review, canManage }: { review: ReviewAdminRow; canManage: boolean }) {
  const decide = useReviewDecisionMutation(review.id);
  const answer = useReviewReplyMutation(review.id);
  const [reply, setReply] = useState(review.reply);
  const busy = decide.isPending || answer.isPending;
  const onDecide = (status: 'accepted' | 'rejected') => decide.mutate({ status, version: review.version }, {
    onSuccess: () => toast.success(status === 'accepted' ? 'نظر پذیرفته شد و روی سایت می‌آید.' : 'نظر رد شد و روی سایت نمی‌آید.'),
    onError: (error) => toast.error(errorMessageOf(error)),
  });
  const onReply = () => answer.mutate({ reply, version: review.version }, {
    onSuccess: () => toast.success(reply.trim() ? 'پاسخ پاپیتال ذخیره شد.' : 'پاسخ پاپیتال برداشته شد.'),
    onError: (error) => toast.error(errorMessageOf(error)),
  });

  return (
    <li className="space-y-3 px-4 py-4" data-review={review.id}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 space-y-1">
          <p className="text-sm font-black text-slate-800">
            {review.productName} <span className="font-normal text-slate-500" dir="ltr"><CodeText value={review.sku} /></span>
          </p>
          <ReviewStars stars={review.stars} />
        </div>
        <span className={reviewChip(review.status)}>{REVIEW_STATUS_TITLES[review.status]}</span>
      </div>
      {review.text
        ? <p className="whitespace-pre-line break-words text-sm leading-7 text-slate-700">{review.text}</p>
        : <p className="text-xs text-slate-400">بی متن؛ فقط امتیاز</p>}
      <p className="text-xs leading-6 text-slate-500">
        {`نام روی سایت: ${review.displayName} · حساب: ${review.accountName} · سفارش ${formatPersianCode(review.orderNumber)} · ${formatPersianDateTime(review.writtenAt)}`}
        {review.decidedBy && review.decidedAt ? ` · ${REVIEW_STATUS_TITLES[review.status]} به دست ${review.decidedBy}` : ''}
      </p>
      {canManage ? (
        <div className="space-y-3 rounded-xl bg-slate-50 p-3">
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className={action} disabled={busy || review.status === 'accepted'} onClick={() => onDecide('accepted')}>
              <Check className="h-4 w-4 text-emerald-600" />پذیرفتن
            </button>
            <button type="button" className={action} disabled={busy || review.status === 'rejected'} onClick={() => onDecide('rejected')}>
              <X className="h-4 w-4 text-rose-600" />رد
            </button>
          </div>
          <p className="text-xs leading-6 text-slate-500">
            رد فقط برای ناسزا، دادهٔ شخصی، تبلیغ و پیوند، یا متن بی‌ربط به کالاست؛ نه برای امتیاز کم. متن و ستاره‌های خریدار ویرایش نمی‌شود.
          </p>
          <label className="block space-y-1 text-xs font-bold text-slate-700">
            <span>پاسخ پاپیتال (زیر نظر روی سایت دیده می‌شود؛ اختیاری)</span>
            <textarea value={reply} onChange={e => setReply(e.target.value)} maxLength={REVIEW_REPLY_MAX} rows={2}
              className="w-full rounded-xl border border-slate-300 bg-white p-2 text-sm font-normal leading-6" />
          </label>
          <button type="button" className={action} disabled={busy || reply.trim() === review.reply} onClick={onReply}>
            {reply.trim() || !review.reply ? 'ذخیرهٔ پاسخ' : 'برداشتن پاسخ'}
          </button>
        </div>
      ) : review.reply ? (
        <p className="whitespace-pre-line rounded-xl bg-slate-50 p-3 text-xs leading-6 text-slate-600">{`پاسخ پاپیتال: ${review.reply}`}</p>
      ) : null}
    </li>
  );
}
