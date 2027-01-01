import { sql } from 'drizzle-orm';
import { check, index, integer, pgTable, serial, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core';
import { users } from './auth';
import { baseRelations } from './baseRelations';
import { journalVouchers } from './accounting';
import { documentItems, documents } from './documents';
import { moneyNumeric, unitPriceNumeric } from './moneyColumn';

/**
 * v12 request 9: the price of a final sales invoice corrected by a record of its own, with its own day, reason and voucher
 * (`salesCorrection.service.ts`). The invoice keeps its number, day, goods and issue price, and neither the stock nor its cost
 * moves. A record is never changed or deleted: a wrong one is put back by the next one. The price of a line now is that of its
 * last correction, and what the invoice is worth now is its own amount and the amounts of all its corrections.
 */
export const salesCorrections = pgTable('sales_corrections', {
  id: serial('id').primaryKey(),
  documentId: integer('document_id').notNull().references(() => documents.id),
  date: text('date').notNull(),
  reason: text('reason').notNull(),
  /** of the invoice, as they were on the correction; every amount below is in this currency */
  currency: text('currency').notNull().default('IRR'),
  exchangeRate: moneyNumeric('exchange_rate').notNull().default(sql`1`),
  /** what sales, the discount and the VAT of the invoice change by (a minus lowers them) */
  grossAmount: moneyNumeric('gross_amount').notNull(),
  discountAmount: moneyNumeric('discount_amount').notNull(),
  vatAmount: moneyNumeric('vat_amount').notNull().default(sql`0`),
  /** what the customer owes more, or less with a minus */
  amount: moneyNumeric('amount').notNull(),
  voucherId: integer('voucher_id').references(() => journalVouchers.id),
  createdById: integer('created_by_id').references(() => users.id),
  createdByName: text('created_by_name').notNull().default(''),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).notNull().defaultNow(),
}, (table) => ({
  chk_date: check('chk_sales_corrections_date_datefmt', sql`erp_date_text_ok(${table.date}, 'iso'::text)`),
  chk_reason: check('chk_sales_corrections_reason', sql`btrim(${table.reason}) <> ''`),
  chk_amount: check('chk_sales_corrections_amount', sql`${table.amount} = ${table.grossAmount} - ${table.discountAmount} + ${table.vatAmount}`),
  idx_document: index('idx_sales_corrections_document').on(table.documentId, table.id),
  idx_date: index('idx_sales_corrections_date').on(table.date),
  uq_voucher: uniqueIndex('uq_sales_corrections_voucher').on(table.voucherId).where(sql`${table.voucherId} IS NOT NULL`),
  idx_created_by: index('idx_sales_corrections_created_by_id').on(table.createdById).where(sql`${table.createdById} IS NOT NULL`),
}));

export const salesCorrectionLines = pgTable('sales_correction_lines', {
  id: serial('id').primaryKey(),
  correctionId: integer('correction_id').notNull().references(() => salesCorrections.id),
  documentItemId: integer('document_item_id').notNull().references(() => documentItems.id),
  itemId: integer('item_id').notNull().references(baseRelations.itemsId),
  /** the price of one main unit and the discount of the whole line, before and after */
  oldUnitPrice: unitPriceNumeric('old_unit_price').notNull(),
  oldDiscount: moneyNumeric('old_discount').notNull(),
  newUnitPrice: unitPriceNumeric('new_unit_price').notNull(),
  newDiscount: moneyNumeric('new_discount').notNull(),
  /** what the line changes sales and the discount by: nothing for goods that had come back before the correction */
  grossAmount: moneyNumeric('gross_amount').notNull(),
  discountAmount: moneyNumeric('discount_amount').notNull(),
}, (table) => ({
  chk_price: check('chk_sales_correction_lines_price', sql`${table.newUnitPrice} >= 0 AND ${table.newDiscount} >= 0`),
  uq_line: uniqueIndex('uq_sales_correction_lines_line').on(table.correctionId, table.documentItemId),
  idx_document_item: index('idx_sales_correction_lines_document_item').on(table.documentItemId),
  idx_item: index('idx_sales_correction_lines_item').on(table.itemId),
}));
