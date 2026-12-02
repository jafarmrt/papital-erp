import { Form, Link, data, redirect, useNavigation } from 'react-router';
import { Minus, Plus, Trash2 } from 'lucide-react';
import type { Route } from './+types/cart';
import type { StorefrontGroupPrices } from '@erp/storefront/storefrontBuyerContracts';
import { product as productBySlug, publicSettings } from '../lib/api.server';
import { accountCall, crossSite, sameSite, sessionOf } from '../lib/account.server';
import { CART_FULL, cartCookie, cartOf, changeCart, formQuantity, type CartChange } from '../lib/cart.server';
import { lineLimit } from '../lib/lineLimit';
import { siteEnv } from '../lib/site.server';
import { productPath } from '../lib/brand';
import { faDay, faNumber, formatPrice } from '../lib/format';
import { saleEndOf, wasPriceOf } from '../lib/compareAt';
import { groupPriceLabel, groupPricesOf, type GroupPrice } from '../lib/groupPrices';
import { pageMeta } from '../lib/meta';
import { fixedText } from '../lib/fixedText.server';
import { fixedHead, fixedTitle } from '../lib/fixedText';
import { FixedIntro } from '../components/FixedIntro';
import { ProductImage } from '../components/ProductCard';
import { FormError } from '../components/AccountForm';
import { addSale, addedCookie, addedOf, clearAddedCookie } from '../lib/saleEvents.server';
import { useSaleEvent } from '../components/SaleEvents';

/**
 * v11 phase 8.2: the cart. Every change is a plain form posted here (the product page's «افزودن به سبد» too), so it
 * works without JavaScript. The prices shown are a guide: the ERP prices the cart again at the checkout. A signed-in
 * buyer of a group sees the group's price of each product the group may buy.
 *
 * v12 phase 7 (site review 2.10): each row has the most the buyer may order of it, the retail cap (none for a group's
 * buyer) and the count on the site when the shop shows counts; «یکی بیشتر» stops there, and a row above it is said and
 * holds the checkout back. The ERP checks both again when the order is placed.
 */
export async function loader({ request }: Route.LoaderArgs) {
  const settings = await publicSettings();
  if (!settings.ordering) throw new Response('پیدا نشد', { status: 404 });
  const lines = cartOf(request);
  const [items, prices] = await Promise.all([
    Promise.all(lines.map(l => productBySlug(l.slug))),
    sessionOf(request) ? accountCall<StorefrontGroupPrices>(request, 'GET', '/account/prices') : Promise.resolve(null),
  ]);
  // v12 phase 11d: the group's prices as the site trusts them (`groupPrices.ts`), with its title and its own sales
  const buyer = groupPricesOf(prices?.data);
  const groupPrice = buyer?.prices ?? new Map<string, GroupPrice>();
  const group = buyer?.group ?? '';
  const rows = lines.map((line, i) => {
    const item = items[i];
    const own = groupPrice.get(line.slug);
    const unit = item ? own?.price ?? item.retailPrice : '';
    // v12 phase 11b: a line on sale strikes its base price; 11d: a group's line its group's price under the group's sale
    // (a retail sale is never a group buyer's, even on a product the group does not buy)
    const saleEnd = !item ? null : own ? (own.compareAtPrice ? own.saleEndsOn : null) : buyer ? null : saleEndOf(item);
    const listUnit = !saleEnd || !item ? '' : own ? own.compareAtPrice ?? '' : wasPriceOf(item)?.compareAtPrice ?? '';
    return {
      slug: line.slug,
      quantity: line.quantity,
      name: item?.name ?? '',
      sku: item?.sku ?? '',
      cover: item?.cover ?? null,
      stock: item?.stock ?? null,
      unit,
      amount: unit && /^\d+$/.test(unit) ? (BigInt(unit) * BigInt(line.quantity)).toString() : '',
      listUnit,
      saleEnd: saleEnd ?? '',
      gone: !item,
      wholesale: groupPrice.has(line.slug),
      // 11d: the group buys no such product: the order would be refused it, so the line says so
      notForGroup: Boolean(item && buyer && !own),
      // v12 phase 10 review: a group's cap only for a product the group prices, as on the product page
      ...lineLimit(groupPrice.has(line.slug) ? group : '', item?.stock?.quantity ?? null),
    };
  });
  const total = rows.reduce((sum, r) => (r.amount ? sum + BigInt(r.amount) : sum), 0n).toString();
  // v12 phase 11b: what the sales take off the shown lines (a guide, as every price here; the ERP prices the order)
  const saleOff = rows.reduce((sum, r) => (r.amount && r.listUnit ? sum + (BigInt(r.listUnit) - BigInt(r.unit)) * BigInt(r.quantity) : sum), 0n).toString();
  // v12 phase 10: the product the cart's last answer put in, told once to the statistics service (`saleEvents.server.ts`)
  const added = addedOf(request);
  const sale = addSale(added, rows);
  // 11d: the page names the group by its Persian title only (its Latin code stays on the server)
  const page = { rows, total, saleOff, groupLabel: buyer ? groupPriceLabel(buyer.title) : '', sale, siteUrl: siteEnv().siteUrl, text: await fixedText('fixed-cart') };
  return added ? data(page, { headers: { 'Set-Cookie': clearAddedCookie() } }) : page;
}

