import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { authenticateToken } from '../middleware/auth.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { requirePermission } from '../middleware/authorize.js';
import { orm } from '../db/drizzle.js';
import { idempotency } from '../middleware/idempotency.js';
import { numericIdString, validate } from '../middleware/validate.js';
import { OPEN_ORDERS_PER_PHONE_MAX } from '../lib/storefront/storefrontOrderRules.js';
import {
  BRAND_IMAGE_KINDS, LOW_STOCK_THRESHOLD_MAX, RESERVATION_HOURS_MAX, SHIPPING_PRICING, SHIPPING_RATES_MAX, STOCK_DISPLAYS, type BrandImageKind,
} from '../lib/storefront/storefrontRules.js';
import { FOLLOW_UP_DAYS_MAX, REVIEW_NOTE_MAX } from '../lib/storefront/storefrontOrderFollowUp.js';
import { closeRefund, payRefund, reviveOrder, takeLateMoney } from '../services/storefront/storefrontOrderFollowUp.service.js';
import { STOREFRONT_KEY_PERMISSION } from '../lib/storefront/storefrontContracts.js';
import { saveStorefrontBrandImage } from '../services/storefront/storefrontBrand.service.js';
import {
  readStorefrontSettings, rotateStorefrontApiKey, saveStorefrontSettings,
} from '../services/storefront/storefrontSettings.service.js';
import {
  createShippingMethod, deleteShippingMethod, listShippingMethods, updateShippingMethod,
} from '../services/storefront/storefrontShipping.service.js';
import { STOREFRONT_PAGE_MAX, listStorefrontProducts, saveStorefrontProduct } from '../services/storefront/storefrontProducts.service.js';
import { setWishlistOnSite } from '../services/storefront/storefrontWishlistSwitch.js';
import {
  ADMIN_ORDER_PAGE_MAX, approveOnAccount, cancelOrder, confirmPayment, fulfilOrder, listOrders, orderDetail, receiptImage, rejectReceipt,
} from '../services/storefront/storefrontOrderAdmin.service.js';
import { ORDER_STATUSES, RECEIPTS_PENDING_MAX, REJECT_REASON_MAX, TRACKING_CODE_MAX, type OrderStatus } from '../lib/storefront/storefrontOrderRules.js';
import { ANALYTICS_PROVIDERS, REDIRECT_SOURCES, REDIRECT_TARGET_KINDS, type RedirectSource } from '../lib/storefront/storefrontSeoRules.js';
import { readStorefrontSeoSettings, saveStorefrontSeoSettings } from '../services/storefront/storefrontSeo.service.js';
import { readStorefrontShopInfo, saveStorefrontShopInfo } from '../services/storefront/storefrontShopInfo.service.js';
import {
  REDIRECT_PAGE_MAX, createRedirect, deleteRedirect, listRedirects, setRedirectActive, updateRedirect,
} from '../services/storefront/storefrontRedirects.service.js';
import { importWooRedirects } from '../services/storefront/storefrontRedirectImport.service.js';
import { BUYER_LIST_FILTERS, CATALOG_SCOPES, GROUP_COLLECTIONS_MAX, type BuyerListFilter } from '../lib/storefront/storefrontBuyerRules.js';
import { createBuyerGroup, deleteBuyerGroup, listBuyerGroups, updateBuyerGroup } from '../services/storefront/storefrontBuyerGroups.service.js';
import { createDiscountCode, deleteDiscountCode, listDiscountCodes, updateDiscountCode } from '../services/storefront/storefrontDiscounts.service.js';
import { DISCOUNT_KINDS } from '../lib/storefront/storefrontDiscountRules.js';
import {
  BUYER_PAGE_MAX, approveBuyer, buyerAccountDetail, buyerAction, changeBuyerGroup, listBuyerAccounts, newPasswordLink,
} from '../services/storefront/storefrontBuyerAdmin.service.js';

