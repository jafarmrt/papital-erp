import { useEffect } from 'react';
import { data, Form, Link } from 'react-router';
import { MessageCircle, ShoppingBag, Truck, Hand, ShieldCheck } from 'lucide-react';
import type { Route } from './+types/product';
import { catalog, product as productBySlug, productReviews, publicSettings } from '../lib/api.server';
import { siteEnv } from '../lib/site.server';
import { GROUP_PAGE_HEADERS, pageHeaders, pricingGroup } from '../lib/buyerGroup.server';
import { groupPriced, groupPricedList, type GroupPriced } from '../lib/groupPrices';
import { cartOf } from '../lib/cart.server';
import { addChoices, lineLimit } from '../lib/lineLimit';
import { categoryPath, collectionPath, mediaPath, productPath } from '../lib/brand';
import { DEFAULT_SHOP, type SiteShop } from '../lib/shopInfo';
import { offerReturns, offerShipping } from '../lib/productOffer';
import { faDay, faDigits, faNumber, priceUnit, tomanDigits } from '../lib/format';
import { pageMeta, productMeta } from '../lib/meta';
import { whatsappLink } from '../lib/whatsapp';
import type { StorefrontProductCard } from '@erp/storefront/storefrontContracts';
import { ProductCard } from '../components/ProductCard';
import { ProductGallery } from '../components/ProductGallery';
import { StockBadge } from '../components/StockBadge';
import { DiscountBadge, WasPrice } from '../components/WasPrice';
import { saleEndOf, wasPriceOf } from '../lib/compareAt';
import { useRootData } from '../root';
import { breadcrumbLd } from '../lib/jsonLd';
import { JsonLdScripts } from '../components/JsonLdScripts';
import { ShareButton } from '../components/ShareButton';
import { WishlistHeart } from '../components/WishlistHeart';
import { RecentlyViewed } from '../components/RecentlyViewed';
import { rememberSeen } from '../lib/wishlist';
import { StockAlertButton, StockAlertProveHint, alertShown } from '../components/StockAlertButton';
import { BUY_FORM_ID, StickyBuyBar, buyBarWanted } from '../components/StickyBuyBar';
import { alertStateFor, alertsReachable } from '../lib/stockAlerts.server';
import { clientAddress, sessionOf } from '../lib/account.server';
import { reviewStateFor } from '../lib/reviews.server';
import { reviewNote } from '../lib/reviews';
import { ProductReviews, type ReviewPart } from '../components/ProductReviews';
import { REVIEWS_IN_JSON_LD, type StorefrontProductReviews } from '@erp/storefront/storefrontReviewContracts';

// v12 phase 12c: a heart changed in place reads nothing of the page again
export { keepPageAfterFormSend as shouldRevalidate } from '../lib/forms';