/** the buyer's own cart, address or order: never kept by a browser or a cache in between */
export const headers = () => ({ 'Cache-Control': 'no-store' });

export function meta({ data, matches }: Route.MetaArgs) {
  return [...pageMeta({ matches, ...fixedHead(data?.text, { title: 'سبد خرید', description: 'سبد خرید پاپیتال' }), path: '/cart', siteUrl: data?.siteUrl ?? '' }), { name: 'robots', content: 'noindex' }];
}

export async function action({ request }: Route.ActionArgs) {
  if (!sameSite(request)) return crossSite();
  const settings = await publicSettings();
  if (!settings.ordering) throw new Response('پیدا نشد', { status: 404 });
  const form = await request.formData();
  const intent = String(form.get('intent') ?? '');
  const slug = String(form.get('slug') ?? '');
  const quantity = formQuantity(form.get('quantity'));
  let change: CartChange;
  if (intent === 'remove' || (intent === 'set' && quantity === 0)) change = { kind: 'remove', slug };
  else if ((intent === 'add' || intent === 'set') && quantity >= 1) change = { kind: intent, slug, quantity };
  else return { error: 'تعداد را درست بنویسید.' };
  // only a product the shop sells goes in (a missing one is still removable)
  if (change.kind !== 'remove' && !(await productBySlug(slug))) return { error: 'این محصول دیگر روی سایت نیست.' };
  const before = cartOf(request);
  const next = changeCart(before, change);
  const cookie = next && cartCookie(next);
  if (!cookie) return { error: CART_FULL };
  const headers = new Headers({ 'Set-Cookie': cookie });
  // how many of the product went in (the line's cap may have taken less than was asked), for the statistics event
  const went = change.kind === 'add' ? (next?.find(l => l.slug === slug)?.quantity ?? 0) - (before.find(l => l.slug === slug)?.quantity ?? 0) : 0;
  if (went > 0) headers.append('Set-Cookie', addedCookie({ slug, quantity: went }));
  return redirect('/cart', { headers });
}

