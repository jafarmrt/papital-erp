import { useEffect } from 'react';
import { Form, Link, redirect } from 'react-router';
import type { Route } from './+types/accountWishlist';
import type { StorefrontWishlist } from '@erp/storefront/storefrontWishlistContracts';
import { accountCall, clearSessionCookie, crossSite, safeNext, sameSite, sessionOf } from '../lib/account.server';
import { pricingGroup } from '../lib/buyerGroup.server';
import { groupPriced } from '../lib/groupPrices';
import { siteEnv } from '../lib/site.server';
import { pageMeta } from '../lib/meta';
import { faNumber } from '../lib/format';
import { ACCOUNT_CRUMB, Crumb } from '../components/AccountForm';
import {
  changeWish, clearPendingWishCookie, isKeptAt, isProductSlug, pendingWishCookie, pendingWishOf, wishlistOn,
} from '../lib/wishlist.server';
import { ProductCard } from '../components/ProductCard';
import { RecentlyViewed } from '../components/RecentlyViewed';
import { setSaved } from '../lib/wishlist';

/**
 * v12 phase 12c (start plan V12_SITE_NEXT_START_PLAN.md §9.4): «علاقه‌مندی‌های من», the products the buyer keeps, the
 * newest first: each as its card of today (the group's price for a group's buyer) with «افزودن به سبد» and «برداشتن»,
 * and one no longer on the site as its name with «دیگر روی سایت نیست». Every heart of the site is sent here: a plain
 * form goes back to its page, the script's heart gets the kept list. A guest's heart waits in its cookie for the
 * sign-in, which comes back here, and the product is added then. Only while the shop's switch is on and the site takes
 * orders; a signed-out visitor goes to the sign-in.
 */
const signInHere = '/account/sign-in?next=%2Faccount%2Fwishlist';
const NOT_KEPT: Record<string, string> = {
  full: 'فهرست علاقه‌مندی‌های شما پر است؛ محصولی را که می‌خواستید، پس از برداشتن یکی دوباره نگه دارید.',
  gone: 'محصولی که می‌خواستید نگه دارید دیگر روی سایت نیست.',
  later: 'محصولی که می‌خواستید نگه دارید هنوز افزوده نشد؛ چند لحظهٔ دیگر این صفحه را دوباره باز کنید.',
};

export async function loader({ request }: Route.LoaderArgs) {
  if (!(await wishlistOn()).hearts) throw new Response('پیدا نشد', { status: 404 });
  if (!sessionOf(request)) throw redirect(signInHere);
  // the product a guest's heart chose before signing in: added now, once
  // (a shop that could not answer just then keeps it waiting, and says so: the page opened again tries once more)
  const pending = pendingWishOf(request);
  let waiting = false;
  if (pending) {
    const answer = await changeWish(request, pending, true);
    if (answer.status === 401) throw redirect(signInHere, { headers: { 'Set-Cookie': clearSessionCookie() } });
    const headers = { 'Set-Cookie': clearPendingWishCookie() };
    if (answer.status === 200) throw redirect('/account/wishlist', { headers });
    if (answer.status === 409) throw redirect('/account/wishlist?not-kept=full', { headers });
    // a shop that could not answer just then (no answer, too many at once, its own fault) keeps it waiting; any other
    // refusal is final
    if (answer.status !== 0 && answer.status !== 429 && answer.status < 500) throw redirect('/account/wishlist?not-kept=gone', { headers });
    waiting = true;
  }
  const [list, buyer] = await Promise.all([accountCall<StorefrontWishlist>(request, 'GET', '/account/wishlist'), pricingGroup(request)]);
  if (list.status === 401) throw redirect(signInHere, { headers: { 'Set-Cookie': clearSessionCookie() } });
  if (!list.data) throw new Response('در دسترس نیست', { status: 503 });
  const entries = list.data.data.filter(entry => isProductSlug(entry.slug)).map(entry => ({
    slug: entry.slug, name: entry.name, card: entry.card ? groupPriced(entry.card, buyer) : null, keptAt: isKeptAt(entry.keptAt) ? entry.keptAt : '',
  }));
  // only the page's own words (a name a plain object has of its own, such as `__proto__`, is no word of it)
  const said = new URL(request.url).searchParams.get('not-kept') ?? '';
  const notKept = waiting ? NOT_KEPT.later : Object.hasOwn(NOT_KEPT, said) ? NOT_KEPT[said] : '';
  return { entries, max: list.data.max, notKept, siteUrl: siteEnv().siteUrl };
}

