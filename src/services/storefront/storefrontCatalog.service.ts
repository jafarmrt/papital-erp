import { and, eq, inArray } from 'drizzle-orm';
import { orm, type DbExecutor } from '../../db/drizzle.js';
import { items, mediaAssets, storefrontProducts } from '../../db/schema.js';
import { NotFoundError } from '../../errors/customErrors.js';
import { mediaFilePath } from '../../lib/media/mediaPaths.js';
import { searchNearness, searchRank, searchTextsOf, searchWords, type SearchTexts } from '../../lib/storefront/storefrontSearch.js';
import { maxOrderQuantity, stockStatusOf, storefrontDesignKey } from '../../lib/storefront/storefrontRules.js';
import type {
  StorefrontCatalogPage, StorefrontFacet, StorefrontImage, StorefrontProductCard, StorefrontProductDetail, StorefrontPublicSettings,
  StorefrontStock,
} from '../../lib/storefront/storefrontContracts.js';
import { storefrontSellable } from './storefrontStock.js';
import { storefrontSettingValues } from './storefrontSettings.service.js';
import type { StorefrontSettingsInput } from '../../lib/storefront/storefrontContracts.js';
import { listShippingMethods } from './storefrontShipping.service.js';
import { compareAtOf, imagesOf, pricesOf } from './storefrontItemData.js';
import { smsLoginOn } from './storefrontSmsSettings.service.js';
import { emailCodesOn } from './storefrontEmailOtp.service.js';
import { keptOnSale, keptStock } from './storefrontOnSaleCache.js';
import { catalogFilterCounts, filteredItems, needsAllStock, type CatalogFilterItem } from '../../lib/storefront/storefrontCatalogFilters.js';
import { bestSaleOf, saleCovers, type LiveSale, type SalePrice } from '../../lib/storefront/storefrontSaleRules.js';
import { salesToday } from './storefrontSaleLive.js';
import { wishlistOn } from './storefrontWishlistSwitch.js';
import { bestsellerOrder, soldInLast } from './storefrontBestsellers.js';
import type { BestsellerDays } from '../../lib/storefront/storefrontPageParts.js';
import { stockAlertsOn } from './storefrontStockAlertSwitch.js';
import { stockAlertsReachable } from './storefrontStockAlertChannel.js';
import { reviewsOn } from './storefrontReviewSwitch.js';
import { hiddenCollectionNames, publicCollectionPlaceOrder } from './storefrontCollectionPlaces.js';
import { ratingsOf } from './storefrontReviewRatings.js';
import type { StorefrontRating } from '../../lib/storefront/storefrontReviewContracts.js';

type Ratings = ReadonlyMap<number, StorefrontRating>;

/**
 * v11 phase 8.1 (package 18): what the Storefront API answers the site app, read only. An item is on the site while its
 * storefront row is published, it is a live finished product and it has a rial price in the retail list of the settings;
 * one that loses its price leaves the site at once (start plan decision 3). The set of such items is small (the shop has
 * tens to a few hundred products), so it is read whole, filtered and sorted here, and only the page's stock and covers
 * are read. Stock is the sellable quantity of the site's warehouse (a setting, decision 5), shown as موجود / تعداد کم /
 * ناموجود with the settings' threshold, and the number of units only when the settings say so (decision 4).
 */
export const CATALOG_PAGE_MAX = 60;
export const CATALOG_SORTS = ['default', 'newest', 'price_asc', 'price_desc'] as const;
export type CatalogSort = typeof CATALOG_SORTS[number];

export interface CatalogQuery {
  page: number;
  limit: number;
  q: string;
  collection: string;
  category: string;
  sort: CatalogSort;
  /** v12 phase 12a (start plan §9.2): the list's filters; '' / false = none */
  minPrice?: string;
  maxPrice?: string;
  inStock?: boolean;
  onSale?: boolean;
  color?: string;
  material?: string;
  /** answer every filter choice with its count (`filters`) */
  facets?: boolean;
}

