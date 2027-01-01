import type { documents } from '../../db/schema.js';
import { ConflictError } from '../../errors/customErrors.js';
import { assertRecordVersion } from '../recordVersion.js';
import { isApprovalWorkflowDocument } from './documentApprovalScope.js';

type DocumentRow = typeof documents.$inferSelect;

/** What a void that is meant for an open proforma only is given: the version its reader saw, when there is one */
export interface OpenProformaOnly {
  version?: number;
}

/**
 * v12 evaluation: under the document lock of a void that a seller asked for, or that closes a lost sales file: the document is
 * still an open sales proforma (or its draft). One that was finalized meanwhile is an invoice, with stock and vouchers behind
 * it, and is voided only with «حذف فاکتور» (`DELETE /documents/:id`).
 */
export function assertOpenProforma(doc: Pick<DocumentRow, 'id' | 'type' | 'status' | 'refNumber' | 'version'>, only: OpenProformaOnly): void {
  const label = `سند ${doc.refNumber || doc.id}`;
  if (!isApprovalWorkflowDocument(doc)) {
    throw new ConflictError(`${label} پیش‌فاکتور باز نیست و از این راه لغو نمی‌شود.`, { documentId: doc.id, status: doc.status }, 'DOCUMENT_NOT_OPEN_PROFORMA');
  }
  assertRecordVersion(doc, only.version, label);
}
