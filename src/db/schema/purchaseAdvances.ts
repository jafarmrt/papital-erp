import { index, integer, pgTable, primaryKey, text, timestamp } from 'drizzle-orm/pg-core';
import { treasuryTransactions } from './accounting';
import { baseRelations } from './baseRelations';

/**
 * v12 request 18 (migration 0076): the supplier's invoice numbers a past payment named before the goods came in. The receipt
 * the warehouse import records with one of them is settled from the payment; what still waits is worked out from the live
 * payment, its parts and the live receipts (`purchaseAdvances.ts`).
 */
export const purchaseAdvanceRefs = pgTable('purchase_advance_refs', {
  treasuryTransactionId: integer('treasury_transaction_id').notNull().references(() => treasuryTransactions.id),
  supplierId: integer('supplier_id').notNull().references(baseRelations.customersId),
  excelRef: text('excel_ref').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).notNull().defaultNow(),
}, (table) => ({
  pk: primaryKey({ name: 'purchase_advance_refs_pkey', columns: [table.treasuryTransactionId, table.excelRef] }),
  idx_purchase_advance_refs_supplier_ref: index('idx_purchase_advance_refs_supplier_ref').on(table.supplierId, table.excelRef),
}));
