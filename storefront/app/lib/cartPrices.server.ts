import type { StorefrontGroupPrices } from '@erp/storefront/storefrontBuyerContracts';
import { product as productBySlug } from './api.server';
import { accountCall, sessionOf } from './account.server';
import type { CartLine } from './cart.server';
import { lineLimit } from './lineLimit';
import { saleEndOf, wasPriceOf } from './compareAt';
import { groupPricesOf, type GroupPrice } from './groupPrices';

/**
 * The cart's lines as the buyer reads them: each product's price (a group's buyer the group's), its sale, its cap, and
 * the sums. Moved out of the cart page by site review fix 3c, so «ثبت سفارش» shows the same «جمع کالاها» before the
 * methods are quoted. A guide, as every price here: the ERP prices the order again.
 */
export async function cartPrices(request: Request, lines: CartLine[]) {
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
  // site review fix 3c review: the group's prices could not be read (the ERP down, a timeout): a group's buyer would read
  // the shop's prices as if they were theirs, so «ثبت سفارش» shows no sum then
  const pricesUnread = Boolean(prices && prices.status >= 500);
  return { rows, total, saleOff, buyer, pricesUnread };
}
