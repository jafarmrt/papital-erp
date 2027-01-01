import { Router } from 'express';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { orm } from '../db/drizzle.js';
import { z } from 'zod';
import { validate, paramsIdSchema, numericIdString, decimalInput, pickListIdsString, storageDateParam } from '../middleware/validate.js';
import { fin } from '../lib/financialDecimal.js';
import { PRICE_AMOUNT_MESSAGE, PRICE_CURRENCIES, PRICE_CURRENCY_MESSAGE, normalizePriceCurrency } from '../lib/items/priceInput.js';
import { authorizePermission } from '../middleware/authorize.js';
import { logActivity } from '../lib/auditLogger.js';
import { ItemPricingService, correctPriceStart, withdrawPrice, type ItemPriceChange, type PriceCorrection } from '../services/items/itemPricing.service.js';
import { itemPriceHistory, pricesInForce, salePriceOptions } from '../services/items/itemPriceTimeline.js';
import { PRICE_REASON_MAX } from '../lib/items/priceTimeline.js';
import { formatPersianDate } from '../utils/dateUtils.js';
import { READ_PERMISSIONS } from '../lib/recordReadPermissions.js';
import { priceListMatcher } from '../lib/items/excelPriceColumns.js';
import { NotFoundError, ValidationError } from '../errors/customErrors.js';
import { lowestListPrices } from '../services/items/lowestListPrice.js';
import type { LowestListPrice } from '../lib/invoices/underListPrice.js';
import { listPricingPage, salePricesOf } from '../services/items/pricingPage.js';
import { PRICING_PAGE_MAX_LIMIT, PRICING_PAGE_SIZE, PRICING_PRICE_FILTERS } from '../lib/items/pricingPage.js';
import { idempotency, idempotentTransaction } from '../middleware/idempotency.js';

const router = Router();

/** The start day and the reason of a price in its audit row */
const startOf = (change: ItemPriceChange) => ({ effectiveFrom: change.effectiveFrom, ...(change.reason ? { reason: change.reason } : {}) });

function unknownPriceListError(titles: string[]): ValidationError {
  return new ValidationError(
    `«${titles.join('»، «')}» فهرست قیمت تنظیم‌شده‌ای نیست. قیمت فقط برای فهرست‌های قیمت تعریف‌شده در تنظیمات ثبت می‌شود.`,
    { titles },
    'PRICE_LIST_NOT_CONFIGURED',
  );
}

/**
 * v9.0.176 (TD-657 بخش قیمت، تصمیم ت۹ الف): مبلغ قیمت با `decimalInput` و بزرگ‌تر از صفر، ارز فقط از فهرست AGENTS §6
 * (`PRICE_CURRENCIES`)، و حذف قیمت در `batch-update` فقط با `remove: true`. پیش‌تر قیمت منفی ذخیره، «abc» صفر و قیمت صفر
 * یا خالی حذف می‌شد (صفحه قیمت‌گذاری برای عدد نامعتبر صفر می‌فرستاد و قیمت را پاک می‌کرد) و ارز «XYZ» پذیرفته می‌شد.
 */
const priceAmount = decimalInput('قیمت')
  .refine(v => v !== undefined, 'قیمت الزامی است')
  .refine(v => v === undefined || fin(v).isPositive(), PRICE_AMOUNT_MESSAGE);
const priceCurrency = z.preprocess(normalizePriceCurrency, z.enum(PRICE_CURRENCIES, { message: PRICE_CURRENCY_MESSAGE }));

// v12 (request 25): the day the price starts (today without it) and why it changed
const priceStart = {
  effectiveFrom: storageDateParam,
  reason: z.string().trim().max(PRICE_REASON_MAX, `دلیل تغییر حداکثر ${PRICE_REASON_MAX} نویسه است`).optional(),
};

export const itemPriceSchema = z.object({
  body: z.object({
    title: z.string().min(1, 'عنوان قیمت الزامی است'),
    price: priceAmount,
    currency: priceCurrency,
    ...priceStart,
  }),
  params: z.object({
    id: numericIdString
  })
});

