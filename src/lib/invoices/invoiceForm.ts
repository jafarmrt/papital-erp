import type { Customer, Item } from '../../types';
import { formatPersianDate } from '../../utils';
import { projectLabelOf } from '../transactions/documentProject';
import { fin } from '../financialDecimal';
import { recordedOwnDiscount } from './invoiceDiscount';

/**
 * صفحه صدور فاکتور («صدور فاکتور»): نوع‌ها و توابع خالص فرم — منتقل‌شده بدون تغییر رفتار از CreateInvoicePage
 * تا نگاشت مشتری → خریدار و نگاشت سند → فرم (ویرایش پیش‌فاکتور) فقط یک بار نوشته شوند.
 */

/** ردیف اقلام فرم فاکتور */
export interface InvoiceDocItem {
  item: Item;
  quantity: number;
  unitPrice: number;
  discount: number;
  /** v12: the percent the discount is made from */
  discountPercent?: number | null;
  /** v12: `discount` was written by hand, 0 too; without it and a percent the line takes the percent of the whole invoice */
  ownDiscount?: boolean;
  /** v9.0.300 (TD-790): انبار خود ردیف در پیش‌فاکتور چندانباره؛ بی آن ردیف از انبار بالای فرم است */
  location?: string;
}

/** ردیف اقلام سند در پاسخ GET /documents/:id (کلیدهای camelCase و snake_case) */
export interface InvoiceDocumentLine {
  itemId?: number;
  item_id?: number;
  itemCode?: string;
  item_code?: string;
  code?: string | null;
  itemName?: string;
  item_name?: string;
  name?: string | null;
  itemUnit?: string;
  unit?: string;
  current_stock?: number;
  quantity?: number | string;
  unitPrice?: number | string;
  unit_price?: number | string;
  discount?: number | string;
  discountPercent?: number | null;
  /** انبار ردیف (سند ستون انبار ندارد؛ انبار در ردیف است) */
  location?: string | null;
}

/** پاسخ GET /documents/:id که فرم ویرایش و نمای چاپ از آن استفاده می‌کنند */
export interface InvoiceDocumentDetails {
  id?: number;
  docId?: number;
  type?: string;
  status?: string;
  ref_number?: string;
  date?: string;
  buyer_name?: string | null;
  buyer_city?: string | null;
  buyer_phone?: string | null;
  buyer_address?: string | null;
  notes?: string | null;
  currency?: string;
  exchangeRate?: number | string | null;
  exchange_rate?: number | string | null;
  vatPercent?: number | string | null;
  vat_percent?: number | string | null;
  /** v10.0.260 (TD-1136): هزینه ارسال و خدمات سند */
  serviceChargeAmount?: number | string | null;
  service_charge_amount?: number | string | null;
  crmLeadId?: number | null;
  /** v9.0.336 (TD-778): طرف حساب سند با شناسه */
  partyId?: number | null;
  /** v12: the ISO day the buyer is to pay by */
  dueDate?: string | null;
  /** v12: the number printed on the paper invoice */
  paperNumber?: string | null;
  /** v12: the percent discount of the whole invoice */
  discountPercent?: number | null;
  /** v12: the personnel who made the sale */
  sellerPersonnelId?: number | null;
  sellerName?: string | null;
  /** v12: the last ISO day a proforma holds its goods */
  validUntil?: string | null;
  /** v12: the production project the sale is for */
  projectId?: number | null;
  projectCode?: string | null;
  projectTitle?: string | null;
  /** v10.0.108 (TD-972): نسخه سند که ویرایش آن را می‌فرستد */
  version?: number | null;
  items?: InvoiceDocumentLine[];
}

/** پاسخ POST /documents */
export interface InvoiceSaveResponse {
  docId?: number;
  /** v10.0.86 (TD-1138): کمبود قابل فروش پیش‌فاکتور ذخیره‌شده، هر کالا یک جمله */
  stockWarnings?: string[];
}

/**
 * v10.0.86 (TD-1138، ت۱۴ «هشدار»): متن هشدار کمبود پیش‌فاکتور ذخیره‌شده، یا null وقتی کمبودی نیست. پیش‌فاکتور ذخیره شده
 * است و فقط قطعی شدنش تا تأمین کالا ممکن نیست.
 */
export function proformaStockWarningText(response: InvoiceSaveResponse | null | undefined): string | null {
  const warnings = Array.isArray(response?.stockWarnings) ? response.stockWarnings.filter(w => typeof w === 'string' && w.trim()) : [];
  if (warnings.length === 0) return null;
  return `پیش‌فاکتور ذخیره شد، ولی موجودی قابل فروش کافی نیست و تا تأمین کالا قطعی نمی‌شود. ${warnings.join(' ')}`;
}

