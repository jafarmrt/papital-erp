import { Form, Link, redirect } from 'react-router';
import type { Route } from './+types/accountStockAlerts';
import { STOCK_ALERT_WAIT_DAYS, type StockAlertStatus, type StorefrontStockAlerts } from '@erp/storefront/storefrontStockAlertContracts';
import { accountCall, clearSessionCookie, crossSite, safeNext, sameSite, sessionOf } from '../lib/account.server';
import { siteEnv } from '../lib/site.server';
import { pageMeta } from '../lib/meta';
import { productPath } from '../lib/brand';
import { faNumber } from '../lib/format';
import { ACCOUNT_CRUMB, ACCOUNT_LIST, Crumb, ROW_ACTION } from '../components/AccountForm';
import { alertsReachable, changeAlert, clearPendingAlertCookie, isAskedAt, pendingAlertCookie, pendingAlertOf, stockAlertsOn } from '../lib/stockAlerts.server';
import { publicSettings } from '../lib/api.server';
import { isProductSlug } from '../lib/wishlist.server';

/**
 * v12 phase 12d (start plan V12_SITE_NEXT_START_PLAN.md §9.5): «منتظر موجود شدن», the products the buyer asked to hear
 * of once they are back, the newest first, each with «لغو» while it waits; and the ones answered in the last days.
 * Every «موجود شد خبرم کن» of the site is sent here: the script's button gets the waiting list, a plain form goes back to
 * its page. A guest's button waits in its cookie for the sign-in, which comes back here, and the request is made then.
 * Only while the shop's switch is on and the site takes orders; a signed-out visitor goes to the sign-in.
 */
const signInHere = '/account/sign-in?next=%2Faccount%2Fstock-alerts';
const NOT_ASKED: Record<string, string> = {
  full: 'درخواست‌های «موجود شد خبرم کن» شما پر است؛ یکی را لغو کنید و دوباره امتحان کنید.',
  'in-stock': 'محصولی که خواستید اکنون موجود است و می‌توانید آن را بخرید.',
  'no-way': 'برای گرفتن خبر موجود شدن، شمارهٔ همراه یا ایمیل خود را با کد تأیید کنید.',
  gone: 'محصولی که خواستید دیگر روی سایت نیست.',
  later: 'درخواست شما هنوز ثبت نشد؛ چند لحظهٔ دیگر این صفحه را دوباره باز کنید.',
};
const CODES: Record<string, string> = {
  STOREFRONT_STOCK_ALERTS_FULL: 'full', STOREFRONT_STOCK_ALERT_IN_STOCK: 'in-stock', STOREFRONT_STOCK_ALERT_NO_CHANNEL: 'no-way',
};
/** A refusal the shop gave as its key here; a shop that could not answer just then is `later` */
function refusalOf(status: number, code: string | undefined): string {
  if (status === 0 || status === 429 || status >= 500) return 'later';
  return (code && CODES[code]) || 'gone';
}

const STATUS_TITLES: Readonly<Record<StockAlertStatus, string>> = {
  waiting: 'منتظر', queued: 'در راه', sent: 'خبر داده شد', failed: 'فرستاده نشد', cancelled: 'لغو شد', expired: `پس از ${faNumber(STOCK_ALERT_WAIT_DAYS)} روز بسته شد`,
};
const WAY: Record<string, string> = {
  sms: 'خبر با پیامک به شمارهٔ همراهی می‌رسد که با کد تأیید کرده‌اید.',
  email: 'خبر با ایمیل به نشانی‌ای می‌رسد که با کد تأیید کرده‌اید.',
  '': 'اکنون راهی برای فرستادن خبر به شما نیست؛ شمارهٔ همراه یا ایمیل خود را با کد تأیید کنید.',
};
/** Site review fix 2: no way, and none can be made now («ورود و خرید بدون کد تأیید»: no code proves a phone or an email) */
const ALERTS_RESTING = 'خبر موجود شدن فعلاً خاموش است.';

