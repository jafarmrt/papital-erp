import { Form, Link } from 'react-router';
import { REVIEW_TEXT_MAX, type StorefrontProductReviews, type StorefrontReviewState } from '@erp/storefront/storefrontReviewContracts';
import { productPath } from '../lib/brand';
import { faDay, faNumber } from '../lib/format';
import { REVIEW_STATE_TITLES, faRating } from '../lib/reviews';
import { Pagination } from './Pagination';
import { Stars } from './ReviewStars';

/**
 * v12 phase 12e (start plan V12_SITE_NEXT_START_PLAN.md §9.6): «نظر خریداران» of a product page: the average to one
 * decimal, the count and how the stars fall, then the accepted reviews from the newest, ten a page (each page its own
 * address, `?reviews=2#reviews`), each under the buyer's first name with «خریدار» and «پاسخ پاپیتال». Below the summary
 * the buyer's own part (`#review`): their review and its state with «ویرایش» and «پاک کردن», or the form for a buyer
 * whose order of it arrived, which says first that their first name is shown. Plain forms, so it works without script.
 */
export interface ReviewPart {
  list: StorefrontProductReviews | null;
  /** the buyer's state; null for a guest, or while the form is not on the site */
  mine: StorefrontReviewState | null;
  /** the form is on the site (the switch on and the site takes orders) */
  forms: boolean;
  signedIn: boolean;
  note: string;
}

const button = 'inline-flex min-h-12 items-center justify-center rounded-control bg-primary px-6 font-bold text-primary-foreground hover:bg-primary/90';

function ReviewForm({ slug, shownAs, stars = 0, text = '', editing = false }: { slug: string; shownAs: string; stars?: number; text?: string; editing?: boolean }) {
  return (
    <Form method="post" action="/account/reviews" className="space-y-4" data-review-form>
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="next" value={productPath(slug)} />
      <fieldset>
        <legend className="font-bold">امتیاز شما</legend>
        <div className="mt-2 flex flex-wrap gap-2">
          {[1, 2, 3, 4, 5].map(n => (
            <label key={n} className="flex min-h-11 cursor-pointer items-center gap-1.5 rounded-control border border-border bg-card px-3 has-[:checked]:border-brand has-[:checked]:bg-brand/10 has-[:focus-visible]:outline-2">
              <input type="radio" name="stars" value={n} defaultChecked={n === stars} required className="sr-only" />
              <Stars value={n} size="size-3.5" />
            </label>
          ))}
        </div>
      </fieldset>
      <label className="block">
        <span className="font-bold">نظر شما <span className="font-normal text-muted-foreground">(اختیاری)</span></span>
        <textarea name="text" defaultValue={text} maxLength={REVIEW_TEXT_MAX} rows={4}
          className="mt-2 w-full rounded-control border border-muted-foreground bg-card p-3 leading-7" />
      </label>
      <p className="text-sm leading-6 text-muted-foreground" data-review-name>
        {`نام کوچک شما («${shownAs}») زیر نظر دیده می‌شود؛ نام کامل، شماره و نشانی شما هرگز. نظر پس از تأیید فروشگاه روی سایت می‌آید${editing ? ' و ویرایش آن را دوباره به انتظار تأیید می‌برد' : ''}.`}
      </p>
      <button type="submit" name="intent" value="write" className={button}>{editing ? 'ذخیرهٔ ویرایش' : 'فرستادن نظر'}</button>
    </Form>
  );
}

