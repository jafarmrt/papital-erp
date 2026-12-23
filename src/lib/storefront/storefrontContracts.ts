import type { PublishBlocker, ShippingPricing, StockDisplay, StockStatus } from './storefrontRules.js';
import type { StorefrontRating } from './storefrontReviewContracts.js';
import type { FollowUpDayField } from './storefrontOrderFollowUp.js';

/**
 * v11 phase 8.1: the answers of the storefront routes, one contract for the server, the ERP settings tab and the
 * storefront app (`AGENTS.md` §6.5). Amounts are rial decimal strings; '' means «not set».
 */

/** The settings keys of package 18 in `app_settings` */
export const STOREFRONT_SETTING_KEYS = {
  cardNumber: 'sf_card_number',
  cardHolder: 'sf_card_holder',
  bankName: 'sf_bank_name',
  iban: 'sf_iban',
  freeShippingThreshold: 'sf_free_shipping_threshold',
  reservationHours: 'sf_reservation_hours',
  retailPriceList: 'sf_retail_price_list',
  wholesalePriceList: 'sf_wholesale_price_list',
  lowStockThreshold: 'sf_low_stock_threshold',
  stockDisplay: 'sf_stock_display',
  warehouseCode: 'sf_warehouse',
  whatsappNumber: 'sf_whatsapp_number',
  whatsappEnabled: 'sf_whatsapp_enabled',
  version: 'sf_settings_version',
  apiKeySha256: 'sf_api_key_sha256',
  apiKeyHint: 'sf_api_key_hint',
  apiKeyCreatedAt: 'sf_api_key_created_at',
  enabled: 'sf_enabled',
  logo: 'sf_logo',
  favicon: 'sf_favicon',
  brandVersion: 'sf_brand_version',
  ordersEnabled: 'sf_orders_enabled',
  treasuryAccountId: 'sf_treasury_account',
  openOrdersPerPhone: 'sf_open_orders_per_phone',
  approvalHours: 'sf_approval_hours',
  lateReceiptDays: 'sf_late_receipt_days',
  receiptReminderDays: 'sf_receipt_reminder_days',
  receiptEndDays: 'sf_receipt_end_days',
  refundDays: 'sf_refund_days',
} as const;

export interface StorefrontSettingsInput {
  cardNumber: string;
  cardHolder: string;
  bankName: string;
  iban: string;
  /** rial; '' = no free shipping */
  freeShippingThreshold: string;
  reservationHours: number;
  retailPriceList: string;
  wholesalePriceList: string;
  /** at most this many units reads «تعداد کم»; 0 = never */
  lowStockThreshold: number;
  stockDisplay: StockDisplay;
  /** the warehouse whose sellable stock the site sells; '' = the WooCommerce shop warehouse (start plan decision 5) */
  warehouseCode: string;
  /** the shop's WhatsApp number, international digits (98…); '' = none */
  whatsappNumber: string;
  /** whether the site shows the «سفارش در واتس‌اپ» button and link (start plan 8.3, owner's answer 2) */
  whatsappEnabled: boolean;
  /** the Storefront API answers only while this is on (default off: nothing of the ERP changes until the owner turns it on) */
  enabled: boolean;
  /** v11 phase 8.2a: the site takes orders only while this is on too (default off, so the catalog can go live first) */
  ordersEnabled: boolean;
  /** the treasury account (bank) a confirmed card-to-card payment is received into; 0 = not chosen (confirming is refused) */
  treasuryAccountId: number;
  /** the unpaid orders one phone number may hold at once */
  openOrdersPerPhone: number;
  /** v12 phase 8b (site review 2.7): the hours an «به حساب» order waits for a colleague's confirmation; absent keeps the stored */
  approvalHours?: number;
  /** v12: how long after an order ended by itself its buyer may still send a receipt (days, 0 = not); absent keeps the stored */
  lateReceiptDays?: number;
  /** v12: the days a receipt waits before the colleagues are reminded of it; absent keeps the stored */
  receiptReminderDays?: number;
  /** v12: the days after that reminder at which the order ends and its items are free again (0 = never); absent keeps the stored */
  receiptEndDays?: number;
  /** v12: the days a refund stays open before the colleagues are reminded of it; absent keeps the stored */
  refundDays?: number;
  version: number;
}

