import crypto from 'crypto';
import type { Request } from 'express';
import { and, asc, eq, inArray, isNotNull } from 'drizzle-orm';
import { orm, type DbExecutor } from '../../db/drizzle.js';
import { appSettings, bankAccounts } from '../../db/schema.js';
import { ForbiddenError, ValidationError } from '../../errors/customErrors.js';
import { logActivity } from '../../lib/auditLogger.js';
import { sanitizeAuditValue } from '../../lib/audit/auditSanitizer.js';
import { OptimisticLockError } from '../../lib/occHelper.js';
import { invalidateSettingsCache } from '../../lib/memoryCache.js';
import { systemNowUtcIso } from '../../lib/businessClock.js';
import { ItemPricingService } from '../items/itemPricing.service.js';
import { can } from '../../middleware/authorize.js';
import { refuseTokenGrace } from '../auth/tokenVersionGrace.js';
import { notifyAdmins } from '../notifications/securityNotices.js';
import { bankCodeOfAccount } from '../../lib/storefront/siteBankWarning.js';
import {
  APPROVAL_HOURS_DEFAULT, LOW_STOCK_THRESHOLD_DEFAULT, LOW_STOCK_THRESHOLD_MAX, RESERVATION_HOURS_DEFAULT, RESERVATION_HOURS_MAX, cardNumberError, digitsOnly,
  ibanError, isStockDisplay, normalizeIban, normalizeWhatsappNumber, rialAmountText, whatsappNumberError,
} from '../../lib/storefront/storefrontRules.js';
import { OPEN_ORDERS_PER_PHONE_DEFAULT, OPEN_ORDERS_PER_PHONE_MAX } from '../../lib/storefront/storefrontOrderRules.js';
import { FOLLOW_UP_DAYS_DEFAULT, FOLLOW_UP_DAY_FIELDS, followUpDaysError, type FollowUpDayField } from '../../lib/storefront/storefrontOrderFollowUp.js';
import {
  STOREFRONT_ACCOUNT_CLOSED_MESSAGE, STOREFRONT_MONEY_FIELDS, STOREFRONT_MONEY_PERMISSION, STOREFRONT_SETTING_KEYS as KEYS,
  type StorefrontSettingValues, type StorefrontSettingsInput, type StorefrontSettingsView, type StorefrontTreasuryAccount,
} from '../../lib/storefront/storefrontContracts.js';
import { activeWarehouses, storefrontWarehouseCode } from './storefrontStock.js';
import { readStorefrontBrand } from './storefrontBrand.service.js';
import { forgetOnSale } from './storefrontOnSaleCache.js';

/**
 * v11 phase 8.1 (package 18): the storefront settings in `app_settings` (`sf_*`): the card and IBAN buyers pay to, the
 * free-shipping threshold, the stock reservation hours, the retail and wholesale price lists, how stock is shown and from
 * which warehouse the site sells (start plan decisions 4 and 5), and the hash of the key the
 * storefront app calls the Storefront API with. One save writes the whole group under the lock of its version row, with
 * one audit row in the same transaction; a stale version is 409 (`AGENTS.md` §2.7). The general settings form never
 * writes these keys (it refuses unknown keys). Where the money goes (`STOREFRONT_MONEY_FIELDS`) needs the treasury key besides
 * `storefront.manage`, and a change of it or a new key is told to the system admins (`securityNotices.ts`).
 */
const MONEY_FORBIDDEN_MESSAGE = 'شماره کارت، شبا، صاحب حساب، نام بانک و حساب دریافت پول سایت را فقط کسی عوض می‌کند که مجوز «عملیات خزانه‌داری» هم دارد. این بخش را همان‌طور که بود بگذارید تا بقیهٔ تنظیمات ذخیره شود.';
const HOLDER_MAX = 100;
const BANK_MAX = 60;
const API_KEY_BYTES = 32;

type Stored = Record<string, string>;

async function readStored(executor: DbExecutor, keys: readonly string[]): Promise<Stored> {
  const rows = await executor.select().from(appSettings).where(inArray(appSettings.key, [...keys]));
  return Object.fromEntries(rows.map(r => [r.key, String(r.value ?? '')]));
}