const batchPriceUpdate = z.object({
  itemId: z.coerce.number().int('شناسه کالا باید عدد صحیح باشد').positive('شناسه کالا باید مثبت باشد'),
  title: z.string().min(1, 'عنوان قیمت الزامی است'),
  remove: z.literal(true).optional(),
  price: z.union([z.number(), z.string()]).optional(),
  currency: priceCurrency,
  ...priceStart,
}).superRefine((u, ctx) => {
  if (u.remove) {
    if (u.price !== undefined && u.price !== '') ctx.addIssue({ code: 'custom', path: ['price'], message: 'حذف قیمت مبلغ نمی‌گیرد.' });
    return;
  }
  const parsed = priceAmount.safeParse(u.price);
  if (!parsed.success) ctx.addIssue({ code: 'custom', path: ['price'], message: parsed.error.issues[0]?.message ?? PRICE_AMOUNT_MESSAGE });
}).transform(u => ({ ...u, price: u.remove ? undefined : priceAmount.safeParse(u.price).data }));

export const batchPriceUpdateSchema = z.object({
  body: z.object({
    updates: z.array(batchPriceUpdate).min(1, 'فهرست تغییرات قیمت خالی است')
  })
});

// v10.0.219 (OBS-R1-79): یک صفحه از کالاهای صفحه قیمت‌گذاری با قیمت‌ها و فهرست‌های قیمت
const pricingPageSchema = z.object({
  query: z.object({
    type: z.enum(['product', 'raw_material']),
    search: z.string().max(200).optional(),
    category: z.string().max(200).optional(),
    priceFilter: z.enum(PRICING_PRICE_FILTERS).optional(),
    page: z.coerce.number().int().min(1).optional(),
    limit: z.coerce.number().int().min(1).max(PRICING_PAGE_MAX_LIMIT).optional(),
    all: z.enum(['true', 'false']).optional(),
  }),
});

router.get('/items/pricing-page', authorizePermission(...READ_PERMISSIONS.itemPrices), validate(pricingPageSchema), asyncHandler(async (req, res) => {
  const q = req.query as unknown as z.infer<typeof pricingPageSchema>['query'];
  res.json(await listPricingPage({
    type: q.type,
    search: q.search,
    category: q.category,
    priceFilter: q.priceFilter,
    page: q.page ? Number(q.page) : 1,
    limit: q.limit ? Number(q.limit) : PRICING_PAGE_SIZE,
    all: q.all === 'true',
  }));
}));

// GET /items/prices/all
router.get('/items/prices/all', authorizePermission(...READ_PERMISSIONS.itemPrices), asyncHandler(async (req, res) => {
  const strategies = await ItemPricingService.getPricingStrategies();
  const activePrices = ItemPricingService.filterActivePrices(await pricesInForce(orm), strategies);
  res.json(Object.fromEntries(Map.groupBy(activePrices, p => Number(p.itemId))));
}));

const salePricesSchema = z.object({ query: z.object({ ids: pickListIdsString }) });

// GET /items/prices/for-items?ids= (v12 request 10): the sale prices of the goods of one transfer, for its print
router.get('/items/prices/for-items', authorizePermission(...READ_PERMISSIONS.itemSalePrices), validate(salePricesSchema), asyncHandler(async (req, res) => {
  const { ids } = req.query as unknown as { ids: number[] };
  res.json(await salePricesOf(ids));
}));

const lowestPricesSchema = z.object({
  query: z.object({ ids: pickListIdsString, date: storageDateParam, currency: z.string().regex(/^[A-Za-z]{3,5}$/, 'کد ارز نامعتبر است').optional() }),
});

// GET /items/prices/lowest?ids=&date=&currency= (v12 evaluation): the lowest list price of a day, for the notice of the invoice form
router.get('/items/prices/lowest', authorizePermission(...READ_PERMISSIONS.itemSalePrices), validate(lowestPricesSchema), asyncHandler(async (req, res) => {
  const { ids, date, currency } = req.query as unknown as { ids: number[]; date?: string; currency?: string };
  const lowest = await lowestListPrices(orm, ids, date, currency ?? 'IRR');
  res.json([...lowest].map(([itemId, price]): LowestListPrice => ({ itemId, price })));
}));

const salePriceOptionsSchema = z.object({ params: z.object({ id: numericIdString }), query: z.object({ date: storageDateParam }) });