/** بدنه POST /documents و PUT /documents/:id صفحه صدور فاکتور */
export interface InvoiceSavePayload {
  docType: string;
  status: string;
  refNumber: string;
  date: string;
  user: string;
  inOut: 'out';
  buyer_name: string;
  buyer_city: string;
  buyer_phone: string;
  buyer_address: string;
  notes: string;
  location: string;
  currency: string;
  exchangeRate: number | null;
  crmLeadId: number | undefined;
  /** v12: the ISO day the buyer is to pay by, null for none; not sent, the customer's payment days fill it */
  dueDate: string | null | undefined;
  /** v12: the number printed on the paper invoice, null for none */
  paperNumber: string | null;
  /** v12: the percent discount of the whole invoice, null for none */
  discountPercent: number | null;
  /** v12: the personnel who made the sale, null for none; not sent, the one the sales file is assigned to */
  sellerPersonnelId: number | null | undefined;
  /** v12: the last ISO day a proforma holds its goods, null for no end; an invoice has none */
  validUntil?: string | null;
  /** v12: the production project the sale is for, null for none */
  projectId: number | null;
  vatPercent: number;
  /** v10.0.108 (TD-972): ویرایش نسخه‌ای را می‌فرستد که فرم از آن ساخته شده است */
  version?: number;
  items: Array<{ itemId: number; quantity: number; unit_price: number; discount?: number; discountPercent?: number; location: string }>;
}

/** استخراج امن آرایه از پاسخ صفحه‌بندی‌شده `{ data }` یا آرایه خام (AGENTS §2) */
export function listFromResponse<T>(res: unknown): T[] {
  if (Array.isArray(res)) return res as T[];
  if (res && typeof res === 'object' && Array.isArray((res as { data?: unknown }).data)) {
    return (res as { data: T[] }).data;
  }
  return [];
}

export type BuyerSource = Partial<Pick<Customer, 'name' | 'province' | 'city' | 'phone' | 'address' | 'contacts'>>;

/** «استان - شهر» بدون تکرار و بدون بخش خالی */
export function customerLocationLabel(c: Pick<BuyerSource, 'province' | 'city'>): string {
  const parts = [c.province, c.city].filter(Boolean).map(s => String(s).trim()).filter(Boolean);
  return parts.filter((v, i, a) => a.indexOf(v) === i).join(' - ');
}

export interface BuyerFields {
  buyerName: string;
  buyerCity: string;
  buyerPhone: string;
  buyerAddress: string;
}

/** نگاشت پرونده مشتری به فیلدهای خریدار فاکتور (تلفن: تلفن مشتری، وگرنه مخاطب اصلی، وگرنه اولین مخاطب) */
export function buyerFieldsOf(customer: BuyerSource): BuyerFields {
  let phone = customer.phone || '';
  if (!phone && Array.isArray(customer.contacts) && customer.contacts.length > 0) {
    const primary = customer.contacts.find(c => c.isPrimary) || customer.contacts[0];
    phone = primary?.phone || '';
  }
  return {
    buyerName: customer.name || '',
    buyerCity: customerLocationLabel(customer) || customer.city || customer.province || '',
    buyerPhone: phone,
    buyerAddress: customer.address || '',
  };
}

/**
 * v9.0.299 (TD-789): این فرم فقط سند فروش ثبت می‌کند. نوعی که از سند بارشده، پیش‌نویس یا پرونده فروش می‌آید و فروش نیست
 * (مثلاً پیش‌فاکتور خرید، `receipt` با وضعیت `proforma`) پذیرفته نمی‌شود؛ پیش‌تر همان نوع می‌ماند و فاکتور بعدی «رسید» ثبت می‌شد.
 */
export const SALES_FORM_DOC_TYPES: readonly string[] = ['invoice', 'proforma'];

export function isSalesFormDocType(type: string | null | undefined): boolean {
  return typeof type === 'string' && SALES_FORM_DOC_TYPES.includes(type);
}

/**
 * v9.0.304 (TD-801): ویرایش پیش‌فاکتور آن را قطعی نمی‌کند؛ `PUT /documents/:id` وضعیت «نهایی» را نمی‌پذیرد و پیش‌فاکتور از
 * گردش کار تأیید خودش قطعی می‌شود. پس گزینه «فاکتور نهایی» در ویرایش بسته است و دلیلش کنار آن نوشته می‌شود.
 */
export const EDIT_FINAL_REFUSED = 'پیش‌فاکتور در ویرایش قطعی نمی‌شود؛ آن را از گردش کار تأیید پیش‌فاکتور قطعی کنید.';

export function finalStatusOptionNote(canFinalizeSales: boolean, isEditing: boolean): string {
  if (!canFinalizeSales) return ' - نیاز به مجوز «قطعی کردن سند فروش»';
  if (isEditing) return ' - پیش‌فاکتور از گردش کار تأیید قطعی می‌شود';
  return '';
}