function MinePart({ slug, part }: { slug: string; part: ReviewPart }) {
  const { mine, forms, signedIn } = part;
  if (!forms) return null;
  if (!signedIn) {
    return (
      <p className="leading-7 text-muted-foreground">
        خریدارانی که سفارششان رسیده می‌توانند برای همان قطعه نظر بنویسند.{' '}
        <Link to={`/account/sign-in?next=${encodeURIComponent(`${productPath(slug)}#review`)}`} className="font-bold text-brand hover:underline">ورود به حساب</Link>
      </p>
    );
  }
  if (!mine) return null;
  const own = mine.mine;
  if (own) {
    return (
      <div className="space-y-3 rounded-surface border border-border bg-card p-4" data-my-review>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-bold">نظر شما</h3>
          <span className="text-sm text-muted-foreground" data-review-state>{REVIEW_STATE_TITLES[own.status]}</span>
        </div>
        <Stars value={own.stars} />
        {own.text ? <p className="whitespace-pre-line break-words leading-7">{own.text}</p> : null}
        {own.reply ? <p className="whitespace-pre-line rounded-control bg-muted p-3 text-sm leading-7"><span className="font-bold">پاسخ پاپیتال: </span>{own.reply}</p> : null}
        <details className="group">
          <summary className="inline-flex min-h-11 cursor-pointer items-center font-bold text-brand">ویرایش</summary>
          <div className="mt-3">
            <ReviewForm slug={slug} shownAs={mine.shownAs} stars={own.stars} text={own.text} editing />
          </div>
        </details>
        <Form method="post" action="/account/reviews">
          <input type="hidden" name="id" value={own.id} />
          <input type="hidden" name="slug" value={slug} />
          <input type="hidden" name="next" value={productPath(slug)} />
          <button type="submit" name="intent" value="remove" className="min-h-11 text-sm font-medium text-muted-foreground hover:text-destructive">پاک کردن نظر</button>
        </Form>
      </div>
    );
  }
  if (mine.eligible) return <ReviewForm slug={slug} shownAs={mine.shownAs} />;
  if (mine.reason === 'reviewed-before') return <p className="leading-7 text-muted-foreground">این قطعه پیش‌تر با همین حساب نظر گرفته است؛ از هر حساب برای هر قطعه یک نظر روی سایت می‌آید.</p>;
  return <p className="leading-7 text-muted-foreground">پس از رسیدن سفارشتان می‌توانید برای این قطعه نظر بنویسید.</p>;
}

export function ProductReviews({ slug, part }: { slug: string; part: ReviewPart }) {
  const { list, note } = part;
  // the section is not on the site (its switch went off meanwhile): only a word of what became of the buyer's form
  if (!list) return note ? <p id="review" role="status" className="mt-12 scroll-mt-28 rounded-control border border-border bg-card p-4 leading-7" data-review-note>{note}</p> : null;
  const pages = Math.max(1, Math.ceil(list.count / list.pageSize));
  const most = Math.max(1, ...list.stars);
  return (
    <section id="reviews" className="mt-20 scroll-mt-28" aria-labelledby="reviews-title">
      <h2 id="reviews-title" className="text-xl font-extrabold lg:text-2xl">نظر خریداران</h2>
      <div className="tile-rule mt-3 w-24" aria-hidden />
      <div className="mt-6 grid gap-8 lg:grid-cols-12">
        <div className="space-y-6 lg:col-span-4">
          {list.count > 0 ? (
            <div className="space-y-3" data-review-summary>
              <p className="flex items-end gap-3">
                <span className="text-4xl font-extrabold">{faRating(list.average)}</span>
                <span className="pb-1 text-muted-foreground">از ۵</span>
              </p>
              <Stars value={list.average} size="size-5" label={`میانگین ${faRating(list.average)} ستاره از ۵`} />
              <p className="text-sm text-muted-foreground">{`از ${faNumber(list.count)} نظر خریدار`}</p>
              <ul className="space-y-1.5" aria-label="پخش ستاره‌ها">
                {[5, 4, 3, 2, 1].map(n => (
                  <li key={n} className="flex items-center gap-2 text-sm">
                    <span className="w-14 shrink-0">{`${faNumber(n)} ستاره`}</span>
                    <span className="h-2 flex-1 overflow-hidden rounded-control bg-muted" aria-hidden>
                      <span className="block h-full rounded-control bg-brand" style={{ width: `${Math.round((list.stars[n - 1] / most) * 100)}%` }} />
                    </span>
                    <span className="w-8 shrink-0 text-end text-muted-foreground">{faNumber(list.stars[n - 1])}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <p className="leading-7 text-muted-foreground" data-no-reviews>هنوز نظری نوشته نشده است.</p>
          )}
          <div id="review" className="scroll-mt-28 space-y-3">
            {note ? <p role="status" className="rounded-control border border-border bg-card p-4 leading-7" data-review-note>{note}</p> : null}
            <MinePart slug={slug} part={part} />
          </div>
        </div>
        {list.data.length ? (
          <div className="lg:col-span-8">
            <ul className="divide-y divide-border border-y border-border" data-review-list>
              {list.data.map((review, i) => (
                <li key={`${review.day}-${i}`} className="space-y-2 py-5">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span className="font-bold">{review.name}</span>
                    <span className="rounded-control bg-muted px-2 py-0.5 text-sm font-medium">خریدار</span>
                    <span className="text-sm text-muted-foreground">{faDay(review.day)}</span>
                  </div>
                  <Stars value={review.stars} />
                  {review.text ? <p className="whitespace-pre-line break-words leading-7">{review.text}</p> : null}
                  {review.reply ? (
                    <p className="whitespace-pre-line rounded-control bg-muted p-3 text-sm leading-7"><span className="font-bold">پاسخ پاپیتال: </span>{review.reply}</p>
                  ) : null}
                </li>
              ))}
            </ul>
            <Pagination page={list.page} pages={pages} hrefOf={n => `${productPath(slug)}${n > 1 ? `?reviews=${n}` : ''}#reviews`} label="صفحه‌های نظرها" />
          </div>
        ) : null}
      </div>
    </section>
  );
}