export async function loader({ params, request }: Route.LoaderArgs) {
  const item = await productBySlug(params.slug);
  if (!item) throw new Response('پیدا نشد', { status: 404 });
  // the row below leaves out the «از همین طرح» items, so it asks for that many more
  const limit = 9 + item.sameDesign.length;
  // the same collection, else the same category; an item with neither shows no «related» row
  const [sameCollection, settings, buyer] = await Promise.all([
    item.collections[0]
      ? catalog({ collection: item.collections[0], limit })
      : item.category ? catalog({ category: item.category, limit }) : Promise.resolve({ data: [] }),
    publicSettings(),
    // asked beside the rest, only while the site takes orders (the settings are kept a minute; `buyerGroup.server.ts`
    // keeps the group a minute)
    pricingGroup(request),
  ]);
  // v12 phase 10 (launch pack): the count offered is capped as the cart caps it (`lineLimit`), less what the cart holds;
  // a group's own cap for a product the group prices, and none for another: the ERP refuses the group any other
  const group = buyer?.slugs.has(item.slug) ? buyer.group : '';
  const notForGroup = Boolean(buyer) && !group;
  const inCart = cartOf(request).find(line => line.slug === item.slug)?.quantity ?? 0;
  const most = lineLimit(group, item.stock.quantity);
  // v12 phase 12d: «موجود شد خبرم کن» for a product out of stock (an account's, so only while the site takes orders)
  const alert = item.stock.status === 'out' && settings.stockAlerts === true && settings.ordering === true ? await alertStateFor(request, item.slug, alertsReachable(settings)) : null;
  // v12 phase 12e: «نظر خریداران»: a page of the accepted reviews (`?reviews=`), and the buyer's own part while the form is on
  const url = new URL(request.url);
  const asked = Number(url.searchParams.get('reviews') ?? '1');
  const forms = settings.reviews === true && settings.ordering === true;
  const note = reviewNote(url.searchParams.get('review'));
  const [list, mine] = settings.reviews === true
    ? await Promise.all([
      // a section of the page: a shop that cannot answer it just then leaves it out, never the product
      productReviews(item.slug, Number.isInteger(asked) && asked >= 1 && asked <= 9999 ? asked : 1, clientAddress(request)).catch(() => null),
      forms ? reviewStateFor(request, item.slug) : null,
    ])
    : [null, null];
  const reviews: ReviewPart = { list, mine, forms, signedIn: sessionOf(request) !== '', note };
  const page = {
    item,
    // v12 phase 11d: the price the buyer sees, their group's (with its own sale) or, for a guest or a retail buyer, the
    // shop's; `item` keeps the shop's for the structured data and the share tags, which are the same for everyone
    shown: groupPriced(item, buyer),
    // v12 phase 10 (launch pack): what one item of this costs to send, for the structured data (`productOffer.ts`)
    shipping: offerShipping(item, settings.shippingMethods, settings.freeShippingThreshold),
    add: { choices: addChoices(most.limit, inCart), inCart, limit: most.limit, byStock: most.byStock, retail: !group, notForGroup },
    // an item already shown as «از همین طرح» is not repeated in the row below it
    related: groupPricedList(sameCollection.data.filter(p => p.slug !== item.slug && !item.sameDesign.some(t => t.slug === p.slug)).slice(0, 8), buyer),
    sameDesign: groupPricedList(item.sameDesign, buyer),
    relatedTitle: item.collections[0] ? `دیگر قطعه‌های کالکشن ${item.collections[0]}` : `دیگر ${item.category}‌ها`,
    siteUrl: siteEnv().siteUrl,
    alert,
    reviews,
  };
  return buyer ? data(page, { headers: GROUP_PAGE_HEADERS }) : page;
}

export function meta({ data, matches }: Route.MetaArgs) {
  if (!data) return [];
  const { item, siteUrl } = data;
  const description = item.seoDescription || `${item.name}، ساخت دست پاپیتال با نقش کاشی‌های ایران.`;
  return [
    ...pageMeta({ matches, title: item.seoTitle || item.name, description, path: productPath(item.slug), image: item.cover ? mediaPath(item.cover.sha256) : undefined, siteUrl }),
    ...productMeta(item),
  ];
}

type ProductData = Route.ComponentProps['loaderData'];

/** What the product page says when the cart leaves no room for more of it (the cart's own words for a row above it) */
export function fullCartNote({ inCart, limit, byStock }: { inCart: number; limit: number; byStock: boolean }): string {
  if (inCart > limit) {
    return byStock
      ? `فقط ${faNumber(limit)} عدد موجود است و ${faNumber(inCart)} عدد در سبد شماست؛ تعداد را در سبد کم کنید.`
      : `در خرید تکی از هر کالا حداکثر ${faNumber(limit)} عدد سفارش داده می‌شود و ${faNumber(inCart)} عدد در سبد شماست؛ تعداد را در سبد کم کنید.`;
  }
  return byStock ? 'همهٔ موجودی این کالا در سبد شماست.' : `بیشترین تعدادی که از این کالا سفارش داده می‌شود (${faNumber(limit)} عدد) در سبد شماست.`;
}

/** The buyer's own cart and group shape the page, so nothing between keeps it for another */
export const headers = ({ loaderHeaders }: Route.HeadersArgs) => pageHeaders(loaderHeaders, { 'Cache-Control': 'private, no-cache' });

/** v12 phase 12e: the average and the newest reviews, only while at least one accepted review is shown */
function ratingLd(list: StorefrontProductReviews | null) {
  if (!list || list.count < 1) return {};
  const rating = (value: number) => ({ '@type': 'Rating', ratingValue: value, bestRating: 5, worstRating: 1 });
  return {
    aggregateRating: { '@type': 'AggregateRating', ratingValue: list.average, reviewCount: list.count, bestRating: 5, worstRating: 1 },
    review: (list.page === 1 ? list.data : []).slice(0, REVIEWS_IN_JSON_LD).map(r => ({
      '@type': 'Review', author: { '@type': 'Person', name: r.name }, datePublished: r.day, reviewRating: rating(r.stars), ...(r.text ? { reviewBody: r.text } : {}),
    })),
  };
}