export async function loader({ request }: Route.LoaderArgs) {
  if (!(await stockAlertsOn())) throw new Response('پیدا نشد', { status: 404 });
  if (!sessionOf(request)) throw redirect(signInHere);
  // the product a guest's button chose before signing in: asked for now, once (a shop that could not answer just then
  // keeps it waiting, and says so: the page opened again tries once more)
  const pending = pendingAlertOf(request);
  let waiting = false;
  if (pending) {
    const answer = await changeAlert(request, pending, true);
    if (answer.status === 401) throw redirect(signInHere, { headers: { 'Set-Cookie': clearSessionCookie() } });
    const headers = { 'Set-Cookie': clearPendingAlertCookie() };
    if (answer.status === 200) throw redirect('/account/stock-alerts', { headers });
    const refusal = refusalOf(answer.status, answer.code);
    if (refusal !== 'later') throw redirect(`/account/stock-alerts?not-asked=${refusal}`, { headers });
    waiting = true;
  }
  const list = await accountCall<StorefrontStockAlerts>(request, 'GET', '/account/stock-alerts');
  if (list.status === 401) throw redirect(signInHere, { headers: { 'Set-Cookie': clearSessionCookie() } });
  if (!list.data) throw new Response('در دسترس نیست', { status: 503 });
  const entries = list.data.data.filter(entry => isProductSlug(entry.slug)).map(entry => ({
    slug: entry.slug, name: entry.name, status: entry.status, onSite: entry.onSite === true, askedAt: isAskedAt(entry.askedAt) ? entry.askedAt : '',
  }));
  // only the page's own words (a name a plain object has of its own, such as `__proto__`, is no word of it)
  const said = new URL(request.url).searchParams.get('not-asked') ?? '';
  const resting = !list.data.channel && !alertsReachable(await publicSettings());
  const notAsked = waiting ? NOT_ASKED.later : Object.hasOwn(NOT_ASKED, said) ? (said === 'no-way' && resting ? ALERTS_RESTING : NOT_ASKED[said]) : '';
  return {
    entries, max: list.data.max, way: resting ? ALERTS_RESTING : WAY[list.data.channel] ?? WAY[''], notAsked,
    waitingCount: entries.filter(entry => entry.status === 'waiting').length, siteUrl: siteEnv().siteUrl,
  };
}

/** «موجود شد خبرم کن» of a product page, and «لغو» of either */
export async function action({ request }: Route.ActionArgs) {
  if (!sameSite(request)) return crossSite();
  const form = await request.formData();
  const js = form.get('js') === '1';
  // a page opened before the shop turned it off: the script's button says so in place, and keeps the page
  if (!(await stockAlertsOn())) {
    if (js) return { error: 'خبر موجود شدن اکنون روی سایت نیست.' };
    throw new Response('پیدا نشد', { status: 404 });
  }
  const slug = String(form.get('slug') ?? '');
  const intent = String(form.get('intent') ?? '');
  if (!isProductSlug(slug) || (intent !== 'ask' && intent !== 'cancel')) return { error: 'این محصول پیدا نشد.' };
  // a guest: the product waits for the sign-in (a cancel means nothing yet)
  if (!sessionOf(request)) return redirect(signInHere, intent === 'ask' ? { headers: { 'Set-Cookie': pendingAlertCookie(slug) } } : undefined);
  // a request gone from the site: by when it was made too (its address may be another product's since)
  const asked = form.get('asked');
  const askedAt = asked === null ? '' : isAskedAt(asked) ? asked : null;
  if (askedAt === null) return { error: 'این محصول پیدا نشد.' };
  const answer = await changeAlert(request, slug, intent === 'ask', askedAt);
  if (answer.status === 401) {
    const headers = new Headers({ 'Set-Cookie': clearSessionCookie() });
    if (intent === 'ask') headers.append('Set-Cookie', pendingAlertCookie(slug));
    return redirect(signInHere, { headers });
  }
  if (!answer.data) {
    if (js) return { error: answer.error };
    return redirect(`/account/stock-alerts?not-asked=${refusalOf(answer.status, answer.code)}`);
  }
  // the script's button changes in place; a plain form goes back to the page it was on
  return js ? { slugs: answer.data.slugs, channel: answer.data.channel } : redirect(safeNext(String(form.get('next') ?? '/account/stock-alerts')));
}

