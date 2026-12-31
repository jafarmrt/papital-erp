import { sql } from 'drizzle-orm';
import { check, index, integer, pgTable, serial, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core';
import { users } from './auth';
import { documents } from './documents';

/**
 * v12 request 23: each time a final sales invoice was marked «منتظر تأیید» because its price is not sure yet, and who approved
 * the invoice afterwards. The row without `approved_at` is the open mark: until then the voucher of the invoice is not approved
 * (`src/services/accounting/invoiceApprovalGate.ts`). A mark changes no amount, stock or voucher row.
 */
export const invoiceApprovals = pgTable('invoice_approvals', {
  id: serial('id').primaryKey(),
  documentId: integer('document_id').notNull().references(() => documents.id),
  reason: text('reason').notNull().default(''),
  markedById: integer('marked_by_id').references(() => users.id),
  markedByName: text('marked_by_name').notNull().default(''),
  markedAt: timestamp('marked_at', { withTimezone: true, mode: 'string' }).notNull().defaultNow(),
  approvedById: integer('approved_by_id').references(() => users.id),
  approvedByName: text('approved_by_name').notNull().default(''),
  approvedAt: timestamp('approved_at', { withTimezone: true, mode: 'string' }),
  approvalNote: text('approval_note').notNull().default(''),
}, (table) => ({
  chk_open: check('chk_invoice_approvals_open', sql`${table.approvedAt} IS NOT NULL OR (${table.approvedById} IS NULL AND ${table.approvedByName} = '' AND ${table.approvalNote} = '')`),
  uq_open: uniqueIndex('uq_invoice_approvals_open').on(table.documentId).where(sql`${table.approvedAt} IS NULL`),
  idx_document: index('idx_invoice_approvals_document').on(table.documentId, table.id),
  idx_marked_by: index('idx_invoice_approvals_marked_by_id').on(table.markedById).where(sql`${table.markedById} IS NOT NULL`),
  idx_approved_by: index('idx_invoice_approvals_approved_by_id').on(table.approvedById).where(sql`${table.approvedById} IS NOT NULL`),
}));
