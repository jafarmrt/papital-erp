import { useEffect } from 'react';
import { Links, Meta, Outlet, Scripts, ScrollRestoration, isRouteErrorResponse, useBlocker, useMatches, useNavigation, useRouteLoaderData, type LinksFunction } from 'react-router';
import type { Route } from './+types/root';
import './app.css';
import { brand, facets, menus, notices, publicSettings, shopInfo } from './lib/api.server';
import { homeScreenIcon, logoMaskable, imageVersion } from './lib/brandImage.server';
import { brandFontFaces } from './lib/brandFonts.server';
import { siteEnv } from './lib/site.server';
import { SiteHeader } from './components/SiteHeader';
import { SiteFooter } from './components/SiteFooter';
import { BottomNav, BottomNavSpace } from './components/BottomNav';
import { FloatingWhatsApp } from './components/FloatingWhatsApp';
import { DEFAULT_SHOP } from './lib/shopInfo';
import { PWA_THEME } from './lib/brand';
import { AnalyticsScripts, MatomoPageViews } from './components/Analytics';
import { siteSeo } from './lib/seo.server';
import { cookieOf, sessionOf } from './lib/account.server';
import { cartCount, cartOf } from './lib/cart.server';
import { fixedText } from './lib/fixedText.server';
import { formStamp } from './lib/botTrap.server';
import { useSavedFollowsSession } from './lib/wishlist';
import { fixedTitle } from './lib/fixedText';
import { FixedIntro } from './components/FixedIntro';
import { CategoryLinks, ProductSearchForm } from './components/ProductSearch';
import { NoticeBar } from './components/NoticeBar';
import { NoticePopup } from './components/NoticePopup';
import { useFieldChecks } from './components/FieldChecks';
import { BAR_CLOSED_COOKIE, closedBarStamp } from './lib/notices';
export { keepPageAfterFormSend as shouldRevalidate } from './lib/forms';

export const links: LinksFunction = () => [
  { rel: 'preload', href: '/fonts/Vazirmatn-Regular.woff2', as: 'font', type: 'font/woff2', crossOrigin: 'anonymous' },
  { rel: 'preload', href: '/fonts/Vazirmatn-ExtraBold.woff2', as: 'font', type: 'font/woff2', crossOrigin: 'anonymous' },
];