const GROUP_KEYS = [
  KEYS.cardNumber, KEYS.cardHolder, KEYS.bankName, KEYS.iban, KEYS.freeShippingThreshold, KEYS.reservationHours,
  KEYS.retailPriceList, KEYS.wholesalePriceList, KEYS.lowStockThreshold, KEYS.stockDisplay, KEYS.warehouseCode, KEYS.whatsappNumber, KEYS.whatsappEnabled,
  KEYS.enabled, KEYS.ordersEnabled, KEYS.treasuryAccountId, KEYS.openOrdersPerPhone, KEYS.approvalHours, ...FOLLOW_UP_DAY_FIELDS.map(field => KEYS[field]), KEYS.version, KEYS.apiKeyHint, KEYS.apiKeyCreatedAt, KEYS.apiKeySha256,
] as const;

function reservationHoursOf(stored: string | undefined): number {
  const hours = Number(stored);
  return Number.isInteger(hours) && hours >= 1 && hours <= RESERVATION_HOURS_MAX ? hours : RESERVATION_HOURS_DEFAULT;
}

/** v12 phase 8b: the wait of an «به حساب» order, within the same bounds as the reservation */
function approvalHoursOf(stored: string | undefined): number {
  const hours = Number(stored);
  return Number.isInteger(hours) && hours >= 1 && hours <= RESERVATION_HOURS_MAX ? hours : APPROVAL_HOURS_DEFAULT;
}

/** v12: the four waiting periods of a site order's follow-up, in days */
const followUpDaysOf = (stored: Stored): Record<FollowUpDayField, number> => Object.fromEntries(FOLLOW_UP_DAY_FIELDS.map((field) => {
  const text = stored[KEYS[field]] ?? '';
  return [field, text !== '' && followUpDaysError(field, Number(text)) === null ? Number(text) : FOLLOW_UP_DAYS_DEFAULT];
})) as Record<FollowUpDayField, number>;

function lowStockThresholdOf(stored: string | undefined): number {
  if (stored === undefined || stored === '') return LOW_STOCK_THRESHOLD_DEFAULT;
  const value = Number(stored);
  return Number.isInteger(value) && value >= 0 && value <= LOW_STOCK_THRESHOLD_MAX ? value : LOW_STOCK_THRESHOLD_DEFAULT;
}

function openOrdersPerPhoneOf(stored: string | undefined): number {
  const value = Number(stored);
  return Number.isInteger(value) && value >= 1 && value <= OPEN_ORDERS_PER_PHONE_MAX ? value : OPEN_ORDERS_PER_PHONE_DEFAULT;
}

function treasuryAccountIdOf(stored: string | undefined): number {
  const value = Number(stored);
  return Number.isSafeInteger(value) && value > 0 ? value : 0;
}

/**
 * v11 phase 8.2a: the treasury accounts a site payment may be received into: live and active bank accounts in rials with a
 * ledger account (a receipt without one is refused by the treasury anyway)
 */
export async function storefrontTreasuryAccounts(executor: DbExecutor): Promise<StorefrontTreasuryAccount[]> {
  const rows = await executor.select({
    id: bankAccounts.id, title: bankAccounts.title, bankName: bankAccounts.bankName, currency: bankAccounts.currency,
    shebaNumber: bankAccounts.shebaNumber, cardNumber: bankAccounts.cardNumber,
  })
    .from(bankAccounts)
    .where(and(eq(bankAccounts.isDeleted, 0), eq(bankAccounts.isActive, 1), eq(bankAccounts.type, 'bank'), isNotNull(bankAccounts.accountId)))
    .orderBy(asc(bankAccounts.code), asc(bankAccounts.id));
  return rows.filter(r => (r.currency || 'IRR').toUpperCase() === 'IRR').map(r => ({ id: r.id, title: r.title, bankName: r.bankName ?? '', bankCode: bankCodeOfAccount(r) }));
}