/**
 * v11 phase 8.1 (package 18): the ERP side of the storefront (`/api/storefront`), the «فروشگاه سایت» settings tab. `storefront.view` reads,
 * `storefront.manage` writes (the site's key: `storefront.key`; the card, Sheba and receiving account: the treasury key too, in the
 * service); every write is checked again in its service (lengths, card and IBAN checks, price lists,
 * the publish rule) and carries the version the form was opened with.
 */
const router = Router();
export const STOREFRONT_VIEW_PERMISSION = 'storefront.view';
export const STOREFRONT_MANAGE_PERMISSION = 'storefront.manage';
export const STOREFRONT_ORDERS_VIEW_PERMISSION = 'site_orders.view';
export const STOREFRONT_ORDERS_MANAGE_PERMISSION = 'site_orders.manage';
export const SITE_BUYERS_VIEW_PERMISSION = 'site_buyers.view';
export const SITE_BUYERS_MANAGE_PERMISSION = 'site_buyers.manage';

const text = (max: number) => z.string().max(max);
const amount = z.union([z.string().max(40), z.number()]).transform(v => String(v));
const version = z.number().int().min(0).max(2_147_483_647);

// a data URL of at most 300 KB decoded is about 410,000 characters; the service checks the exact size and the type
const brandImageSchema = z.object({
  params: z.object({ kind: z.enum(BRAND_IMAGE_KINDS) }).passthrough(),
  body: z.object({ image: z.string().max(420_000), version }).strict(),
});

const emptyBodySchema = z.object({ body: z.object({}).strict().optional() });

// the service checks each period's own lower bound
const followUpDays = z.number().int().min(0).max(FOLLOW_UP_DAYS_MAX);
const settingsSchema = z.object({
  body: z.object({
    cardNumber: text(40), cardHolder: text(200), bankName: text(200), iban: text(60),
    freeShippingThreshold: amount, reservationHours: z.number().int().min(1).max(RESERVATION_HOURS_MAX),
    retailPriceList: text(200), wholesalePriceList: text(200),
    lowStockThreshold: z.number().int().min(0).max(LOW_STOCK_THRESHOLD_MAX), stockDisplay: z.enum(STOCK_DISPLAYS), warehouseCode: text(100),
    whatsappNumber: text(30), whatsappEnabled: z.boolean(), enabled: z.boolean(),
    ordersEnabled: z.boolean(), treasuryAccountId: z.number().int().min(0).max(2_147_483_647),
    openOrdersPerPhone: z.number().int().min(1).max(OPEN_ORDERS_PER_PHONE_MAX),
    approvalHours: z.number().int().min(1).max(RESERVATION_HOURS_MAX).optional(),
    lateReceiptDays: followUpDays.optional(), receiptReminderDays: followUpDays.optional(), receiptEndDays: followUpDays.optional(), refundDays: followUpDays.optional(),
    version,
  }).strict(),
});

const shippingBody = z.object({
  code: text(80), title: text(200), description: text(400), pricing: z.enum(SHIPPING_PRICING), flatRate: amount,
  isActive: z.boolean(), isFreeShippingEligible: z.boolean(), sortOrder: z.number().int(),
  rates: z.array(z.object({
    province: text(60), maxWeightGrams: z.number().int().nullable(), rate: amount,
  }).strict()).max(SHIPPING_RATES_MAX + 1),
});
const shippingCreateSchema = z.object({ body: shippingBody.strict() });
const shippingUpdateSchema = z.object({
  params: z.object({ id: numericIdString }).passthrough(),
  body: shippingBody.extend({ version: version.min(1) }).strict(),
});
const shippingDeleteSchema = z.object({
  params: z.object({ id: numericIdString }).passthrough(),
  query: z.object({ version: z.string().regex(/^[1-9]\d{0,9}$/, 'نسخه نامعتبر است').transform(Number) }).passthrough(),
});