export async function loader({ request }: Route.LoaderArgs) {
  const [f, settings, images, seo, menu, shop, notFoundText, notice, fontFaces] = await Promise.all([
    facets(), publicSettings(), brand(), siteSeo(), menus(), shopInfo(), fixedText('fixed-not-found'), notices(), brandFontFaces(),
  ]);
  // v12 phase 10g, part 2: a bar this browser closed is not drawn; a new or changed bar has another stamp
  const closedBar = closedBarStamp(cookieOf(request, BAR_CLOSED_COOKIE));
  const env = siteEnv();
  return {
    categories: f.categories,
    collections: f.collections,
    shippingTitles: settings.shippingMethods.map(m => m.title),
    freeShippingThreshold: settings.freeShippingThreshold,
    whatsapp: settings.whatsapp ?? '',
    /** v11 phase 8.2: the site takes orders, so the cart and «افزودن به سبد» show */
    ordering: settings.ordering === true,
    cartCount: settings.ordering === true ? cartCount(cartOf(request)) : 0,
    /** v12 phase 12c: the hearts and «علاقه‌مندی‌های من» (an account's, so only while the site takes orders) */
    wishlist: settings.wishlist === true && settings.ordering === true,
    /** v12 phase 12c: «اخیراً دیده‌اید», this browser's own (under the same switch) */
    recent: settings.wishlist === true,
    /** v12 phase 12d: «موجود شد خبرم کن» and «منتظر موجود شدن» (an account's, so only while the site takes orders) */
    stockAlerts: settings.stockAlerts === true && settings.ordering === true,
    /** v12 phase 12e: the stars and the accepted reviews; writing one is an account's, so only while the site takes orders */
    reviews: settings.reviews === true,
    reviewForms: settings.reviews === true && settings.ordering === true,
    /** a session cookie is there (it may have expired: /account then asks to sign in again) */
    signedIn: sessionOf(request) !== '',
    siteUrl: env.siteUrl,
    previewNotice: env.previewNotice,
    indexable: env.indexable,
    pwa: env.pwa,
    /** '' = none; otherwise the address of the image, versioned by its content */
    logoUrl: images.logo ? `/brand/logo?v=${imageVersion(images.logo)}` : '',
    /** brand book 3.3: the footer masks the logo milk-white only when it can be transparent (`logoMaskable`) */
    logoMaskable: logoMaskable(images.logo),
    faviconUrl: images.favicon ? `/brand/favicon?v=${imageVersion(images.favicon)}` : '',
    /** the home-screen icon of iOS: the ERP's when it is a square PNG of 180px or more, else the brand book's */
    homeScreenIcon: homeScreenIcon(images.favicon),
    seo,
    /** v12 phase 10f: the robot trap's stamp for a form of «فرم‌های سایت» drawn on any page (`botTrap.server.ts`) */
    formStamp: formStamp(),
    /** v12 phase 9c: the menus of «فهرست‌های سایت»; a null place keeps the fixed menu */
    menus: menu,
    /** v12 phase 10a: «اطلاعات فروشگاه»: the brand's name, contact details, the footer's texts, the e-namad seal */
    shop,
    /** v12 phase 10c: the words the shop wrote for «پیدا نشد» (null = the words of this file); the page is drawn here, in `ErrorBoundary` */
    notFoundText,
    /** v12 phase 10g, part 2: the bar and the pop-up of «اعلان‌های سایت» (each null when there is none) */
    noticeBar: notice.bar && notice.bar.stamp !== closedBar ? notice.bar : null,
    noticePopup: notice.popup,
    /** brand redesign: the `@font-face` rules of the Doran files on the server ('' = none, the titles stay in Vazirmatn) */
    fontFaces,
  };
}

export type RootData = Awaited<ReturnType<typeof loader>>;
export const useRootData = () => useRouteLoaderData<RootData>('root');

/**
 * v12 phase 10c: a draft's preview (`/preview/<key>`) has the link's key in its address, and a statistics script reads
 * the address itself (`Referrer-Policy` does not stop it): no statistics service is loaded or told of that page. The
 * page is known by its route, not by how its address is spelled (`/PREVIEW/…` is the same route). The route makes
 * coming to it and leaving it a fresh load of the document, so a script loaded on another page is never running here.
 */
const useInPreview = () => useMatches().some(match => match.id === 'routes/pagePreview');

/**
 * Leaving a preview for another page of the site is a fresh load of that page, never a move inside the preview's
 * document (see `clientLoader` of `routes/pagePreview.tsx`). It is part of the layout, so it is there as well when the
 * preview's read failed and the page is this file's «پیدا نشد» or «در دسترس نیست».
 */
function PreviewLeaves() {
  const blocker = useBlocker(({ currentLocation, nextLocation }) => nextLocation.pathname !== currentLocation.pathname);
  useEffect(() => {
    if (blocker.state === 'blocked') window.location.assign(`${blocker.location.pathname}${blocker.location.search}${blocker.location.hash}`);
  }, [blocker]);
  return null;
}

