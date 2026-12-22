import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { data, Form, Link, redirect, useNavigate, useSubmit } from 'react-router';
import { SlidersHorizontal, X } from 'lucide-react';
import type { Route } from './+types/products';
import { catalog, collectionPage, collectionText, tooLongForCatalog } from '../lib/api.server';
import { legacyRedirect } from '../lib/legacyRedirect.server';
import { collectionDescription } from '../lib/collections';
import {
  CATALOG_PAGE_SIZE, CATALOG_SORTS, NO_FILTERS, anyFilter, canonicalListPath, filterParams, filteredNoindex, forGroupBuyer, listNoindex,
  parseFilters, parsePage, parseSort, tomanBound, type ListFilters,
} from '../lib/catalog';
import { siteEnv } from '../lib/site.server';
import { clientAddress } from '../lib/account.server';
import { GROUP_PAGE_HEADERS, pageHeaders, pricingGroup } from '../lib/buyerGroup.server';
import { groupPricedList, groupPricedSections } from '../lib/groupPrices';
import { allowSearch, searchRetryAfter } from '../lib/visitorLimit.server';
import { SORT_TITLES, categoryPath, collectionPath, mediaPath } from '../lib/brand';
import { faNumber, tomanDigits } from '../lib/format';
import { fixedText } from '../lib/fixedText.server';
import { fixedHead, fixedTitle } from '../lib/fixedText';
import { FixedIntro } from '../components/FixedIntro';
import { pageMeta } from '../lib/meta';
import { CollectionIntro } from '../components/CollectionIntro';
import { CollectionGridImage, CollectionHead, OtherCollections } from '../components/CollectionPage';
import { drawnSections, PageSections } from '../components/PageSections';
import { COLLECTION_GRID_IMAGE_AFTER } from '@erp/storefront/storefrontCollectionRules';
import { CategoryLinks } from '../components/ProductSearch';
import { ProductGrid } from '../components/ProductCard';
import { Pagination } from '../components/Pagination';
import { useRootData } from '../root';
import { breadcrumbLd } from '../lib/jsonLd';
import { JsonLdScripts } from '../components/JsonLdScripts';
import type { StorefrontCatalogFilters, StorefrontFacet } from '@erp/storefront/storefrontContracts';

/**
 * «همهٔ محصولات» (/products), one category (/categories/:category, v12 phase 12a) and one collection
 * (/collections/:name) share this page; the order and the filters live in the address (start plan §9.2)
 */
// v12 phase 12c: a heart changed in place reads nothing of the page again
export { keepPageAfterFormSend as shouldRevalidate } from '../lib/forms';