const productListSchema = z.object({
  query: z.object({
    page: z.string().regex(/^[1-9]\d{0,5}$/).transform(Number).optional(),
    limit: z.string().regex(/^[1-9]\d{0,2}$/).transform(Number).optional(),
    q: text(100).optional(),
    published: z.enum(['all', 'published', 'unpublished']).optional(),
  }).passthrough(),
});
const productSaveSchema = z.object({
  params: z.object({ itemId: numericIdString }).passthrough(),
  body: z.object({
    published: z.boolean(), slug: text(200), seoTitle: text(200), seoDescription: text(400), sortOrder: z.number().int(), version,
    // v12 phase 10h: whole rials, null = none, left out = as it is (the service checks it again)
    compareAtPrice: z.string().max(20).nullable().optional(),
  }).strict(),
});

const orderListSchema = z.object({
  query: z.object({
    page: z.string().regex(/^[1-9]\d{0,5}$/).transform(Number).optional(),
    limit: z.string().regex(/^[1-9]\d{0,2}$/).transform(Number).optional(),
    q: text(100).optional(),
    status: z.enum([...ORDER_STATUSES, 'open', 'follow_up']).optional(),
  }).passthrough(),
});
const orderIdParams = z.object({ id: numericIdString }).passthrough();
const orderDetailSchema = z.object({ params: orderIdParams });
const receiptId = z.number().int().min(1).max(2_147_483_647);
// launch pack part 6: every receipt of the order still waiting, confirmed together by their sum
// v12: `note`: why a receipt with a warning is taken
const note = text(REVIEW_NOTE_MAX * 2);
const confirmSchema = z.object({ params: orderIdParams, body: z.object({ receiptIds: z.array(receiptId).min(1).max(RECEIPTS_PENDING_MAX), note: note.optional(), version: version.min(1) }).strict() });
const rejectSchema = z.object({ params: orderIdParams, body: z.object({ receiptId, reason: text(REJECT_REASON_MAX * 2), version: version.min(1) }).strict() });
const versionSchema = z.object({ params: orderIdParams, body: z.object({ version: version.min(1) }).strict() });
const cancelSchema = z.object({ params: orderIdParams, body: z.object({ moneyArrived: z.boolean().optional(), note: note.optional(), version: version.min(1) }).strict() });
const lateMoneySchema = z.object({ params: orderIdParams, body: z.object({ note: note.optional(), version: version.min(1) }).strict() });
const refundPaidSchema = z.object({ params: orderIdParams, body: z.object({ reference: text(80), version: version.min(1) }).strict() });
const refundCloseSchema = z.object({ params: orderIdParams, body: z.object({ note, version: version.min(1) }).strict() });
const fulfilSchema = z.object({
  params: orderIdParams,
  body: z.object({ status: z.enum(['shipped', 'delivered']), trackingCode: text(TRACKING_CODE_MAX * 2), version: version.min(1) }).strict(),
});