function inputOf(stored: Stored): StorefrontSettingValues {
  return {
    cardNumber: stored[KEYS.cardNumber] ?? '',
    cardHolder: stored[KEYS.cardHolder] ?? '',
    bankName: stored[KEYS.bankName] ?? '',
    iban: stored[KEYS.iban] ?? '',
    freeShippingThreshold: stored[KEYS.freeShippingThreshold] ?? '',
    reservationHours: reservationHoursOf(stored[KEYS.reservationHours]),
    retailPriceList: stored[KEYS.retailPriceList] ?? '',
    wholesalePriceList: stored[KEYS.wholesalePriceList] ?? '',
    lowStockThreshold: lowStockThresholdOf(stored[KEYS.lowStockThreshold]),
    stockDisplay: isStockDisplay(stored[KEYS.stockDisplay]) ? stored[KEYS.stockDisplay] as StorefrontSettingsInput['stockDisplay'] : 'status',
    warehouseCode: stored[KEYS.warehouseCode] ?? '',
    whatsappNumber: stored[KEYS.whatsappNumber] ?? '',
    whatsappEnabled: stored[KEYS.whatsappEnabled] === '1',
    enabled: stored[KEYS.enabled] === '1',
    ordersEnabled: stored[KEYS.ordersEnabled] === '1',
    treasuryAccountId: treasuryAccountIdOf(stored[KEYS.treasuryAccountId]),
    openOrdersPerPhone: openOrdersPerPhoneOf(stored[KEYS.openOrdersPerPhone]),
    approvalHours: approvalHoursOf(stored[KEYS.approvalHours]),
    ...followUpDaysOf(stored),
    version: Number(stored[KEYS.version]) || 0,
  };
}

/** The settings the ERP tab shows (the key itself is never shown again, only its last four letters) */
export async function readStorefrontSettings(executor: DbExecutor): Promise<StorefrontSettingsView> {
  const stored = await readStored(executor, GROUP_KEYS);
  const input = inputOf(stored);
  return {
    ...input,
    priceLists: await ItemPricingService.getPricingStrategies(executor),
    warehouses: await activeWarehouses(executor),
    treasuryAccounts: await storefrontTreasuryAccounts(executor),
    effectiveWarehouseCode: await storefrontWarehouseCode(executor, input.warehouseCode),
    apiKey: {
      configured: Boolean(stored[KEYS.apiKeySha256]),
      hint: stored[KEYS.apiKeyHint] ?? '',
      createdAt: stored[KEYS.apiKeyCreatedAt] || null,
    },
    brand: await readStorefrontBrand(executor),
  };
}

/** The values the Storefront API and the order flow read */
export async function storefrontSettingValues(executor: DbExecutor): Promise<StorefrontSettingValues> {
  return inputOf(await readStored(executor, GROUP_KEYS));
}

