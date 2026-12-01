/**
 * v12 phase 12d (start plan V12_SITE_NEXT_START_PLAN.md §9.5): «موجود شد خبرم کن», one contract for the server, the ERP
 * and the site app (`AGENTS.md` §6.5). A buyer account asks to hear once when a product that is out of stock on the site
 * is back; the shop checks every few minutes and sends one text (to the phone the buyer proved, while the shop's texts
 * and the template «موجود شدن کالا» are on) or else one email (to the email the buyer proved, while the shop's email is
 * on). The switch «خبر موجود شدن روی سایت باشد» is off by default (`AGENTS.md` §1.9b): until the shop turns it on the
 * site shows no button and the API's stock-alert routes are 404.
 */
export const STOREFRONT_STOCK_ALERT_SETTING_KEYS = { enabled: 'sf_stock_alerts_enabled' } as const;

/** Waiting requests one account may have at once */
export const STOCK_ALERTS_WAITING_MAX = 20;
/** A request that waited this many days is closed as «منقضی» */
export const STOCK_ALERT_WAIT_DAYS = 90;
/** «موجود شد» texts of the whole site in a day (the rest wait for the next day), and to one phone in a day */
export const STOCK_ALERT_SMS_PER_DAY = 100;
export const STOCK_ALERT_SMS_PER_PHONE_DAY = 3;
/** How often the shop reads the stock of the products with waiting requests */
export const STOCK_ALERT_CHECK_MINUTES = 10;

export const STOCK_ALERT_STATUSES = ['waiting', 'queued', 'sent', 'failed', 'cancelled', 'expired'] as const;
export type StockAlertStatus = typeof STOCK_ALERT_STATUSES[number];
export const STOCK_ALERT_STATUS_TITLES: Readonly<Record<StockAlertStatus, string>> = {
  waiting: 'منتظر', queued: 'در صف', sent: 'فرستاده شد', failed: 'ناموفق', cancelled: 'لغو', expired: 'منقضی',
};
/** The way a message goes: '' while it waits (the way is chosen when the product is back) */
export const STOCK_ALERT_CHANNELS = ['', 'sms', 'email'] as const;
export type StockAlertChannel = typeof STOCK_ALERT_CHANNELS[number];

/** One request of the buyer, as «حساب من» lists it */
export interface StorefrontStockAlert {
  slug: string;
  name: string;
  status: StockAlertStatus;
  /** when it was asked (the buyer's own data; with the address it names a request gone from the site for «لغو») */
  askedAt: string;
  /** the product is on the site now (its page opens); one gone is listed by the name it had when it was asked for */
  onSite: boolean;
}

/** `?asked=`: when a request was made, as the shop says it (UTC, no offset, microseconds) */
export const STOCK_ALERT_ASKED_AT_MAX = 40;
export const STOCK_ALERT_ASKED_AT_PATTERN = /^[0-9TZ:. +-]+$/;

/** `GET /account/stock-alerts`: the buyer's requests, the newest first, and whether a message can reach them now */
export interface StorefrontStockAlerts {
  data: StorefrontStockAlert[];
  /** the way a message would go now ('' = none: the button is not shown) */
  channel: StockAlertChannel;
  max: number;
}

/** The answer of a request or its cancel: the addresses of the products the buyer waits for, for the product pages */
export interface StorefrontStockAlertWaiting {
  slugs: string[];
  channel: StockAlertChannel;
}

/** «خبر موجود شدن» in the ERP: waiting requests per product, and the messages sent (phones and emails hidden in part) */
export interface StockAlertProductRow {
  itemId: number;
  sku: string;
  name: string;
  waiting: number;
}
export interface StockAlertMessageRow {
  id: number;
  sku: string;
  name: string;
  channel: Exclude<StockAlertChannel, ''>;
  to: string;
  status: StockAlertStatus;
  error: string;
  notifiedAt: string | null;
}
export interface StockAlertAdminView {
  enabled: boolean;
  products: StockAlertProductRow[];
  messages: StockAlertMessageRow[];
}

/** The longest `sent_to` (the CHECK of migration 0053) */
export const STOCK_ALERT_SENT_TO_MAX = 120;
/** An email shown in the ERP's log, hiding most of the name (ab***@example.com) */
export function maskedEmail(email: string): string {
  const at = email.lastIndexOf('@');
  if (at < 1) return email ? '***' : '';
  // a short name shows its first letter only, so the hidden part is never empty
  // round 2: never longer than `sent_to` holds (an address may be 254 long, and its domain is kept whole)
  return `${email.slice(0, at <= 2 ? 1 : 2)}***${email.slice(at)}`.slice(0, STOCK_ALERT_SENT_TO_MAX);
}