// v11 phase 8.5: search and statistics settings, and the old addresses of the WooCommerce site
const seoSchema = z.object({
  body: z.object({
    googleVerification: text(200), bingVerification: text(200), analyticsProvider: z.enum(ANALYTICS_PROVIDERS),
    analyticsId: text(60), analyticsUrl: text(300), alternateSiteUrl: text(300), siteUrl: text(300).optional(), version,
  }).strict(),
});
// v12 phase 10a: «اطلاعات فروشگاه»; the service checks every field again (lengths, https addresses, the e-namad host)
const shopInfoSchema = z.object({
  body: z.object({
    brandName: text(200), brandFullName: text(200), brandTagline: text(400), footerNote: text(600), address: text(900), postalCode: text(40),
    phone: text(60), mobile: text(60), email: text(400), hours: text(400), instagram: text(600), telegram: text(600), youtube: text(600),
    aparat: text(600), linkedin: text(600), copyright: text(600), shippingTitle: text(200), shippingText: text(2000), alternateSiteLabel: text(200),
    enamadLinkUrl: text(600), enamadImageUrl: text(600), whatsappFloat: z.boolean(), returnDays: text(20), returnFees: text(20), version,
  }).strict(),
});
const redirectBody = z.object({
  fromPath: text(1000), targetKind: z.enum(REDIRECT_TARGET_KINDS), targetItemId: z.number().int().min(1).max(2_147_483_647).nullable(),
  target: text(400), note: text(400), isActive: z.boolean(),
});
const redirectIdParams = z.object({ id: numericIdString }).passthrough();
const redirectListSchema = z.object({
  query: z.object({
    page: z.string().regex(/^[1-9]\d{0,5}$/).transform(Number).optional(),
    limit: z.string().regex(/^[1-9]\d{0,2}$/).transform(Number).optional(),
    q: text(300).optional(),
    source: z.enum(REDIRECT_SOURCES).optional(),
  }).passthrough(),
});
const redirectCreateSchema = z.object({ body: redirectBody.strict() });
const redirectUpdateSchema = z.object({ params: redirectIdParams, body: redirectBody.extend({ version: version.min(1) }).strict() });
const redirectActiveSchema = z.object({ params: redirectIdParams, body: z.object({ active: z.boolean(), version: version.min(1) }).strict() });
const redirectDeleteSchema = z.object({
  params: redirectIdParams,
  query: z.object({ version: z.string().regex(/^[1-9]\d{0,9}$/, 'نسخه نامعتبر است').transform(Number) }).passthrough(),
});

router.use(authenticateToken);

router.get('/settings', requirePermission(STOREFRONT_VIEW_PERMISSION), asyncHandler(async (_req: Request, res: Response) => {
  res.json({ data: await readStorefrontSettings(orm) });
}));

router.put('/settings', requirePermission(STOREFRONT_MANAGE_PERMISSION), validate(settingsSchema), asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await saveStorefrontSettings(req, req.body) });
}));

// the new key is answered once; the form shows it to be copied into the site app's settings
router.post('/api-key', requirePermission(STOREFRONT_KEY_PERMISSION), idempotency({ scope: 'storefront_key' }), validate(emptyBodySchema), asyncHandler(async (req: Request, res: Response) => {
  res.status(201).json({ success: true, data: await rotateStorefrontApiKey(req) });
}));

router.put('/brand/:kind', requirePermission(STOREFRONT_MANAGE_PERMISSION), validate(brandImageSchema), asyncHandler(async (req: Request, res: Response) => {
  const body = req.body as { image: string; version: number };
  res.json({ data: await saveStorefrontBrandImage(req, String(req.params.kind) as BrandImageKind, body.image, body.version) });
}));

router.get('/shipping-methods', requirePermission(STOREFRONT_VIEW_PERMISSION), asyncHandler(async (_req: Request, res: Response) => {
  res.json({ data: await listShippingMethods(orm) });
}));

router.post('/shipping-methods', requirePermission(STOREFRONT_MANAGE_PERMISSION), idempotency({ scope: 'storefront' }), validate(shippingCreateSchema), asyncHandler(async (req: Request, res: Response) => {
  res.status(201).json({ success: true, data: await createShippingMethod(req, req.body) });
}));

router.put('/shipping-methods/:id', requirePermission(STOREFRONT_MANAGE_PERMISSION), validate(shippingUpdateSchema), asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await updateShippingMethod(req, Number(req.params.id), req.body) });
}));

router.delete('/shipping-methods/:id', requirePermission(STOREFRONT_MANAGE_PERMISSION), validate(shippingDeleteSchema), asyncHandler(async (req: Request, res: Response) => {
  await deleteShippingMethod(req, Number(req.params.id), Number((req.query as { version?: number }).version));
  res.json({ success: true });
}));

