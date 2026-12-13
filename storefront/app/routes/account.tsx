import { Form, Link, redirect } from 'react-router';
import { ChevronLeft } from 'lucide-react';
import type { Route } from './+types/account';
import type { AccountOrderPage, BuyerAddressBook } from '@erp/storefront/storefrontOrderContracts';
import type { StorefrontAccountView } from '@erp/storefront/storefrontBuyerContracts';
import { accountCall, clearSessionCookie, crossSite, sameSite, sessionOf } from '../lib/account.server';
import { siteEnv } from '../lib/site.server';
import { publicSettings } from '../lib/api.server';
import { faDateTime, faDigits, faNumber, formatPrice } from '../lib/format';
import { pageMeta } from '../lib/meta';
import { fixedText } from '../lib/fixedText.server';
import { fixedHead, fixedTitle } from '../lib/fixedText';
import { FixedIntro } from '../components/FixedIntro';
import { Pagination } from '../components/Pagination';
import { ACCOUNT_LIST, AccountsClosed, ROW_ACTION } from '../components/AccountForm';
import { RecentlyViewed } from '../components/RecentlyViewed';
import { useRootData } from '../root';

/**
 * v11 phase 8.2b part 2: «حساب من». A signed-out visitor (or an expired session) goes to the sign-in and comes back here.
 * The page shows the account, its buyer group and the wholesale request as the buyer may see them, and the account's own
 * orders, newest first, ten to a page.
 * v12 phase 8c: and the address book the checkout keeps addresses in: the default first, with «پیش‌فرض شود» and «حذف» as
 * plain forms posted here (a book the ERP cannot read leaves the rest of the page as it is).
 * v12 phase 12c: and the way to «علاقه‌مندی‌های من», and «اخیراً دیده‌اید».
 */
const PAGE_SIZE = 10;
const APPLICATION_TITLES: Record<StorefrontAccountView['application'], string> = {
  none: '', pending: 'درخواست خرید عمدهٔ شما در دست بررسی است.', approved: '', declined: 'درخواست خرید عمدهٔ شما پذیرفته نشد؛ برای پرسش با فروشگاه تماس بگیرید.',
};

export async function loader({ request }: Route.LoaderArgs) {
  const url = new URL(request.url);
  const signIn = () => redirect(`/account/sign-in?next=${encodeURIComponent(url.pathname + url.search)}`, { headers: { 'Set-Cookie': clearSessionCookie() } });
  if (!sessionOf(request)) throw redirect(`/account/sign-in?next=${encodeURIComponent(url.pathname + url.search)}`);
  const page = Math.max(1, Math.min(100_000, Number(url.searchParams.get('page')) || 1));
  // v12 (delta review): while the site takes no orders the ERP answers no account, but keeps the account's own orders
  // open (site review 1.5: a buyer who paid still sends the receipt), so the page shows the orders under the closed notice
  if ((await publicSettings()).ordering !== true) {
    const orders = await accountCall<AccountOrderPage>(request, 'GET', `/account/orders?page=${page}&limit=${PAGE_SIZE}`);
    if (orders.status === 401) throw signIn();
    if (!orders.data) throw new Response('در دسترس نیست', { status: 503 });
    return { closed: true as const, orders: orders.data, siteUrl: siteEnv().siteUrl, text: await fixedText('fixed-account') };
  }
  const [account, orders, book, settings] = await Promise.all([
    accountCall<StorefrontAccountView>(request, 'GET', '/account'),
    accountCall<AccountOrderPage>(request, 'GET', `/account/orders?page=${page}&limit=${PAGE_SIZE}`),
    accountCall<BuyerAddressBook>(request, 'GET', '/account/addresses'),
    publicSettings(),
  ]);
  if (account.status === 401 || orders.status === 401) throw signIn();
  if (!account.data || !orders.data) throw new Response('در دسترس نیست', { status: 503 });
  return {
    closed: false as const, account: account.data, orders: orders.data, addresses: book.data?.data ?? [], siteUrl: siteEnv().siteUrl,
    smsLogin: settings.smsLogin === true, emailLogin: settings.emailLogin === true, text: await fixedText('fixed-account'),
  };
}