export interface OnSale {
  itemId: number;
  slug: string;
  sku: string;
  name: string;
  category: string;
  /** every collection the item carries: what a sale, a «صفحهٔ ویژه» or a buyer group of a collection is matched by */
  collections: string[];
  /**
   * collections piece 12-3: the collections a visitor may be told of, those with «نمایش در سایت» off left out; every list,
   * card, filter, search and link of the site reads these, never `collections`
   */
  shownCollections: string[];
  sortOrder: number;
  description: string;
  material: string;
  size: string;
  color: string;
  weight: number | null;
  designYear: number | null;
  seoTitle: string;
  seoDescription: string;
  /** storefrontDesignKey: items with the same key share a design («از همین طرح»); the key itself is never sent */
  designKey: string;
  /** what a guest or a retail account pays now: the retail list's price, less the sale on it (v12 phase 11b) */
  retailPrice: string;
  /**
   * v12 phase 10h: «قیمت پیش از تخفیف» and its «٪», only while above `retailPrice`; shown only, never read by an order.
   * v12 phase 11b (§8.3 item 3): while a sale is on the item they are the retail list's price and the sale's «٪» instead.
   */
  compareAtPrice: string | null;
  discountPercent: number | null;
  /** v12 phase 11b: the item's price in the retail list (the base a sale is taken from), whole rials */
  listPrice: string;
  /** v12 phase 11b: the retail sale on the item today (guests and retail accounts), or null */
  sale: SalePrice | null;
  /**
   * Site review fix 4a: when the item came on the site (its row of «کالاهای سایت» was made), for «تازه‌ترین»; never sent.
   * A server time as PostgreSQL writes it (UTC), so two compare as text.
   */
  onSiteSince: string;
}

/** Every item the site offers now, in the shop's own order */
async function itemsOnSale(
  executor: DbExecutor, settings: StorefrontSettingsInput, slug?: string, slugs?: string[], sales?: readonly LiveSale[],
): Promise<OnSale[]> {
  const conditions = [eq(storefrontProducts.isPublished, 1), eq(items.isDeleted, 0), eq(items.type, 'product')];
  if (slug !== undefined) conditions.push(eq(storefrontProducts.slug, slug));
  if (slugs !== undefined) {
    if (slugs.length === 0) return [];
    conditions.push(inArray(storefrontProducts.slug, slugs));
  }
  const rows = await executor.select({
    itemId: items.id, slug: storefrontProducts.slug, sku: items.code, name: items.name, category: items.category,
    collections: items.collections, sortOrder: storefrontProducts.sortOrder, description: items.productDescription,
    material: items.material, size: items.size, color: items.color, weight: items.weight, designYear: items.designYear,
    seoTitle: storefrontProducts.seoTitle, seoDescription: storefrontProducts.seoDescription, transferCode: items.transferCode,
    compareAt: storefrontProducts.compareAtPrice, onSiteSince: storefrontProducts.createdAt,
  }).from(storefrontProducts).innerJoin(items, eq(items.id, storefrontProducts.itemId)).where(and(...conditions));
  if (rows.length === 0) return [];
  const ids = rows.map(r => r.itemId);
  const retail = await pricesOf(executor, ids, settings.retailPriceList);
  const live = sales ?? await salesToday(executor);
  const hidden = await hiddenCollectionNames(executor);
  const out: OnSale[] = [];
  for (const { transferCode, compareAt, ...r } of rows) {
    const listPrice = retail.get(r.itemId);
    if (!listPrice) continue;
    const category = r.category ?? '';
    const collections = r.collections ?? [];
    // a guest's or a retail account's sale: only the sales open to retail buyers (every sale is)
    const sale = bestSaleOf(live, { itemId: r.itemId, category, collections }, listPrice, null);
    out.push({
      ...r, category, collections, shownCollections: hidden.size === 0 ? collections : collections.filter(name => !hidden.has(name)), description: r.description ?? '', material: r.material ?? '',
      size: r.size ?? '', color: r.color ?? '', weight: r.weight ?? null, designKey: storefrontDesignKey(transferCode, r.sku),
      retailPrice: sale?.price ?? listPrice, listPrice, sale,
      // while a sale is on, the struck price is the base and the «٪» the sale's (10h's own price before is not shown)
      ...(sale ? { compareAtPrice: listPrice, discountPercent: sale.percent } : compareAtOf(compareAt, listPrice)),
    });
  }
  return out.sort((a, b) => (a.sortOrder - b.sortOrder) || (a.itemId - b.itemId));
}