function checkedInput(input: StorefrontSettingValues, priceLists: string[], warehouseCodes: string[], treasuryIds: number[], storedTreasuryId: number): Omit<StorefrontSettingValues, 'version'> {
  const cardError = cardNumberError(input.cardNumber);
  if (cardError) throw new ValidationError(cardError, undefined, 'STOREFRONT_CARD_INVALID');
  const shebaError = ibanError(input.iban);
  if (shebaError) throw new ValidationError(shebaError, undefined, 'STOREFRONT_IBAN_INVALID');
  const cardHolder = input.cardHolder.trim();
  const bankName = input.bankName.trim();
  if (cardHolder.length > HOLDER_MAX) throw new ValidationError(`نام صاحب حساب حداکثر ${HOLDER_MAX.toLocaleString('fa-IR')} نویسه است.`, undefined, 'STOREFRONT_HOLDER_TOO_LONG');
  if (bankName.length > BANK_MAX) throw new ValidationError(`نام بانک حداکثر ${BANK_MAX.toLocaleString('fa-IR')} نویسه است.`, undefined, 'STOREFRONT_BANK_TOO_LONG');
  const cardNumber = digitsOnly(input.cardNumber);
  const iban = normalizeIban(input.iban);
  if ((cardNumber || iban) && !cardHolder) {
    throw new ValidationError('نام صاحب حساب کارت یا شبا لازم است تا خریدار بداند به چه کسی پرداخت می‌کند.', undefined, 'STOREFRONT_HOLDER_REQUIRED');
  }
  const thresholdText = input.freeShippingThreshold.trim();
  const freeShippingThreshold = thresholdText === '' ? '' : rialAmountText(thresholdText, { allowZero: false });
  if (freeShippingThreshold === null) {
    throw new ValidationError('سقف ارسال رایگان باید مبلغ ریالی بزرگ‌تر از صفر باشد؛ برای خاموش کردن، خالی بگذارید.', undefined, 'STOREFRONT_THRESHOLD_INVALID');
  }
  if (!Number.isInteger(input.reservationHours) || input.reservationHours < 1 || input.reservationHours > RESERVATION_HOURS_MAX) {
    throw new ValidationError(`مهلت رزرو باید ۱ تا ${RESERVATION_HOURS_MAX.toLocaleString('fa-IR')} ساعت باشد.`, undefined, 'STOREFRONT_RESERVATION_INVALID');
  }
  const listOf = (title: string, label: string): string => {
    const wanted = title.trim();
    if (!wanted) return '';
    if (!priceLists.includes(wanted)) throw new ValidationError(`${label} «${wanted}» در تنظیمات قیمت‌گذاری نیست.`, undefined, 'STOREFRONT_PRICE_LIST_NOT_CONFIGURED');
    return wanted;
  };
  const retailPriceList = listOf(input.retailPriceList, 'لیست قیمت تکی');
  const wholesalePriceList = listOf(input.wholesalePriceList, 'لیست قیمت عمده');
  if (retailPriceList && retailPriceList === wholesalePriceList) {
    throw new ValidationError('لیست قیمت تکی و عمده باید دو لیست جدا باشند.', undefined, 'STOREFRONT_PRICE_LISTS_SAME');
  }
  if (!Number.isInteger(input.lowStockThreshold) || input.lowStockThreshold < 0 || input.lowStockThreshold > LOW_STOCK_THRESHOLD_MAX) {
    throw new ValidationError(`آستانه «تعداد کم» باید عدد درست ۰ تا ${LOW_STOCK_THRESHOLD_MAX.toLocaleString('fa-IR')} باشد؛ ۰ یعنی هرگز.`, undefined, 'STOREFRONT_LOW_STOCK_INVALID');
  }
  if (!isStockDisplay(input.stockDisplay)) throw new ValidationError('شیوه نمایش موجودی شناخته نیست.', undefined, 'STOREFRONT_STOCK_DISPLAY_INVALID');
  const warehouseCode = input.warehouseCode.trim();
  if (warehouseCode && !warehouseCodes.includes(warehouseCode)) {
    throw new ValidationError(`انبار «${warehouseCode}» فعال نیست یا وجود ندارد.`, undefined, 'STOREFRONT_WAREHOUSE_INVALID');
  }
  const waError = whatsappNumberError(input.whatsappNumber);
  if (waError) throw new ValidationError(waError, undefined, 'STOREFRONT_WHATSAPP_INVALID');
  const whatsappNumber = normalizeWhatsappNumber(input.whatsappNumber);
  if (input.whatsappEnabled === true && !whatsappNumber) {
    throw new ValidationError('برای روشن کردن دکمهٔ واتس‌اپ، شماره واتس‌اپ فروشگاه را بنویسید.', undefined, 'STOREFRONT_WHATSAPP_REQUIRED');
  }
  // while orders are off, a stored account that has since been closed does not stop a save: who may not change it could save nothing
  const keptAccount = input.ordersEnabled !== true && input.treasuryAccountId === storedTreasuryId;
  if (input.treasuryAccountId !== 0 && !keptAccount && !treasuryIds.includes(input.treasuryAccountId)) {
    if (input.treasuryAccountId === storedTreasuryId) throw new ValidationError(STOREFRONT_ACCOUNT_CLOSED_MESSAGE, undefined, 'STOREFRONT_TREASURY_ACCOUNT_CLOSED');
    throw new ValidationError('حساب دریافت کارت‌به‌کارت باید یک حساب بانکی ریالیِ فعال با سرفصل حسابداری باشد.', undefined, 'STOREFRONT_TREASURY_ACCOUNT_INVALID');
  }
  if (!Number.isInteger(input.openOrdersPerPhone) || input.openOrdersPerPhone < 1 || input.openOrdersPerPhone > OPEN_ORDERS_PER_PHONE_MAX) {
    throw new ValidationError(`سقف سفارش‌های پرداخت‌نشدهٔ هر شماره باید ۱ تا ${OPEN_ORDERS_PER_PHONE_MAX.toLocaleString('fa-IR')} باشد.`, undefined, 'STOREFRONT_OPEN_ORDERS_INVALID');
  }
  if (!Number.isInteger(input.approvalHours) || input.approvalHours < 1 || input.approvalHours > RESERVATION_HOURS_MAX) {
    throw new ValidationError(`مهلت تأیید سفارش «به حساب» باید ۱ تا ${RESERVATION_HOURS_MAX.toLocaleString('fa-IR')} ساعت باشد.`, undefined, 'STOREFRONT_APPROVAL_HOURS_INVALID');
  }
  for (const field of FOLLOW_UP_DAY_FIELDS) {
    const problem = followUpDaysError(field, input[field]);
    if (problem) throw new ValidationError(problem, { field }, 'STOREFRONT_FOLLOW_UP_DAYS_INVALID');
  }
  const ordersEnabled = input.ordersEnabled === true;
  if (ordersEnabled && (!cardNumber && !iban)) {
    throw new ValidationError('برای روشن کردن ثبت سفارش، کارت یا شبای دریافت پول لازم است.', undefined, 'STOREFRONT_ORDERS_NEED_PAYMENT');
  }
  if (ordersEnabled && input.treasuryAccountId === 0) {
    throw new ValidationError('برای روشن کردن ثبت سفارش، حساب دریافت کارت‌به‌کارت را انتخاب کنید.', undefined, 'STOREFRONT_ORDERS_NEED_TREASURY');
  }
  if (ordersEnabled && !retailPriceList) {
    throw new ValidationError('برای روشن کردن ثبت سفارش، لیست قیمت تکی لازم است.', undefined, 'STOREFRONT_ORDERS_NEED_PRICE_LIST');
  }
  return {
    cardNumber, cardHolder, bankName, iban, freeShippingThreshold, reservationHours: input.reservationHours, retailPriceList, wholesalePriceList,
    lowStockThreshold: input.lowStockThreshold, stockDisplay: input.stockDisplay, warehouseCode,
    whatsappNumber, whatsappEnabled: input.whatsappEnabled === true, enabled: input.enabled === true,
    ordersEnabled, treasuryAccountId: input.treasuryAccountId, openOrdersPerPhone: input.openOrdersPerPhone, approvalHours: input.approvalHours,
    lateReceiptDays: input.lateReceiptDays, receiptReminderDays: input.receiptReminderDays, receiptEndDays: input.receiptEndDays, refundDays: input.refundDays,
  };
}

