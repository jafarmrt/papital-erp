import type { DbExecutor } from '../../db/drizzle.js';
import { asc, inArray } from 'drizzle-orm';
import { personnel } from '../../db/schema.js';
import { AppError, PrivateRefusalError } from '../../errors/customErrors.js';

/**
 * v12, request 22: what the month's issue and the approval of the selected payslips share. Each works on many payslips in
 * one transaction, all or none.
 */

/** Locks the personnel rows, lowest id first, so two batches (or a batch and one payslip) never wait for each other in a ring; gives their names */
export async function lockPersonnelRows(tx: DbExecutor, ids: number[]): Promise<Map<number, string>> {
  if (ids.length === 0) return new Map();
  const rows = await tx.select({ id: personnel.id, fullName: personnel.fullName }).from(personnel).where(inArray(personnel.id, ids)).orderBy(asc(personnel.id)).for('update');
  return new Map(rows.map(row => [row.id, row.fullName]));
}

/** Runs the step of one payslip; its refusal says whose or which payslip it is, with the same status and code */
export async function refusedFor<T>(name: string, details: Record<string, unknown>, step: () => Promise<T>): Promise<T> {
  try {
    return await step();
  } catch (err) {
    if (!(err instanceof AppError) || err.statusCode >= 500) throw err;
    // the message may name a person or an amount, so it stays out of the error log
    throw new PrivateRefusalError(`${name}: ${err.message}`, err.statusCode, err.code, { ...(err.details as object | undefined), ...details });
  }
}
