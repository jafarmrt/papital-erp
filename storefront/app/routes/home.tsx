import { data, Link } from 'react-router';
import { ArrowLeft } from 'lucide-react';
import type { Route } from './+types/home';
import { campaigns, home, seo } from '../lib/api.server';
import { siteEnv } from '../lib/site.server';
import { campaignPath, mediaPath } from '../lib/brand';
import { DEFAULT_SHOP } from '../lib/shopInfo';
import { faDay } from '../lib/format';
import { campaignSaleOf } from '../lib/compareAt';
import { isTopPart, todayHome } from '../lib/home';
import { homeCatalog } from '../lib/homeData.server';
import { brandOf, pageMeta } from '../lib/meta';
import { CampaignHeroImage } from '../components/CampaignHero';
import { SaleLine } from '../components/CampaignSale';
import { Countdown } from '../components/Countdown';
import { countdownMomentOf } from '../lib/countdown';
import { HomeSections } from '../components/home/HomeSections';
import { useRootData } from '../root';
import { homeLd } from '../lib/jsonLd';
import { JsonLdScripts } from '../components/JsonLdScripts';
import { legacyRedirect } from '../lib/legacyRedirect.server';
import { GROUP_PAGE_HEADERS, pageHeaders, pricingGroup } from '../lib/buyerGroup.server';
import { groupPriced, groupPricedList, groupPricedSections } from '../lib/groupPrices';
import { httpsSiteUrl } from '@erp/storefront/storefrontSeoRules';
export { keepPageAfterFormSend as shouldRevalidate } from '../lib/forms';

export async function loader({ request }: Route.LoaderArgs) {
  // phase 8.5: WordPress finds a product, a page or a search by the home page's query (/?p=…, /?s=…)
  if (new URL(request.url).search) {
    const moved = await legacyRedirect(request);
    if (moved) throw moved;
  }
  const [seoSettings, pages, published, buyer] = await Promise.all([seo(), campaigns(), home(), pricingGroup(request)]);
  // v12 phase 10e: the home page the shop wrote and published in the ERP, else the site's own (the same seven parts)
  const all = published?.sections ?? todayHome();
  // phase 8.5b: a «صفحهٔ ویژه» that asks for the home page takes the top of it while it is on the site (the newest first):
  // it stands where the page's top part (the slider, or the opening words) was, which is then not sent to the browser at all
  const top = pages.find(p => p.homeBanner) ?? null;
  // v12 phase 11d: a page's sale is a retail sale as the site knows it, so a group's buyer is not told it
  // (site design piece 10: so its countdown counts to the end of the page's own days)
  const banner = top && buyer ? { ...top, sale: null, countdownTo: top.pageCountdownTo } : top;
  const sections = banner && all.length > 0 && isTopPart(all[0]) ? all.slice(1) : all;
  const catalog = await homeCatalog(sections, all);
  const answer = {
    // v12 phase 11d: the cards of the page's own rows (a products row, a collection's opening) too
    sections: groupPricedSections(sections, buyer), ...catalog,
    // v12 phase 11d: a group's buyer sees the group's prices
    ...(buyer ? { lead: catalog.lead ? groupPriced(catalog.lead, buyer) : null, featured: groupPricedList(catalog.featured, buyer), newest: groupPricedList(catalog.newest, buyer) } : {}),
    seoTitle: published?.seoTitle ?? '', seoDescription: published?.seoDescription ?? '', shareImage: published?.shareImage ?? null,
    banner,
    siteUrl: siteEnv().siteUrl,
    alternateSiteUrl: seoSettings.alternateSiteUrl,
  };
  return buyer ? data(answer, { headers: GROUP_PAGE_HEADERS }) : answer;
}

/** v12 phase 11d: a page drawn with a group's prices is the buyer's own (`buyerGroup.server.ts`) */
export const headers = ({ loaderHeaders }: Route.HeadersArgs) => pageHeaders(loaderHeaders);

export function meta({ data, matches }: Route.MetaArgs) {
  return pageMeta({
    matches,
    // the shop's own search title and description of its home page, when it wrote them
    title: data?.seoTitle ?? '',
    description: data?.seoDescription || 'گردنبند، گوشواره و ست هدیهٔ دست‌ساز با نقش‌های کاشی ایرانی. قیمت روشن، ارسال به سراسر ایران، هدیهٔ سازمانی و خرید عمده.',
    path: '/',
    image: data?.shareImage ? mediaPath(data.shareImage.sha256) : undefined,
    siteUrl: data?.siteUrl ?? '',
  }).concat(languageAlternates(data?.siteUrl ?? '', data?.alternateSiteUrl ?? ''));
}