router.get('/products', requirePermission(STOREFRONT_VIEW_PERMISSION), validate(productListSchema), asyncHandler(async (req: Request, res: Response) => {
  const query = req.query as { page?: number; limit?: number; q?: string; published?: 'all' | 'published' | 'unpublished' };
  res.json(await listStorefrontProducts({
    page: query.page ?? 1, limit: Math.min(query.limit ?? 50, STOREFRONT_PAGE_MAX), q: query.q ?? '', published: query.published ?? 'all',
  }));
}));

router.put('/products/:itemId', requirePermission(STOREFRONT_MANAGE_PERMISSION), validate(productSaveSchema), asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await saveStorefrontProduct(req, Number(req.params.itemId), req.body) });
}));

// v12 phase 12c: «علاقه‌مندی‌ها روی سایت باشد», sent its target state (shown with «کالاهای سایت», whose rows count the kept)
const wishlistSiteSchema = z.object({ body: z.object({ enabled: z.boolean() }).strict() });
router.put('/wishlist/site', requirePermission(STOREFRONT_MANAGE_PERMISSION), validate(wishlistSiteSchema), asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await setWishlistOnSite(req, req.body.enabled) });
}));

router.get('/seo', requirePermission(STOREFRONT_VIEW_PERMISSION), asyncHandler(async (_req: Request, res: Response) => {
  res.json({ data: await readStorefrontSeoSettings(orm) });
}));

router.put('/seo', requirePermission(STOREFRONT_MANAGE_PERMISSION), validate(seoSchema), asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await saveStorefrontSeoSettings(req, req.body) });
}));

router.get('/shop-info', requirePermission(STOREFRONT_VIEW_PERMISSION), asyncHandler(async (_req: Request, res: Response) => {
  res.json({ data: await readStorefrontShopInfo(orm) });
}));

router.put('/shop-info', requirePermission(STOREFRONT_MANAGE_PERMISSION), validate(shopInfoSchema), asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await saveStorefrontShopInfo(req, req.body) });
}));

router.get('/redirects', requirePermission(STOREFRONT_VIEW_PERMISSION), validate(redirectListSchema), asyncHandler(async (req: Request, res: Response) => {
  const query = req.query as { page?: number; limit?: number; q?: string; source?: RedirectSource };
  res.json(await listRedirects({ page: query.page ?? 1, limit: Math.min(query.limit ?? 50, REDIRECT_PAGE_MAX), q: query.q ?? '', source: query.source ?? '' }));
}));

router.post('/redirects', requirePermission(STOREFRONT_MANAGE_PERMISSION), idempotency({ scope: 'storefront' }), validate(redirectCreateSchema), asyncHandler(async (req: Request, res: Response) => {
  res.status(201).json({ success: true, data: await createRedirect(req, req.body) });
}));

// reads the WooCommerce site (products, categories and tags) and writes only redirects of the ERP
router.post('/redirects/import', requirePermission(STOREFRONT_MANAGE_PERMISSION), idempotency({ scope: 'storefront' }), validate(emptyBodySchema), asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await importWooRedirects(req) });
}));

router.put('/redirects/:id', requirePermission(STOREFRONT_MANAGE_PERMISSION), validate(redirectUpdateSchema), asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await updateRedirect(req, Number(req.params.id), req.body) });
}));

router.put('/redirects/:id/active', requirePermission(STOREFRONT_MANAGE_PERMISSION), validate(redirectActiveSchema), asyncHandler(async (req: Request, res: Response) => {
  const body = req.body as { active: boolean; version: number };
  res.json({ success: true, data: await setRedirectActive(req, Number(req.params.id), body.active, body.version) });
}));

router.delete('/redirects/:id', requirePermission(STOREFRONT_MANAGE_PERMISSION), validate(redirectDeleteSchema), asyncHandler(async (req: Request, res: Response) => {
  await deleteRedirect(req, Number(req.params.id), Number((req.query as { version?: number }).version));
  res.json({ success: true });
}));