/**
 * v11 phase 8.2a: the items of a cart as the site offers them now (published, a live finished product, priced in the
 * retail list), read in the order's transaction; an item missing from the answer is not on sale
 */
export async function orderableItems(
  executor: DbExecutor, settings: StorefrontSettingsInput, slugs: string[], sales?: readonly LiveSale[],
): Promise<Map<string, OnSale>> {
  return new Map((await itemsOnSale(executor, settings, undefined, slugs, sales)).map(item => [item.slug, item]));
}

/**
 * v12 phase 7 (site review 1.4): every item on the site for the public reads, kept a few seconds
 * (`storefrontOnSaleCache.ts`); never for an order, a quote or a price a buyer pays
 */
const publicOnSale = (settings: StorefrontSettingsInput): Promise<readonly OnSale[]> =>
  keptOnSale(settings.retailPriceList, () => itemsOnSale(orm, settings));

/** v12 phase 9c: the items on the site now for a public read that only names them (the menus' product links), kept a few seconds */
export async function publicItemsOnSale(): Promise<readonly OnSale[]> {
  return publicOnSale(await storefrontSettingValues(orm));
}

/** collections piece 12-3: the collections the site may name now (an item on the site, «نمایش در سایت» on), kept as the list is */
export async function shownCollectionNames(): Promise<ReadonlySet<string>> {
  return new Set((await publicItemsOnSale()).flatMap(item => item.shownCollections));
}

/**
 * v12 phase 11b: for a read that only names or counts the items on the site (menus, collections, campaigns, the sales'
 * own list), no sale is read: their prices are then the list's, and such a read never shows one
 */
export const NO_SALES: readonly LiveSale[] = Object.freeze([]);

/** v11 phase 8.2b: every item the site offers now, to price for a buyer group */
export async function catalogItems(executor: DbExecutor, settings: StorefrontSettingsInput, sales?: readonly LiveSale[]): Promise<OnSale[]> {
  return itemsOnSale(executor, settings, undefined, undefined, sales);
}

const compareRial = (a: string, b: string) => {
  const x = BigInt(a);
  const y = BigInt(b);
  return x < y ? -1 : x > y ? 1 : 0;
};

/**
 * `inStock`: whether a buyer can take the item now (in stock or few left); site design piece 7 puts the rest last in
 * «پیشنهاد ما». `rankOf`: in a search, the items that answer it by their name come before the others (`searchRank`).
 */
function sorted<T extends OnSale>(list: readonly T[], sort: CatalogSort, inStock: (itemId: number) => boolean, rankOf: (item: T) => number): readonly T[] {
  // site review fix 4a: the last to come on the site first (the item's number only between two of the same moment)
  if (sort === 'newest') return [...list].sort((a, b) => (a.onSiteSince < b.onSiteSince ? 1 : a.onSiteSince > b.onSiteSince ? -1 : b.itemId - a.itemId));
  if (sort === 'price_asc') return [...list].sort((a, b) => compareRial(a.retailPrice, b.retailPrice) || (a.itemId - b.itemId));
  if (sort === 'price_desc') return [...list].sort((a, b) => compareRial(b.retailPrice, a.retailPrice) || (a.itemId - b.itemId));
  // the shop's order, the items out of stock after the rest, each part in that order
  const place = (item: T) => rankOf(item) * 2 + (inStock(item.itemId) ? 0 : 1);
  return list.map(item => ({ item, at: place(item) })).sort((a, b) => a.at - b.at).map(row => row.item);
}

