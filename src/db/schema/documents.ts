import { pgTable, text, serial, numeric, integer, jsonb, timestamp, index, uniqueIndex, varchar, primaryKey, check, type AnyPgColumn } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import type { FinancialAttachment } from '../../types';
import type { OrderPriceApproval } from '../../lib/procurement/orderPriceLimit';
import type { ConversionSide } from '../../lib/documents/itemConversion';
import { users } from './auth';
import { registerColumnRef, baseRelations } from './baseRelations';
import { moneyNumeric, unitPriceNumeric } from './moneyColumn';

export const documents = pgTable('documents', {
  id: serial('id').primaryKey(),
  type: text('type').notNull(),
  refNumber: text('ref_number').notNull(),
  // v7.0.21 (TD-178 / audit P0-2): سال مالی «پارتیشن شماره‌گذاری» — همان سالی که شمارنده document_ref_counters
  // هنگام تخصیص شماره عطف استفاده کرده است. یکتایی شماره عطف روی (type, ref_fiscal_year, ref_number) است
  // (ایندکس uq_documents_type_fy_ref_active در مهاجرت 0015). در صورت تهی بودن، تریگر دیتابیس آن را از date پر می‌کند.
  refFiscalYear: integer('ref_fiscal_year'),
  date: timestamp('date', { withTimezone: false, mode: 'string' }).notNull(),
  // V10-4.3 / TD-169: لینک رسمی سند به پرونده فروش CRM — ارجاع از طریق baseRelations
  crmLeadId: integer('crm_lead_id').references(baseRelations.crmLeadsId, { onDelete: 'set null' }),
  // V3.1.46 (TD-070) / TD-169: لینک رسمی سند انبار/فاکتور به پروژه تولید — ارجاع از طریق baseRelations
  projectId: integer('project_id').references(baseRelations.productionProjectsId),
  // v7.0.81 (TD-230): فاکتور فروش اصلی سند برگشت از فروش؛ بهای ورود کالای برگشتی از گردش خروج همان فاکتور خوانده می‌شود
  returnOfDocumentId: integer('return_of_document_id').references((): AnyPgColumn => documents.id),
  // v9.0.347 (TD-691، تصمیم ت۲ بسته ۱۰): درخواست خریدی که «تبدیل به سفارش» این سفارش را برایش صادر کرده است؛ فهرست،
  // خلاصه و تحویل سفارش‌های تدارکات فقط سندهای دارای این پیوند را می‌بینند (مهاجرت 0082)
  procurementRequisitionId: integer('procurement_requisition_id').references(baseRelations.purchaseRequisitionsId),
  /** The ISO day the document is to be paid by; NULL when none was agreed (src/lib/transactions/documentDueDate.ts) */
  dueDate: text('due_date'),
  /** The number printed on the paper invoice of a sales document; NULL when none was written (src/lib/transactions/paperNumber.ts) */
  paperNumber: text('paper_number'),
  /** The last ISO day a sales proforma holds its goods; NULL holds them without an end (src/lib/documents/proformaValidity.ts, migration 0083) */
  validUntil: text('valid_until'),
  /** The user who recorded the document (migration 0083); NULL on older ones and on what the system records itself */
  createdById: integer('created_by_id').references(() => users.id, { onDelete: 'set null' }),
  user: text('user'),
  notes: text('notes'),
  // v9.0.336 (TD-778، تصمیم ت۶ الف بسته ۸): طرف حساب سند فروش و خرید با شناسه (مهاجرت 0080)؛ نام خریدار فقط برای نمایش است
  partyId: integer('party_id').references(baseRelations.customersId),
  // v10.1.37 (N-01، TD-1283، تصمیم ت۴ الف طرح کارتابل کارگاه): پرسنلی که حواله به دست او داده می‌شود (مهاجرت 0119)
  recipientPersonnelId: integer('recipient_personnel_id').references(baseRelations.personnelId),
  // v12 colleague sales (migration 0038): stamped when a sales invoice is first finalized, from its party's link; NULL not
  // yet stamped, '' trade receivables, 'colleague' / 'partner' the colleague's running account (src/lib/accounting/runningAccount.ts)
  runningAccount: text('running_account'),
  runningAccountPersonnelId: integer('running_account_personnel_id').references(baseRelations.personnelId),
  /** The personnel who made the sale of a sales invoice or proforma; NULL when none was named (src/services/documents/documentSeller.ts) */
  sellerPersonnelId: integer('seller_personnel_id').references(baseRelations.personnelId),
  /** The percent discount of the whole invoice, for its lines without one of their own; the money is on the lines (src/lib/transactions/discountPercent.ts) */
  discountPercent: numeric('discount_percent', { precision: 7, scale: 4, mode: 'number' }),
  buyerName: text('buyer_name').default(''),
  buyerCity: text('buyer_city').default(''),
  buyerPhone: text('buyer_phone').default(''),
  buyerAddress: text('buyer_address').default(''),
  status: text('status').default('final'),
  currency: text('currency').default('IRR'),
  // v7.0.32 (TD-197 / audit P1-7): مالیات بر ارزش افزوده ساختاریافته؛ تنها منبع مبلغ مالیات سند حسابداری فروش.
  // vat_amount مبلغ نهایی مالیات (به ارز سند) است؛ vat_percent فقط برای نمایش/ویرایش فرم نگه داشته می‌شود.
  vatPercent: numeric('vat_percent', { precision: 5, scale: 2, mode: 'number' }).notNull().default(0),
  vatAmount: moneyNumeric('vat_amount').notNull().default(sql`0`),
  // v7.0.103 (TD-191): هزینه ارسال و کارمزد فاکتور فروش (سفارش ووکامرس)؛ در سند حسابداری به «درآمد حمل و خدمات» می‌رود
  serviceChargeAmount: moneyNumeric('service_charge_amount').notNull().default(sql`0`),
  // v7.0.63 (TD-198): نرخ تسعیر (ریال به ازای یک واحد ارز سند)؛ برای سند غیرریالی الزامی، برای ریالی تهی.
  exchangeRate: moneyNumeric('exchange_rate'),
  attachments: jsonb('attachments').$type<FinancialAttachment[]>().default([]),
  /** A purchase order priced far above its requisition's estimate: who set the price and what another user approved (migration 0063) */
  orderPriceApproval: jsonb('order_price_approval').$type<OrderPriceApproval>(),
  version: integer('version').notNull().default(1),
  isDeleted: integer('is_deleted').default(0),
  deletedAt: timestamp('deleted_at', { withTimezone: true, mode: 'string' }),
  deletedBy: text('deleted_by'),
  /** v12: the day of the void of a document of a locked day: the reports keep it on its own day and take it back on this one (migration 0073) */
  voidCountedOn: text('void_counted_on'),
  /** v12: and whether it came from an online order then */
  voidCountedOnline: integer('void_counted_online').notNull().default(0),
  /** v12: a conversion of goods («تبدیل کالا»): the rials beside the cost of the consumed goods that the made ones took */
  conversionExtraCost: moneyNumeric('conversion_extra_cost').notNull().default(sql`0`),
}, (table) => ({
  chk_conversion_extra_cost: check('chk_documents_conversion_extra_cost',
    sql`${table.conversionExtraCost} >= 0 AND (${table.conversionExtraCost} = 0 OR ${table.type} = 'conversion')`),
  chk_discount_percent: check('chk_documents_discount_percent', sql`${table.discountPercent} BETWEEN 0 AND 100`),
  chk_void_counted_on: check('chk_documents_void_counted_on',
    sql`${table.voidCountedOn} IS NULL OR (${table.isDeleted} = 1 AND erp_date_text_ok(${table.voidCountedOn}, 'iso'::text))`),
  chk_void_counted_online: check('chk_documents_void_counted_online', sql`${table.voidCountedOnline} IN (0, 1)`),
  idx_void_counted_on: index('idx_documents_void_counted_on').on(table.voidCountedOn).where(sql`void_counted_on IS NOT NULL`),
  idx_type_deleted: index('docs_type_deleted').on(table.type, table.isDeleted),
  idx_date: index('docs_date').on(table.date),
  idx_buyer_name: index('idx_docs_buyer_name').on(table.buyerName),
  idx_docs_project: index('idx_docs_project').on(table.projectId),
  chk_due_date: check('chk_documents_due_date_datefmt', sql`${table.dueDate} <> '' AND erp_date_text_ok(${table.dueDate}, 'iso'::text)`),
  chk_paper_number: check('chk_documents_paper_number', sql`btrim(${table.paperNumber}) <> ''`),
  idx_docs_due_date: index('idx_docs_due_date').on(table.dueDate).where(sql`${table.dueDate} IS NOT NULL`),
  chk_valid_until: check('chk_documents_valid_until_datefmt', sql`${table.validUntil} <> '' AND erp_date_text_ok(${table.validUntil}, 'iso'::text)`),
  idx_docs_valid_until: index('idx_docs_valid_until').on(table.validUntil).where(sql`${table.validUntil} IS NOT NULL`),
  idx_documents_created_by_id: index('idx_documents_created_by_id').on(table.createdById).where(sql`${table.createdById} IS NOT NULL`),
  idx_docs_return_of_document: index('idx_docs_return_of_document').on(table.returnOfDocumentId),
  idx_docs_procurement_requisition: index('idx_docs_procurement_requisition').on(table.procurementRequisitionId).where(sql`procurement_requisition_id IS NOT NULL`),
  // v9.0.448 (TD-613): indexes of migrations 0015 and 0080, declared so the schema matches the database; the unique one is
  // built only on data without duplicate numbers
  idx_docs_type_ref_fiscal_year: index('idx_docs_type_ref_fiscal_year').on(table.type, table.refFiscalYear),
  uq_documents_type_fy_ref_active: uniqueIndex('uq_documents_type_fy_ref_active').on(table.type, table.refFiscalYear, table.refNumber)
    .where(sql`${table.isDeleted} = 0 AND length(${table.refNumber}) > 0`),
  idx_documents_party_id: index('idx_documents_party_id').on(table.partyId).where(sql`${table.partyId} IS NOT NULL`),
  idx_documents_running_account_personnel_id: index('idx_documents_running_account_personnel_id').on(table.runningAccountPersonnelId).where(sql`${table.runningAccountPersonnelId} IS NOT NULL`),
  // v9.0.449 (TD-614): an index leading with each foreign key column (migration 0094)
  idx_documents_crm_lead_id: index('idx_documents_crm_lead_id').on(table.crmLeadId).where(sql`${table.crmLeadId} IS NOT NULL`),
  idx_documents_seller_personnel_id: index('idx_documents_seller_personnel_id').on(table.sellerPersonnelId).where(sql`${table.sellerPersonnelId} IS NOT NULL`),
  idx_documents_recipient_personnel_id: index('idx_documents_recipient_personnel_id').on(table.recipientPersonnelId).where(sql`${table.recipientPersonnelId} IS NOT NULL`),
}));
registerColumnRef('documents.id', () => documents.id);

