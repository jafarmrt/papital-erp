import { and, eq, gte, inArray, isNull, or } from 'drizzle-orm';
import { documents } from '../../db/schema.js';
import { RESERVING_DOCUMENT_STATUS, RESERVING_DOCUMENT_TYPES } from './reservingDocuments.js';

/**
 * v12 evaluation: the one condition of «this document holds its goods» for the reservation report and the warehouse transfer:
 * a sales proforma (`isReservingDocument`) whose validity has not ended on this business day. The last valid day still holds.
 */
export function documentReservesStock(todayIso: string) {
  return and(
    inArray(documents.type, [...RESERVING_DOCUMENT_TYPES]),
    eq(documents.status, RESERVING_DOCUMENT_STATUS),
    or(isNull(documents.validUntil), gte(documents.validUntil, todayIso)),
  );
}