/** An item's search texts, made once for each kept list (`keptOnSale` gives the same rows for a few seconds) */
const searchTextsMade = new WeakMap<OnSale, SearchTexts>();
const NO_TEXTS = searchTextsOf({ name: '', sku: '', category: '', shownCollections: [], color: '', material: '', description: '' });
function searchTexts(item: OnSale): SearchTexts {
  const made = searchTextsMade.get(item) ?? searchTextsOf(item);
  searchTextsMade.set(item, made);
  return made;
}

/** v12 (package 6): at most this many «نزدیک‌ترین» products are answered for a search that finds nothing */
export const NEAREST_PRODUCTS_MAX = 8;

function stockOf(sellable: ReadonlyMap<number, number>, itemId: number, settings: StorefrontSettingsInput): StorefrontStock {
  const units = sellable.get(itemId) ?? 0;
  return { status: stockStatusOf(units, settings.lowStockThreshold), quantity: settings.stockDisplay === 'count' ? maxOrderQuantity(units) : null };
}

/** `photos`: the item's first photos, the cover first (`imagesOf` with `forCards`); the card takes the first two */
function cardOf(item: OnSale, stock: StorefrontStock, photos: readonly StorefrontImage[], ratings: Ratings): StorefrontProductCard {
  const rating = ratings.get(item.itemId);
  const [cover, hover] = photos.map(photo => altOf(photo, item.name));
  return {
    slug: item.slug, sku: item.sku, name: item.name, category: item.category, collections: item.shownCollections,
    retailPrice: item.retailPrice, compareAtPrice: item.compareAtPrice, discountPercent: item.discountPercent,
    saleEndsOn: item.sale?.endsOn ?? null, stock, cover: cover ?? null,
    // site design piece 7: the second photo, shown over the cover under a pointer
    hover: hover ?? null,
    // v12 phase 12e: the small stars, only while the switch is on and the item has an accepted review
    ...(rating ? { rating } : {}),
  };
}

const altOf = (image: StorefrontImage, name: string): StorefrontImage => ({ ...image, alt: image.alt || name });

/**
 * v12 phase 12a: the sellable stock of every item on the site, for a list's «فقط کالاهای موجود» filter and its counts,
 * the bestsellers rows, and (site design piece 7) the «پیشنهاد ما» order that puts those out of stock last; kept with the
 * list a few seconds (`keptStock`). A card's own stock is read fresh below, so for those seconds an item just sold out
 * may still stand among the rest with its «ناموجود» badge, or move between pages: nothing is sold by this count.
 */
async function allSellable(settings: StorefrontSettingsInput, onSale: readonly OnSale[]): Promise<ReadonlyMap<number, number>> {
  const ids = onSale.map(item => item.itemId);
  return keptStock(`${settings.warehouseCode}|${ids.join(',')}`, () => storefrontSellable(orm, ids, settings.warehouseCode));
}

/** The items that hold some of the words of a search, the most first; between two alike, those in stock, then the shop's order */
function nearestItems<T extends OnSale & CatalogFilterItem>(list: readonly T[], words: readonly string[], inStock: (itemId: number) => boolean): T[] {
  return list.map(item => ({ item, near: searchNearness(item.searchTexts, words), out: inStock(item.itemId) ? 0 : 1 }))
    .filter(row => row.near > 0).sort((a, b) => b.near - a.near || a.out - b.out).slice(0, NEAREST_PRODUCTS_MAX).map(row => row.item);
}