// v11 phase 8.2a: the «سفارش‌های سایت» page. Reads need site_orders.view; every action site_orders.manage, and
// confirming a payment also the treasury and finalize keys (checked in the service, since it posts money and stock)
router.get('/orders', requirePermission(STOREFRONT_ORDERS_VIEW_PERMISSION), validate(orderListSchema), asyncHandler(async (req: Request, res: Response) => {
  const query = req.query as { page?: number; limit?: number; q?: string; status?: OrderStatus | 'open' | 'follow_up' };
  res.json(await listOrders({ page: query.page ?? 1, limit: Math.min(query.limit ?? 30, ADMIN_ORDER_PAGE_MAX), q: query.q ?? '', status: query.status ?? '' }));
}));

router.get('/orders/:id', requirePermission(STOREFRONT_ORDERS_VIEW_PERMISSION), validate(orderDetailSchema), asyncHandler(async (req: Request, res: Response) => {
  res.json({ data: await orderDetail(Number(req.params.id)) });
}));

// v11 phase 8.2a: a receipt's photo, only for the orders page (the general attachment route never serves it)
const receiptImageSchema = z.object({ params: z.object({ id: numericIdString, receiptId: numericIdString }).passthrough() });
router.get('/orders/:id/receipts/:receiptId/image', requirePermission(STOREFRONT_ORDERS_VIEW_PERMISSION), validate(receiptImageSchema), asyncHandler(async (req: Request, res: Response) => {
  const image = await receiptImage(Number(req.params.id), Number(req.params.receiptId));
  res.setHeader('Content-Type', image.mime);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('Cache-Control', 'private, max-age=86400');
  res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self'; sandbox");
  res.send(image.buffer);
}));

router.post('/orders/:id/confirm', requirePermission(STOREFRONT_ORDERS_MANAGE_PERMISSION), idempotency({ scope: 'storefront_orders' }), validate(confirmSchema), asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await confirmPayment(req, Number(req.params.id), req.body) });
}));

// v11 phase 8.2b part 2: «تأیید سفارش به حساب» (the finalize key is checked in the service)
router.post('/orders/:id/approve-on-account', requirePermission(STOREFRONT_ORDERS_MANAGE_PERMISSION), idempotency({ scope: 'storefront_orders' }), validate(versionSchema), asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await approveOnAccount(req, Number(req.params.id), req.body) });
}));

router.post('/orders/:id/reject-receipt', requirePermission(STOREFRONT_ORDERS_MANAGE_PERMISSION), idempotency({ scope: 'storefront_orders' }), validate(rejectSchema), asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await rejectReceipt(req, Number(req.params.id), req.body) });
}));

router.post('/orders/:id/cancel', requirePermission(STOREFRONT_ORDERS_MANAGE_PERMISSION), idempotency({ scope: 'storefront_orders' }), validate(cancelSchema), asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await cancelOrder(req, Number(req.params.id), req.body) });
}));

router.post('/orders/:id/fulfil', requirePermission(STOREFRONT_ORDERS_MANAGE_PERMISSION), idempotency({ scope: 'storefront_orders' }), validate(fulfilSchema), asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await fulfilOrder(req, Number(req.params.id), req.body) });
}));

// v12: what is done about money that arrived for an order that ended (the treasury key of the money actions is checked in the service)
router.post('/orders/:id/revive', requirePermission(STOREFRONT_ORDERS_MANAGE_PERMISSION), idempotency({ scope: 'storefront_orders' }), validate(versionSchema), asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await reviveOrder(req, Number(req.params.id), req.body) });
}));

router.post('/orders/:id/take-late-money', requirePermission(STOREFRONT_ORDERS_MANAGE_PERMISSION), idempotency({ scope: 'storefront_orders' }), validate(lateMoneySchema), asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await takeLateMoney(req, Number(req.params.id), req.body) });
}));