// v7.0.62 (TD-179): گزارش اصلاح سال مالی شماره‌گذاری اسناد روز مرزی نوروز (مهاجرت 0024). فقط گزارش؛ شماره عطف تغییر نمی‌کند.
export const refFiscalYearCorrections = pgTable('ref_fiscal_year_corrections', {
  id: serial('id').primaryKey(),
  documentId: integer('document_id').notNull().references(() => documents.id),
  docType: text('doc_type').notNull(),
  refNumber: text('ref_number').notNull(),
  documentDate: timestamp('document_date', { withTimezone: false, mode: 'string' }).notNull(),
  oldFiscalYear: integer('old_fiscal_year').notNull(),
  newFiscalYear: integer('new_fiscal_year').notNull(),
  status: text('status').notNull(), // 'corrected' | 'conflict'
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).defaultNow(),
}, (table) => ({
  // v9.0.449 (TD-614): an index leading with each foreign key column (migration 0094)
  idx_ref_fiscal_year_corrections_document_id: index('idx_ref_fiscal_year_corrections_document_id').on(table.documentId),
}));

export const documentRefCounters = pgTable('document_ref_counters', {
  docType: varchar('doc_type', { length: 20 }).notNull(),
  fiscalYear: integer('fiscal_year').notNull(),
  lastRefNumber: integer('last_ref_number').notNull().default(0),
}, (t) => ({
  pk: primaryKey({ columns: [t.docType, t.fiscalYear] }),
}));

