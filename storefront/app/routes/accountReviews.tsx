import { Form, Link, redirect } from 'react-router';
import { ACCOUNT_CRUMB, ACCOUNT_LIST, Crumb, ROW_ACTION } from '../components/AccountForm';
import type { Route } from './+types/accountReviews';
import { REVIEW_TEXT_MAX } from '@erp/storefront/storefrontReviewContracts';
import { REVIEW_NOTES, REVIEW_STATE_TITLES } from '../lib/reviews';
import { clearSessionCookie, crossSite, safeNext, sameSite, sessionOf } from '../lib/account.server';
import { siteEnv } from '../lib/site.server';
import { forgetProductReviews } from '../lib/api.server';
import { pageMeta } from '../lib/meta';
import { productPath } from '../lib/brand';
import { isReviewId, myReviews, removeReview, reviewFormsOn, writeReview } from '../lib/reviews.server';
import { isProductSlug } from '../lib/wishlist.server';
import { Stars } from '../components/ReviewStars';

/**
 * v12 phase 12e (start plan V12_SITE_NEXT_START_PLAN.md §9.6): «نظرهای من», the buyer's reviews with their state (waiting
 * for the shop, on the site, not accepted) and the products of their delivered orders they have not reviewed yet. Every
 * review form of the site is sent here: writing or editing one (from its product page), and removing one (from either
 * page); each goes back to the page it came from with a word of what happened (`?review=`), and works without script.
 * Only while the shop's switch is on and the site takes orders; a signed-out visitor goes to the sign-in.
 */
const signInHere = '/account/sign-in?next=%2Faccount%2Freviews';

/** What the shop's refusal means for the page it goes back to */
function outcomeOf(status: number, code: string, field: string | undefined): string {
  if (status === 0 || status === 429 || status >= 500) return 'later';
  if (code === 'STOREFRONT_REVIEW_NOT_ELIGIBLE') return 'not-eligible';
  if (code === 'STOREFRONT_REVIEW_TOO_MANY') return 'tomorrow';
  if (code === 'STOREFRONT_REVIEW_REVIEWED_BEFORE') return 'reviewed-before';
  if (field === 'text') return 'long';
  if (field === 'stars' || status === 400) return 'stars';
  return 'gone';
}

/** `next` with the outcome, at the page's review section (a page of the site only) */
function back(next: string, outcome: string): string {
  const [path, query = ''] = safeNext(next).split('#')[0].split('?');
  const params = new URLSearchParams(query);
  params.set('review', outcome);
  return `${path}?${params}${path === '/account/reviews' ? '' : '#review'}`;
}

export async function loader({ request }: Route.LoaderArgs) {
  if (!(await reviewFormsOn())) throw new Response('پیدا نشد', { status: 404 });
  if (!sessionOf(request)) throw redirect(signInHere);
  const list = await myReviews(request);
  if (list.status === 401) throw redirect(signInHere, { headers: { 'Set-Cookie': clearSessionCookie() } });
  if (!list.data) throw new Response('در دسترس نیست', { status: 503 });
  const said = new URL(request.url).searchParams.get('review') ?? '';
  return { ...list.data, said: Object.hasOwn(REVIEW_NOTES, said) ? said : '', siteUrl: siteEnv().siteUrl };
}

/** Writing, editing or removing a review */
export async function action({ request }: Route.ActionArgs) {
  if (!sameSite(request)) return crossSite();
  const form = await request.formData();
  const next = String(form.get('next') ?? '/account/reviews');
  if (!(await reviewFormsOn())) return redirect(back(next, 'off'));
  if (!sessionOf(request)) return redirect(`/account/sign-in?next=${encodeURIComponent(safeNext(next))}`);
  const intent = String(form.get('intent') ?? '');
  let answer;
  if (intent === 'write') {
    const slug = String(form.get('slug') ?? '');
    const stars = Number(form.get('stars'));
    const body = String(form.get('text') ?? '');
    if (!isProductSlug(slug)) return redirect(back(next, 'gone'));
    if (!Number.isInteger(stars) || stars < 1 || stars > 5) return redirect(back(next, 'stars'));
    if ([...body.replace(/\r\n?/g, '\n').trim()].length > REVIEW_TEXT_MAX) return redirect(back(next, 'long'));
    answer = await writeReview(request, slug, stars, body);
  } else if (intent === 'remove') {
    const id = String(form.get('id') ?? '');
    if (!isReviewId(id)) return redirect(back(next, 'gone'));
    answer = await removeReview(request, id);
  } else {
    return redirect(back(next, 'gone'));
  }
  if (answer.status === 401) return redirect(`/account/sign-in?next=${encodeURIComponent(safeNext(next))}`, { headers: { 'Set-Cookie': clearSessionCookie() } });
  if (!answer.data) return redirect(back(next, outcomeOf(answer.status, answer.code, answer.field)));
  // the product's page shows the list as it is now (removing an accepted review takes it off); every form names its product
  const product = String(form.get('slug') ?? '');
  if (isProductSlug(product)) forgetProductReviews(product);
  if (intent === 'remove') return redirect(back(next, 'removed'));
  return redirect(back(next, (answer.data as { changed?: unknown }).changed === false ? 'unchanged' : 'saved'));
}