router.post('/orders/:id/refund-paid', requirePermission(STOREFRONT_ORDERS_MANAGE_PERMISSION), idempotency({ scope: 'storefront_orders' }), validate(refundPaidSchema), asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await payRefund(req, Number(req.params.id), req.body) });
}));

router.post('/orders/:id/refund-close', requirePermission(STOREFRONT_ORDERS_MANAGE_PERMISSION), idempotency({ scope: 'storefront_orders' }), validate(refundCloseSchema), asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await closeRefund(req, Number(req.params.id), req.body) });
}));

// v11 phase 8.2b: the «گروه‌های خریدار» section of the tab (storefront.manage; a group's price list also products.edit_price,
// checked in the service)
const groupBody = z.object({
  code: text(80), title: text(200), description: text(600), priceList: text(200), minOrderAmount: amount,
  minLineQuantity: z.number().int(), allowCard: z.boolean(), allowOnAccount: z.boolean(), creditLimit: amount,
  catalogScope: z.enum(CATALOG_SCOPES), collections: z.array(text(200)).max(GROUP_COLLECTIONS_MAX * 2), acceptsDiscounts: z.boolean(),
  isActive: z.boolean(), sortOrder: z.number().int(),
});
const groupCreateSchema = z.object({ body: groupBody.strict() });
const groupUpdateSchema = z.object({ params: z.object({ id: numericIdString }).passthrough(), body: groupBody.extend({ version: version.min(1) }).strict() });
const groupDeleteSchema = shippingDeleteSchema;

router.get('/buyer-groups', requirePermission(STOREFRONT_VIEW_PERMISSION), asyncHandler(async (_req: Request, res: Response) => {
  res.json({ data: await listBuyerGroups(orm) });
}));

router.post('/buyer-groups', requirePermission(STOREFRONT_MANAGE_PERMISSION), idempotency({ scope: 'storefront' }), validate(groupCreateSchema), asyncHandler(async (req: Request, res: Response) => {
  res.status(201).json({ success: true, data: await createBuyerGroup(req, req.body) });
}));

router.put('/buyer-groups/:id', requirePermission(STOREFRONT_MANAGE_PERMISSION), validate(groupUpdateSchema), asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await updateBuyerGroup(req, Number(req.params.id), req.body) });
}));

router.delete('/buyer-groups/:id', requirePermission(STOREFRONT_MANAGE_PERMISSION), validate(groupDeleteSchema), asyncHandler(async (req: Request, res: Response) => {
  await deleteBuyerGroup(req, Number(req.params.id), Number((req.query as { version?: number }).version));
  res.json({ success: true });
}));

// v11 phase 8.2c: the «کدهای تخفیف» section of the tab (storefront.view reads, storefront.manage writes)
const discountBody = z.object({
  code: text(60), title: text(200), kind: z.enum(DISCOUNT_KINDS), percent: z.number().int(), amount, maxDiscount: amount,
  minOrderAmount: amount, startsOn: text(10), endsOn: text(10), usageLimit: z.number().int(), perBuyerLimit: z.number().int(),
  forRetail: z.boolean(), groupIds: z.array(z.number().int().min(1).max(2_147_483_647)).max(100), accountsOnly: z.boolean(),
  firstOrderOnly: z.boolean(), isActive: z.boolean(),
});
const discountCreateSchema = z.object({ body: discountBody.strict() });
const discountUpdateSchema = z.object({ params: z.object({ id: numericIdString }).passthrough(), body: discountBody.extend({ version: version.min(1) }).strict() });

router.get('/discounts', requirePermission(STOREFRONT_VIEW_PERMISSION), asyncHandler(async (_req: Request, res: Response) => {
  res.json({ data: await listDiscountCodes(orm) });
}));

router.post('/discounts', requirePermission(STOREFRONT_MANAGE_PERMISSION), idempotency({ scope: 'storefront' }), validate(discountCreateSchema), asyncHandler(async (req: Request, res: Response) => {
  res.status(201).json({ success: true, data: await createDiscountCode(req, req.body) });
}));