/** v12: the production project chosen on the form, with its name for the closed picker */
export interface InvoiceProject {
  id: number;
  label: string;
}

/** The project of a saved form draft, or null when the draft has none (or was saved before the field) */
export function invoiceProjectOf(raw: unknown): InvoiceProject | null {
  const { id, label } = (raw ?? {}) as { id?: unknown; label?: unknown };
  return Number.isInteger(Number(id)) && Number(id) > 0 ? { id: Number(id), label: typeof label === 'string' ? label : '' } : null;
}

/** v12: the seller chosen on the form, with the name for the closed picker */
export interface InvoiceSeller {
  id: number;
  name: string;
}

/** The seller of a saved form draft or of a sales file, or null when it names none */
export function invoiceSellerOf(raw: unknown): InvoiceSeller | null {
  const { id, name } = (raw ?? {}) as { id?: unknown; name?: unknown };
  return Number.isInteger(Number(id)) && Number(id) > 0 ? { id: Number(id), name: typeof name === 'string' ? name : '' } : null;
}

/** مقادیر فرم برای ویرایش یک سند (پیش‌فاکتور) بارگذاری‌شده */
export interface InvoiceFormValues extends BuyerFields {
  docType: string;
  status: string;
  refNumber: string;
  date: string | null;
  notes: string;
  currency: string;
  exchangeRate: number;
  vatPercent: number;
  /** v10.0.260 (TD-1136): هزینه ارسال و خدمات ذخیره‌شده سند */
  serviceChargeAmount: number;
  /** پرونده فروشی که خود سند به آن وصل است (نه پرونده‌ای که فرم پیش‌تر از آن باز شده بود) */
  crmLeadId: number | null;
  /** v9.0.336 (TD-778): طرف حساب ذخیره‌شده سند؛ انتخابگر خریدار با آن پر می‌شود، نه با تطبیق نام */
  partyId: number | null;
  /** '' for none */
  dueDate: string;
  /** '' for none */
  paperNumber: string;
  discountPercent: number | null;
  seller: InvoiceSeller | null;
  /** '' for no end */
  validUntil: string;
  project: InvoiceProject | null;
  /** v10.0.108 (TD-972): نسخه سند بارشده؛ ویرایش بدون آن ۴۰۰ و با نسخه کهنه ۴۰۹ می‌گیرد */
  version: number | null;
  docItems: InvoiceDocItem[] | null;
}

export function invoiceFormFromDocument(doc: InvoiceDocumentDetails, fallbackRef: string | undefined): InvoiceFormValues {
  return {
    docType: doc.type || 'invoice',
    status: doc.status || 'proforma',
    refNumber: doc.ref_number || fallbackRef || '',
    date: doc.date ? formatPersianDate(doc.date, { englishDigits: true }) : null,
    buyerName: doc.buyer_name || '',
    buyerCity: doc.buyer_city || '',
    buyerPhone: doc.buyer_phone || '',
    buyerAddress: doc.buyer_address || '',
    notes: doc.notes || '',
    currency: doc.currency || 'IRR',
    exchangeRate: Number(doc.exchangeRate ?? doc.exchange_rate ?? 0) || 0,
    // v7.0.32 (TD-197): بازیابی مالیات ساختاریافته پیش‌فاکتور در حالت ویرایش
    vatPercent: Number(doc.vatPercent ?? doc.vat_percent ?? 0) || 0,
    serviceChargeAmount: Number(doc.serviceChargeAmount ?? doc.service_charge_amount ?? 0) || 0,
    crmLeadId: Number(doc.crmLeadId) > 0 ? Number(doc.crmLeadId) : null,
    partyId: Number(doc.partyId) > 0 ? Number(doc.partyId) : null,
    dueDate: doc.dueDate ?? '',
    paperNumber: doc.paperNumber ?? '',
    discountPercent: doc.discountPercent ?? null,
    seller: invoiceSellerOf({ id: doc.sellerPersonnelId, name: doc.sellerName }),
    validUntil: doc.validUntil ?? '',
    project: invoiceProjectOf({ id: doc.projectId, label: projectLabelOf({ title: doc.projectTitle, projectCode: doc.projectCode }) }),
    version: Number(doc.version) > 0 ? Number(doc.version) : null,
    docItems: Array.isArray(doc.items)
      ? doc.items.map(it => ({
        item: {
          id: it.itemId || it.item_id,
          // v9.0.304 (TD-801): سرور کد کالای ردیف را با کلید `code` می‌فرستد؛ پیش‌تر کد در ویرایش پیش‌فاکتور خالی می‌ماند
          code: it.itemCode || it.item_code || it.code || '',
          name: it.itemName || it.item_name || it.name || 'کالا',
          unit: it.itemUnit || it.unit || 'عدد',
          current_stock: it.current_stock || 0,
        } as Item,
        quantity: Number(it.quantity || 0),
        unitPrice: Number(it.unitPrice || it.unit_price || 0),
        ...recordedOwnDiscount({ discount: Number(it.discount || 0), discountPercent: it.discountPercent ?? null }, doc.discountPercent ?? null),
        location: it.location || undefined,
      }))
      : null,
  };
}