export default function CartPage({ loaderData, actionData }: Route.ComponentProps) {
  const { rows, total, saleOff, groupLabel, sale } = loaderData;
  useSaleEvent(sale?.event ?? null, sale?.key ?? '');
  const busy = useNavigation().state === 'submitting';
  const blocked = rows.some(r => r.gone || r.stock?.status === 'out' || r.quantity > r.limit);

  return (
    <div className="mx-auto max-w-3xl px-4 pt-6 pb-16 lg:pt-10">
      <h1 className="text-2xl font-extrabold lg:text-3xl">{fixedTitle(loaderData.text, 'سبد خرید')}</h1>
      <div className="tile-rule mt-4 w-24" aria-hidden />
      <FixedIntro text={loaderData.text} className="mt-4 text-muted-foreground" />
      <div className="mt-6"><FormError message={(actionData as { error?: string } | undefined)?.error} /></div>

      {rows.length === 0 ? (
        // site design piece 8c: like every other empty list of the shop, from the start side
        <div className="mt-6 space-y-4 leading-7">
          <p className="text-muted-foreground">سبد خرید شما خالی است.</p>
          <Link to="/products" className="inline-flex min-h-12 items-center justify-center rounded-control bg-primary px-6 font-bold text-primary-foreground hover:bg-primary/90">دیدن محصولات</Link>
        </div>
      ) : (
        <>
          {groupLabel ? <p className="mt-6 rounded-control border border-border bg-card px-4 py-3 text-sm leading-7">{`کالاهایی که در خرید عمدهٔ شما هستند با ${groupLabel} نشان داده شده‌اند.`}</p> : null}
          <ul className="mt-6 divide-y divide-border border-y border-border">
            {rows.map(row => (
              <li key={row.slug} className="flex gap-4 py-5">
                <div className="w-24 shrink-0 overflow-hidden rounded-surface border border-border sm:w-28">
                  <ProductImage image={row.cover} sizes="112px" />
                </div>
                <div className="min-w-0 flex-1 space-y-2">
                  {row.gone ? (
                    <p className="font-bold text-destructive">این محصول دیگر روی سایت نیست؛ آن را از سبد بردارید.</p>
                  ) : (
                    <>
                      <Link to={productPath(row.slug)} className="line-clamp-2 font-bold leading-7 hover:underline">{row.name}</Link>
                      <p className="text-sm text-muted-foreground">
                        {formatPrice(row.unit)}{row.wholesale ? ` (${groupLabel})` : row.notForGroup ? ' (در خرید عمدهٔ شما نیست)' : ''}
                        {row.listUnit ? <> <span className="sr-only">قیمت پیش از حراج: </span><del>{formatPrice(row.listUnit)}</del>{` (حراج تا ${faDay(row.saleEnd)})`}</> : null}
                      </p>
                      {row.stock?.status === 'out' ? <p className="text-sm font-bold text-destructive">فعلاً ناموجود؛ آن را از سبد بردارید.</p>
                        : row.quantity > row.limit ? (
                          <p className="text-sm font-bold text-destructive">
                            {row.byStock
                              ? `فقط ${faNumber(row.limit)} عدد موجود است؛ تعداد را کم کنید.`
                              : `در خرید تکی از هر کالا حداکثر ${faNumber(row.limit)} عدد سفارش داده می‌شود؛ تعداد را کم کنید.`}
                          </p>
                        ) : null}
                    </>
                  )}
                  <div className="flex flex-wrap items-center gap-3">
                    {!row.gone ? (
                      <Form method="post" className="flex items-center rounded-control border border-border" replace preventScrollReset>
                        <input type="hidden" name="slug" value={row.slug} />
                        <input type="hidden" name="intent" value="set" />
                        <button type="submit" name="quantity" value={row.quantity - 1} disabled={busy} aria-label="یکی کمتر" className="flex size-11 items-center justify-center disabled:opacity-50">
                          <Minus className="size-4" aria-hidden />
                        </button>
                        <span className="min-w-8 text-center font-bold" aria-label={`تعداد ${faNumber(row.quantity)}`}>{faNumber(row.quantity)}</span>
                        <button type="submit" name="quantity" value={row.quantity + 1} disabled={busy || row.quantity >= row.limit} aria-label="یکی بیشتر" className="flex size-11 items-center justify-center disabled:opacity-50">
                          <Plus className="size-4" aria-hidden />
                        </button>
                      </Form>
                    ) : null}
                    <Form method="post" replace preventScrollReset>
                      <input type="hidden" name="slug" value={row.slug} />
                      <button type="submit" name="intent" value="remove" disabled={busy} className="flex min-h-11 items-center gap-1 px-2 text-sm text-muted-foreground hover:text-destructive">
                        <Trash2 className="size-4" aria-hidden />برداشتن
                      </button>
                    </Form>
                    {row.amount ? <p className="ms-auto font-bold">{formatPrice(row.amount)}</p> : null}
                  </div>
                </div>
              </li>
            ))}
          </ul>
          {saleOff !== '0' ? (
            <div className="mt-6 space-y-1">
              <p className="flex justify-between gap-3"><span>جمع کالاها</span><span>{formatPrice((BigInt(total) + BigInt(saleOff)).toString())}</span></p>
              <p className="flex justify-between gap-3 text-brand"><span>تخفیف حراج</span><span className="font-bold">− {formatPrice(saleOff)}</span></p>
            </div>
          ) : null}
          <div className={`${saleOff !== '0' ? 'mt-2' : 'mt-6'} flex items-center justify-between text-lg`}>
            <span>{saleOff !== '0' ? 'جمع پس از حراج' : 'جمع کالاها'}</span>
            <span className="text-xl font-extrabold">{formatPrice(total)}</span>
          </div>
          <p className="mt-2 text-sm leading-7 text-muted-foreground">هزینهٔ ارسال در مرحلهٔ بعد، با استان شما، حساب می‌شود. تا ثبت سفارش چیزی برای شما کنار گذاشته نمی‌شود.</p>
          {blocked ? (
            <p className="mt-6 text-center font-bold text-destructive">برای ادامه، کالای ناموجود را از سبد بردارید یا تعداد را کم کنید.</p>
          ) : (
            <Link to="/checkout" className="mt-6 flex min-h-13 w-full items-center justify-center rounded-control bg-primary px-6 text-lg font-bold text-primary-foreground hover:bg-primary/90">ادامهٔ خرید و ثبت نشانی</Link>
          )}
        </>
      )}
    </div>
  );
}
