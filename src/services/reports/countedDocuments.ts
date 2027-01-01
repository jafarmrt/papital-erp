import { sql, type SQL } from 'drizzle-orm';
import type { ReportRange } from '../../lib/reports/reportPeriods.js';

/**
 * v12: the documents a report of a range counts, one row per event (`counted_documents`: id, day, sign, voided, later).
 *
 * - A document that is not voided counts once, on its own day (`sign` 1).
 * - A voided one is left out, so a month that is still open is corrected in place; but one whose day was already locked at the
 *   void (`documents.void_counted_on`, `voidCountedOn.ts`) stays on its own day and is taken back on the day of the void
 *   (`sign` -1, `voided`). Both reports then say what the ledger says, and no reported month changes. `later` is the first of
 *   the two in a range that does not hold the second: the report counts a document that is void by now, and says so.
 *
 * With both days in the range the document has two rows, so whatever joins on its id reads its lines once (`IN`, not JOIN).
 */
export function countedDocumentsCte(range: ReportRange, types: readonly string[]): SQL {
  const ofTypes = sql`d.status = 'final' AND d.type IN (${sql.join(types.map(t => sql`${t}`), sql`, `)})`;
  return sql`counted_documents AS (
    SELECT d.id, d.date::date AS day, 1 AS sign, false AS voided, COALESCE(d.void_counted_on > ${range.to}, false) AS later
      FROM documents d
     WHERE ${standsOnItsDay(sql`d`)} AND ${ofTypes}
       AND d.date >= ${range.from}::date
       AND d.date < ${range.to}::date + 1
    UNION ALL
    SELECT d.id, d.void_counted_on::date, -1, true, false
      FROM documents d
     WHERE d.void_counted_on >= ${range.from} AND d.void_counted_on <= ${range.to} AND ${ofTypes}
  )`;
}

/**
 * v12 request 9: the price corrections of sales invoices recorded in the range, as rows beside `counted_documents`: id, day,
 * sign, voided, later, correction_id and then `columns` of the correction (`c`).
 */
export const salesCorrectionEvents = (range: ReportRange, columns: SQL): SQL => sql`
    SELECT c.document_id, c.date::date, 1, false, false, c.id, ${columns}
      FROM sales_corrections c
     WHERE c.date >= ${range.from} AND c.date <= ${range.to}`;

/** The document counts on its own day: not voided, or voided after that day was locked */
export const standsOnItsDay = (document: SQL): SQL => sql`(${document}.is_deleted = 0 OR ${document}.void_counted_on IS NOT NULL)`;

/** The lines a counted document has, or had at its void */
export const countedLine = (line: SQL): SQL => sql`(${line}.is_deleted = 0 OR ${line}.void_counted = 1)`;