export async function catalogPage(query: CatalogQuery): Promise<StorefrontCatalogPage> {
  const page = Math.max(1, query.page);
  const limit = Math.min(CATALOG_PAGE_MAX, Math.max(1, query.limit));
  const settings = await storefrontSettingValues(orm);
  const onSale = await publicOnSale(settings);
  const filters = {
    collection: query.collection, category: query.category, words: query.q.trim() ? searchWords(query.q) : null, minPrice: query.minPrice ?? '', maxPrice: query.maxPrice ?? '',
    inStock: query.inStock === true, onSale: query.onSale === true, color: query.color ?? '', material: query.material ?? '',
  };
  // site design piece 7: «پیشنهاد ما» reads every item's stock too, to put those out of stock last (kept with the list a few seconds)
  const byShop = query.sort !== 'newest' && query.sort !== 'price_asc' && query.sort !== 'price_desc';
  const units = needsAllStock(filters, query.facets === true) || byShop || filters.words !== null ? await allSellable(settings, onSale) : new Map<number, number>();
  const inStock = (itemId: number) => stockStatusOf(units.get(itemId) ?? 0, settings.lowStockThreshold) !== 'out';
  // collections piece 12-3: the list, its filters and its search know only the collections shown on the site, so a hidden
  // one holds nothing here (its address is then the site's 404) and no search finds an item by its name
  const searchable: Array<OnSale & CatalogFilterItem> = onSale.map(item => ({
    ...item, collections: item.shownCollections, searchTexts: filters.words ? searchTexts(item) : NO_TEXTS,
  }));
  const matching = filteredItems(searchable, filters, inStock);
  const words = filters.words ?? [];
  const pageItems = sorted(matching, query.sort, inStock, item => searchRank(item.searchTexts, words) ?? 0).slice((page - 1) * limit, page * limit);
  const nearest = words.length > 0 && matching.length === 0 ? nearestItems(filteredItems(searchable, { ...filters, words: null }, inStock), words, inStock) : [];
  const ids = [...pageItems, ...nearest].map(i => i.itemId);
  const sellable = await storefrontSellable(orm, ids, settings.warehouseCode);
  const covers = await imagesOf(orm, ids, { forCards: true });
  const ratings = await ratingsOf(orm, ids);
  const card = (item: OnSale) => cardOf(item, stockOf(sellable, item.itemId, settings), covers.get(item.itemId) ?? [], ratings);
  return {
    data: pageItems.map(card),
    total: matching.length, page, limit,
    ...(nearest.length > 0 ? { nearest: nearest.map(card) } : {}),
    ...(query.facets ? { filters: await placedFilterCounts(catalogFilterCounts(searchable, filters, inStock)) } : {}),
  };
}

/**
 * v11 phase 8.5b: the cards of a campaign page: the chosen items still on the site in the given order, or a collection's
 * items in the shop's order; at most `limit`
 */
/** v12 phase 11c: a page's items: chosen ones, a collection's, or those a sale of a category, collection or the whole site covers */
// site design piece 16: or «پرفروش‌ها», the items in stock the most sold in the last days first, then the shop's order
export type CampaignProducts = { itemIds: number[] } | { collection: string } | { sale: Pick<LiveSale, 'scope' | 'itemIds' | 'category' | 'collection'> } | { bestsellers: BestsellerDays };

export async function campaignCards(products: CampaignProducts, limit: number): Promise<StorefrontProductCard[]> {
  const settings = await storefrontSettingValues(orm);
  const onSale = await publicOnSale(settings);
  let chosen: OnSale[];
  if ('bestsellers' in products) {
    // an item no one can buy now is not among them; the stock of every item on the site is read once (kept like the lists')
    const units = await allSellable(settings, onSale);
    chosen = bestsellerOrder(onSale.filter(item => stockOf(units, item.itemId, settings).status !== 'out'), await soldInLast(products.bestsellers));
  } else if ('itemIds' in products) {
    const byId = new Map(onSale.map(item => [item.itemId, item]));
    chosen = products.itemIds.map(id => byId.get(id)).filter((item): item is OnSale => item !== undefined);
  } else if ('sale' in products) {
    chosen = onSale.filter(item => saleCovers(products.sale, item));
  } else {
    chosen = onSale.filter(item => item.collections.includes(products.collection));
  }
  chosen = chosen.slice(0, limit);
  const ids = chosen.map(i => i.itemId);
  const sellable = await storefrontSellable(orm, ids, settings.warehouseCode);
  const covers = await imagesOf(orm, ids, { forCards: true });
  const ratings = await ratingsOf(orm, ids);
  return chosen.map(item => {
    return cardOf(item, stockOf(sellable, item.itemId, settings), covers.get(item.itemId) ?? [], ratings);
  });
}