export const headers = () => ({ 'Cache-Control': 'no-store' });

export function meta({ data, matches }: Route.MetaArgs) {
  return [...pageMeta({ matches, title: 'نظرهای من', description: 'نظرهایی که دربارهٔ کالاهای خریده‌شده نوشته‌اید', path: '/account/reviews', siteUrl: data?.siteUrl ?? '' }), { name: 'robots', content: 'noindex' }];
}

export default function MyReviewsPage({ loaderData }: Route.ComponentProps) {
  const { data, toReview, shownAs, said } = loaderData;

  return (
    <div className="mx-auto w-full max-w-3xl px-4 pt-6 pb-16 lg:pt-10">
      {/* site design piece 8c: the one way back of every page of the account, at the top */}
      <Crumb {...ACCOUNT_CRUMB} />
      <h1 className="mt-1 text-2xl font-extrabold lg:text-3xl">نظرهای من</h1>
      <div className="tile-rule mt-4 w-24" aria-hidden />
      <p className="mt-4 leading-7 text-muted-foreground">{`هر نظر پس از تأیید فروشگاه با نام کوچک شما («${shownAs}») روی سایت می‌آید. ویرایش، نظر را دوباره به انتظار تأیید می‌برد.`}</p>
      {said ? <p role="status" className="mt-4 rounded-control border border-border bg-card p-4 leading-7">{REVIEW_NOTES[said]}</p> : null}

      {data.length === 0 ? (
        // site design piece 8c: an empty list says where reviews are written, and the way there
        <div className="mt-6 space-y-4 leading-7">
          <p className="text-muted-foreground">هنوز نظری ننوشته‌اید. پس از رسیدن سفارش، از صفحهٔ هر قطعه یا از صفحهٔ همان سفارش نظرتان را بنویسید.</p>
          <Link to="/account#orders" className="inline-flex min-h-12 items-center justify-center rounded-control bg-primary px-6 font-bold text-primary-foreground hover:bg-primary/90">سفارش‌های من</Link>
        </div>
      ) : (
        <ul className={`mt-6 ${ACCOUNT_LIST}`} data-my-reviews>
          {data.map(review => (
            <li key={review.id} className="space-y-2 px-4 py-4" data-my-review={review.slug}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                {review.onSite
                  ? <Link to={`${productPath(review.slug)}#review`} className="inline-flex min-h-11 items-center font-medium leading-6 hover:text-brand">{review.name}</Link>
                  : <p className="font-medium leading-6">{review.name}</p>}
                <span className="text-sm text-muted-foreground" data-review-state>{REVIEW_STATE_TITLES[review.status]}</span>
              </div>
              <Stars value={review.stars} />
              {review.text ? <p className="whitespace-pre-line break-words leading-7">{review.text}</p> : null}
              {review.reply ? <p className="whitespace-pre-line rounded-control bg-muted p-3 text-sm leading-7"><span className="font-bold">پاسخ پاپیتال: </span>{review.reply}</p> : null}
              <div className="flex flex-wrap items-center gap-3">
                {review.onSite ? <Link to={`${productPath(review.slug)}#review`} className="inline-flex min-h-11 items-center text-sm font-bold text-brand hover:underline">ویرایش</Link> : null}
                <Form method="post">
                  <input type="hidden" name="id" value={review.id} />
                  <input type="hidden" name="slug" value={review.slug} />
                  <input type="hidden" name="next" value="/account/reviews" />
                  <button type="submit" name="intent" value="remove" aria-label={`پاک کردن نظر دربارهٔ ${review.name}`}
                    className={ROW_ACTION}>
                    پاک کردن
                  </button>
                </Form>
              </div>
            </li>
          ))}
        </ul>
      )}

      {toReview.length ? (
        <section className="mt-10" aria-labelledby="to-review">
          <h2 id="to-review" className="text-lg font-extrabold">نظرتان دربارهٔ این قطعه‌ها</h2>
          <p className="mt-1 text-sm text-muted-foreground">کالاهایی که به دستتان رسیده و هنوز برایشان نظر ننوشته‌اید</p>
          <ul className={`mt-3 ${ACCOUNT_LIST}`} data-to-review>
            {toReview.map(product => (
              <li key={product.slug} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                <span className="leading-7">{product.name}</span>
                <Link to={`${productPath(product.slug)}#review`} className="inline-flex min-h-11 items-center text-sm font-bold text-brand hover:underline">نوشتن نظر</Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

    </div>
  );
}