/** phase 8.5: the brand's site in another language, so each search engine shows its own reader the right one */
function languageAlternates(siteUrl: string, alternate: string): Array<Record<string, string>> {
  const other = httpsSiteUrl(alternate);
  if (!siteUrl || !other) return [];
  return [
    { tagName: 'link', rel: 'alternate', hrefLang: 'fa', href: `${siteUrl}/` },
    { tagName: 'link', rel: 'alternate', hrefLang: 'en', href: `${other}/` },
  ];
}

/** phase 8.5b: the top of the home page while a «صفحهٔ ویژه» asks for it; the shop's own words come back when it ends */
function CampaignBanner({ banner }: { banner: NonNullable<Route.ComponentProps['loaderData']['banner']> }) {
  const until = faDay(banner.endsOn);
  const sale = campaignSaleOf(banner.sale);
  // site design piece 10: the countdown the shop turned on takes the place of the line «تا پایان …» once the page runs
  const countdownTo = countdownMomentOf(banner.countdownTo);
  const untilLine = until ? <p className="text-sm font-medium text-accent-light lg:text-base">{`تا پایان ${until}`}</p> : null;
  return (
    <section data-tone="deep" className="bg-primary text-primary-foreground" aria-labelledby="campaign-banner">
      <div className="mx-auto grid max-w-7xl items-center gap-6 px-4 py-7 lg:grid-cols-2 lg:gap-16 lg:px-8 lg:py-16">
        {banner.hero ? (
          <Link to={campaignPath(banner.slug)} className="-mx-4 block overflow-hidden sm:mx-0 sm:rounded-surface sm:border sm:border-border lg:order-last" tabIndex={-1} aria-hidden>
            <CampaignHeroImage image={banner.hero} eager sizes="(min-width: 1024px) 600px, 100vw" className="max-h-[40vh]" />
          </Link>
        ) : null}
        <div>
          {countdownTo ? <Countdown to={countdownTo} then={countdownMomentOf(banner.pageCountdownTo)} className="mb-1">{untilLine}</Countdown> : untilLine}
          <h1 id="campaign-banner" className="mt-2 text-3xl font-extrabold leading-tight text-balance sm:text-5xl lg:mt-3 lg:text-6xl">{banner.title}</h1>
          {sale ? <SaleLine sale={sale} className="mt-3" /> : null}
          {banner.summary ? <p className="mt-3 max-w-lg leading-8 text-muted-foreground lg:mt-5 lg:text-lg lg:leading-9">{banner.summary}</p> : null}
          <div className="mt-5 flex flex-wrap gap-3 lg:mt-8">
            <Link to={campaignPath(banner.slug)} className="inline-flex min-h-12 flex-1 items-center justify-center gap-2 rounded-control bg-primary-foreground px-6 text-lg font-bold text-primary hover:bg-primary-foreground/90 sm:flex-none">
              دیدن صفحه<ArrowLeft className="size-5" aria-hidden />
            </Link>
            <Link to="/products" className="inline-flex min-h-12 items-center justify-center gap-2 rounded-control border border-primary-foreground/40 px-5 font-medium hover:border-primary-foreground">
              همهٔ محصولات
            </Link>
          </div>
        </div>
      </div>
    </section>
  );
}

export default function Home({ loaderData, matches }: Route.ComponentProps) {
  const { sections, banner, lead, featured, newest, categories, collections, siteUrl } = loaderData;
  const root = useRootData();
  return (
    <>
      <HomeSections
        sections={sections} shopName={brandOf(matches).fullName} top={banner ? <CampaignBanner banner={banner} /> : null}
        data={{ lead, featured, newest, categories, collections, freeShippingThreshold: root?.freeShippingThreshold ?? '', whatsapp: root?.whatsapp ?? '' }}
      />
      <JsonLdScripts blocks={homeLd(siteUrl, root?.logoUrl ?? '', root?.shop ?? DEFAULT_SHOP)} siteUrl={siteUrl} />
    </>
  );
}