export async function loader({ request, params }: Route.LoaderArgs) {
  const url = new URL(request.url);
  const collection = params.name ?? '';
  // v12 phase 12a: «همهٔ محصولات» of one category has its own address; the old one is sent there for good
  const asked = (url.searchParams.get('category') ?? '').trim();
  if (url.pathname === '/products' && asked) {
    const rest = new URLSearchParams(url.searchParams);
    rest.delete('category');
    throw redirect(`${categoryPath(asked)}${rest.size ? `?${rest}` : ''}`, 301);
  }
  const ownCategory = params.category ?? '';
  const category = (ownCategory || (collection ? asked : '')).trim();
  const q = (url.searchParams.get('q') ?? '').trim().slice(0, 100);
  const sort = parseSort(url.searchParams.get('sort'));
  const page = parsePage(url.searchParams.get('page'));
  if (tooLongForCatalog(collection, category)) throw new Response('پیدا نشد', { status: 404 });
  // v12 phase 11d: a group's buyer sees the group's prices (the list's order stays the shop's, by the retail price);
  // v12 phase 12a: so the price and sale filters, which read the retail list, are not theirs
  const buyer = await pricingGroup(request);
  const filters = buyer ? forGroupBuyer(parseFilters(url.searchParams)) : parseFilters(url.searchParams);
  // v12 phase 7 (site review 1.4): a search is limited per visitor, and the ERP is told who searched; v12 phase 12a: a
  // filtered list too, since a price range makes addresses no cache can answer
  const visitor = clientAddress(request);
  const ownRead = Boolean(q) || anyFilter(filters);
  if (ownRead && !allowSearch(visitor)) {
    throw new Response(q ? 'جست‌وجوی زیاد' : 'فیلتر زیاد', { status: 429, headers: { 'Retry-After': String(searchRetryAfter(visitor)) } });
  }
  const found = await catalog({ page, collection, category, q, sort, filters, facets: true }, ownRead ? visitor : '');
  // a group's buyer gets neither the retail price range nor the count of retail sales (`groupPriced` keeps the cards so)
  const result = buyer ? {
    ...found, data: groupPricedList(found.data, buyer), ...(found.nearest ? { nearest: groupPricedList(found.nearest, buyer) } : {}),
    ...(found.filters ? { filters: { ...found.filters, price: null, onSale: 0 } } : {}),
  } : found;
  // a collection or a category that holds nothing is not a page; a filter that empties a real one is only an empty list
  if ((collection || ownCategory) && result.total === 0 && !(collection && category) && !q && !anyFilter(filters) && page === 1) {
    // collections in bulk 12-2: a collection renamed in the ERP leaves its old address in «نشانی‌های سایت قبلی», so an old
    // link (Instagram, a search engine) goes to the new collection (301) instead of this 404
    if (collection) {
      const moved = await legacyRedirect(request);
      if (moved) {
        // a collection can be renamed back to a name it left (see the page route): asked again each time, never kept
        moved.headers.set('Cache-Control', 'no-cache');
        throw moved;
      }
    }
    throw new Response('پیدا نشد', { status: 404 });
  }
  // v12 phase 10c: «همهٔ محصولات» itself (no collection, category or search) takes the words the shop wrote for it
  const text = !collection && !category && !q ? await fixedText('fixed-products') : null;
  // v12 phase 10e: a collection's own page (no category or search inside it, its first page) opens with the words the shop
  // wrote for it; site design piece 15: and, with no filter either, with its head, «عکس میان محصولات», the sections under its
  // products (with a group's prices) and «کالکشن‌های دیگر». Any other list of the collection is the plain list.
  const opening = Boolean(collection) && !category && !q && page === 1;
  const found15 = opening && !anyFilter(filters) ? await collectionPage(collection) : null;
  const own = found15 ? { ...found15, parts: groupPricedSections(found15.parts, buyer) } : null;
  // a filtered first page keeps the collection's words (and the description and image they give the page), as before
  const words = own ? own.text : opening ? await collectionText(collection) : null;
  const answer = {
    result, collection, category, ownCategory: Boolean(ownCategory), q, sort, page, filters, groupBuyer: Boolean(buyer), siteUrl: siteEnv().siteUrl,
    // a category's own address carries it in the path, so only a collection's keeps it in the query; the path is written
    // again from the name, so a request in other letters (lower-case %xx, a trailing slash) points to the one address
    path: canonicalListPath(collection ? collectionPath(collection) : ownCategory ? categoryPath(category) : '/products', {
      category: ownCategory ? '' : category, q, page,
    }), text, words, own,
    // a page past the last holds nothing, so it is no page for a search engine either
    pastLast: page > 1 && result.data.length === 0,
  };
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
    // v12 phase 12a: a filtered or reordered list points to the list itself and is kept out of search engines
    ...(listNoindex(data.q) || filteredNoindex(data.filters, data.sort) || data.pastLast ? [{ name: 'robots', content: 'noindex' }] : []),
  ];
}

/** a typed bound in whole tomans as the toman number a buyer reads */
const typedToman = (value: string) => tomanDigits(`${value}0`);
/** the list's lowest or highest price as whole tomans (down for the lowest, up for the highest), under «قیمت (تومان)» */
const tomanBoundOf = (rial: string, up: boolean) => tomanDigits(((BigInt(rial) + (up ? 9n : 0n)) / 10n * 10n).toString());
/** Enter or Space on a label drawn as a button (the phone panel's open and close) */
const pressed = (act: () => void) => (event: KeyboardEvent) => {
  if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); act(); }
};