/** The settings as the server reads them: every value present */
export type StorefrontSettingValues = StorefrontSettingsInput & { approvalHours: number } & Record<FollowUpDayField, number>;

/**
 * Where the money of the site goes: changing any of these needs the treasury key besides `storefront.manage`, and the system
 * admins are told. A save that leaves them as they are needs neither.
 */
export const STOREFRONT_MONEY_FIELDS = ['cardNumber', 'cardHolder', 'bankName', 'iban', 'treasuryAccountId'] as const satisfies ReadonlyArray<keyof StorefrontSettingsInput>;
export const STOREFRONT_MONEY_PERMISSION = 'accounting.treasury';
/** Orders are on and the receiving account was closed since: the save is refused, and the form says so before it is sent */
export const STOREFRONT_ACCOUNT_CLOSED_MESSAGE = 'حسابی که پول سفارش‌های سایت در آن ثبت می‌شد دیگر قابل استفاده نیست. تا کسی با مجوز «عملیات خزانه‌داری» حساب دیگری انتخاب نکند، این تنظیمات فقط با خاموش کردن «سایت سفارش می‌گیرد» ذخیره می‌شود.';
/** Making the key of the site app stops the site until the new one is on its server, so it has a permission of its own */
export const STOREFRONT_KEY_PERMISSION = 'storefront.key';

/** `bankCode`: the bank read from the account's own Sheba, card or bank name ('' = not recognised), for `siteBankWarning` */
export interface StorefrontTreasuryAccount { id: number; title: string; bankName: string; bankCode: string }

export interface StorefrontSettingsView extends StorefrontSettingValues {
  /** the configured price lists the two price list fields choose from */
  priceLists: string[];
  /** the active warehouses the warehouse field chooses from */
  warehouses: Array<{ code: string; name: string }>;
  /** the active rial bank accounts with a ledger account the treasury account field chooses from */
  treasuryAccounts: StorefrontTreasuryAccount[];
  /** the warehouse the site sells from now (the setting, or the shop warehouse it falls back to) */
  effectiveWarehouseCode: string;
  apiKey: { configured: boolean; hint: string; createdAt: string | null };
  brand: StorefrontBrandView;
}

/** v11 phase 8.3: the site's own logo and browser icon (data URLs, '' = none) */
export interface StorefrontBrandView {
  logo: string;
  favicon: string;
  /** true while the site has no logo of its own and shows the company logo of the general settings */
  usesCompanyLogo: boolean;
  version: number;
}

/** `GET /api/storefront/v1/brand`: what the site shows; the logo falls back to the company logo */
export interface StorefrontPublicBrand {
  logo: string;
  favicon: string;
}

export interface ShippingRateRow {
  /** '' = every other province */
  province: string;
  /** null = no upper bound */
  maxWeightGrams: number | null;
  rate: string;
}

export interface ShippingMethodInput {
  code: string;
  title: string;
  description: string;
  pricing: ShippingPricing;
  flatRate: string;
  isActive: boolean;
  isFreeShippingEligible: boolean;
  sortOrder: number;
  rates: ShippingRateRow[];
}

export interface ShippingMethodRow extends ShippingMethodInput {
  id: number;
  version: number;
}

export interface StorefrontProductAdminRow {
  itemId: number;
  code: string;
  name: string;
  category: string;
  collections: string[];
  hasCover: boolean;
  retailPrice: string | null;
  sellable: number;
  published: boolean;
  slug: string;
  seoTitle: string;
  seoDescription: string;
  sortOrder: number;
  /** null while the item has no storefront row yet */
  version: number | null;
  blocker: PublishBlocker | null;
  /** v12 phase 10h: the stored «قیمت پیش از تخفیف» in whole rials, null = none */
  compareAtPrice: string | null;
  /** the «٪» the site shows beside it; null when the site does not show it (no retail price, or not above it) */
  discountPercent: number | null;
  /** v12 phase 12c: how many buyer accounts keep the item in «علاقه‌مندی‌ها» now */
  wishlisted: number;
}

