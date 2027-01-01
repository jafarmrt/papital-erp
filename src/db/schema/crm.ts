import { recordVersion } from './recordVersion.js';
import { pgTable, text, serial, numeric, integer, jsonb, timestamp, index, uniqueIndex, check } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { registerColumnRef, baseRelations } from './baseRelations';
import { users } from './auth';
import { moneyNumeric } from './moneyColumn';

/** v12 (migration 0089): the groups of customers the reports tell apart; rule in src/lib/customers/customerGroups.ts */
export const customerGroups = pgTable('customer_groups', {
  id: serial('id').primaryKey(),
  name: text('name').notNull(),
  /** 1 on the one group a party made by a site order gets */
  isSiteDefault: integer('is_site_default').notNull().default(0),
  createdById: integer('created_by_id').references(() => users.id),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' }).notNull().defaultNow(),
  version: integer('version').notNull().default(1),
  isDeleted: integer('is_deleted').notNull().default(0),
}, (table) => ({
  uq_customer_groups_name_active: uniqueIndex('uq_customer_groups_name_active').on(sql`lower(btrim(${table.name}))`).where(sql`${table.isDeleted} = 0`),
  uq_customer_groups_site_default: uniqueIndex('uq_customer_groups_site_default').on(table.isSiteDefault).where(sql`${table.isSiteDefault} = 1 AND ${table.isDeleted} = 0`),
  idx_customer_groups_created_by_id: index('idx_customer_groups_created_by_id').on(table.createdById).where(sql`${table.createdById} IS NOT NULL`),
  chk_name: check('chk_customer_groups_name', sql`btrim(${table.name}) <> ''`),
}));

/** The groups a fresh install has (migration 0089), made again by the factory reset */
export const FIRST_CUSTOMER_GROUPS: ReadonlyArray<typeof customerGroups.$inferInsert> = [
  { name: 'فروشگاه‌ها' }, { name: 'مشتری‌های نهایی' }, { name: 'شرکت‌ها' }, { name: 'خریداران سایت', isSiteDefault: 1 },
];

export const customers = pgTable('customers', {
  id: serial('id').primaryKey(),
  name: text('name').notNull(),
  contactName: text('contact_name').default(''),
  country: text('country').default('ایران'),
  province: text('province').default(''),
  phone: text('phone').default(''),
  city: text('city').default(''),
  address: text('address').default(''),
  notes: text('notes').default(''),
  partyType: text('party_type').default('customer'), // 'customer', 'supplier', 'both'
  supplierCategory: text('supplier_category').default(''), // category of supply e.g. سنگ، فلز، بسته‌بندی
  bankInfo: jsonb('bank_info').default({}), // { bankName, accountNumber, shaba, cardNumber }
  contacts: jsonb('contacts').default([]),
  // v10.1.15 (N-02 بخش ۱، migration 0112): راه‌های ارتباط؛ قاعده در src/lib/customers/contactChannels.ts
  website: text('website').default(''),
  email: text('email').default(''),
  instagram: text('instagram').default(''),
  // v12 colleague sales (migration 0038): the colleague or partner this party stands for and the running account its sales
  // go to ('colleague' 3208, 'partner' 4101; '' an ordinary party); rule in src/lib/accounting/runningAccount.ts
  personnelId: integer('personnel_id').references(baseRelations.personnelId),
  runningAccount: text('running_account').notNull().default(''),
  /** After how many days a sales invoice of the customer is to be paid; NULL when none was agreed (src/lib/customers/paymentDays.ts) */
  paymentDays: integer('payment_days'),
  /** The percent discount the invoice form proposes for the customer; NULL for none (src/lib/transactions/discountPercent.ts) */
  discountPercent: numeric('discount_percent', { precision: 7, scale: 4, mode: 'number' }),
  /** The one group of the customer for the reports; NULL for none */
  groupId: integer('group_id').references(() => customerGroups.id),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).defaultNow(),
  version: integer('version').notNull().default(1),
  isDeleted: integer('is_deleted').default(0)
}, (table) => ({
  nameTrgmIdx: index('customers_name_trgm_idx').using('gin', sql`${table.name} gin_trgm_ops`),
  idx_customers_party_type: index('idx_customers_party_type').on(table.partyType),
  idx_customers_is_deleted: index('idx_customers_is_deleted').on(table.isDeleted),
  // v9.0.8 (TD-420): ایندکس یکتای جزئی uq_customers_name_active روی lower(btrim(name)) برای طرف حساب‌های فعال را مهاجرت 0052
  // فقط روی داده بدون نام تکراری می‌سازد (src/services/customers/customerIdentity.ts)؛ v9.0.448 (TD-613): اعلام‌شده تا اسکیما با پایگاه‌داده بخواند
  uq_customers_name_active: uniqueIndex('uq_customers_name_active').on(sql`lower(btrim(${table.name}))`).where(sql`${table.isDeleted} = 0`),
  idx_customers_personnel_id: index('idx_customers_personnel_id').on(table.personnelId).where(sql`${table.personnelId} IS NOT NULL`),
  idx_customers_group_id: index('idx_customers_group_id').on(table.groupId).where(sql`${table.groupId} IS NOT NULL`),
  chk_discount_percent: check('chk_customers_discount_percent', sql`${table.discountPercent} BETWEEN 0 AND 100`),
  chk_payment_days: check('chk_customers_payment_days', sql`${table.paymentDays} BETWEEN 0 AND 365`),
  uq_customers_personnel_live: uniqueIndex('uq_customers_personnel_live').on(table.personnelId).where(sql`${table.isDeleted} = 0 AND ${table.personnelId} IS NOT NULL`),
}));
registerColumnRef('customers.id', () => customers.id);

