import { useEffect, useState } from 'react';
import { data, Link } from 'react-router';
import { Check, Copy, TicketPercent } from 'lucide-react';
import type { Route } from './+types/campaign';
import { campaign, endedCampaign } from '../lib/api.server';
import { GROUP_PAGE_HEADERS, pageHeaders, pricingGroup } from '../lib/buyerGroup.server';
import { groupPricedList } from '../lib/groupPrices';
import { siteEnv } from '../lib/site.server';
import { campaignPath, mediaPath } from '../lib/brand';
import { faDay } from '../lib/format';
import { campaignSaleOf, saleEndOf } from '../lib/compareAt';
import { SaleLine } from '../components/CampaignSale';
import { pageMeta } from '../lib/meta';
import { breadcrumbLd } from '../lib/jsonLd';
import type { StorefrontEndedCampaign } from '@erp/storefront/storefrontCampaignContracts';
import { campaignParagraphs } from '@erp/storefront/storefrontCampaignRules';
import { ProductGrid } from '../components/ProductCard';
import { CampaignHeroImage } from '../components/CampaignHero';
import { JsonLdScripts } from '../components/JsonLdScripts';
import { ShareButton } from '../components/ShareButton';
import { Countdown } from '../components/Countdown';
import { PAGE_ICON_SHAPES } from '../components/pageIcons';
import { countdownMomentOf } from '../lib/countdown';
import { campaignFactsOf } from '../lib/campaignFacts';
import type { CampaignFact } from '@erp/storefront/storefrontCampaignRules';

/**
 * v11 phase 8.5b: one «صفحهٔ ویژه» (Yalda first), written in «فروشگاه سایت» of the ERP. It is a page only while it is on
 * and inside its days; before and after, its address is a 404 like any other. The text is plain: a blank line starts a
 * paragraph, and nothing in it is read as HTML.
 */
// v12 phase 12c: a heart changed in place reads nothing of the page again
export { keepPageAfterFormSend as shouldRevalidate } from '../lib/forms';

export async function loader({ params, request }: Route.LoaderArgs) {
  const [found, buyer] = await Promise.all([campaign(params.slug), pricingGroup(request)]);
  const siteUrl = siteEnv().siteUrl;
  // v12 phase 11d: a group's buyer sees the group's prices (and is never sent the page's retail sale line: below); site
  // design piece 10: so the countdown counts, for that buyer, to the end of the page's own days, not the sale's
  const page = found && buyer ? { ...found, sale: null, countdownTo: found.pageCountdownTo, products: groupPricedList(found.products, buyer) } : found;
  if (page) return buyer ? data({ page, ended: null, siteUrl }, { headers: GROUP_PAGE_HEADERS }) : { page, ended: null, siteUrl };
  // v12 phase 10 (launch pack, «سئو پیش از سوئیچ»): a page whose days are over says so, with its products, as «410 Gone»
  // so search engines drop the address, and the buyer who comes from an old link or post still finds the shop
  const ended = await endedCampaign(params.slug);
  if (!ended) throw new Response('پیدا نشد', { status: 404 });
  return data({ page: null, ended: buyer ? { ...ended, products: groupPricedList(ended.products, buyer) } : ended, siteUrl },
    { status: 410, headers: buyer ? GROUP_PAGE_HEADERS : {} });
}

/** v12 phase 11d: a page drawn with a group's prices is the buyer's own (`buyerGroup.server.ts`) */
export const headers = ({ loaderHeaders }: Route.HeadersArgs) => pageHeaders(loaderHeaders);

export function meta({ data: loaded, matches }: Route.MetaArgs) {
  if (!loaded) return [];
  const { page, ended, siteUrl } = loaded;
  if (!page) {
    // no canonical: the address is gone, and is asked to stay out of search engines
    const title = ended ? `${ended.title}: این جشنواره تمام شد` : 'این جشنواره تمام شد';
    return [
      ...pageMeta({ matches, title, description: 'این جشنواره تمام شد. محصولات آن را در فروشگاه ببینید.', path: '', siteUrl: '' }),
      { name: 'robots', content: 'noindex' },
    ];
  }
  return pageMeta({
    matches,
    title: page.title,
    description: page.summary || `${page.title}: زیورآلات دست‌ساز پاپیتال با نقش کاشی‌های ایران.`,
    path: campaignPath(page.slug),
    image: page.hero ? mediaPath(page.hero.sha256) : undefined,
    siteUrl,
  });
}

/**
 * «کپی کد», drawn only once the page runs in the browser (site design piece 10, plan §3.9): without JavaScript it could do
 * nothing, and the code stands written beside it to be copied by hand
 */