export interface StorefrontProductAdminPage {
  data: StorefrontProductAdminRow[];
  total: number;
  publishedCount: number;
  page: number;
  limit: number;
  /** v12 phase 12c: «علاقه‌مندی‌ها روی سایت باشد» */
  wishlistEnabled: boolean;
}

export interface StorefrontProductInput {
  published: boolean;
  slug: string;
  seoTitle: string;
  seoDescription: string;
  sortOrder: number;
  /** 0 for an item without a storefront row */
  version: number;
  /**
   * v12 phase 10h: «قیمت پیش از تخفیف» in whole rials, null = none, left out = as it is. Changing it also needs
   * `products.edit_price` (start plan §7.5 proposal 8).
   */
  compareAtPrice?: string | null;
}

export interface StorefrontImage {
  /** the file key; the light version is `GET /api/storefront/v1/media/<sha256>.webp`, the thumbnail `…/<sha256>-thumb.webp` */
  sha256: string;
  width: number | null;
  height: number | null;
  alt: string;
  isCover: boolean;
}

export interface StorefrontStock {
  status: StockStatus;
  /**
   * the whole units a buyer may order, only when the settings show the count; null otherwise, so the status display
   * does not give the count away. The order step checks the stock again either way.
   */
  quantity: number | null;
}

export interface StorefrontProductCard {
  slug: string;
  sku: string;
  name: string;
  category: string;
  collections: string[];
  /**
   * the retail price only: the wholesale price is never on the public catalog; it comes with the approved wholesale
   * buyer's sign-in in a later step (start plan, B2B)
   */
  retailPrice: string;
  /**
   * v12 phase 10h: «قیمت پیش از تخفیف», shown struck through beside the price, and its «٪» as the server reckons it
   * (whole percent rounded down, at least 1); both null unless the item has one above `retailPrice`. Shown only: the
   * price a buyer pays is `retailPrice` (or their group's price), and no order reads these.
   */
  compareAtPrice: string | null;
  discountPercent: number | null;
  /**
   * v12 phase 11b: the last day of the sale on the item (a Tehran day, `YYYY-MM-DD`), null when none is on it. While a
   * sale is on, `retailPrice` is the sale's price and `compareAtPrice` and `discountPercent` the price it is taken from
   * and its «٪». Nothing else of a sale (its name, id, groups, a sale yet to start or one turned off) is sent.
   */
  saleEndsOn: string | null;
  stock: StorefrontStock;
  cover: StorefrontImage | null;
  /**
   * site design piece 7: the item's second photo in the order its product page shows them (the cover, then the library's
   * order), shown over the cover while a pointer is on the card; null when the item has one photo. Nothing new leaves:
   * the product page already shows every photo.
   */
  hover: StorefrontImage | null;
  /** v12 phase 12e: the average of the accepted reviews and their count; absent while there is none or the switch is off */
  rating?: StorefrontRating;
}

export interface StorefrontProductDetail extends StorefrontProductCard {
  description: string;
  material: string;
  size: string;
  color: string;
  weightGrams: number | null;
  designYear: number | null;
  seoTitle: string;
  seoDescription: string;
  images: StorefrontImage[];
  /**
   * other items on the site with the same design (storefrontDesignKey: the transfer code of the item card, else the third
   * part of the product code), in the shop's order; no separate design field is sent
   */
  sameDesign: StorefrontProductCard[];
}

/**
 * v11 phase 8.5b: `GET /api/storefront/v1/feed`, every item on the site with what a product feed (Google Merchant and the
 * price-comparison sites) needs: the fields its own page already shows, and no more
 */