// v10.1.23 (N-02 بخش ۳، ت۱۳ طرح ارتباط با مشتری، migration 0115): برچسب‌های طرف حساب؛ قاعده در src/lib/customers/customerTags.ts
export const customerTags = pgTable('customer_tags', {
  id: serial('id').primaryKey(),
  name: text('name').notNull(),
  color: text('color').notNull().default('slate'),
  createdById: integer('created_by_id').references(() => users.id),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' }).notNull().defaultNow(),
  version: integer('version').notNull().default(1),
  isDeleted: integer('is_deleted').notNull().default(0),
}, (table) => ({
  uq_customer_tags_name_active: uniqueIndex('uq_customer_tags_name_active').on(sql`lower(btrim(${table.name}))`).where(sql`${table.isDeleted} = 0`),
  idx_customer_tags_created_by: index('idx_customer_tags_created_by').on(table.createdById).where(sql`${table.createdById} IS NOT NULL`),
}));

export const customerTagLinks = pgTable('customer_tag_links', {
  id: serial('id').primaryKey(),
  customerId: integer('customer_id').notNull().references(() => customers.id),
  tagId: integer('tag_id').notNull().references(() => customerTags.id),
  createdById: integer('created_by_id').references(() => users.id),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).notNull().defaultNow(),
}, (table) => ({
  uq_customer_tag_links_customer_tag: uniqueIndex('uq_customer_tag_links_customer_tag').on(table.customerId, table.tagId),
  idx_customer_tag_links_tag: index('idx_customer_tag_links_tag').on(table.tagId),
  idx_customer_tag_links_created_by: index('idx_customer_tag_links_created_by').on(table.createdById).where(sql`${table.createdById} IS NOT NULL`),
}));

export const crmLeads = pgTable('crm_leads', {
  id: serial('id').primaryKey(),
  title: text('title').notNull(),
  customerId: integer('customer_id').references(() => customers.id),
  customerName: text('customer_name').default(''),
  phone: text('phone').default(''),
  company: text('company').default(''),
  source: text('source').default('تماس تلفنی'), // 'تماس تلفنی', 'وبسایت', 'معرف', 'نمایشگاه', 'شبکه‌های اجتماعی', 'سایر'
  stage: text('stage').default('lead'), // 'lead', 'qualified', 'proposal', 'won', 'lost'
  estimatedValue: moneyNumeric('estimated_value').default(sql`0`),
  currency: text('currency').default('IRR'),
  probability: integer('probability').default(50),
  assignedTo: text('assigned_to').default(''),
  // V10-4.1 / TD-169: فروشنده مسئول از پرسنل — ارجاع از طریق baseRelations
  assignedPersonnelId: integer('assigned_personnel_id').references(baseRelations.personnelId),
  expectedCloseDate: text('expected_close_date').default(''),
  notes: text('notes').default(''),
  status: text('status').default('active'), // 'active', 'won', 'lost', 'archived'
  // v10.1.18 (N-02 بخش ۲، migration 0113): دلیل از دست رفتن از فهرست `CRM_LOST_REASONS` و شرح «سایر»
  lostReason: text('lost_reason').default(''),
  lostReasonNote: text('lost_reason_note').default(''),
  contacts: jsonb('contacts').default([]),
  hasProforma: integer('has_proforma').default(0),
  // V3.1.29: Loose reference without circular FK constraint — documents.crmLeadId is the single source of truth for the relationship
  proformaId: integer('proforma_id'),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' }).defaultNow(),
  createdBy: text('created_by').default(''),
  isDeleted: integer('is_deleted').default(0),
  version: recordVersion(),
}, (table) => ({
  idx_crm_stage: index('idx_crm_stage').on(table.stage),
  idx_crm_assigned: index('idx_crm_assigned').on(table.assignedTo),
  idx_crm_deleted: index('idx_crm_deleted').on(table.isDeleted),
  idx_crm_proforma: index('idx_crm_proforma').on(table.proformaId),
  // v9.0.449 (TD-614): an index leading with each foreign key column (migration 0094)
  idx_crm_leads_assigned_personnel_id: index('idx_crm_leads_assigned_personnel_id').on(table.assignedPersonnelId).where(sql`${table.assignedPersonnelId} IS NOT NULL`),
  idx_crm_leads_customer_id: index('idx_crm_leads_customer_id').on(table.customerId).where(sql`${table.customerId} IS NOT NULL`),
}));
registerColumnRef('crmLeads.id', () => crmLeads.id);