/** Locks the group's version row (made on first use) and checks the version the form was opened with */
async function lockVersion(tx: DbExecutor, expected: number): Promise<number> {
  await tx.insert(appSettings).values({ key: KEYS.version, value: '0' }).onConflictDoNothing({ target: appSettings.key });
  const [row] = await tx.select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, KEYS.version)).for('update');
  const current = Number(row?.value) || 0;
  if (current !== expected) {
    throw new OptimisticLockError({ entityType: 'StorefrontSettings', entityId: KEYS.version, expectedVersion: expected, currentVersion: current });
  }
  return current;
}

async function writeValue(tx: DbExecutor, key: string, value: string): Promise<void> {
  await tx.insert(appSettings).values({ key, value }).onConflictDoUpdate({ target: appSettings.key, set: { value } });
}

export async function saveStorefrontSettings(req: Request, input: StorefrontSettingsInput): Promise<StorefrontSettingsView> {
  const mayMoveMoney = await can(req.user, STOREFRONT_MONEY_PERMISSION);
  await orm.transaction(async (tx) => {
    const current = await lockVersion(tx, input.version);
    const warehouseCodes = (await activeWarehouses(tx)).map(w => w.code);
    const treasuryIds = (await storefrontTreasuryAccounts(tx)).map(a => a.id);
    const before = inputOf(await readStored(tx, GROUP_KEYS));
    // v12 phase 8b: a form without the approval wait keeps the stored one (v12: and without the follow-up periods, theirs)
    const values = checkedInput({
      ...input, approvalHours: input.approvalHours ?? before.approvalHours, lateReceiptDays: input.lateReceiptDays ?? before.lateReceiptDays,
      receiptReminderDays: input.receiptReminderDays ?? before.receiptReminderDays, receiptEndDays: input.receiptEndDays ?? before.receiptEndDays,
      refundDays: input.refundDays ?? before.refundDays,
    }, await ItemPricingService.getPricingStrategies(tx), warehouseCodes, treasuryIds, before.treasuryAccountId);
    const moneyMoves = STOREFRONT_MONEY_FIELDS.some(field => String(before[field]) !== String(values[field]));
    if (moneyMoves) {
      refuseTokenGrace(req);
      if (!mayMoveMoney) throw new ForbiddenError(MONEY_FORBIDDEN_MESSAGE, undefined, 'STOREFRONT_MONEY_FORBIDDEN');
    }
    const changes: Record<string, { before: unknown; after: unknown }> = {};
    const fields = Object.keys(values) as Array<keyof typeof values>;
    for (const field of fields) {
      const after = values[field];
      if (String(before[field]) === String(after)) continue;
      changes[field] = { before: sanitizeAuditValue(field, before[field]), after: sanitizeAuditValue(field, after) };
      await writeValue(tx, KEYS[field], typeof after === 'boolean' ? (after ? '1' : '0') : String(after));
    }
    if (Object.keys(changes).length === 0) return;
    await writeValue(tx, KEYS.version, String(current + 1));
    const { version: _v, ...beforeValues } = before;
    await logActivity({
      req, tx, action: 'SETTING_CHANGE', entity: 'فروشگاه سایت', entityId: 'settings',
      description: 'تنظیمات فروشگاه سایت ذخیره شد', details: { before: beforeValues, after: values, changes },
    });
    if (moneyMoves) await notifyAdmins(tx, 'site_money');
  });
  invalidateSettingsCache();
  // v12 phase 7: the site's kept list of items depends on these settings (the price list, the switch)
  forgetOnSale();
  return readStorefrontSettings(orm);
}