export function Layout({ children }: { children: React.ReactNode }) {
  const data = useRootData();
  const inPreview = useInPreview();
  // v12 phase 12c: the hearts' kept products are forgotten when the buyer signs in or out
  useSavedFollowsSession(data ? data.signedIn === true : null);
  const shop = data?.shop ?? DEFAULT_SHOP;
  return (
    <html lang="fa" dir="rtl">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
        <meta name="theme-color" content={PWA_THEME.theme} />
        {data && !data.indexable ? <meta name="robots" content="noindex, nofollow" /> : null}
        {data?.seo.verification.google ? <meta name="google-site-verification" content={data.seo.verification.google} /> : null}
        {data?.seo.verification.bing ? <meta name="msvalidate.01" content={data.seo.verification.bing} /> : null}
        <Meta />
        <Links />
        {data?.fontFaces ? <style dangerouslySetInnerHTML={{ __html: data.fontFaces }} /> : null}
        {data?.faviconUrl ? <link rel="icon" href={data.faviconUrl} /> : (
          <>
            {/* brand redesign piece D: the brand book's icons (v02 web files), until the shop sets its own in the ERP */}
            <link rel="icon" href="/favicon.ico" sizes="32x32" />
            <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
          </>
        )}
        <link rel="apple-touch-icon" href={data?.homeScreenIcon ?? '/apple-touch-icon.png'} />
        {data?.seo.analytics && !inPreview ? <AnalyticsScripts config={data.seo.analytics} /> : null}
        {data?.pwa ? (
          <>
            <link rel="manifest" href="/manifest.webmanifest" />
            <meta name="mobile-web-app-capable" content="yes" />
            <meta name="apple-mobile-web-app-title" content={shop.brand.name} />
          </>
        ) : null}
      </head>
      <body>
        {inPreview ? <PreviewLeaves /> : null}
        {data?.seo.analytics?.provider === 'matomo' && !inPreview ? <MatomoPageViews /> : null}
        <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:start-4 focus:top-4 focus:z-50 focus:rounded-control focus:bg-card focus:px-4 focus:py-2">پرش به محتوا</a>
        {data?.previewNotice ? (
          <p className="bg-primary px-4 py-2 text-center text-sm text-primary-foreground">{data.previewNotice}</p>
        ) : null}
        {data?.noticeBar ? <NoticeBar key={data.noticeBar.stamp} bar={data.noticeBar} /> : null}
        <SiteHeader brand={shop.brand} categories={data?.categories ?? []} logoUrl={data?.logoUrl ?? ''} ordering={data?.ordering ?? false} cartCount={data?.cartCount ?? 0} signedIn={data?.signedIn ?? false}
          headerMenu={data?.menus.header ?? null} drawerMenu={data?.menus.drawer ?? null} />
        <main id="main" className="flex-1">{children}</main>
        <SiteFooter data={data} />
        <BottomNavSpace />
        <FloatingWhatsApp number={shop.whatsappFloat} />
        <BottomNav ordering={data?.ordering ?? false} cartCount={data?.cartCount ?? 0} signedIn={data?.signedIn ?? false} menu={data?.menus.bottom ?? null} />
        {data?.noticePopup && !inPreview ? <NoticePopup key={data.noticePopup.stamp} popup={data.noticePopup} /> : null}
        <ScrollRestoration />
        <Scripts />
      </body>
    </html>
  );
}

/** A thin bar along the top while the next page loads, so a slow phone connection never looks frozen */
function NavigationProgress() {
  const busy = useNavigation().state !== 'idle';
  return (
    <div aria-hidden className={`pointer-events-none fixed inset-x-0 top-0 z-50 h-0.5 origin-right bg-primary transition-[opacity,scale] duration-500 ${busy ? 'scale-x-75 opacity-100' : 'scale-x-0 opacity-0'}`} />
  );
}

/**
 * The installable site's worker: registered while `STOREFRONT_PWA=1`; once the switch is off, the next visit removes
 * it from the phone, so nothing stays behind
 */
function useServiceWorker(enabled: boolean) {
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    if (enabled) navigator.serviceWorker.register('/sw.js').catch(() => undefined);
    else navigator.serviceWorker.getRegistrations().then(all => all.forEach(r => void r.unregister())).catch(() => undefined);
  }, [enabled]);
}