function CopyCode({ code }: { code: string }) {
  const [running, setRunning] = useState(false);
  const [copied, setCopied] = useState(false);
  useEffect(() => setRunning(true), []);
  if (!running) return null;
  const copy = () => {
    navigator.clipboard?.writeText(code).then(() => setCopied(true), () => setCopied(false));
  };
  return (
    <button type="button" onClick={copy} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-control border border-brand/30 bg-card px-4 font-medium hover:border-brand">
      {copied ? <Check className="size-4" aria-hidden /> : <Copy className="size-4" aria-hidden />}
      {copied ? 'کپی شد' : 'کپی کد'}
    </button>
  );
}

const SALE_HINT = 'کد روی کالاهای حراجی کار نمی‌کند.';

function CodeBox({ code, saleHint }: { code: string; saleHint: boolean }) {
  return (
    <aside aria-label="کد تخفیف" className="mt-8 flex flex-col gap-3 rounded-surface border-2 border-dashed border-brand/40 bg-brand-soft p-4 sm:flex-row sm:items-center sm:justify-between lg:p-5">
      <p className="flex items-center gap-3">
        <TicketPercent className="size-6 shrink-0 text-brand" strokeWidth={1.5} aria-hidden />
        <span className="leading-7">
          هنگام ثبت سفارش این کد را بنویسید:
          <bdi dir="ltr" className="mt-1 block font-mono text-lg font-bold tracking-wider text-brand sm:ms-2 sm:mt-0 sm:inline">{code}</bdi>
          {saleHint ? <span className="mt-1 block text-sm text-muted-foreground">{SALE_HINT}</span> : null}
        </span>
      </p>
      <CopyCode code={code} />
    </aside>
  );
}

const FACT_COLUMNS: Readonly<Record<number, string>> = { 1: '', 2: 'sm:grid-cols-2', 3: 'sm:grid-cols-2 lg:grid-cols-3', 4: 'sm:grid-cols-2 lg:grid-cols-4' };
const card = 'rounded-surface border border-border bg-card p-4';

/**
 * Site design piece 10: the page's «کارت خبر» in one row under its top; the page's discount code, when it has one, is the
 * last card of the row (the same words and «کپی کد» as the code's own box)
 */
function FactRow({ facts, code, saleHint }: { facts: readonly CampaignFact[]; code: string; saleHint: boolean }) {
  return (
    <ul aria-label="خبرهای این صفحه" className={`mt-6 grid gap-3 lg:mt-8 ${FACT_COLUMNS[facts.length + (code ? 1 : 0)] ?? ''}`}>
      {facts.map((fact, i) => {
        const Icon = PAGE_ICON_SHAPES[fact.icon];
        return (
          <li key={i} className={`${card} flex gap-3`}>
            <Icon className="mt-0.5 size-6 shrink-0 text-brand" strokeWidth={1.5} aria-hidden />
            <div>
              <p className="font-bold leading-7">{fact.title}</p>
              {fact.text ? <p className="mt-1 text-sm leading-6 text-muted-foreground">{fact.text}</p> : null}
            </div>
          </li>
        );
      })}
      {code ? (
        <li aria-label="کد تخفیف" className="flex flex-col gap-3 rounded-surface border-2 border-dashed border-brand/40 bg-brand-soft p-4">
          <p className="flex gap-3">
            <TicketPercent className="mt-0.5 size-6 shrink-0 text-brand" strokeWidth={1.5} aria-hidden />
            <span className="leading-7">
              هنگام ثبت سفارش این کد را بنویسید:
              <bdi dir="ltr" className="mt-1 block font-mono text-lg font-bold tracking-wider text-brand">{code}</bdi>
              {saleHint ? <span className="mt-1 block text-sm text-muted-foreground">{SALE_HINT}</span> : null}
            </span>
          </p>
          <CopyCode code={code} />
        </li>
      ) : null}
    </ul>
  );
}

function EndedCampaign({ ended }: { ended: StorefrontEndedCampaign }) {
  return (
    <div className="mx-auto max-w-7xl px-4 pt-6 lg:px-8 lg:pt-10">
      <nav aria-label="مسیر" className="text-sm text-muted-foreground">
        <Link to="/" className="hover:text-foreground">خانه</Link>
      </nav>
      <header className="mt-3 max-w-3xl">
        <h1 className="text-3xl font-extrabold leading-tight text-balance lg:text-5xl">این جشنواره تمام شد</h1>
        <div className="tile-rule mt-4 w-24" aria-hidden />
        <p className="mt-4 text-lg leading-9 text-muted-foreground">
          {`«${ended.title}» به پایان رسیده است. محصولات آن را هنوز می‌توانید از فروشگاه بخرید.`}
        </p>
        <p className="mt-4">
          <Link to="/products" className="inline-flex min-h-11 items-center rounded-control bg-primary px-5 font-medium text-primary-foreground hover:bg-primary/90">همهٔ محصولات</Link>
        </p>
      </header>
      {ended.products.length ? (
        <section className="pt-10 lg:pt-14" aria-labelledby="ended-products">
          <h2 id="ended-products" className="text-xl font-extrabold lg:text-3xl">محصولات این جشنواره</h2>
          <div className="tile-rule mt-2 w-20 lg:mt-3 lg:w-24" aria-hidden />
          <div className="mt-5 lg:mt-8"><ProductGrid products={ended.products} eagerCount={2} /></div>
        </section>
      ) : null}
    </div>
  );
}