export const documentItems = pgTable('document_items', {
  id: serial('id').primaryKey(),
  documentId: integer('document_id').notNull().references(() => documents.id),
  itemId: integer('item_id').notNull().references(baseRelations.itemsId),
  quantity: numeric('quantity', { precision: 18, scale: 4, mode: 'number' }).notNull(),
  unitPrice: unitPriceNumeric('unit_price').default(sql`0`),
  discount: moneyNumeric('discount').default(sql`0`),
  /** The percent `discount` was made from; NULL for an amount written by hand (src/lib/transactions/discountPercent.ts) */
  discountPercent: numeric('discount_percent', { precision: 7, scale: 4, mode: 'number' }),
  location: text('location').default('main'),
  isDeleted: integer('is_deleted').default(0),
  // v12: the user confirmed that this zero-price line of a receipt or purchase is donated goods (incomingLineCost.ts)
  donated: integer('donated').notNull().default(0),
  /** v12: a line of a voided document that the reports still count (`documents.void_counted_on`) */
  voidCounted: integer('void_counted').notNull().default(0),
  /** v12: on a line of a conversion, whether its goods were consumed (`out`) or made (`in`); NULL on every other document */
  conversionSide: text('conversion_side').$type<ConversionSide>(),
  // v12 (request 7): what the user wrote in the second unit of the item, and the ratio of that day; NULL for the main unit.
  // `quantity` and `unit_price` are always in the main unit
  enteredQuantity: numeric('entered_quantity', { precision: 18, scale: 4, mode: 'number' }),
  enteredUnit: text('entered_unit'),
  enteredRatio: numeric('entered_ratio', { precision: 24, scale: 12, mode: 'number' }),
}, (table) => ({
  chk_entered_unit: check('chk_document_items_entered_unit', sql`(${table.enteredUnit} IS NULL AND ${table.enteredQuantity} IS NULL AND ${table.enteredRatio} IS NULL) OR (${table.enteredUnit} IS NOT NULL AND btrim(${table.enteredUnit}) <> '' AND ${table.enteredQuantity} IS NOT NULL AND ${table.enteredQuantity} >= 0 AND ${table.enteredRatio} IS NOT NULL AND ${table.enteredRatio} > 0)`),
  chk_conversion_side: check('chk_document_items_conversion_side', sql`${table.conversionSide} IS NULL OR ${table.conversionSide} IN ('out', 'in')`),
  chk_void_counted: check('chk_document_items_void_counted', sql`${table.voidCounted} IN (0, 1)`),
  chk_discount_percent: check('chk_document_items_discount_percent', sql`${table.discountPercent} BETWEEN 0 AND 100`),
  chk_donated: check('chk_document_items_donated', sql`${table.donated} IN (0, 1)`),
  idx_doc_id: index('doc_items_doc_id').on(table.documentId),
  idx_item_id: index('doc_items_item_id').on(table.itemId),
  // v9.0.448 (TD-613): index of migration 0012, declared so the schema matches the database
  idx_doc_items_deleted: index('idx_doc_items_deleted').on(table.isDeleted),
}));