export interface StorefrontFeedItem extends Omit<StorefrontProductCard, 'cover' | 'hover' | 'stock'> {
  /** the page's description (its search description, else the product description), at most FEED_DESCRIPTION_MAX */
  description: string;
  material: string;
  color: string;
  inStock: boolean;
  /** the cover first, at most FEED_IMAGES_MAX */
  images: StorefrontImage[];
  /**
   * v12 phase 10c: an ISO instant in UTC ('' = unknown): the latest recorded change of the item's row of the site, its
   * images or its price on the site. The sitemap writes its day as `lastmod`.
   */
  updatedAt: string;
}

export interface StorefrontCatalogPage {
  data: StorefrontProductCard[];
  total: number;
  page: number;
  limit: number;
  /** v12 phase 12a: only when the read asks for it (`facets=1`): every choice of the list's filters and its count */
  filters?: StorefrontCatalogFilters;
  /**
   * v12 (package 6): only when a search finds nothing: the products under the list's other filters that hold some of its
   * words (`searchNearness`), at most `NEAREST_PRODUCTS_MAX`; the same cards as `data`. An older ERP sends none.
   */
  nearest?: StorefrontProductCard[];
}

/**
 * v12 phase 12a (start plan §9.2): the choices of a product list's filters, each counted under the list's other filters
 * (`storefrontCatalogFilters.ts`). Colour and material are the fields a product page already shows; nothing new about
 * an item leaves the ERP.
 */
export interface StorefrontCatalogFilters {
  collections: StorefrontFacet[];
  categories: StorefrontFacet[];
  colors: StorefrontFacet[];
  materials: StorefrontFacet[];
  /** how many of the list are «موجود» or «تعداد کم» */
  inStock: number;
  /** how many of the list have a retail sale today */
  onSale: number;
  /** the lowest and the highest price the list shows, whole rials; null for an empty list */
  price: { min: string; max: string } | null;
}

export interface StorefrontFacet {
  name: string;
  count: number;
}

export interface StorefrontPublicSettings {
  currency: 'IRR';
  payment: { cardNumber: string; cardHolder: string; bankName: string; iban: string };
  freeShippingThreshold: string;
  reservationHours: number;
  stockDisplay: StockDisplay;
  /** the WhatsApp number the site links to; '' while the button is off or no number is set */
  whatsapp: string;
  /** v11 phase 8.4b: sign-in and sign-up take an SMS code (the site's texts on with a login code template) */
  smsLogin: boolean;
  /**
   * v12 phase 8e: the site's email is set and on, so an email code proves an email (sign-up, sign-in, a forgotten password,
   * a guest's order while `smsLogin` is off). With `smsLogin` off it is «حالت بی پیامک»: the site leads with email.
   */
  emailLogin: boolean;
  /** v11 phase 8.2: the site takes orders («ثبت سفارش» on), so the pages offer the cart and checkout */
  ordering: boolean;
  /**
   * v12 phase 12c: «علاقه‌مندی‌ها روی سایت باشد»: the hearts, «علاقه‌مندی‌های من» (with `ordering`, as every account page)
   * and «اخیراً دیده‌اید». Absent from an older ERP, which is off.
   */
  wishlist?: boolean;
  /** v12 phase 12d: «خبر موجود شدن روی سایت باشد» (the button «موجود شد خبرم کن» on a product out of stock) */
  stockAlerts?: boolean;
  /**
   * Site review fix 2: a buyer with no proven phone or email can prove one now (a login code by text with the template
   * «موجود شدن کالا», or an email code), so a guest's button can lead somewhere. False in «ورود و خرید بدون کد تأیید».
   * Absent from an older ERP, which is read as true.
   */
  stockAlertsReachable?: boolean;
  /** v12 phase 12e: «نظر خریداران روی سایت باشد» (the stars, the product's reviews and the form) */
  reviews?: boolean;
  shippingMethods: Array<Omit<ShippingMethodInput, 'isActive' | 'sortOrder'>>;
}