/**
 * v12 phase 12c: the cards of the items of a buyer's «علاقه‌مندی‌ها» that are on the site now, by item; each exactly the
 * card anyone sees in a list (the retail price, a group's buyer is priced by the site as everywhere else)
 */
export async function cardsOfItems(itemIds: readonly number[]): Promise<Map<number, StorefrontProductCard>> {
  const settings = await storefrontSettingValues(orm);
  const wanted = new Set(itemIds);
  const chosen = (await publicOnSale(settings)).filter(item => wanted.has(item.itemId));
  const ids = chosen.map(i => i.itemId);
  const sellable = await storefrontSellable(orm, ids, settings.warehouseCode);
  const covers = await imagesOf(orm, ids, { forCards: true });
  const ratings = await ratingsOf(orm, ids);
  return new Map(chosen.map((item) => {
    return [item.itemId, cardOf(item, stockOf(sellable, item.itemId, settings), covers.get(item.itemId) ?? [], ratings)];
  }));
}

/** At most this many other items of the same design are shown on a product page */
export const SAME_DESIGN_MAX = 12;

export async function productBySlug(slug: string): Promise<StorefrontProductDetail> {
  const settings = await storefrontSettingValues(orm);
  const [item] = await itemsOnSale(orm, settings, slug);
  if (!item) throw new NotFoundError('محصول پیدا نشد.', undefined, 'STOREFRONT_PRODUCT_NOT_FOUND');
  // v11 phase 8.3 (owner, 2026-11-03): the items that share the transfer code are «هم‌طرح»; the site shows them under that
  // name, not as a field (a standard product code still carries the code in its third part, as on every label)
  const twins = item.designKey
    ? (await publicOnSale(settings)).filter(other => other.designKey === item.designKey && other.itemId !== item.itemId).slice(0, SAME_DESIGN_MAX)
    : [];
  const ids = [item.itemId, ...twins.map(t => t.itemId)];
  const sellable = await storefrontSellable(orm, ids, settings.warehouseCode);
  const ratings = await ratingsOf(orm, ids);
  const images = (await imagesOf(orm, [item.itemId])).get(item.itemId)?.map(image => altOf(image, item.name)) ?? [];
  const twinCovers = twins.length > 0 ? await imagesOf(orm, twins.map(t => t.itemId), { forCards: true }) : new Map<number, StorefrontImage[]>();
  const sameDesign = twins.map(twin => {
    return cardOf(twin, stockOf(sellable, twin.itemId, settings), twinCovers.get(twin.itemId) ?? [], ratings);
  });
  return {
    // the photos are the cover first, so the card's two are the first two of them
    ...cardOf(item, stockOf(sellable, item.itemId, settings), images.slice(0, 2), ratings),
    description: item.description, material: item.material, size: item.size, color: item.color,
    // rounded up like the checkout's cart weight, so a weight-priced row read from the product page is the one the checkout picks
    weightGrams: item.weight !== null && item.weight > 0 ? Math.ceil(item.weight) : null, designYear: item.designYear,
    seoTitle: item.seoTitle, seoDescription: item.seoDescription, images, sameDesign,
  };
}

function facet(values: string[], order: (a: string, b: string) => number = (a, b) => a.localeCompare(b, 'fa')): StorefrontFacet[] {
  const counts = new Map<string, number>();
  for (const value of values) if (value.trim()) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts].map(([name, count]) => ({ name, count })).sort((a, b) => order(a.name, b.name));
}

