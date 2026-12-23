import { sql } from 'drizzle-orm';
import { check, index, integer, numeric, pgTable, serial, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core';
import { users } from './auth';
import { baseRelations } from './baseRelations';
import { journalVouchers } from './accounting';
import { documentItems, documents } from './documents';
import { transactions } from './inventory';
import { moneyNumeric } from './moneyColumn';

/**
 * v12 (migration 0069): the price of a receipt or purchase corrected after its goods entered the stock, also when a part of
 * them already left. The document keeps the price it was issued with; the correction is a record of its own, with its own day,
 * voucher and Kardex rows (`purchaseCorrection.service.ts`). It is never changed or deleted: a wrong one is put right by the
 * next one. The price of a line now is that of its last correction.
 */
export const purchaseCorrections = pgTable('purchase_corrections', {
  id: serial('id').primaryKey(),
  documentId: integer('document_id').notNull().references(() => documents.id),
  date: text('date').notNull(),
  reason: text('reason').notNull(),
  /** the supplier of the document and its currency and rate, as they were on the correction */
  partyId: integer('party_id').references(baseRelations.customersId),
  partyName: text('party_name').notNull().default(''),
  currency: text('currency').notNull().default('IRR'),
  exchangeRate: moneyNumeric('exchange_rate').notNull().default(sql`1`),
  /** what the supplier is owed more (or less, with a minus), in the currency of the document */
  amount: moneyNumeric('amount').notNull(),
  /** the change of the goods' cost in rials, and the part of it that belongs to the goods still in stock */
  goodsRial: moneyNumeric('goods_rial').notNull(),
  stockRial: moneyNumeric('stock_rial').notNull(),
  voucherId: integer('voucher_id').references(() => journalVouchers.id),
  createdById: integer('created_by_id').references(() => users.id),
  createdByName: text('created_by_name').notNull().default(''),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).notNull().defaultNow(),
}, (table) => ({
  chk_reason: check('chk_purchase_corrections_reason', sql`btrim(${table.reason}) <> ''`),
  idx_document: index('idx_purchase_corrections_document').on(table.documentId, table.id),
  idx_date: index('idx_purchase_corrections_date').on(table.date),
  uq_voucher: uniqueIndex('uq_purchase_corrections_voucher').on(table.voucherId).where(sql`${table.voucherId} IS NOT NULL`),
  idx_party: index('idx_purchase_corrections_party_id').on(table.partyId).where(sql`${table.partyId} IS NOT NULL`),
  idx_created_by: index('idx_purchase_corrections_created_by_id').on(table.createdById).where(sql`${table.createdById} IS NOT NULL`),
}));

export const purchaseCorrectionLines = pgTable('purchase_correction_lines', {
  id: serial('id').primaryKey(),
  correctionId: integer('correction_id').notNull().references(() => purchaseCorrections.id),
  documentItemId: integer('document_item_id').notNull().references(() => documentItems.id),
  itemId: integer('item_id').notNull().references(baseRelations.itemsId),
  oldUnitPrice: moneyNumeric('old_unit_price').notNull(),
  oldDiscount: moneyNumeric('old_discount').notNull(),
  newUnitPrice: moneyNumeric('new_unit_price').notNull(),
  newDiscount: moneyNumeric('new_discount').notNull(),
  /** the user said that this line without a price was donated goods */
  donated: integer('donated').notNull().default(0),
  amount: moneyNumeric('amount').notNull(),
  goodsRial: moneyNumeric('goods_rial').notNull(),
  stockRial: moneyNumeric('stock_rial').notNull(),
  /** the `value` row of the Kardex; none when no goods of it are left */
  transactionId: integer('transaction_id').references(() => transactions.id),
}, (table) => ({
  chk_donated: check('chk_purchase_correction_lines_donated', sql`${table.donated} IN (0, 1)`),
  uq_line: uniqueIndex('uq_purchase_correction_lines_line').on(table.correctionId, table.documentItemId),
  idx_document_item: index('idx_purchase_correction_lines_document_item').on(table.documentItemId),
  idx_item: index('idx_purchase_correction_lines_item').on(table.itemId),
  idx_transaction: index('idx_purchase_correction_lines_transaction').on(table.transactionId).where(sql`${table.transactionId} IS NOT NULL`),
}));

/**
 * What each Kardex row carried of the difference (`priceDifferenceFlow.ts`), for its whole quantity: the cost of an outgoing
 * row, or of one that came back in, is its own cost and this. Goods that left before the correction and come back after it (a
 * return, a void, a released allocation) bring their share with them (`priceCorrectionShares.ts`).
 */
export const purchaseCorrectionShares = pgTable('purchase_correction_shares', {
  id: serial('id').primaryKey(),
  lineId: integer('line_id').notNull().references(() => purchaseCorrectionLines.id),
  transactionId: integer('transaction_id').notNull().references(() => transactions.id),
  /** `PriceShareUse`: whose cost took the share */
  use: text('use').notNull(),
  quantity: numeric('quantity', { precision: 18, scale: 4, mode: 'number' }).notNull(),
  amount: moneyNumeric('amount').notNull(),
  /** the part of a project's share that its production variance took: the project was closed, or had nothing in progress */
  variance: moneyNumeric('variance').notNull().default(sql`0`),
}, (table) => ({
  chk_quantity: check('chk_purchase_correction_shares_quantity', sql`${table.quantity} > 0`),
  idx_line: index('idx_purchase_correction_shares_line').on(table.lineId),
  idx_transaction: index('idx_purchase_correction_shares_transaction').on(table.transactionId),
}));
