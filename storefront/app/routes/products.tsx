import { data, Form, Link, useSubmit } from 'react-router';
import type { Route } from './+types/products';
import { catalog, collectionText, tooLongForCatalog } from '../lib/api.server';
import { collectionDescription } from '../lib/collections';
import { CATALOG_PAGE_SIZE, CATALOG_SORTS, canonicalListPath, listNoindex, parsePage, parseSort } from '../lib/catalog';
import { siteEnv } from '../lib/site.server';
import { clientAddress } from '../lib/account.server';
import { GROUP_PAGE_HEADERS, pageHeaders, pricingGroup } from '../lib/buyerGroup.server';
import { groupPricedList } from '../lib/groupPrices';
import { allowSearch, searchRetryAfter } from '../lib/visitorLimit.server';
import { SORT_TITLES, categoryPath, collectionPath, mediaPath } from '../lib/brand';
import { faNumber } from '../lib/format';
import { fixedText } from '../lib/fixedText.server';
import { fixedHead, fixedTitle } from '../lib/fixedText';
import { FixedIntro } from '../components/FixedIntro';
import { pageMeta } from '../lib/meta';
import { CollectionIntro } from '../components/CollectionIntro';
import { ProductGrid } from '../components/ProductCard';
import { Pagination } from '../components/Pagination';
import { useRootData } from '../root';
import { breadcrumbLd } from '../lib/jsonLd';
import { JsonLdScripts } from '../components/JsonLdScripts';

/** «همهٔ محصولات» (/products) and one collection (/collections/:name) share this page; filters live in the address */
export async function loader({ request, params }: Route.LoaderArgs) {
  const url = new URL(request.url);
  const collection = params.name ?? '';
  const category = (url.searchParams.get('category') ?? '').trim();
  const q = (url.searchParams.get('q') ?? '').trim().slice(0, 100);
  const sort = parseSort(url.searchParams.get('sort'));
  const page = parsePage(url.searchParams.get('page'));
  if (tooLongForCatalog(collection, category)) throw new Response('پیدا نشد', { status: 404 });
  // v12 phase 7 (site review 1.4): a search is limited per visitor, and the ERP is told who searched
  const visitor = clientAddress(request);
  if (q && !allowSearch(visitor)) {
    throw new Response('جست‌وجوی زیاد', { status: 429, headers: { 'Retry-After': String(searchRetryAfter(visitor)) } });
  }
  const [found, buyer] = await Promise.all([catalog({ page, collection, category, q, sort }, q ? visitor : ''), pricingGroup(request)]);
  // v12 phase 11d: a group's buyer sees the group's prices (the list's order stays the shop's, by the retail price)
  const result = buyer ? { ...found, data: groupPricedList(found.data, buyer) } : found;
  // a collection that holds nothing is not a page; a filter that empties a real collection is only an empty list
  if (collection && result.total === 0 && !category && !q && page === 1) throw new Response('پیدا نشد', { status: 404 });
  // v12 phase 10c: «همهٔ محصولات» itself (no collection, category or search) takes the words the shop wrote for it
  const text = !collection && !category && !q ? await fixedText('fixed-products') : null;
  // v12 phase 10e: a collection's own page (no category or search inside it, its first page) opens with the words the shop wrote for it
  const words = collection && !category && !q && page === 1 ? await collectionText(collection) : null;
  const answer = { result, collection, category, q, sort, page, siteUrl: siteEnv().siteUrl, path: canonicalListPath(url.pathname, { category, q, page }), text, words,
    // a page past the last holds nothing, so it is no page for a search engine either
    pastLast: page > 1 && result.data.length === 0 };
  return buyer ? data(answer, { headers: GROUP_PAGE_HEADERS }) : answer;
}

/** v12 phase 11d: a page drawn with a group's prices is the buyer's own (`buyerGroup.server.ts`) */
export const headers = ({ loaderHeaders }: Route.HeadersArgs) => pageHeaders(loaderHeaders);

export function meta({ data, matches }: Route.MetaArgs) {
  if (!data) return [];
  const title = data.collection ? `کالکشن ${data.collection}` : data.category || (data.q ? `جست‌وجوی «${data.q}»` : 'همهٔ محصولات');
  const description = collectionDescription(data.words)
    || `${title} پاپیتال: زیورآلات دست‌ساز با نقش کاشی‌های ایران، با قیمت روشن و ارسال به سراسر ایران.`;
  return [
    ...pageMeta({ matches, ...fixedHead(data.text, { title, description }), path: data.path, image: data.words?.image ? mediaPath(data.words.image.sha256) : undefined, siteUrl: data.siteUrl }),
    ...(listNoindex(data.q) || data.pastLast ? [{ name: 'robots', content: 'noindex' }] : []),
  ];
}