const sha256 = (text: string) => crypto.createHash('sha256').update(text, 'utf8').digest('hex');

/**
 * A new key for the storefront app; the old one stops working at once. The key is answered only here, and the database
 * keeps its SHA-256 and its last four letters.
 */
export async function rotateStorefrontApiKey(req: Request): Promise<{ apiKey: string; hint: string; createdAt: string }> {
  refuseTokenGrace(req);
  const apiKey = `sf_${crypto.randomBytes(API_KEY_BYTES).toString('base64url')}`;
  const hint = apiKey.slice(-4);
  const createdAt = systemNowUtcIso();
  await orm.transaction(async (tx) => {
    const [row] = await tx.select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, KEYS.apiKeySha256)).for('update');
    await writeValue(tx, KEYS.apiKeySha256, sha256(apiKey));
    await writeValue(tx, KEYS.apiKeyHint, hint);
    await writeValue(tx, KEYS.apiKeyCreatedAt, createdAt);
    await logActivity({
      req, tx, action: 'SETTING_CHANGE', entity: 'فروشگاه سایت', entityId: 'api-key',
      description: row?.value ? 'کلید برنامه سایت عوض شد؛ کلید پیشین دیگر کار نمی‌کند' : 'کلید برنامه سایت ساخته شد',
      details: { after: { hint, createdAt } },
    });
    await notifyAdmins(tx, 'site_key');
  });
  invalidateSettingsCache();
  return { apiKey, hint, createdAt };
}

/** Whether the owner has turned the Storefront API on (`sf_enabled`, default off) */
export async function isStorefrontEnabled(): Promise<boolean> {
  const [row] = await orm.select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, KEYS.enabled));
  return String(row?.value ?? '') === '1';
}

/** Whether a presented key is the storefront app's current key (constant time; no stored key = never) */
export async function isStorefrontApiKey(presented: string): Promise<boolean> {
  if (!presented || presented.length > 200) return false;
  const [row] = await orm.select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, KEYS.apiKeySha256));
  const stored = String(row?.value ?? '');
  if (!/^[0-9a-f]{64}$/.test(stored)) return false;
  return crypto.timingSafeEqual(Buffer.from(sha256(presented), 'hex'), Buffer.from(stored, 'hex'));
}

/** v11 phase 8.2a: whether the site takes orders now (`sf_enabled` and `sf_orders_enabled`, both default off) */
export async function isStorefrontOrderingOn(executor: DbExecutor): Promise<boolean> {
  const rows = await executor.select({ key: appSettings.key, value: appSettings.value }).from(appSettings)
    .where(inArray(appSettings.key, [KEYS.enabled, KEYS.ordersEnabled]));
  const on = new Set(rows.filter(r => String(r.value ?? '') === '1').map(r => r.key));
  return on.has(KEYS.enabled) && on.has(KEYS.ordersEnabled);
}