/** One group of choices (a colour, a material), shown only when it can narrow the list or one of it is chosen */
function ChoiceGroup({ title, name, facets, chosen, onPick }: {
  title: string; name: 'color' | 'material'; facets: StorefrontFacet[]; chosen: string; onPick: (form: HTMLFormElement | null) => void;
}) {
  if (facets.length < 2 && !chosen) return null;
  const rows = chosen && !facets.some(f => f.name === chosen) ? [...facets, { name: chosen, count: 0 }] : facets;
  return (
    <fieldset className="border-t border-border pt-4">
      <legend className="text-sm font-bold">{title}</legend>
      <div className="mt-2 space-y-1">
        <label className="flex min-h-10 items-center gap-3 text-sm">
          <input type="radio" name={name} value="" defaultChecked={!chosen} onChange={e => onPick(e.currentTarget.form)} className="size-4 accent-brand" />
          همه
        </label>
        {rows.map(f => (
          <label key={f.name} className={`flex min-h-10 items-center gap-3 text-sm ${f.count === 0 && f.name !== chosen ? 'text-muted-foreground' : ''}`}>
            <input type="radio" name={name} value={f.name} defaultChecked={f.name === chosen} disabled={f.count === 0 && f.name !== chosen} onChange={e => onPick(e.currentTarget.form)} className="size-4 accent-brand" />
            <span className="flex-1">{f.name}</span>
            <span className="text-muted-foreground">{faNumber(f.count)}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function FilterPanel({ base, hidden, filters, counts, total, groupBuyer, onClose }: {
  base: string; hidden: Record<string, string>; filters: ListFilters; counts: StorefrontCatalogFilters | undefined; total: number; groupBuyer: boolean;
  onClose: () => void;
}) {
  const navigate = useNavigate();
  // the panel is never drawn again for a new address (that would drop the keyboard's place on every choice): its fields
  // are set to the address's filters instead, also when a chip or «پاک کردن همه» changed them outside the panel. Only what
  // the address changed is set (the price as one: both bounds together), so a price typed before the page's script woke is
  // kept; an address with no filter left sets every field.
  const formRef = useRef<HTMLFormElement>(null);
  const shown = useRef(filters);
  useEffect(() => {
    const was = shown.current;
    shown.current = filters;
    if (was === filters) return;
    // the price is one filter (its chip takes off both bounds); an address with no filter left («پاک کردن همه») sets every field
    const cleared = anyFilter(was) && !anyFilter(filters);
    const priceMoved = cleared || was.min !== filters.min || was.max !== filters.max;
    for (const field of Array.from(formRef.current?.elements ?? [])) {
      if (!(field instanceof HTMLInputElement)) continue;
      const name = field.name;
      const moved = cleared || ((name === 'stock' || name === 'sale' || name === 'color' || name === 'material') && was[name] !== filters[name]);
      if (field.type === 'checkbox' && (name === 'stock' || name === 'sale') && moved) field.checked = filters[name];
      if (field.type === 'radio' && (name === 'color' || name === 'material') && moved) field.checked = field.value === filters[name];
      if ((name === 'min' || name === 'max') && priceMoved) field.value = filters[name] ? typedToman(filters[name]) : '';
    }
  }, [filters]);
  // the form as an address without its empty fields, a typed price as plain digits (without a script the form sends
  // itself as it is, and the page reads it the same way)
  const addressOf = (form: HTMLFormElement) => {
    const query = new URLSearchParams();
    for (const [name, value] of new FormData(form)) {
      const text = typeof value === 'string' ? (name === 'min' || name === 'max' ? tomanBound(value) : value.trim()) : '';
      if (text) query.append(name, text);
    }
    return query.size ? `${base}?${query}` : base;
  };
  // a choice applies at once (the panel stays open on a phone, with the new counts); the price waits for its button
  const apply = (form: HTMLFormElement | null) => { if (form) void navigate(addressOf(form), { preventScrollReset: true, replace: true }); };
  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    onClose();
    void navigate(addressOf(event.currentTarget), { preventScrollReset: true });
  };
  const box = 'size-4 accent-brand';
  const priceField = 'h-11 w-full min-w-0 rounded-control border border-muted-foreground bg-card px-3 text-sm';
  return (
    <Form ref={formRef} id="filter-form" method="get" action={base} onSubmit={onSubmit} className="space-y-4">
      {Object.entries(hidden).map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />)}
      {groupBuyer ? null : (
        <fieldset>
          <legend className="text-sm font-bold">قیمت (تومان)</legend>
          <div className="mt-2 flex items-center gap-2">
            <label className="sr-only" htmlFor="price-min">کمترین قیمت به تومان</label>
            <input id="price-min" name="min" inputMode="numeric" autoComplete="off" defaultValue={filters.min ? typedToman(filters.min) : ''}
              placeholder={counts?.price ? `از ${tomanBoundOf(counts.price.min, false)}` : 'از'} className={priceField} />
            <label className="sr-only" htmlFor="price-max">بیشترین قیمت به تومان</label>
            <input id="price-max" name="max" inputMode="numeric" autoComplete="off" defaultValue={filters.max ? typedToman(filters.max) : ''}
              placeholder={counts?.price ? `تا ${tomanBoundOf(counts.price.max, true)}` : 'تا'} className={priceField} />
          </div>
          <button type="submit" className="mt-2 min-h-10 rounded-control border border-border px-4 text-sm font-medium hover:border-brand">اعمال قیمت</button>
        </fieldset>
      )}
      <fieldset className={groupBuyer ? '' : 'border-t border-border pt-4'}>
        <legend className="sr-only">موجودی و حراج</legend>
        <label className={`flex min-h-10 items-center gap-3 text-sm ${counts && counts.inStock === 0 && !filters.stock ? 'text-muted-foreground' : ''}`}>
          <input type="checkbox" name="stock" value="1" defaultChecked={filters.stock} disabled={Boolean(counts) && counts?.inStock === 0 && !filters.stock}
            onChange={e => apply(e.currentTarget.form)} className={box} />
          <span className="flex-1">فقط کالاهای موجود</span>
          {counts ? <span className="text-muted-foreground">{faNumber(counts.inStock)}</span> : null}
        </label>
        {groupBuyer || (counts && counts.onSale === 0 && !filters.sale) ? null : (
          <label className="flex min-h-10 items-center gap-3 text-sm">
            <input type="checkbox" name="sale" value="1" defaultChecked={filters.sale} onChange={e => apply(e.currentTarget.form)} className={box} />
            <span className="flex-1">فقط حراجی‌ها</span>
            {counts ? <span className="text-muted-foreground">{faNumber(counts.onSale)}</span> : null}
          </label>
        )}
      </fieldset>
      <ChoiceGroup title="رنگ" name="color" facets={counts?.colors ?? []} chosen={filters.color} onPick={apply} />
      <ChoiceGroup title="جنس" name="material" facets={counts?.materials ?? []} chosen={filters.material} onPick={apply} />
      {/* without a script a choice waits for a button: on a phone the panel's own, beside the list this one */}
      <noscript>
        <button type="submit" className="hidden min-h-10 w-full rounded-control bg-primary px-4 text-sm font-bold text-primary-foreground lg:block">اعمال فیلترها</button>
      </noscript>
      <div className="sticky bottom-0 -mx-5 flex items-center gap-3 border-t border-border bg-card px-5 py-3 lg:hidden">
        <button type="submit" className="min-h-11 flex-1 rounded-control bg-primary px-4 text-sm font-bold text-primary-foreground">{`دیدن ${faNumber(total)} محصول`}</button>
      </div>
    </Form>
  );
}

export default function Products({ loaderData }: Route.ComponentProps) {
  const { result, collection, category, ownCategory, q, sort, page, siteUrl, filters, groupBuyer } = loaderData;
  const root = useRootData();
  const submit = useSubmit();
  // v12 phase 12a: the phone's filter panel. Its hidden checkbox opens it through the labels, also before the page's script
  // wakes; the script keeps `open` with it (and takes over a panel opened before it woke).
  const [open, setOpen] = useState(false);
  const boxRef = useRef<HTMLInputElement>(null);
  const toggleRef = useRef<HTMLLabelElement>(null);
  const sheetRef = useRef<HTMLElement>(null);
  const wasOpen = useRef(false);
  const show = (next: boolean) => {
    if (boxRef.current) boxRef.current.checked = next;
    setOpen(next);
  };
  useEffect(() => {
    // beside the list (a computer, a turned tablet) the panel is no window: one left open on a phone is closed
    const wide = window.matchMedia('(min-width: 64rem)');
    if (boxRef.current?.checked) {
      if (wide.matches) boxRef.current.checked = false;
      else setOpen(true);
    }
    const widened = () => {
      if (!wide.matches) return;
      if (boxRef.current) boxRef.current.checked = false;
      setOpen(false);
    };
    wide.addEventListener('change', widened);
    return () => wide.removeEventListener('change', widened);
  }, []);
  useEffect(() => {
    // opening takes the keyboard into the panel, closing gives it back to «فیلتر» (when it is drawn)
    if (open && !sheetRef.current?.contains(document.activeElement)) sheetRef.current?.focus();
    else if (wasOpen.current && toggleRef.current?.getClientRects().length) toggleRef.current.focus();
    wasOpen.current = open;
  }, [open]);
  // while open on a phone the panel is a window: Esc closes it and Tab stays inside it
  const onSheetKey = (event: KeyboardEvent<HTMLElement>) => {
    if (!open) return;
    if (event.key === 'Escape') { event.preventDefault(); show(false); return; }
    if (event.key !== 'Tab') return;
    const stops = Array.from(event.currentTarget.querySelectorAll<HTMLElement>(
      'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select, [tabindex="0"]',
    )).filter(el => el.getClientRects().length > 0);
    if (stops.length === 0) return;
    const [first, last] = [stops[0], stops[stops.length - 1]];
    if (event.shiftKey && (document.activeElement === first || document.activeElement === event.currentTarget)) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  };
  const pages = Math.ceil(result.total / (result.limit || CATALOG_PAGE_SIZE));
  const base = collection ? collectionPath(collection) : ownCategory ? categoryPath(category) : '/products';
  // what every link and form of the page keeps: a collection's category, the search and the order
  const kept = (f: ListFilters, extra: { sort?: string; page?: number } = {}) => {
    const s = new URLSearchParams();
    if (collection && category) s.set('category', category);
    if (q) s.set('q', q);
    filterParams(f, s);
    const order = extra.sort ?? sort;
    if (order !== 'default') s.set('sort', order);
    if (extra.page && extra.page > 1) s.set('page', String(extra.page));
    return s;
  };
  const hrefWith = (f: ListFilters, extra: { sort?: string; page?: number } = {}) => {
    const s = kept(f, extra);
    return s.size ? `${base}?${s}` : base;
  };
  const hrefOf = (n: number) => hrefWith(filters, { page: n });
  // a category chip keeps the search, the filters and the order: inside a collection as its query, else at the category's own address
  const placeHref = (name: string) => {
    const s = kept(filters);
    s.delete('category');
    if (collection && name) s.set('category', name);
    const where = collection ? base : name ? categoryPath(name) : '/products';
    return s.size ? `${where}?${s}` : where;
  };
  const title = collection ? `کالکشن ${collection}` : category || (q ? `نتیجهٔ جست‌وجوی «${q}»` : fixedTitle(loaderData.text, 'همهٔ محصولات'));
  // brand redesign piece F: the filter chips are barely rounded, not pills (the brand book draws no pill)
  const chip = (active: boolean) =>
    `inline-flex min-h-10 shrink-0 items-center whitespace-nowrap rounded-control border px-4 text-sm font-medium transition-colors duration-(--motion) ${active ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-card hover:border-brand'}`;
  // the hidden fields of the two forms: the order keeps the filters, the filters keep the order
  const placeFields: Record<string, string> = {
    ...(collection && category ? { category } : {}), ...(q ? { q } : {}),
  };
  const sortHidden = Object.fromEntries(filterParams(filters, new URLSearchParams(placeFields)));
  const filterHidden = { ...placeFields, ...(sort !== 'default' ? { sort } : {}) };
  const counts = result.filters;
  const on: Array<{ label: string; href: string }> = [
    ...(filters.min || filters.max ? [{
      label: filters.min && filters.max ? `${typedToman(filters.min)} تا ${typedToman(filters.max)} تومان`
        : filters.min ? `از ${typedToman(filters.min)} تومان` : `تا ${typedToman(filters.max)} تومان`,
      href: hrefWith({ ...filters, min: '', max: '' }),
    }] : []),
    ...(filters.stock ? [{ label: 'فقط موجودها', href: hrefWith({ ...filters, stock: false }) }] : []),
    ...(filters.sale ? [{ label: 'فقط حراجی‌ها', href: hrefWith({ ...filters, sale: false }) }] : []),
    ...(filters.color ? [{ label: `رنگ: ${filters.color}`, href: hrefWith({ ...filters, color: '' }) }] : []),
    ...(filters.material ? [{ label: `جنس: ${filters.material}`, href: hrefWith({ ...filters, material: '' }) }] : []),
  ];

  const own = loaderData.own;
  const largeHead = own?.headerStyle === 'large' && own.text?.image ? own : null;
  const parts = own && drawnSections(own.parts, null).length ? <PageSections sections={own.parts} shipping={null} header={null} keepHeader /> : null;
  return (
    <>
    <div className="mx-auto max-w-7xl px-4 pt-8 lg:px-8 lg:pt-12">
      <nav aria-label="مسیر" className="text-sm text-muted-foreground">
        <Link to="/" className="hover:text-foreground">خانه</Link>
        <span className="mx-2" aria-hidden>/</span>
        {collection ? <span>کالکشن‌ها</span> : ownCategory ? <Link to="/categories" className="hover:text-foreground">دسته‌ها</Link> : <Link to="/products" className="hover:text-foreground">محصولات</Link>}
      </nav>
      {largeHead ? (
        <>
          <CollectionHead page={largeHead} title={title} />
          <p className="mt-4 text-sm text-muted-foreground">{`${faNumber(result.total)} محصول`}</p>
        </>
      ) : (
        <header className="mt-3">
          <h1 className="max-w-3xl text-3xl font-extrabold lg:text-4xl">{title}</h1>
          {loaderData.words ? <CollectionIntro text={loaderData.words} /> : null}
          <FixedIntro text={loaderData.text} className="mt-4 max-w-3xl text-muted-foreground" />
          <p className="mt-2 text-sm text-muted-foreground">{`${faNumber(result.total)} محصول`}</p>
        </header>
      )}

      <div className="sticky top-16 z-20 -mx-4 mt-6 flex flex-wrap items-center gap-2 border-y border-border bg-background/95 px-4 py-2.5 backdrop-blur lg:top-20 lg:mx-0 lg:flex-nowrap lg:rounded-surface lg:border">
        {/* the strip scrolls, so it keeps room on every side for a chip's focus ring (2px at 2px); site review fix 3d (ر۵):
            on a phone it has a line of its own above «فیلتر» and the order, and its far end fades so it reads as one that
            slides, past the last chip as far as the fade, so the last one can come clear of it */}
        <ul className="scrollbar-none -mx-1 -my-1 flex min-w-0 basis-full gap-2 overflow-x-auto px-1 py-1 max-lg:pe-10 max-lg:[mask-image:linear-gradient(to_right,transparent,#000_2.5rem)] lg:flex-1 lg:basis-auto" aria-label="دسته‌ها" data-category-strip>
          <li><Link to={placeHref('')} className={chip(!category)}>همه</Link></li>
          {(root?.categories ?? []).map(c => (
            <li key={c.name}><Link to={placeHref(c.name)} className={chip(category === c.name)}>{c.name}</Link></li>
          ))}
        </ul>
        <label
          ref={toggleRef} htmlFor="filters-open" role="button" tabIndex={0} aria-expanded={open} aria-controls="filters-sheet"
          onKeyDown={pressed(() => show(!open))}
          className="inline-flex min-h-10 shrink-0 cursor-pointer items-center gap-1.5 rounded-control border border-border bg-card px-3 text-sm font-medium hover:border-brand lg:hidden">
          <SlidersHorizontal className="size-4" strokeWidth={1.75} aria-hidden />
          {on.length ? `فیلتر (${faNumber(on.length)})` : 'فیلتر'}
        </label>
        <Form method="get" action={base} className="ms-auto flex shrink-0 items-center gap-2">
          {Object.entries(sortHidden).map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />)}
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

      <div className="relative mt-6 lg:grid lg:grid-cols-[15rem_minmax(0,1fr)] lg:items-start lg:gap-8">
        {/* v12 phase 12a: on a phone the panel opens from the bottom with the «فیلتر» button (no script needed); beside the list on a computer */}
        {/* autoComplete off on a checkbox is outside the HTML spec but asks browsers not to restore it open after going back;
            the script also closes one restored at a computer's width */}
        <input ref={boxRef} id="filters-open" type="checkbox" autoComplete="off" className="peer sr-only" aria-hidden tabIndex={-1} onChange={e => setOpen(e.currentTarget.checked)} />
        <div className="fixed inset-0 z-50 hidden bg-foreground/40 peer-checked:block lg:static lg:z-auto lg:block lg:bg-transparent">
          <label htmlFor="filters-open" className="absolute inset-0 lg:hidden" aria-hidden />
          <aside
            id="filters-sheet" ref={sheetRef} tabIndex={-1} onKeyDown={onSheetKey} aria-label="فیلترها"
            role={open ? 'dialog' : undefined} aria-modal={open ? true : undefined}
            className="absolute inset-x-0 bottom-0 max-h-[85dvh] overflow-y-auto rounded-t-surface border-t border-border bg-card px-5 pt-4 focus:outline-none lg:sticky lg:top-40 lg:max-h-[calc(100dvh-11rem)] lg:rounded-surface lg:border lg:pb-5"
          >
            <div className="mb-3 flex items-center justify-between lg:hidden">
              <p className="text-lg font-bold">فیلترها</p>
              <label htmlFor="filters-open" role="button" tabIndex={0} onKeyDown={pressed(() => show(false))} className="inline-flex size-11 cursor-pointer items-center justify-center rounded-control" aria-label="بستن فیلترها">
                <X className="size-5" strokeWidth={1.75} aria-hidden />
              </label>
            </div>
            <FilterPanel base={base} hidden={filterHidden} filters={filters} counts={counts} total={result.total} groupBuyer={groupBuyer} onClose={() => show(false)} />
          </aside>
        </div>

        <div className="min-w-0">
          {on.length ? (
            <ul className="mb-5 flex flex-wrap items-center gap-2" aria-label="فیلترهای روشن">
              {on.map(f => (
                <li key={f.label}>
                  <Link to={f.href} preventScrollReset className="inline-flex min-h-10 items-center gap-1.5 rounded-control border border-border bg-card px-3 text-sm hover:border-brand" aria-label={`برداشتن فیلتر ${f.label}`}>
                    {f.label}
                    <X className="size-4" strokeWidth={1.75} aria-hidden />
                  </Link>
                </li>
              ))}
              <li><Link to={hrefWith(NO_FILTERS)} preventScrollReset className="inline-flex min-h-10 items-center px-2 text-sm text-brand underline-offset-4 hover:underline">پاک کردن همه</Link></li>
            </ul>
          ) : null}
          {result.data.length ? (
            <ProductGrid products={result.data} eagerCount={largeHead ? 0 : 4}
              insert={own?.gridImage ? { after: COLLECTION_GRID_IMAGE_AFTER, node: <CollectionGridImage image={own.gridImage} caption={own.gridCaption} /> } : undefined} />
          ) : (
            <div className="rounded-surface border border-dashed border-border px-6 py-16 text-center">
              <p className="text-lg font-medium">
                {on.length ? 'با این فیلترها محصولی پیدا نشد.' : q ? `برای «${q}» محصولی پیدا نشد.` : 'در این دسته فعلاً محصولی نیست.'}
              </p>
              <Link to={on.length ? hrefWith(NO_FILTERS) : '/products'} className="mt-4 inline-flex min-h-11 items-center text-brand underline-offset-4 hover:underline">
                {on.length ? 'پاک کردن فیلترها' : 'دیدن همهٔ محصولات'}
              </Link>
              {q && !collection && !category && !on.length && (root?.categories ?? []).length ? (
                <nav aria-label="دسته‌ها" className="mt-8">
                  <p className="text-sm text-muted-foreground">یا از دسته‌ها ببینید</p>
                  <CategoryLinks categories={root?.categories ?? []} className="mt-3 justify-center" />
                </nav>
              ) : null}
            </div>
          )}
          {/* v12 (package 6): a search no product answers whole shows those that hold some of its words */}
          {q && !result.data.length && result.nearest?.length ? (
            <section aria-labelledby="nearest-products" className="mt-10">
              <h2 id="nearest-products" className="mb-5 text-xl font-bold">نزدیک‌ترین محصول‌ها به این جست‌وجو</h2>
              <ProductGrid products={result.nearest} eagerCount={0} />
            </section>
          ) : null}
          <Pagination page={page} pages={pages} hrefOf={hrefOf} />
        </div>
      </div>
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
    {/* site design piece 15: «بخش‌های زیر محصولات», each section on its own ground across the page */}
    {parts ? <div className="mt-10">{parts}</div> : null}
    {own?.others.length ? <div className="mx-auto max-w-7xl px-4 lg:px-8"><OtherCollections others={own.others} /></div> : null}
    </>
  );
}
