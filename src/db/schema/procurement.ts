import { recordVersion } from './recordVersion.js';
import { pgTable, text, serial, integer, jsonb, timestamp, index, type AnyPgColumn } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { moneyNumeric } from './moneyColumn';
import { users } from './auth';
import { workflowInstances } from './workflow';
import { baseRelations, registerColumnRef } from './baseRelations';

export const purchaseRequisitions = pgTable('purchase_requisitions', {
  id: serial('id').primaryKey(),
  code: text('code').notNull().unique(),
  title: text('title').notNull(),
  projectId: integer('project_id').references(baseRelations.productionProjectsId),
  projectCode: text('project_code').default(''),
  projectName: text('project_name').default(''),
  status: text('status').notNull().default('pending'),
  priority: text('priority').notNull().default('normal'),
  requiredDate: text('required_date').default(''),
  requestedById: integer('requested_by_id').references(() => users.id),
  requestedByName: text('requested_by_name').default(''),
  assignedToId: integer('assigned_to_id').references(() => users.id),
  assignedToName: text('assigned_to_name').default(''),
  workflowInstanceId: integer('workflow_instance_id').references((): AnyPgColumn => workflowInstances.id),
  notes: text('notes').default(''),
  totalEstimatedAmount: moneyNumeric('total_estimated_amount', { precision: 18, scale: 2 }).default(sql`0`),
  items: jsonb('items').notNull().default([]),
  /** v9.0.349 (TD-694, migration 0083): the requisition this one was consolidated into (status 'consolidated') */
  consolidatedIntoId: integer('consolidated_into_id').references((): AnyPgColumn => purchaseRequisitions.id),
  /** The last user who changed the rows, their estimate or the project; an approval that leaves the initiator out leaves them out too (migration 0062) */
  contentEditedById: integer('content_edited_by_id').references(() => users.id),
  isDeleted: integer('is_deleted').default(0),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' }).defaultNow(),
  version: recordVersion(),
}, (table) => ({
  idx_pr_code: index('idx_pr_code').on(table.code),
  idx_pr_project: index('idx_pr_project').on(table.projectId),
  idx_pr_status: index('idx_pr_status').on(table.status),
  idx_pr_priority: index('idx_pr_priority').on(table.priority),
  idx_pr_workflow: index('idx_pr_workflow').on(table.workflowInstanceId),
  idx_pr_deleted: index('idx_pr_deleted').on(table.isDeleted),
  idx_pr_consolidated_into: index('idx_pr_consolidated_into').on(table.consolidatedIntoId).where(sql`consolidated_into_id IS NOT NULL`),
  // v9.0.449 (TD-614): an index leading with each foreign key column (migration 0094)
  idx_purchase_requisitions_assigned_to_id: index('idx_purchase_requisitions_assigned_to_id').on(table.assignedToId).where(sql`${table.assignedToId} IS NOT NULL`),
  idx_purchase_requisitions_requested_by_id: index('idx_purchase_requisitions_requested_by_id').on(table.requestedById).where(sql`${table.requestedById} IS NOT NULL`),
  idx_purchase_requisitions_content_edited_by_id: index('idx_purchase_requisitions_content_edited_by_id').on(table.contentEditedById).where(sql`${table.contentEditedById} IS NOT NULL`),
}));
registerColumnRef('purchaseRequisitions.id', () => purchaseRequisitions.id);