function productJsonLd({ item, shipping, reviews }: ProductData, siteUrl: string, shop: SiteShop) {
  const returns = offerReturns(shop.returns);
  const photos = item.images.length ? item.images : item.cover ? [item.cover] : [];
  const availability = item.stock.status === 'out' ? 'https://schema.org/OutOfStock' : 'https://schema.org/InStock';
  const was = wasPriceOf(item);
  const saleEnd = saleEndOf(item);
  return {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: item.name,
    sku: item.sku,
    description: item.seoDescription || item.description.slice(0, 300),
    ...(photos.length ? { image: photos.map(i => `${siteUrl}${mediaPath(i.sha256)}`) } : {}),
    brand: { '@type': 'Brand', name: shop.brand.fullName },
    ...ratingLd(reviews.list),
    offers: {
      '@type': 'Offer', priceCurrency: 'IRR', price: item.retailPrice, availability, url: `${siteUrl}${productPath(item.slug)}`,
      ...(shipping.length ? { shippingDetails: shipping } : {}),
      ...(returns ? { hasMerchantReturnPolicy: returns } : {}),
      // v12 phase 10h: the price before, as Google's merchant listing marks a struck-through price (the active price has no priceType)
      ...(was ? { priceSpecification: { '@type': 'UnitPriceSpecification', priceType: 'https://schema.org/StrikethroughPrice', price: was.compareAtPrice, priceCurrency: 'IRR' } } : {}),
      // v12 phase 11b: a sale's price holds to the end of its last day
      ...(saleEnd ? { priceValidUntil: saleEnd } : {}),
    },
  };
}