/** A heart of any page, and «برداشتن» of this one */
export async function action({ request }: Route.ActionArgs) {
  if (!sameSite(request)) return crossSite();
  const form = await request.formData();
  // a page opened before the shop turned it off: the script's heart says so in place, and keeps the page
  if (!(await wishlistOn()).hearts) {
    if (form.get('js') === '1') return { error: 'علاقه‌مندی‌ها اکنون روی سایت نیست.' };
    throw new Response('پیدا نشد', { status: 404 });
  }
  const slug = String(form.get('slug') ?? '');
  const intent = String(form.get('intent') ?? '');
  if (!isProductSlug(slug) || (intent !== 'add' && intent !== 'remove')) return { error: 'این محصول پیدا نشد.' };
  // a guest: the product waits for the sign-in (a heart that takes one off means nothing yet)
  if (!sessionOf(request)) return redirect(signInHere, intent === 'add' ? { headers: { 'Set-Cookie': pendingWishCookie(slug) } } : undefined);
  // a product gone from the site: by when it was kept too (its address may be another product's since)
  const kept = form.get('kept');
  const keptAt = kept === null ? '' : isKeptAt(kept) ? kept : null;
  if (keptAt === null) return { error: 'این محصول پیدا نشد.' };
  const answer = await changeWish(request, slug, intent === 'add', keptAt);
  if (answer.status === 401) {
    const headers = new Headers({ 'Set-Cookie': clearSessionCookie() });
    if (intent === 'add') headers.append('Set-Cookie', pendingWishCookie(slug));
    return redirect(signInHere, { headers });
  }
  if (!answer.data) return { error: answer.error };
  // the script's heart changes in place; a plain form goes back to the page it was on
  return form.get('js') === '1' ? { slugs: answer.data.slugs } : redirect(safeNext(String(form.get('next') ?? '/account/wishlist')));
}

export const headers = () => ({ 'Cache-Control': 'no-store' });

export function meta({ data, matches }: Route.MetaArgs) {
  return [...pageMeta({ matches, title: 'علاقه‌مندی‌های من', description: 'محصولاتی که در پاپیتال نگه داشته‌اید', path: '/account/wishlist', siteUrl: data?.siteUrl ?? '' }), { name: 'robots', content: 'noindex' }];
}

export default function WishlistPage({ loaderData, actionData }: Route.ComponentProps) {
  const { entries, max, notKept } = loaderData;
  const said = (actionData as { error?: string } | undefined)?.error ?? '';
  // this list is what the buyer keeps now: every heart of the next page shows it (one taken off here too)
  useEffect(() => { setSaved(entries.filter(entry => entry.card).map(entry => entry.slug)); }, [entries]);

  return (
    // a grid of cards, so wider than the account's lists
    <div className="mx-auto w-full max-w-6xl px-4 pt-6 pb-16 lg:pt-10">
      {/* site design piece 8c: the one way back of every page of the account, at the top */}
      <Crumb {...ACCOUNT_CRUMB} />
      <h1 className="mt-1 text-2xl font-extrabold lg:text-3xl">علاقه‌مندی‌های من</h1>
      <div className="tile-rule mt-4 w-24" aria-hidden />
      {entries.length ? <p className="mt-4 text-sm text-muted-foreground">{`${faNumber(entries.length)} محصول از ${faNumber(max)}`}</p> : null}
      {notKept ? <p role="alert" className="mt-4 rounded-control border border-border bg-card p-4 leading-7">{notKept}</p> : null}
      {said ? <p role="alert" className="mt-4 text-sm text-destructive">{said}</p> : null}

      {entries.length === 0 ? (
        <div className="mt-6 space-y-4 leading-7">
          <p className="text-muted-foreground">هنوز محصولی نگه نداشته‌اید. با دکمهٔ قلب روی هر محصول، آن را این‌جا نگه دارید تا بعد پیدایش کنید.</p>
          <Link to="/products" className="inline-flex min-h-12 items-center justify-center rounded-control bg-primary px-6 font-bold text-primary-foreground hover:bg-primary/90">دیدن محصولات</Link>
        </div>
      ) : (
        <ul className="mt-6 grid grid-cols-2 gap-x-3 gap-y-10 sm:grid-cols-3 sm:gap-x-5 lg:grid-cols-4" data-wishlist-list>
          {entries.map((entry, i) => (
            // one gone from the site may have the address a product on the site was given since: both are in the list
            <li key={entry.keptAt ? `${entry.slug}-${entry.keptAt}` : `${entry.slug}-${i}`} className="flex flex-col gap-3">
              {entry.card ? (
                <>
                  <ProductCard product={entry.card} />
                  {entry.card.stock.status !== 'out' && !entry.card.notForGroup ? (
                    <Form method="post" action="/cart">
                      <input type="hidden" name="slug" value={entry.slug} />
                      <input type="hidden" name="intent" value="add" />
                      <input type="hidden" name="quantity" value="1" />
                      <button type="submit" className="flex min-h-11 w-full items-center justify-center rounded-control bg-primary px-3 text-sm font-bold text-primary-foreground hover:bg-primary/90">افزودن به سبد</button>
                    </Form>
                  ) : null}
                </>
              ) : (
                <div className="flex aspect-[4/5] flex-col justify-end gap-2 rounded-surface border border-border bg-card p-4" data-wishlist-gone>
                  <p className="font-medium leading-6">{entry.name}</p>
                  <p className="text-sm text-muted-foreground">دیگر روی سایت نیست</p>
                </div>
              )}
              {/* site design piece 8c: at the foot of the cell, so «برداشتن» lines up across a row whether or not the card can go in the cart */}
              <Form method="post" className="mt-auto">
                <input type="hidden" name="slug" value={entry.slug} />
                <input type="hidden" name="next" value="/account/wishlist" />
                {entry.card ? null : <input type="hidden" name="kept" value={entry.keptAt} />}
                <button type="submit" name="intent" value="remove" aria-label={`برداشتن ${entry.name} از علاقه‌مندی‌ها`}
                  className="min-h-11 w-full text-sm font-medium text-muted-foreground hover:text-destructive">
                  برداشتن
                </button>
              </Form>
            </li>
          ))}
        </ul>
      )}

      <RecentlyViewed />

    </div>
  );
}