/** collections piece 12-3: a list's choice of collections in the order of the site's lists («ترتیب نمایش», then by name) */
async function placedFilterCounts<T extends { collections: StorefrontFacet[] }>(counts: T): Promise<T> {
  if (counts.collections.length < 2) return counts;
  const order = await publicCollectionPlaceOrder();
  return { ...counts, collections: [...counts.collections].sort((a, b) => order(a.name, b.name)) };
}

/**
 * The collections and categories that have an item on the site, with their counts; collections piece 12-3: only the
 * collections shown on the site, by «ترتیب نمایش» (the footer, «دسته‌ها», the home page and the sitemap read this order)
 */
export async function catalogFacets(): Promise<{ collections: StorefrontFacet[]; categories: StorefrontFacet[] }> {
  const onSale = await publicOnSale(await storefrontSettingValues(orm));
  return { collections: facet(onSale.flatMap(i => i.shownCollections), await publicCollectionPlaceOrder()), categories: facet(onSale.map(i => i.category)) };
}

/** What the checkout shows: where to pay, the free-shipping threshold, the reservation hours and the active methods */
export async function publicSettings(): Promise<StorefrontPublicSettings> {
  const settings = await storefrontSettingValues(orm);
  const methods = await listShippingMethods(orm, { activeOnly: true });
  return {
    currency: 'IRR',
    payment: { cardNumber: settings.cardNumber, cardHolder: settings.cardHolder, bankName: settings.bankName, iban: settings.iban },
    freeShippingThreshold: settings.freeShippingThreshold,
    reservationHours: settings.reservationHours,
    stockDisplay: settings.stockDisplay,
    whatsapp: settings.whatsappEnabled ? settings.whatsappNumber : '',
    smsLogin: await smsLoginOn(orm),
    emailLogin: await emailCodesOn(orm),
    ordering: settings.enabled && settings.ordersEnabled,
    wishlist: await wishlistOn(orm),
    stockAlerts: await stockAlertsOn(orm),
    stockAlertsReachable: await stockAlertsReachable(orm),
    reviews: await reviewsOn(orm),
    shippingMethods: methods.map(({ id: _id, version: _version, isActive: _active, sortOrder: _sort, ...method }) => method),
  };
}

const MEDIA_FILE = /^([0-9a-f]{64})(-thumb)?\.webp$/;

/** The light (or thumbnail) WEBP of an image of an item on the site (published and priced); any other file is the same 404 */
export async function storefrontMediaFile(file: string): Promise<string> {
  const match = MEDIA_FILE.exec(file);
  const notFound = new NotFoundError('پیدا نشد');
  if (!match) throw notFound;
  const [sha256, thumb] = [match[1], Boolean(match[2])];
  const rows = await orm.select({ itemId: mediaAssets.itemId, lightBytes: mediaAssets.lightBytes, thumbBytes: mediaAssets.thumbBytes })
    .from(mediaAssets)
    .innerJoin(storefrontProducts, eq(storefrontProducts.itemId, mediaAssets.itemId))
    .innerJoin(items, eq(items.id, mediaAssets.itemId))
    .where(and(eq(mediaAssets.sha256, sha256), eq(mediaAssets.isDeleted, 0), eq(mediaAssets.kind, 'image'),
      eq(storefrontProducts.isPublished, 1), eq(items.isDeleted, 0), eq(items.type, 'product')));
  const withFile = rows.filter(r => (thumb ? r.thumbBytes : r.lightBytes) !== null).map(r => Number(r.itemId));
  if (withFile.length === 0) throw notFound;
  const priced = await pricesOf(orm, withFile, (await storefrontSettingValues(orm)).retailPriceList);
  if (!withFile.some(itemId => priced.has(itemId))) throw notFound;
  return mediaFilePath(sha256, thumb ? 'thumb' : 'light', 'webp');
}
