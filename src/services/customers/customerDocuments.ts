import { and, eq, not } from 'drizzle-orm';
import { orm } from '../../db/drizzle.js';
import { crmLeads, documents } from '../../db/schema.js';
import { NotFoundError } from '../../errors/customErrors.js';
import { foldedContains } from '../../lib/search/searchSql.js';
import { DocumentService } from '../document.service.js';
import { CustomerService } from '../customer.service.js';
import type { PaginatedDocumentsResult } from '../documents/types.js';
import type { LinkableInvoicePage } from '../../lib/crm/leadInvoiceLink.js';
import { heldByAnotherLead } from '../crm/leadInvoiceLink.js';

/** نوع‌های فروش: فاکتور (پیش‌نویس، پیش‌فاکتور و نهایی)، پیش‌فاکتور قدیمی و برگشت از فروش */
export const SALES_DOCUMENT_TYPES = ['invoice', 'proforma', 'return'];

/**
 * v9.0.6 (TD-417، تصمیم مالک محصول ت۱ الف): اسناد پرونده مشتری فقط سندهای فروشی‌اند که نام خریدارشان دقیقاً نام کنونی
 * طرف حساب است. پیش‌تر با جست‌وجوی «شامل» روی شماره، خریدار، یادداشت، کاربر، تلفن و شهر پر می‌شد و اسناد خریدار دیگر،
 * سندهایی که نام در یادداشتشان بود و رسید و حواله انبار را هم نشان می‌داد.
 */
export async function getCustomerSalesDocuments(customerId: number, page = 1, limit = 50): Promise<PaginatedDocumentsResult> {
  const party = await CustomerService.getById(customerId);
  if (!party) throw new NotFoundError('طرف حساب یافت نشد.');
  // v9.0.336 (TD-778، تصمیم ت۶ الف): سند با شناسه طرف حساب (نام سند فقط نمایش است)؛ سند پیشین بی شناسه با نام برابر
  return await DocumentService.getDocuments({ party: { id: party.id, legacyName: party.name }, types: SALES_DOCUMENT_TYPES, page, limit }) as PaginatedDocumentsResult;
}

/**
 * Request 24 of the 1405 data entry: the final sales invoices of a sales file's customer that no other sales file has, for
 * «وصل کردن فاکتور». A file without a customer has none.
 */
export async function getLinkableInvoices(leadId: number, query: { search?: string; page: number; limit: number }): Promise<LinkableInvoicePage> {
  const [lead] = await orm.select({ customerId: crmLeads.customerId }).from(crmLeads).where(and(eq(crmLeads.id, leadId), eq(crmLeads.isDeleted, 0)));
  if (!lead) throw new NotFoundError('پرونده فروش یافت نشد');
  const party = lead.customerId ? await CustomerService.getById(lead.customerId) : null;
  if (!party) return { data: [], total: 0, page: 1, limit: query.limit, totalPages: 1 };
  // the search reads the number alone: every invoice here has the same buyer, phone and city
  const found = await DocumentService.getDocuments({
    party: { id: party.id, legacyName: party.name }, type: 'invoice', status: 'final', page: query.page, limit: query.limit,
    where: and(not(heldByAnotherLead(leadId)), foldedContains([documents.refNumber], query.search)),
  }) as PaginatedDocumentsResult;
  return {
    ...found,
    data: found.data.map(d => ({ id: d.id, refNumber: d.refNumber, date: d.date, currency: d.currency || 'IRR', payableAmount: d.payableAmount ?? d.totalAmount })),
  };
}