export const crmActivities = pgTable('crm_activities', {
  id: serial('id').primaryKey(),
  leadId: integer('lead_id').references(() => crmLeads.id),
  customerId: integer('customer_id').references(() => customers.id),
  type: text('type').notNull(), // 'call', 'meeting', 'email', 'whatsapp', 'note', 'quote', 'task'
  title: text('title').notNull(),
  description: text('description').default(''),
  result: text('result').default(''),
  loggedBy: text('logged_by').default(''),
  assignedTo: text('assigned_to').default(''),
  // V10-4.1 / TD-169: مسئول تسک از پرسنل — ارجاع از طریق baseRelations
  assignedPersonnelId: integer('assigned_personnel_id').references(baseRelations.personnelId),
  mentions: jsonb('mentions').default([]),
  activityDate: text('activity_date').default(''),
  activityDateIso: text('activity_date_iso').default(''),
  nextFollowUpDate: text('next_followup_date').default(''),
  nextFollowUpDateIso: text('next_followup_date_iso').default(''),
  nextFollowUpTask: text('next_followup_task').default(''),
  isFollowUpCompleted: integer('is_followup_completed').default(0),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).defaultNow(),
  // v10.1.18 (N-02 بخش ۲، migration 0113): ویرایش با نسخه (قفل خوش‌بینانه) و نام آخرین ویرایشگر
  version: integer('version').notNull().default(1),
  updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' }),
  updatedBy: text('updated_by').default(''),
  isDeleted: integer('is_deleted').default(0),
}, (table) => ({
  idx_crm_act_lead: index('idx_crm_act_lead').on(table.leadId),
  idx_crm_act_cust: index('idx_crm_act_cust').on(table.customerId),
  idx_crm_act_date: index('idx_crm_act_date').on(table.activityDate),
  idx_crm_act_date_iso: index('idx_crm_act_date_iso').on(table.activityDateIso),
  idx_crm_act_next_iso: index('idx_crm_act_next_iso').on(table.nextFollowUpDateIso),
  idx_crm_act_deleted: index('idx_crm_act_deleted').on(table.isDeleted),
  // v9.0.449 (TD-614): an index leading with each foreign key column (migration 0094)
  idx_crm_activities_assigned_personnel_id: index('idx_crm_activities_assigned_personnel_id').on(table.assignedPersonnelId).where(sql`${table.assignedPersonnelId} IS NOT NULL`),
}));

/**
 * v10.1.18 (N-02 بخش ۲، migration 0113): هر تغییر مرحله پرونده فروش (چه کسی، کی، از کدام مرحله به کدام، و فروشنده پرونده
 * در آن لحظه)؛ گزارش قیف از همین جدول ساخته می‌شود. تغییرهای پیش از این نسخه ثبت نشده‌اند.
 */
export const crmLeadStageHistory = pgTable('crm_lead_stage_history', {
  id: serial('id').primaryKey(),
  leadId: integer('lead_id').notNull().references(() => crmLeads.id),
  fromStage: text('from_stage'),
  toStage: text('to_stage').notNull(),
  lostReason: text('lost_reason').notNull().default(''),
  assignedPersonnelId: integer('assigned_personnel_id').references(baseRelations.personnelId),
  changedById: integer('changed_by_id').references(() => users.id),
  changedByName: text('changed_by_name').notNull().default(''),
  changedAt: timestamp('changed_at', { withTimezone: true, mode: 'string' }).notNull().defaultNow(),
  // v10.1.70 (migration 0125): `live` از همین نسخه به بعد؛ `backfill` / `backfill_estimated` بازسازی تاریخچه پیش از ۱۰.۱.۱۸
  // از دفترچه اقدامات پرونده (`erp_backfill_crm_lead_stage_history`)، دومی با مرحله یا تاریخ تخمینی
  source: text('source').notNull().default('live'),
}, (table) => ({
  idx_crm_lead_stage_history_lead: index('idx_crm_lead_stage_history_lead').on(table.leadId, table.changedAt),
  idx_crm_lead_stage_history_changed_at: index('idx_crm_lead_stage_history_changed_at').on(table.changedAt),
  idx_crm_lead_stage_history_personnel: index('idx_crm_lead_stage_history_personnel').on(table.assignedPersonnelId).where(sql`${table.assignedPersonnelId} IS NOT NULL`),
  idx_crm_lead_stage_history_user: index('idx_crm_lead_stage_history_user').on(table.changedById).where(sql`${table.changedById} IS NOT NULL`),
}));

