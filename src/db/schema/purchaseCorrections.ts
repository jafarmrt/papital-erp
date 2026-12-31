import { sql } from 'drizzle-orm';
import { type AnyPgColumn, check, index, integer, numeric, pgTable, serial, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core';
import { users } from './auth';
import { baseRelations } from './baseRelations';
import { journalVouchers } from './accounting';
import { documentItems, documents } from './documents';
import { transactions } from './inventory';
import { moneyNumeric, unitPriceNumeric } from './moneyColumn';
import type { PurchaseCorrectionKind, PurchaseCostBasis } from '../../lib/documents/purchaseCost';

/**
 * v12 (migration 0069): the price of a receipt or purchase corrected after its goods entered the stock, also when a part of
 * them already left. The document keeps the price it was issued with; the correction is a record of its own, with its own day,
 * voucher and Kardex rows (`purchaseCorrection.service.ts`). It is never changed or deleted: a wrong one is put right by the
 * next one. The price of a line now is that of its last correction.
 *
 * v12 (migration 0070): `kind` 'cost' is what the purchase costs beside its price, such as freight: owed to its own party in its
 * own currency and spread over the lines by `basis` (`purchaseCost.service.ts`). It leaves the price of the lines as it is, so
 * whatever reads prices or what the supplier is owed takes `kind` 'price' only. `cancels_id` names the cost it takes back.
 *
 * v12 (migration 0075): `kind` 'opening' is another price of an item's opening stock (`openingCorrection.service.ts`). It has no
 * document and is owed to nobody: `goods_rial` stands against the opening capital, and its lines name the opening rows.
 */
export const purchaseCorrections = pgTable('purchase_corrections', {
  id: serial('id').primaryKey(),
  /** none on the correction of opening stock */
  documentId: integer('document_id').references(() => documents.id),
  kind: text('kind').$type<PurchaseCorrectionKind>().notNull().default('price'),
  /** what a cost was for; empty on a price correction */
  title: text('title').notNull().default(''),
  basis: text('basis').$type<PurchaseCostBasis>(),
  cancelsId: integer('cancels_id').references((): AnyPgColumn => purchaseCorrections.id),
  date: text('date').notNull(),
  reason: text('reason').notNull(),
  /** the supplier of the document and its currency and rate, as they were on the correction; the cost's own party on a cost */
  partyId: integer('party_id').references(baseRelations.customersId),
  partyName: text('party_name').notNull().default(''),
  currency: text('currency').notNull().default('IRR'),
  exchangeRate: moneyNumeric('exchange_rate').notNull().default(sql`1`),
  /** what the party is owed more (or less, with a minus), in `currency` */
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
  chk_kind: check('chk_purchase_corrections_kind', sql`(${table.kind} = 'price' AND ${table.documentId} IS NOT NULL AND ${table.title} = '' AND ${table.basis} IS NULL AND ${table.cancelsId} IS NULL)
    OR (${table.kind} = 'cost' AND ${table.documentId} IS NOT NULL AND btrim(${table.title}) <> '' AND ${table.basis} IS NOT NULL AND ${table.basis} IN ('value', 'quantity') AND ${table.partyId} IS NOT NULL)
    OR (${table.kind} = 'opening' AND ${table.documentId} IS NULL AND ${table.title} = '' AND ${table.basis} IS NULL AND ${table.cancelsId} IS NULL AND ${table.partyId} IS NULL AND ${table.amount} = 0)`),
  uq_cancels: uniqueIndex('uq_purchase_corrections_cancels').on(table.cancelsId).where(sql`${table.cancelsId} IS NOT NULL`),
  idx_document: index('idx_purchase_corrections_document').on(table.documentId, table.id),
  idx_date: index('idx_purchase_corrections_date').on(table.date),
  uq_voucher: uniqueIndex('uq_purchase_corrections_voucher').on(table.voucherId).where(sql`${table.voucherId} IS NOT NULL`),
  idx_party: index('idx_purchase_corrections_party_id').on(table.partyId).where(sql`${table.partyId} IS NOT NULL`),
  idx_created_by: index('idx_purchase_corrections_created_by_id').on(table.createdById).where(sql`${table.createdById} IS NOT NULL`),
}));

export const purchaseCorrectionLines = pgTable('purchase_correction_lines', {
  id: serial('id').primaryKey(),
  correctionId: integer('correction_id').notNull().references(() => purchaseCorrections.id),
  /** the line of the document, or the opening row of the Kardex whose price it is: one of the two */
  documentItemId: integer('document_item_id').references(() => documentItems.id),
  openingTransactionId: integer('opening_transaction_id').references(() => transactions.id),
  itemId: integer('item_id').notNull().references(baseRelations.itemsId),
  oldUnitPrice: unitPriceNumeric('old_unit_price').notNull(),
  oldDiscount: moneyNumeric('old_discount').notNull(),
  newUnitPrice: unitPriceNumeric('new_unit_price').notNull(),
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
  chk_of: check('chk_purchase_correction_lines_of', sql`(${table.documentItemId} IS NULL) <> (${table.openingTransactionId} IS NULL)`),
  uq_line: uniqueIndex('uq_purchase_correction_lines_line').on(table.correctionId, table.documentItemId),
  uq_opening: uniqueIndex('uq_purchase_correction_lines_opening').on(table.correctionId, table.openingTransactionId).where(sql`${table.openingTransactionId} IS NOT NULL`),
  idx_opening: index('idx_purchase_correction_lines_opening').on(table.openingTransactionId).where(sql`${table.openingTransactionId} IS NOT NULL`),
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