/** v12 phase 8c: «پیش‌فرض شود» and «حذف» of a kept address */
export async function action({ request }: Route.ActionArgs) {
  if (!sameSite(request)) return crossSite();
  const form = await request.formData();
  const id = String(form.get('addressId') ?? '');
  if (!/^[1-9]\d{0,9}$/.test(id)) return { error: 'این نشانی پیدا نشد.' };
  const intent = String(form.get('intent') ?? '');
  const done = intent === 'address-default'
    ? await accountCall<BuyerAddressBook>(request, 'POST', `/account/addresses/${id}/default`, {})
    : intent === 'address-remove' ? await accountCall<BuyerAddressBook>(request, 'DELETE', `/account/addresses/${id}`) : null;
  if (!done) return { error: '' };
  if (done.status === 401) return redirect('/account/sign-in?next=%2Faccount', { headers: { 'Set-Cookie': clearSessionCookie() } });
  return done.data ? redirect('/account') : { error: done.error };
}

export const headers = () => ({ 'Cache-Control': 'no-store' });

export function meta({ data, matches }: Route.MetaArgs) {
  return [...pageMeta({ matches, ...fixedHead(data?.text, { title: 'حساب من', description: 'حساب خرید شما در پاپیتال' }), path: '/account', siteUrl: data?.siteUrl ?? '' }), { name: 'robots', content: 'noindex' }];
}

