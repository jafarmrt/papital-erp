import type { StorefrontProductCard } from './storefrontContracts.js';

/**
 * v12 phase 12c (start plan V12_SITE_NEXT_START_PLAN.md §9.4): «علاقه‌مندی‌ها», one contract for the server, the ERP and
 * the site app (`AGENTS.md` §6.5). A buyer account keeps up to `WISHLIST_MAX` products; the site names each by its
 * address name (slug). The switch «علاقه‌مندی‌ها روی سایت باشد» is off by default (`AGENTS.md` §1.9b): until the shop
 * turns it on the site shows no heart, no «علاقه‌مندی‌های من» and no «اخیراً دیده‌اید», and the API's wishlist routes are 404.
 */
export const STOREFRONT_WISHLIST_SETTING_KEYS = { enabled: 'sf_wishlist_enabled' } as const;

/** The products one account keeps at most */
export const WISHLIST_MAX = 200;

/** v12 phase 12c: «اخیراً دیده‌اید» keeps the last this many products a visitor saw, in their own browser only */
export const RECENTLY_VIEWED_MAX = 12;

/** One kept product: its card as anyone sees it while it is on the site, else only its name and «دیگر روی سایت نیست» */
export interface StorefrontWishlistEntry {
  slug: string;
  name: string;
  /** null once the product is no longer on the site (unpublished, no retail price, no longer a live finished product) */
  card: StorefrontProductCard | null;
  /**
   * When the buyer kept it (the buyer's own data): with the address, it names one product gone from the site for its
   * «برداشتن» (`DELETE /account/wishlist/:slug?kept=`), as two gone products may have had the same address
   */
  keptAt: string;
}
/** The longest `keptAt` the Storefront API takes back, and the characters it may hold */
export const WISHLIST_KEPT_AT_MAX = 40;
export const WISHLIST_KEPT_AT_PATTERN = /^[0-9TZ:. +-]+$/;

/** `GET /account/wishlist`: the account's kept products, the newest first */
export interface StorefrontWishlist {
  data: StorefrontWishlistEntry[];
  max: number;
}

/** `GET /account/wishlist/saved`, and the answer of adding or removing one: the address names of the account's kept products */
export interface StorefrontWishlistSaved {
  slugs: string[];
  max: number;
}