// GET /items/:id/prices?date=: today's prices, or those of the day of a document (v12, request 25)
router.get('/items/:id/prices', authorizePermission(...READ_PERMISSIONS.itemSalePrices), validate(salePriceOptionsSchema), asyncHandler(async (req, res) => {
  const strategies = await ItemPricingService.getPricingStrategies();
  res.json(await salePriceOptions(orm, Number(req.params.id), strategies, req.query.date as string | undefined));
}));

// GET /items/:id/prices/history
router.get('/items/:id/prices/history', authorizePermission(...READ_PERMISSIONS.itemPrices), validate(paramsIdSchema), asyncHandler(async (req, res) => {
  res.json(await itemPriceHistory(orm, Number(req.params.id)));
}));

// POST /items/:id/prices
// v9.0.175 (TD-660): نوشتن در `ItemPricingService.applyPriceWrites`، درون تراکنش و زیر قفل ردیف کالا، با ردیف ممیزی در همان تراکنش
router.post('/items/:id/prices', authorizePermission('products.edit_price'), idempotency({ scope: 'items' }), validate(itemPriceSchema), asyncHandler(async (req, res) => {
  const { title, price, currency = 'IRR', effectiveFrom, reason } = req.body;
  const itemId = Number(req.params.id);
  const saved = await idempotentTransaction(async (tx) => {
    const strategies = await ItemPricingService.getPricingStrategies(tx);
    // v9.0.152 (TD-647، ت۱ الف): فقط فهرست قیمت تنظیم‌شده
    const configuredTitle = priceListMatcher(strategies).match(String(title));
    if (!configuredTitle) throw unknownPriceListError([String(title)]);
    const result = await ItemPricingService.applyPriceWrites(tx, [{ itemId, title: configuredTitle, price, currency, effectiveFrom, reason }], strategies);
    if (result.missingItemIds.length > 0) throw new NotFoundError('کالای مورد نظر یافت نشد یا حذف شده است');
    const change = result.changes[0];
    if (change) {
      await logActivity({
        req,
        tx,
        action: 'UPDATE',
        entity: 'قیمت کالا',
        entityId: itemId,
        description: `تنظیم قیمت "${configuredTitle}" برای کالای "${change.itemName}" به مبلغ ${price} ${currency} از ${formatPersianDate(change.effectiveFrom)}`,
        details: {
          itemId,
          itemCode: change.itemCode,
          itemName: change.itemName,
          title: configuredTitle,
          currency,
          ...startOf(change),
          before: change.beforePrice ? { price: change.beforePrice, currency: change.beforeCurrency } : null,
          after: { price: change.afterPrice, currency: change.currency }
        }
      });
    }
    return { id: result.priceIds[0], title: configuredTitle };
  });
  res.json({ id: saved.id, itemId, title: saved.title, price: Number(price), currency });
}));

// DELETE /items/:id/prices/:priceId — حذف شد (v4.0.29): هیچ فراخوانی frontend ندارد؛
// حذف قیمت‌ها از طریق batch-update انجام می‌شود.