export default function App() {
  const data = useRootData();
  useServiceWorker(data?.pwa ?? false);
  useFieldChecks();
  return (
    <>
      <NavigationProgress />
      <Outlet />
    </>
  );
}

// v12 phase 7: a page this boundary renders gets the headers of the root only, so the search limit's `Retry-After`
// (thrown with the 429 by /products) is passed on here; nothing else of a thrown response reaches the page
export function headers({ errorHeaders }: Route.HeadersArgs) {
  const headers = new Headers();
  const retryAfter = errorHeaders?.get('Retry-After');
  if (retryAfter) headers.set('Retry-After', retryAfter);
  return headers;
}

/**
 * The title of a page that failed (the pages that work write their own): «پیدا نشد» with the words the shop wrote for
 * it, and never a page for a search engine.
 */
export function meta({ error, data }: Route.MetaArgs) {
  if (!error) return [];
  const status = isRouteErrorResponse(error) ? error.status : 0;
  const text = status === 404 ? data?.notFoundText : null;
  const brandName = data?.shop?.brand.fullName || DEFAULT_SHOP.brand.fullName;
  // each of the three pages `ErrorBoundary` draws has the title of its own heading
  const title = status === 404 ? (text?.seoTitle || fixedTitle(text, 'این صفحه پیدا نشد'))
    : status === 429 ? 'جست‌وجو و فیلتر زیادی در یک دقیقه' : 'فروشگاه لحظه‌ای در دسترس نیست';
  return [
    { title: `${title} | ${brandName}` }, { name: 'robots', content: 'noindex' },
    ...(text?.seoDescription ? [{ name: 'description', content: text.seoDescription }] : []),
  ];
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  const notFound = isRouteErrorResponse(error) && error.status === 404;
  const root = useRootData();
  const text = root?.notFoundText;
  // v12 phase 7: one visitor's searches past the limit (the shop itself is fine); v12 phase 12a: or filtered lists
  if (isRouteErrorResponse(error) && error.status === 429) {
    return (
      <section className="mx-auto max-w-xl px-4 py-24 text-center">
        <h1 className="text-2xl font-extrabold">جست‌وجو و فیلتر زیادی در یک دقیقه</h1>
        <p className="mt-3 text-muted-foreground">یک دقیقهٔ دیگر دوباره امتحان کنید. دیدن محصولات و کالکشن‌ها بی فیلتر همین حالا هم کار می‌کند.</p>
        <a href="/products" className="mt-8 inline-flex min-h-11 items-center rounded-control bg-primary px-6 font-medium text-primary-foreground">همهٔ محصولات</a>
      </section>
    );
  }
  return (
    <section className="mx-auto max-w-xl px-4 py-24 text-center">
      <h1 className="text-2xl font-extrabold">{notFound ? fixedTitle(text, 'این صفحه پیدا نشد') : 'فروشگاه لحظه‌ای در دسترس نیست'}</h1>
      <div className="mt-3 text-muted-foreground">
        {notFound
          ? <FixedIntro text={text}><p>شاید نشانی عوض شده یا این محصول دیگر روی سایت نیست.</p></FixedIntro>
          : <p>چند دقیقهٔ دیگر دوباره سر بزنید.</p>}
      </div>
      <a href="/" className="mt-8 inline-flex min-h-11 items-center rounded-control bg-primary px-6 font-medium text-primary-foreground">بازگشت به صفحهٔ اصلی</a>
      {/* site design piece 4: a way on from «پیدا نشد», a search and the categories; only while the shop itself answered */}
      {notFound && root ? (
        <div className="mt-12 text-start" data-not-found-ways>
          <h2 className="text-lg font-bold">در محصولات جست‌وجو کنید</h2>
          <ProductSearchForm className="mt-3" />
          <h2 className="mt-10 text-lg font-bold">یا از دسته‌ها ببینید</h2>
          <CategoryLinks categories={root.categories} all className="mt-3" />
        </div>
      ) : null}
    </section>
  );
}