export default function Products({ loaderData }: Route.ComponentProps) {
  const { result, collection, category, q, sort, page, siteUrl } = loaderData;
  const root = useRootData();
  const submit = useSubmit();
  const pages = Math.ceil(result.total / (result.limit || CATALOG_PAGE_SIZE));
  const base = collection ? collectionPath(collection) : '/products';
  const hrefOf = (n: number) => {
    const s = new URLSearchParams();
    if (category) s.set('category', category);
    if (q) s.set('q', q);
    if (sort !== 'default') s.set('sort', sort);
    if (n > 1) s.set('page', String(n));
    return s.size ? `${base}?${s}` : base;
  };
  const title = collection ? `کالکشن ${collection}` : category || (q ? `نتیجهٔ جست‌وجوی «${q}»` : fixedTitle(loaderData.text, 'همهٔ محصولات'));
  // brand redesign piece F: the filter chips are barely rounded, not pills (the brand book draws no pill)
  const chip = (active: boolean) =>
    `inline-flex min-h-10 shrink-0 items-center whitespace-nowrap rounded-control border px-4 text-sm font-medium transition-colors duration-(--motion) ${active ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-card hover:border-brand'}`;

  return (
    <div className="mx-auto max-w-7xl px-4 pt-8 lg:px-8 lg:pt-12">
      <nav aria-label="مسیر" className="text-sm text-muted-foreground">
        <Link to="/" className="hover:text-foreground">خانه</Link>
        <span className="mx-2" aria-hidden>/</span>
        {collection ? <span>کالکشن‌ها</span> : <Link to="/products" className="hover:text-foreground">محصولات</Link>}
      </nav>
      <header className="mt-3">
        <h1 className="max-w-3xl text-3xl font-extrabold lg:text-4xl">{title}</h1>
        {loaderData.words ? <CollectionIntro text={loaderData.words} /> : null}
        <FixedIntro text={loaderData.text} className="mt-4 max-w-3xl text-muted-foreground" />
        <p className="mt-2 text-sm text-muted-foreground">{`${faNumber(result.total)} محصول`}</p>
      </header>

      <div className="sticky top-16 z-20 -mx-4 mt-6 flex items-center gap-2 border-y border-border bg-background/95 px-4 py-2.5 backdrop-blur lg:top-20 lg:mx-0 lg:rounded-surface lg:border">
        {/* the strip scrolls, so it keeps room on every side for a chip's focus ring (2px at 2px) */}
        <ul className="scrollbar-none -mx-1 -my-1 flex min-w-0 flex-1 gap-2 overflow-x-auto px-1 py-1" aria-label="دسته‌ها">
          <li><Link to={collection ? base : '/products'} className={chip(!category)}>همه</Link></li>
          {(root?.categories ?? []).map(c => (
            <li key={c.name}>
              <Link to={collection ? `${base}?category=${encodeURIComponent(c.name)}` : categoryPath(c.name)} className={chip(category === c.name)}>{c.name}</Link>
            </li>
          ))}
        </ul>
        <Form method="get" action={base} className="flex shrink-0 items-center gap-2">
          {category ? <input type="hidden" name="category" value={category} /> : null}
          {q ? <input type="hidden" name="q" value={q} /> : null}
          <label htmlFor="sort" className="sr-only text-sm text-muted-foreground sm:not-sr-only">ترتیب</label>
          <select
            id="sort"
            name="sort"
            defaultValue={sort}
            onChange={e => submit(e.currentTarget.form)}
            className="h-10 max-w-32 rounded-control border border-muted-foreground bg-card px-2 text-sm sm:max-w-none sm:px-3"
          >
            {CATALOG_SORTS.map(s => <option key={s} value={s}>{SORT_TITLES[s]}</option>)}
          </select>
          <noscript><button type="submit" className="h-10 rounded-control border border-border px-3 text-sm">اعمال</button></noscript>
        </Form>
      </div>

      <div className="mt-8">
        {result.data.length ? (
          <ProductGrid products={result.data} eagerCount={4} />
        ) : (
          <div className="rounded-surface border border-dashed border-border px-6 py-16 text-center">
            <p className="text-lg font-medium">{q ? `برای «${q}» محصولی پیدا نشد.` : 'در این دسته فعلاً محصولی نیست.'}</p>
            <Link to="/products" className="mt-4 inline-flex min-h-11 items-center text-brand underline-offset-4 hover:underline">دیدن همهٔ محصولات</Link>
          </div>
        )}
      </div>
      <Pagination page={page} pages={pages} hrefOf={hrefOf} />
      {/* a search result is not a place in the shop, so it has no trail */}
      {collection || category ? (
        <JsonLdScripts
          siteUrl={siteUrl}
          blocks={[breadcrumbLd([
            { name: 'خانه', path: '/' },
            collection ? { name: `کالکشن ${collection}` } : { name: category },
          ], siteUrl)]}
        />
      ) : null}
    </div>
  );
}
