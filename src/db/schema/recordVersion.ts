import { sql, type SQL } from 'drizzle-orm';
import { integer } from 'drizzle-orm/pg-core';

/**
 * The version of a record that two people can have open in a form at the same time (AGENTS.md §2.7). Every Drizzle update of the
 * row raises it, whichever service writes, so an edit built from an older copy is always seen as stale; a write that touches
 * nothing the form shows keeps it by setting `version` to `keptVersion`.
 */
export const recordVersion = () => integer('version').notNull().default(1).$onUpdate((): SQL => sql`version + 1`);

/** The version of a row whose sign-in bookkeeping changes far more often than its form: only the form's own writes raise it */
export const editVersion = () => integer('version').notNull().default(1);

export const keptVersion = sql`version`;