/**
 * v11 history import, tool 3 (migration 0008): the Excel number of each past sales invoice the import recorded, so a past
 * return is linked to its invoice and a past receipt settles that invoice first. One row per kind and Excel number; a
 * voided document's row is taken over by the next import of the number.
 */
export const historyImportRefs = pgTable('history_import_refs', {
  kind: text('kind').notNull(),
  excelRef: text('excel_ref').notNull(),
  documentId: integer('document_id').notNull().references(() => documents.id),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).notNull().defaultNow(),
}, (t) => ({
  pk: primaryKey({ name: 'history_import_refs_pkey', columns: [t.kind, t.excelRef] }),
  idx_document: index('idx_history_import_refs_document').on(t.documentId),
}));

/**
 * v11 history import, tool 6 (migration 0011): the supplier's invoice number of each past purchase receipt the import
 * recorded, so a past supplier payment that names it settles that receipt first. Keyed by the document: one supplier and
 * number can be several receipts (one per day and warehouse).
 */
export const historyImportPurchaseRefs = pgTable('history_import_purchase_refs', {
  documentId: integer('document_id').notNull().references(() => documents.id),
  supplierId: integer('supplier_id').notNull().references(baseRelations.customersId),
  excelRef: text('excel_ref').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).notNull().defaultNow(),
}, (t) => ({
  pk: primaryKey({ name: 'history_import_purchase_refs_pkey', columns: [t.documentId, t.excelRef] }),
  idx_supplier_ref: index('idx_history_import_purchase_refs_supplier_ref').on(t.supplierId, t.excelRef),
}));