export interface InvoiceLineLocations {
  lines: InvoiceDocItem[];
  /** انبار بالای فرم: انبار مشترک ردیف‌ها، یا در سند چندانباره انبار نخستین ردیف */
  header: string | null;
  multiWarehouse: boolean;
}

/**
 * v9.0.300 (TD-790): انبار سند بارشده از ردیف‌هایش خوانده می‌شود (سند ستون انبار ندارد). پیش‌تر فرم `doc.location` را می‌خواند
 * که نیست و نخستین انبار را برای همه ردیف‌ها می‌فرستاد، پس رزرو انبار ۲ با هر ویرایش به انبار ۱ می‌رفت. انباری که در فهرست
 * انبارهای فعال نیست کنار گذاشته می‌شود. ردیف‌های یک انبار انبار بالا را می‌گیرند و با آن جابه‌جا می‌شوند؛ در سند چندانباره هر
 * ردیف انبار خودش را نگه می‌دارد.
 */
export function invoiceLineLocations(lines: InvoiceDocItem[], warehouseCodes: readonly string[]): InvoiceLineLocations {
  const known = new Set(warehouseCodes);
  const located = lines.map(line => ({ ...line, location: line.location && known.has(line.location) ? line.location : undefined }));
  const distinct = [...new Set(located.map(line => line.location).filter((loc): loc is string => Boolean(loc)))];
  if (distinct.length <= 1) {
    return { lines: located.map(line => ({ ...line, location: undefined })), header: distinct[0] ?? null, multiWarehouse: false };
  }
  return { lines: located, header: located.find(line => line.location)?.location ?? null, multiWarehouse: true };
}

/** انبار مؤثر ردیف: انبار خودش، وگرنه انبار بالای فرم */
export function lineLocationOf(line: Pick<InvoiceDocItem, 'location'>, headerLocation: string): string {
  return line.location || headerLocation;
}

/** How much of an item the lines take from one warehouse: an item may stand on several lines, with another price or discount */
export const quantityOnLines = (lines: readonly InvoiceDocItem[], itemId: InvoiceDocItem['item']['id'], location: string, headerLocation: string): number =>
  lines.reduce((sum, l) => (l.item.id === itemId && lineLocationOf(l, headerLocation) === location ? sum.add(l.quantity) : sum), fin(0)).toNumber();

/** One line can say both: the same price and the same own discount; an amount of money is of its own line only */
const sameTerms = (a: InvoiceDocItem, b: InvoiceDocItem): boolean => a.unitPrice === b.unitPrice && !(a.discount > 0) && !(b.discount > 0)
  && (a.discountPercent ?? null) === (b.discountPercent ?? null) && Boolean(a.ownDiscount) === Boolean(b.ownDiscount);

/**
 * افزودن ردیف: کالای تکراری در همان انبار به مقدار ردیف موجود اضافه می‌شود، در انبار دیگر ردیف تازه است. v11 phase 6.3b
 * (U26): the merged line takes the picker's item, which carries today's stock figures, over one read back from the
 * stored proforma, which carries none. v12 evaluation: with another price or discount it is a new line; before, the price and
 * the discount just typed were dropped without a word.
 */
export function addInvoiceLine(lines: InvoiceDocItem[], line: InvoiceDocItem, headerLocation: string): InvoiceDocItem[] {
  const target = lineLocationOf(line, headerLocation);
  const index = lines.findIndex(p => p.item.id === line.item.id && lineLocationOf(p, headerLocation) === target && sameTerms(p, line));
  if (index < 0) return [...lines, line];
  return lines.map((p, i) => (i === index ? { ...p, item: { ...p.item, ...line.item }, quantity: fin(p.quantity).add(line.quantity).toNumber() } : p));
}

/**
 * v8.0.111 (TD-388): پیش‌نویس فاکتور فروش فقط وقتی ذخیره می‌شود که فرم ردیف یا خریدار داشته باشد. فرمی که پس از ثبت پاک
 * شده پیش‌نویس نیست.
 */
export function isEmptyInvoiceDraft(data: { docItems?: unknown[] | null; buyerName?: string | null }): boolean {
  return !(Array.isArray(data.docItems) && data.docItems.length > 0) && !(data.buyerName || '').trim();
}