router.put('/discounts/:id', requirePermission(STOREFRONT_MANAGE_PERMISSION), validate(discountUpdateSchema), asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await updateDiscountCode(req, Number(req.params.id), req.body) });
}));

router.delete('/discounts/:id', requirePermission(STOREFRONT_MANAGE_PERMISSION), validate(groupDeleteSchema), asyncHandler(async (req: Request, res: Response) => {
  await deleteDiscountCode(req, Number(req.params.id), Number((req.query as { version?: number }).version));
  res.json({ success: true });
}));

// v11 phase 8.2b: the «خریداران عمده» page (site_buyers.view reads, site_buyers.manage acts)
const buyerListSchema = z.object({
  query: z.object({
    page: z.string().regex(/^[1-9]\d{0,5}$/).transform(Number).optional(),
    limit: z.string().regex(/^[1-9]\d{0,2}$/).transform(Number).optional(),
    q: text(100).optional(),
    filter: z.enum(BUYER_LIST_FILTERS).optional(),
  }).passthrough(),
});
const buyerParams = z.object({ id: numericIdString }).passthrough();
const buyerDetailSchema = z.object({ params: buyerParams });
const approveSchema = z.object({
  params: buyerParams,
  body: z.object({ groupId: z.number().int().min(1).max(2_147_483_647), customerId: z.number().int().min(0).max(2_147_483_647), version: version.min(1) }).strict(),
});
const buyerActionSchema = z.object({ params: buyerParams, body: z.object({ version: version.min(1) }).strict() });

router.get('/buyers', requirePermission(SITE_BUYERS_VIEW_PERMISSION), validate(buyerListSchema), asyncHandler(async (req: Request, res: Response) => {
  const query = req.query as { page?: number; limit?: number; q?: string; filter?: BuyerListFilter };
  res.json(await listBuyerAccounts({ page: query.page ?? 1, limit: Math.min(query.limit ?? 30, BUYER_PAGE_MAX), q: query.q ?? '', filter: query.filter ?? 'pending' }));
}));

router.get('/buyers/:id', requirePermission(SITE_BUYERS_VIEW_PERMISSION), validate(buyerDetailSchema), asyncHandler(async (req: Request, res: Response) => {
  res.json({ data: await buyerAccountDetail(orm, Number(req.params.id)) });
}));

// a set-password link is answered once, to be sent to the buyer; a repeat of the same request gets the replay body, never the link
router.post('/buyers/:id/approve', requirePermission(SITE_BUYERS_MANAGE_PERMISSION), idempotency({ scope: 'storefront_buyers' }), validate(approveSchema), asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await approveBuyer(req, Number(req.params.id), req.body) });
}));

router.post('/buyers/:id/group', requirePermission(SITE_BUYERS_MANAGE_PERMISSION), idempotency({ scope: 'storefront_buyers' }), validate(approveSchema), asyncHandler(async (req: Request, res: Response) => {
  res.json({ success: true, data: await changeBuyerGroup(req, Number(req.params.id), req.body) });
}));

for (const action of ['decline', 'suspend', 'reactivate'] as const) {
  router.post(`/buyers/:id/${action}`, requirePermission(SITE_BUYERS_MANAGE_PERMISSION), idempotency({ scope: 'storefront_buyers' }), validate(buyerActionSchema), asyncHandler(async (req: Request, res: Response) => {
    res.json({ success: true, data: await buyerAction(req, Number(req.params.id), action, req.body.version) });
  }));
}

router.post('/buyers/:id/password-link', requirePermission(SITE_BUYERS_MANAGE_PERMISSION), idempotency({ scope: 'storefront_buyers' }), validate(buyerActionSchema), asyncHandler(async (req: Request, res: Response) => {
  res.status(201).json({ success: true, data: await newPasswordLink(req, Number(req.params.id), req.body.version) });
}));

export default router;
