import { eq } from 'drizzle-orm';
import { orm } from '../../db/drizzle.js';
import { pieceworkPayrolls } from '../../db/schema.js';

/** v12: the stored version a payslip edit, approval or return to draft sends; 1 for a missing id, so the route answers the 404 */
export async function payrollVersion(id: number | string): Promise<number> {
  const [row] = await orm.select({ version: pieceworkPayrolls.version }).from(pieceworkPayrolls).where(eq(pieceworkPayrolls.id, Number(id)));
  return row?.version ?? 1;
}
