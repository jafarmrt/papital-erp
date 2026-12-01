import { data, Link } from 'react-router';
import type { Route } from './+types/campaign';
import { campaign, endedCampaign } from '../lib/api.server';
import { GROUP_PAGE_HEADERS, pageHeaders, pricingGroup } from '../lib/buyerGroup.server';
import { groupPricedList, groupPricedSections } from '../lib/groupPrices';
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
import { CodeBox, FactRow } from '../components/CampaignFacts';
import { drawnSections, PageSections } from '../components/PageSections';
import { countdownMomentOf } from '../lib/countdown';
import { campaignFactsOf } from '../lib/campaignFacts';
import { campaignPartsOf, listTitleOf, partAnchors } from '../lib/campaignParts';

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
  const priced = found && buyer ? { ...found, sale: null, countdownTo: found.pageCountdownTo, products: groupPricedList(found.products, buyer) } : found;
  // site design piece 11: the sections of the page's «بستهٔ بخش‌ها», read as a page's are, with the group's prices too
  const page = priced ? { ...priced, parts: groupPricedSections(campaignPartsOf(priced.parts), buyer), listTitle: listTitleOf(priced.listTitle), partsFirst: priced.partsFirst === true } : null;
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
  // site design piece 11: the page-builder sections of the page, above or below its own list, and its «گروه‌ها»
  const anchors = partAnchors(page.parts);
  const listGroup = page.listTitle ? [{ id: 'campaign-list', title: page.listTitle }] : [];
  const groups = page.partsFirst ? [...anchors.values(), ...listGroup] : [...listGroup, ...anchors.values()];
  // a block whose rows have lost every product draws nothing: no band, and the page keeps its padding below (review)
  const parts = drawnSections(page.parts, null).length ? <PageSections sections={page.parts} shipping={null} header={null} keepHeader anchors={anchors} /> : null;
  const list = (
    <section id="campaign-list" className="scroll-mt-28 pt-10 pb-2 lg:pt-14" aria-labelledby="campaign-products">
      <h2 id="campaign-products" className="text-xl font-extrabold lg:text-3xl">{page.listTitle || 'محصولات این صفحه'}</h2>
      <div className="tile-rule mt-2 w-20 lg:mt-3 lg:w-24" aria-hidden />
      <div className="mt-5 lg:mt-8">
        {page.products.length
          ? <ProductGrid products={page.products} eagerCount={page.hero ? 0 : 2} />
          : <p className="text-muted-foreground">محصولات این صفحه به‌زودی می‌آیند. <Link to="/products" className="font-medium text-brand hover:underline">همهٔ محصولات</Link></p>}
      </div>
    </section>
  );
  return (
    <div className={parts && !page.partsFirst ? '' : 'pb-10 lg:pb-14'}>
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
        {groups.length >= 2 ? (
          <nav aria-label="گروه‌های این صفحه" className="mt-8">
            <ul className="flex flex-wrap gap-2">
              {groups.map(group => (
                <li key={group.id}>
                  <a href={`#${group.id}`} className="inline-flex min-h-11 items-center rounded-control border border-border bg-card px-4 font-medium hover:border-brand">{group.title}</a>
                </li>
              ))}
            </ul>
          </nav>
        ) : null}
        {page.partsFirst ? null : list}
      </div>
      {parts ? <div className={page.partsFirst ? 'mt-10 lg:mt-14' : 'mt-10'}>{parts}</div> : null}
      {page.partsFirst ? <div className="mx-auto max-w-7xl px-4 lg:px-8">{list}</div> : null}
      <JsonLdScripts blocks={[breadcrumbLd([{ name: 'خانه', path: '/' }, { name: page.title, path: campaignPath(page.slug) }], siteUrl)]} siteUrl={siteUrl} />
    </div>
  );
}