export default function AccountPage({ loaderData, actionData }: Route.ComponentProps) {
  const root = useRootData();
  if (loaderData.closed) {
    return (
      <div className="mx-auto w-full max-w-xl px-4 pt-6 pb-16 lg:pt-10">
        <h1 className="text-2xl font-extrabold lg:text-3xl">{fixedTitle(loaderData.text, 'حساب من')}</h1>
        <div className="tile-rule mt-4 w-24" aria-hidden />
        <div className="mt-6 space-y-5"><AccountsClosed /></div>
        <OrdersSection orders={loaderData.orders} />
        <AccountFooter />
      </div>
    );
  }
  const { account, orders, addresses, smsLogin, emailLogin } = loaderData;
  // v12 phase 8e review: «ایمیل و شمارهٔ حساب» offers only a way the ERP takes now
  const contactLink = account.email && account.phone ? (emailLogin || smsLogin ? 'عوض کردن ایمیل یا شماره' : '')
    : !account.email ? (emailLogin ? 'افزودن ایمیل' : '') : smsLogin ? 'افزودن شمارهٔ همراه' : '';
  const said = (actionData as { error?: string } | undefined)?.error;
  const application = APPLICATION_TITLES[account.application];

  return (
    // site design piece 8c: the width of every list page of the account
    <div className="mx-auto w-full max-w-3xl px-4 pt-6 pb-16 lg:pt-10">
      <h1 className="text-2xl font-extrabold lg:text-3xl">{fixedTitle(loaderData.text, 'حساب من')}</h1>
      <div className="tile-rule mt-4 w-24" aria-hidden />
      <FixedIntro text={loaderData.text} className="mt-4 text-muted-foreground" />

      <section className="mt-6 space-y-2 rounded-surface border border-border bg-card p-5 leading-7">
        <p className="text-lg font-bold">{account.name}</p>
        {/* site design piece 8c: on the same side as the name, the number itself left to right */}
        {account.phone ? <p className="text-muted-foreground"><bdi dir="ltr">{faDigits(account.phone)}</bdi></p> : null}
        {/* v12 phase 8e: the account's proven email, and the page that adds or replaces an email or phone */}
        {account.email ? <p className="text-muted-foreground" data-account-email><bdi dir="ltr">{account.email}</bdi></p> : null}
        {contactLink ? <Link to="/account/contact" className="inline-flex min-h-11 items-center text-sm font-bold text-brand hover:underline">{contactLink}</Link> : null}
        {account.companyName ? <p>{account.companyName}</p> : null}
        {account.group ? (
          <div className="mt-3 border-t border-border pt-3 text-sm">
            <p className="font-bold">گروه خرید: {account.group.title}</p>
            {account.group.minOrderAmount !== '0' ? <p>کمترین مبلغ هر سفارش: {formatPrice(account.group.minOrderAmount)}</p> : null}
            {account.group.minLineQuantity > 1 ? <p>کمترین تعداد هر کالا: {faNumber(account.group.minLineQuantity)}</p> : null}
            <p>پرداخت: {account.group.paymentMethods.map(m => (m === 'on_account' ? 'به حساب' : 'کارت‌به‌کارت')).join('، ')}</p>
          </div>
        ) : null}
        {application ? <p className="mt-3 border-t border-border pt-3 text-sm">{application}</p> : null}
        {/* v12 phase 8a (site review 2.3): a retail account sends its wholesale request from here */}
        {account.kind === 'retail' && (account.application === 'none' || account.application === 'declined') ? (
          // site design piece 8c: the rule above it the card's whole width, as above the group and the application
          <div className="mt-3 border-t border-border pt-1">
            <Link to="/wholesale" data-wholesale-request className="inline-flex min-h-11 items-center text-sm font-bold text-brand hover:underline">درخواست خرید عمده</Link>
          </div>
        ) : null}
      </section>

      {/* site design piece 8c: the buyer's orders before the address book, so a phone reaches them first; site review fix
          4a: and before the other lists too, as a buyer mostly comes for an order */}
      <OrdersSection orders={orders} />

      {/* site review fix 4a review: a list of its own after the orders, so a screen reader does not hear the links as
          part of «سفارش‌های من»; none while the shop has all three off */}
      {root?.wishlist || root?.stockAlerts || root?.reviewForms ? (
      <nav className="mt-6" aria-label="فهرست‌های دیگر حساب">
        {/* v12 phase 12c: «علاقه‌مندی‌های من» (while the shop has it on) */}
        {root?.wishlist ? (
          <Link to="/account/wishlist" data-wishlist-link className="mt-4 flex min-h-12 items-center justify-between rounded-surface border border-border bg-card px-5 font-bold hover:border-brand">
            علاقه‌مندی‌های من
            <ChevronLeft className="size-5 text-muted-foreground" strokeWidth={1.75} aria-hidden />
          </Link>
        ) : null}
        {/* v12 phase 12d: «منتظر موجود شدن» (while the shop has it on) */}
        {root?.stockAlerts ? (
          <Link to="/account/stock-alerts" data-alerts-link className="mt-4 flex min-h-12 items-center justify-between rounded-surface border border-border bg-card px-5 font-bold hover:border-brand">
            منتظر موجود شدن
            <ChevronLeft className="size-5 text-muted-foreground" strokeWidth={1.75} aria-hidden />
          </Link>
        ) : null}
        {/* v12 phase 12e: «نظرهای من» (while the shop has it on) */}
        {root?.reviewForms ? (
          <Link to="/account/reviews" data-reviews-link className="mt-4 flex min-h-12 items-center justify-between rounded-surface border border-border bg-card px-5 font-bold hover:border-brand">
            نظرهای من
            <ChevronLeft className="size-5 text-muted-foreground" strokeWidth={1.75} aria-hidden />
          </Link>
        ) : null}
      </nav>
      ) : null}

      <section className="mt-10" aria-labelledby="addresses" data-address-book>
        <h2 id="addresses" className="text-lg font-extrabold">دفترچهٔ نشانی</h2>
        {said ? <p role="alert" className="mt-3 text-sm text-destructive">{said}</p> : null}
        {addresses.length === 0 ? (
          <p className="mt-3 text-muted-foreground">هنوز نشانی‌ای نگه نداشته‌اید. هنگام ثبت سفارش، «این نشانی را در دفترچهٔ نشانی نگه دار» را بزنید.</p>
        ) : (
          <ul className={`mt-3 ${ACCOUNT_LIST}`}>
            {addresses.map(a => (
              <li key={a.id} className="space-y-2 px-4 py-4 text-sm leading-7">
                <p className="font-bold">{a.recipientName}{a.isDefault ? <span className="ms-2 rounded-control bg-brand-soft px-2 text-sm text-brand">پیش‌فرض</span> : null}</p>
                <p>{`${a.province}، ${a.city}، ${a.address}`}</p>
                <p className="text-muted-foreground">{`کد پستی ${faDigits(a.postalCode)}`}{a.recipientPhone ? <bdi dir="ltr" className="ms-3">{faDigits(a.recipientPhone)}</bdi> : null}</p>
                <div className="flex gap-3">
                  {!a.isDefault ? (
                    <Form method="post"><input type="hidden" name="addressId" value={a.id} />
                      <button type="submit" name="intent" value="address-default" className="inline-flex min-h-11 items-center rounded-control border border-border bg-card px-3 text-sm font-bold text-brand hover:border-brand">پیش‌فرض شود</button>
                    </Form>
                  ) : null}
                  <Form method="post"><input type="hidden" name="addressId" value={a.id} />
                    <button type="submit" name="intent" value="address-remove" className={ROW_ACTION}>حذف</button>
                  </Form>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>


      {/* v12 phase 12c: the products this browser saw last (from this browser alone) */}
      <RecentlyViewed className="mt-10" />

      <AccountFooter />
    </div>
  );
}

/** The account's own orders, newest first, ten to a page */
function OrdersSection({ orders }: { orders: AccountOrderPage }) {
  const pages = Math.max(1, Math.ceil(orders.total / orders.limit));
  return (
    <section className="mt-10" aria-labelledby="orders">
      <h2 id="orders" className="scroll-mt-28 text-lg font-extrabold">سفارش‌های من</h2>
      {orders.total === 0 ? (
        // site design piece 8c: an empty list says the next step too
        <div className="mt-3 space-y-4 leading-7">
          <p className="text-muted-foreground">هنوز سفارشی در این حساب نیست. سفارشی که بی حساب ثبت کرده‌اید، از صفحهٔ همان سفارش به حساب افزوده می‌شود.</p>
          <Link to="/products" className="inline-flex min-h-12 items-center justify-center rounded-control bg-primary px-6 font-bold text-primary-foreground hover:bg-primary/90">دیدن محصولات</Link>
        </div>
      ) : (
        <ul className={`mt-3 ${ACCOUNT_LIST}`}>
          {orders.data.map(o => (
            <li key={o.number}>
              <Link to={`/orders/${o.number}`} className="flex min-h-16 items-center gap-3 px-4 py-3">
                <span className="flex-1 space-y-1">
                  <span className="block font-bold">سفارش {faDigits(o.number)}<span className="font-normal text-muted-foreground">، {faNumber(o.itemCount)} کالا</span></span>
                  <span className="block text-sm text-muted-foreground">{faDateTime(o.createdAt)}</span>
                </span>
                <span className="space-y-1 text-end">
                  <span className="block text-sm font-bold">{o.statusTitle}</span>
                  <span className="block text-sm">{formatPrice(o.payableAmount)}</span>
                </span>
                <ChevronLeft className="size-5 shrink-0 text-muted-foreground" strokeWidth={1.75} aria-hidden />
              </Link>
            </li>
          ))}
        </ul>
      )}
      {pages > 1 ? <Pagination page={orders.page} pages={pages} hrefOf={p => (p === 1 ? '/account' : `/account?page=${p}`)} /> : null}
    </section>
  );
}

function AccountFooter() {
  return (
    <div className="mt-10 space-y-3">
      <Link to="/orders/track" className="flex min-h-12 items-center justify-center rounded-control border border-border bg-card px-6 font-bold hover:border-brand">پیگیری سفارش با شماره و کد</Link>
      <Form method="post" action="/account/sign-out">
        <button type="submit" className="flex min-h-12 w-full items-center justify-center rounded-control px-6 font-bold text-muted-foreground hover:text-destructive">خروج از حساب</button>
      </Form>
    </div>
  );
}