export const headers = () => ({ 'Cache-Control': 'no-store' });

export function meta({ data, matches }: Route.MetaArgs) {
  return [...pageMeta({ matches, title: 'منتظر موجود شدن', description: 'محصولاتی که خواسته‌اید وقتی موجود شد خبرتان کنیم', path: '/account/stock-alerts', siteUrl: data?.siteUrl ?? '' }), { name: 'robots', content: 'noindex' }];
}

export default function StockAlertsPage({ loaderData, actionData }: Route.ComponentProps) {
  const { entries, max, way, notAsked, waitingCount } = loaderData;
  const said = (actionData as { error?: string } | undefined)?.error ?? '';

  return (
    <div className="mx-auto w-full max-w-3xl px-4 pt-6 pb-16 lg:pt-10">
      {/* site design piece 8c: the one way back of every page of the account, at the top */}
      <Crumb {...ACCOUNT_CRUMB} />
      <h1 className="mt-1 text-2xl font-extrabold lg:text-3xl">منتظر موجود شدن</h1>
      <div className="tile-rule mt-4 w-24" aria-hidden />
      <p className="mt-4 leading-7 text-muted-foreground" data-alert-way>{way}</p>
      {waitingCount ? <p className="mt-2 text-sm text-muted-foreground">{`${faNumber(waitingCount)} درخواست منتظر از ${faNumber(max)}`}</p> : null}
      {notAsked ? <p role="alert" className="mt-4 rounded-control border border-border bg-card p-4 leading-7">{notAsked}</p> : null}
      {said ? <p role="alert" className="mt-4 text-sm text-destructive">{said}</p> : null}

      {entries.length === 0 ? (
        <div className="mt-6 space-y-4 leading-7">
          <p className="text-muted-foreground">هنوز درخواستی ندارید. در صفحهٔ هر محصول ناموجود، «موجود شد خبرم کن» را بزنید تا وقتی دوباره موجود شد، یک بار خبرتان کنیم.</p>
          <Link to="/products" className="inline-flex min-h-12 items-center justify-center rounded-control bg-primary px-6 font-bold text-primary-foreground hover:bg-primary/90">دیدن محصولات</Link>
        </div>
      ) : (
        <ul className={`mt-6 ${ACCOUNT_LIST}`} data-alert-list>
          {entries.map((entry, i) => (
            <li key={`${entry.slug}-${entry.askedAt || i}`} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3" data-alert={entry.slug}>
              <div className="min-w-0 space-y-1">
                {entry.onSite
                  ? <Link to={productPath(entry.slug)} className="inline-flex min-h-11 items-center font-medium leading-6 hover:text-brand">{entry.name}</Link>
                  : <p className="font-medium leading-6">{entry.name}</p>}
                <p className="text-sm text-muted-foreground">
                  {STATUS_TITLES[entry.status] ?? ''}
                  {entry.onSite ? '' : ' · دیگر روی سایت نیست'}
                </p>
              </div>
              {entry.status === 'waiting' ? (
                <Form method="post">
                  <input type="hidden" name="slug" value={entry.slug} />
                  <input type="hidden" name="next" value="/account/stock-alerts" />
                  {entry.onSite ? null : <input type="hidden" name="asked" value={entry.askedAt} />}
                  <button type="submit" name="intent" value="cancel" aria-label={`لغو خبر موجود شدن ${entry.name}`}
                    className={ROW_ACTION}>
                    لغو
                  </button>
                </Form>
              ) : null}
            </li>
          ))}
        </ul>
      )}

    </div>
  );
}