export default function ProductPage({ loaderData }: Route.ComponentProps) {
  const { item, shown, related, sameDesign, relatedTitle, siteUrl, add, alert } = loaderData;
  const root = useRootData();
  const images = item.images.length ? item.images : item.cover ? [item.cover] : [];
  const details = [
    ['جنس', item.material],
    ['اندازه', item.size],
    ['رنگ', item.color],
    ['وزن', item.weightGrams ? `${faNumber(item.weightGrams)} گرم` : ''],
  ].filter(([, v]) => v);
  const out = item.stock.status === 'out';
  // v12 phase 11b: the sale's last day; 11d: a group's buyer sees their group's own sale (none on a product it does not buy)
  const saleEnd = saleEndOf(shown);
  // v12 phase 12c: this product joins «اخیراً دیده‌اید» of this browser (its photo and name only)
  const cover = images[0] ?? null;
  const seen = root?.recent === true;
  useEffect(() => {
    if (seen) rememberSeen({ slug: item.slug, name: item.name, cover: cover && { sha256: cover.sha256, alt: cover.alt, width: cover.width, height: cover.height } });
  }, [seen, item.slug, item.name, cover]);
  const orderText = `سلام، این محصول را می‌خواهم:\n${item.name} (کد ${item.sku})${siteUrl ? `\n${siteUrl}${productPath(item.slug)}` : ''}`;

  return (
    <div className="mx-auto max-w-7xl px-4 pt-6 lg:px-8 lg:pt-10">
      <nav aria-label="مسیر" className="text-sm text-muted-foreground">
        <Link to="/" className="hover:text-foreground">خانه</Link>
        <span className="mx-2" aria-hidden>/</span>
        {item.category ? <Link to={categoryPath(item.category)} className="hover:text-foreground">{item.category}</Link> : <Link to="/products">محصولات</Link>}
      </nav>

      <div className="mt-4 grid gap-8 lg:mt-6 lg:grid-cols-12 lg:gap-12">
        {/* a product reached from another product starts at its own first photo */}
        <ProductGallery key={item.slug} images={images} />

        <section className="lg:col-span-5">
          <div className="lg:sticky lg:top-28">
            {item.collections.length ? (
              <p className="flex flex-wrap gap-2 text-sm">
                {item.collections.map(c => <Link key={c} to={collectionPath(c)} className="font-medium text-brand hover:underline">کالکشن {c}</Link>)}
              </p>
            ) : null}
            <h1 className="mt-2 text-2xl font-extrabold leading-tight lg:text-3xl">{item.name}</h1>

            <div className="mt-5 flex flex-wrap items-end gap-x-4 gap-y-2">
              <p className="text-3xl font-extrabold lg:text-4xl" aria-label={`${shown.groupLabel ?? 'قیمت'} ${tomanDigits(shown.retailPrice)} ${priceUnit(shown.retailPrice)}`}>
                {tomanDigits(shown.retailPrice)}
                <span className="ms-1.5 text-base font-medium text-muted-foreground">{priceUnit(shown.retailPrice)}</span>
              </p>
              {/* v12 phase 10h: the price before, struck through, and its «٪» */}
              <WasPrice item={shown} className="mb-1.5 text-lg" />
              <DiscountBadge item={shown} className="mb-1.5" />
              <StockBadge stock={item.stock} className="mb-1.5" />
            </div>
            {/* v12 phase 11d: whose price this is, for a group's buyer */}
            {shown.groupLabel ? <p data-group-price className="mt-2 text-sm font-medium text-muted-foreground">{shown.groupLabel}</p> : null}
            {/* v12 phase 11b: the sale's last day, said once and plainly (no countdown, decision 9) */}
            {saleEnd ? <p data-sale-ends className="mt-2 font-bold text-brand">{`حراج تا ${faDay(saleEnd)}`}</p> : null}

            <div className="mt-6 space-y-3">
              {root?.ordering ? (
                // v11 phase 8.2: a plain form to the cart, so it works without JavaScript
                add.notForGroup ? (
                  // v12 phase 10 (launch pack review): the buyer's group may not buy this product, at any count
                  <p className="rounded-control border border-border bg-card p-4 leading-7">
                    این کالا در خرید عمدهٔ شما نیست. برای خرید آن با فروشگاه تماس بگیرید.
                  </p>
                ) : !out && !add.choices.length && add.inCart > 0 ? (
                  // v12 phase 10 (launch pack): the cart already holds the most of it this buyer may order, or more
                  <p className="rounded-control border border-border bg-card p-4 leading-7">
                    {fullCartNote(add)}
                    {' '}<Link to="/cart" className="font-medium text-brand hover:underline">دیدن سبد خرید</Link>
                  </p>
                ) : out && alert && alertShown(alert) ? (
                  // v12 phase 12d: «موجود شد خبرم کن» in the place of «فعلاً ناموجود» (one per product: another product's
                  // page starts afresh, never with this one's answer)
                  <StockAlertButton key={item.slug} slug={item.slug} name={item.name} state={alert} />
                ) : (
                  <>
                    <Form method="post" action="/cart" id={BUY_FORM_ID} className="flex gap-3">
                      <input type="hidden" name="slug" value={item.slug} />
                      <input type="hidden" name="intent" value="add" />
                      <label className="sr-only" htmlFor="add-quantity">تعداد</label>
                      <select id="add-quantity" name="quantity" defaultValue="1" disabled={out || !add.choices.length} className="min-h-13 w-20 rounded-control border border-muted-foreground bg-card px-3 text-lg disabled:opacity-50">
                        {(out || !add.choices.length ? [1] : add.choices).map(n => <option key={n} value={n}>{faNumber(n)}</option>)}
                      </select>
                      <button type="submit" disabled={out || !add.choices.length} className="flex min-h-13 flex-1 items-center justify-center gap-2 rounded-control bg-primary px-6 text-lg font-bold text-primary-foreground hover:bg-primary/90 disabled:bg-muted disabled:text-muted-foreground">
                        <ShoppingBag className="size-5" strokeWidth={2} aria-hidden />
                        {out || !add.choices.length ? 'فعلاً ناموجود' : 'افزودن به سبد'}
                      </button>
                    </Form>
                    {/* site review fix 2: a signed-in buyer no message reaches, who can prove a phone or an email now */}
                    {out && alert?.signedIn && alert.reachable ? <StockAlertProveHint /> : null}
                    {!out && add.retail && !add.byStock && add.choices.length ? (
                      <p className="text-sm text-muted-foreground">{`در خرید تکی از هر کالا حداکثر ${faNumber(add.limit)} عدد سفارش داده می‌شود.`}</p>
                    ) : null}
                  </>
                )
              ) : null}
              {root?.whatsapp && !(root.ordering && out) ? (
                <a
                  // out of stock: no address, so neither a tap nor the keyboard opens the chat
                  href={out ? undefined : whatsappLink(root.whatsapp, orderText)}
                  rel="noopener"
                  aria-disabled={out || undefined}
                  className={`flex min-h-13 w-full items-center justify-center gap-2 rounded-control px-6 text-lg font-bold transition-colors duration-(--motion) ${out ? 'pointer-events-none bg-muted text-muted-foreground' : root.ordering ? 'border border-border bg-card text-foreground hover:border-brand' : 'bg-primary text-primary-foreground hover:bg-primary/90'}`}
                >
                  <MessageCircle className="size-5" strokeWidth={2} aria-hidden />
                  {out ? 'فعلاً ناموجود' : 'سفارش در واتس‌اپ'}
                </a>
              ) : null}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-sm text-muted-foreground">کد کالا: <bdi dir="ltr" className="font-medium text-foreground">{item.sku}</bdi></p>
                {/* v12 phase 12b: the page's own address, told to the statistics service by the product's code */}
                <div className="ms-auto flex flex-wrap items-center gap-2">
                  {/* v12 phase 12c: «علاقه‌مندی» beside «اشتراک» (only while the shop has it on) */}
                  <WishlistHeart slug={item.slug} name={item.name} look="page" />
                  <ShareButton title={item.name} path={productPath(item.slug)} siteUrl={siteUrl} kind="product" id={item.sku || item.slug} />
                </div>
              </div>
            </div>

            <ul className="mt-6 grid gap-3 border-y border-border py-5 text-sm">
              <li className="flex items-center gap-3"><Hand className="size-5 text-brand" strokeWidth={1.75} aria-hidden />ساخت دست در کارگاه پاپیتال؛ هر قطعه کمی با دیگری فرق دارد.</li>
              {root?.shippingTitles.length ? (
                <li className="flex items-center gap-3"><Truck className="size-5 text-brand" strokeWidth={1.75} aria-hidden />ارسال با {root.shippingTitles.join('، ')}</li>
              ) : null}
              <li className="flex items-center gap-3"><ShieldCheck className="size-5 text-brand" strokeWidth={1.75} aria-hidden />پرداخت کارت‌به‌کارت با تأیید سفارش از سوی فروشگاه</li>
            </ul>

            {details.length ? (
              <dl className="mt-6 grid grid-cols-[auto_1fr] gap-x-6 gap-y-2">
                {details.map(([k, v]) => (
                  <div key={k} className="contents">
                    <dt className="text-muted-foreground">{k}</dt>
                    <dd className="font-medium">{faDigits(v)}</dd>
                  </div>
                ))}
              </dl>
            ) : null}

            {item.description ? (
              <div className="mt-8 space-y-4 leading-8 text-foreground/90">
                <h2 className="text-lg font-bold">دربارهٔ این قطعه</h2>
                {item.description.split(/\n{2,}/).map((para, i) => <p key={i}>{para}</p>)}
              </div>
            ) : null}
          </div>
        </section>
      </div>

      {sameDesign.length ? (
        <ProductRow id="same-design" title="از همین طرح" note="همین نقش، روی قطعه‌های دیگر" products={sameDesign} />
      ) : null}

      {/* v12 phase 12e: «نظر خریداران» (while the shop shows them) */}
      <ProductReviews key={item.slug} slug={item.slug} part={loaderData.reviews} />

      {related.length ? <ProductRow id="related" title={relatedTitle} products={related} /> : null}

      {/* v12 phase 12c: the products this browser saw before this one (from this browser alone) */}
      <RecentlyViewed exclude={item.slug} />

      <JsonLdScripts
        siteUrl={siteUrl}
        blocks={[
          productJsonLd(loaderData, siteUrl, root?.shop ?? DEFAULT_SHOP),
          breadcrumbLd([
            { name: 'خانه', path: '/' },
            item.category ? { name: item.category, path: categoryPath(item.category) } : { name: 'محصولات', path: '/products' },
            { name: item.name },
          ], siteUrl),
        ]}
      />
      {/* site review fix 3a: the price and «افزودن به سبد» along the bottom of a phone, once the buy box is out of sight */}
      {buyBarWanted({ ordering: root?.ordering === true, notForGroup: add.notForGroup, out, choices: add.choices.length, retailPrice: shown.retailPrice }) ? <StickyBuyBar item={shown} /> : null}
    </div>
  );
}

/** A row of cards: a swipe strip on phones, a grid of four on a wide screen */
function ProductRow({ id, title, note, products }: { id: string; title: string; note?: string; products: Array<StorefrontProductCard & GroupPriced> }) {
  return (
    <section className="mt-20" aria-labelledby={id}>
      <h2 id={id} className="text-xl font-extrabold lg:text-2xl">{title}</h2>
      {note ? <p className="mt-1 text-sm text-muted-foreground">{note}</p> : null}
      <div className="tile-rule mt-3 w-24" aria-hidden />
      <ul className="scrollbar-none -mx-4 mt-6 flex snap-x gap-4 overflow-x-auto px-4 pb-2 lg:mx-0 lg:grid lg:grid-cols-4 lg:px-0">
        {products.map(p => <li key={p.slug} className="w-[44%] shrink-0 snap-start sm:w-[30%] lg:w-auto"><ProductCard product={p} /></li>)}
      </ul>
    </section>
  );
}