// POST /items/prices/batch-update
// v9.0.175 (TD-660): همه تغییرها و ردیف ممیزی‌شان در یک تراکنش، زیر قفل ردیف کالاها (پیش‌تر قفل ردیف قیمت‌های موجود جلوی
// درج هم‌زمان قیمت تازه را نمی‌گرفت و ممیزی بیرون از تراکنش نوشته می‌شد)
router.post('/items/prices/batch-update', authorizePermission('products.edit_price'), idempotency({ scope: 'items' }), validate(batchPriceUpdateSchema), asyncHandler(async (req, res) => {
  const updates = req.body.updates as z.infer<typeof batchPriceUpdateSchema>['body']['updates'];
  const changes = await idempotentTransaction(async (tx) => {
    const strategies = await ItemPricingService.getPricingStrategies(tx);
    // v9.0.152 (TD-647، ت۱ الف): قیمت فقط برای فهرست تنظیم‌شده ثبت می‌شود؛ حذف قیمت هر عنوانی را می‌پذیرد تا ردیف‌های
    // پیشینِ عنوان ناشناخته پاک‌شدنی بمانند. پیش‌تر ورود سریع «موجودی کل» را فهرست قیمت فروش می‌کرد.
    // v9.0.176 (TD-657): حذف فقط با `remove: true`؛ قیمت صفر، منفی یا نامعتبر در اعتبارسنجی بدنه ۴۰۰ است
    const matcher = priceListMatcher(strategies);
    const unknownTitles = [...new Set(updates.filter(u => !u.remove && !matcher.match(u.title)).map(u => u.title))];
    if (unknownTitles.length > 0) throw unknownPriceListError(unknownTitles);

    const writes = updates.map(u => ({ ...u, remove: u.remove === true }));
    const result = await ItemPricingService.applyPriceWrites(tx, writes, strategies);
    if (result.changes.length > 0) {
      await logActivity({
        req,
        tx,
        action: 'UPDATE',
        entity: 'قیمت کالا',
        description: `به‌روزرسانی دسته‌ای ${result.changes.length} قیمت کالا در سامانه`,
        details: {
          totalModified: result.changes.length,
          changes: result.changes.map(c => ({
            itemId: c.itemId,
            itemCode: c.itemCode,
            itemName: c.itemName,
            title: c.title,
            beforePrice: c.beforePrice,
            afterPrice: c.afterPrice ?? 0,
            ...(c.currency ? { currency: c.currency } : {}),
            action: c.action,
            ...startOf(c),
          }))
        }
      });
    }
    return result.changes;
  });

  res.json({ success: true, count: updates.length, changed: changes.length, current: new Set(changes.filter(c => c.currentChanged).map(c => `${c.itemId}|${c.title}`)).size });
}));

const priceParams = z.object({ id: numericIdString, priceId: numericIdString });
const correctStartSchema = z.object({
  params: priceParams,
  body: z.object({ ...priceStart, effectiveFrom: storageDateParam.refine(day => Boolean(day), 'تاریخ شروع قیمت را وارد کنید') }),
});

const correctionDetails = ({ row, replacement, ...c }: PriceCorrection, itemId: number) => {
  const audited = (price: PriceCorrection['row']) => ({
    priceId: price.id, price: price.price, currency: price.currency, isRemoval: price.isRemoval, effectiveFrom: price.effectiveFrom, reason: price.reason,
  });
  return { itemId, itemCode: c.itemCode, itemName: c.itemName, title: c.title, before: audited(row), after: replacement && audited(replacement) };
};

// v12 (request 25): the corrections of «تاریخچه»; the corrected or withdrawn row stays in the history
router.post('/items/:id/prices/:priceId/start-day', authorizePermission('products.edit_price'), idempotency({ scope: 'items' }), validate(correctStartSchema), asyncHandler(async (req, res) => {
  const itemId = Number(req.params.id);
  const { effectiveFrom, reason } = req.body as { effectiveFrom: string; reason?: string };
  const result = await idempotentTransaction(async (tx) => {
    const correction = await correctPriceStart(tx, { itemId, priceId: Number(req.params.priceId), effectiveFrom, reason });
    if (correction.replacement) {
      await logActivity({
        req, tx, action: 'UPDATE', entity: 'قیمت کالا', entityId: itemId,
        description: `اصلاح تاریخ شروع قیمت "${correction.title}" کالای "${correction.itemName}" از ${formatPersianDate(correction.row.effectiveFrom)} به ${formatPersianDate(effectiveFrom)}`,
        details: correctionDetails(correction, itemId),
      });
    }
    return correction;
  });
  res.json({ success: true, changed: result.replacement !== null, currentChanged: result.currentChanged });
}));

router.post('/items/:id/prices/:priceId/withdraw', authorizePermission('products.edit_price'), idempotency({ scope: 'items' }), validate(z.object({ params: priceParams, body: z.object({}).strict() })), asyncHandler(async (req, res) => {
  const itemId = Number(req.params.id);
  const result = await idempotentTransaction(async (tx) => {
    const correction = await withdrawPrice(tx, { itemId, priceId: Number(req.params.priceId) });
    await logActivity({
      req, tx, action: 'UPDATE', entity: 'قیمت کالا', entityId: itemId,
      description: `برداشتن قیمت "${correction.title}" کالای "${correction.itemName}" که از ${formatPersianDate(correction.row.effectiveFrom)} شروع می‌شد`,
      details: correctionDetails(correction, itemId),
    });
    return correction;
  });
  res.json({ success: true, currentChanged: result.currentChanged });
}));

export default router;
