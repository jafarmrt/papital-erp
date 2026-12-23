import { and, eq, inArray, lte, sql } from 'drizzle-orm';
import type { DbExecutor } from '../../../db/drizzle.js';
import { cheques } from '../../../db/schema.js';
import { UNSETTLED_CHEQUE_STATUSES } from '../../../lib/treasury/chequeList.js';

/** Package 8: the cheques of the list's «open» filter due up to this ISO day, past ones included */
export async function countOpenChequesDueBy(dueTo: string, db: DbExecutor): Promise<number> {
  const [row] = await db.select({ n: sql<number>`count(*)::int` }).from(cheques)
    .where(and(eq(cheques.isDeleted, 0), inArray(cheques.status, [...UNSETTLED_CHEQUE_STATUSES]), lte(cheques.dueDate, dueTo)));
  return Number(row?.n ?? 0);
}