export default function CampaignPage({ loaderData }: Route.ComponentProps) {
  const { page, ended, siteUrl } = loaderData;
  if (!page) return ended ? <EndedCampaign ended={ended} /> : null;
  const paragraphs = campaignParagraphs(page.body);
  const until = faDay(page.endsOn);
  // v12 phase 11c: the sale the page goes with, while it is on
  const sale = campaignSaleOf(page.sale);
  const saleHint = sale !== null || page.products.some(p => saleEndOf(p) !== null);
  // site design piece 10: the countdown the shop turned on, and the page's «کارت خبر» (an older ERP sends neither)
  const countdownTo = countdownMomentOf(page.countdownTo);
  const facts = campaignFactsOf(page.facts);
  const untilLine = until ? <p className="mt-2 text-sm font-medium text-brand">{`تا پایان ${until}`}</p> : null;
  return (
    <div className="mx-auto max-w-7xl px-4 pt-6 lg:px-8 lg:pt-10">
      <nav aria-label="مسیر" className="text-sm text-muted-foreground">
        <Link to="/" className="hover:text-foreground">خانه</Link>
      </nav>
      {page.hero ? (
        <figure className="-mx-4 mt-4 overflow-hidden sm:mx-0 sm:rounded-surface sm:border sm:border-border">
          <CampaignHeroImage image={page.hero} eager sizes="(min-width: 1280px) 1216px, 100vw" />
        </figure>
      ) : null}
      <header className={`max-w-3xl ${page.hero ? 'mt-6 lg:mt-10' : 'mt-3'}`}>
        <h1 className="text-3xl font-extrabold leading-tight text-balance lg:text-5xl">{page.title}</h1>
        <div className="tile-rule mt-4 w-24" aria-hidden />
        {page.summary ? <p className="mt-4 text-lg leading-9 text-muted-foreground">{page.summary}</p> : null}
        {sale ? <SaleLine sale={sale} className="mt-4" /> : null}
        {countdownTo ? <Countdown to={countdownTo} then={countdownMomentOf(page.pageCountdownTo)} className="mt-3">{untilLine}</Countdown> : untilLine}
        {/* v12 phase 12b */}
        <ShareButton title={page.title} path={campaignPath(page.slug)} siteUrl={siteUrl} kind="campaign" id={page.slug} side="start" className="mt-4 w-fit" />
      </header>
      {facts.length ? <FactRow facts={facts} code={page.discountCode} saleHint={saleHint} /> : null}
      {paragraphs.length ? (
        <div className="mt-6 max-w-3xl space-y-4 leading-9 lg:text-lg lg:leading-10">
          {paragraphs.map((lines, i) => (
            <p key={i}>{lines.map((line, j) => <span key={j}>{j > 0 ? <br /> : null}{line}</span>)}</p>
          ))}
        </div>
      ) : null}
      {page.discountCode && !facts.length ? <div className="max-w-3xl"><CodeBox code={page.discountCode} saleHint={saleHint} /></div> : null}
      <section className="pt-10 lg:pt-14" aria-labelledby="campaign-products">
        <h2 id="campaign-products" className="text-xl font-extrabold lg:text-3xl">محصولات این صفحه</h2>
        <div className="tile-rule mt-2 w-20 lg:mt-3 lg:w-24" aria-hidden />
        <div className="mt-5 lg:mt-8">
          {page.products.length
            ? <ProductGrid products={page.products} eagerCount={page.hero ? 0 : 2} />
            : <p className="text-muted-foreground">محصولات این صفحه به‌زودی می‌آیند. <Link to="/products" className="font-medium text-brand hover:underline">همهٔ محصولات</Link></p>}
        </div>
      </section>
      <JsonLdScripts blocks={[breadcrumbLd([{ name: 'خانه', path: '/' }, { name: page.title, path: campaignPath(page.slug) }], siteUrl)]} siteUrl={siteUrl} />
    </div>
  );
}
