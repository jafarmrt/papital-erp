import { asc, eq, sql } from 'drizzle-orm';
import { orm, type DbTransaction } from '../../../db/drizzle.js';
import { costCenters } from '../../../db/schema.js';
import { ConflictError, NotFoundError, ValidationError } from '../../../errors/customErrors.js';
import { GENERAL_COST_CENTER, type CostCenter } from '../../../lib/accounting/costCenters.js';
import { logActivity } from '../../../lib/auditLogger.js';
import { checkOccVersion } from '../../../lib/occHelper.js';
import { idempotentTransaction } from '../../../middleware/idempotency.js';

/** v12: the list of cost centres. A centre is renamed or taken out of use, never deleted, so a past row keeps its centre. */
export interface CostCenterActor {
  userId?: number;
  username?: string;
  userFullName?: string;
  ipAddress?: string;
}

const ENTITY = 'مرکز هزینه';
type Row = typeof costCenters.$inferSelect;
const toCenter = (row: Row): CostCenter => ({ id: row.id, name: row.name, isActive: row.isActive !== 0, version: row.version });

export async function listCostCenters(): Promise<CostCenter[]> {
  return (await orm.select().from(costCenters).orderBy(asc(costCenters.sortOrder), asc(costCenters.id))).map(toCenter);
}

/** one spelling for the same letters, as the lists of the app compare names */
const plain = (name: string) => name.replace(/ي/g, 'ی').replace(/ك/g, 'ک').replace(/\s+/g, ' ').trim();
const compared = (name: string) => plain(name).replace(/\u200c/g, '').replace(/ /g, '');

/** the list is locked while a name is taken, so two users do not make the same one */
async function freeName(tx: DbTransaction, wanted: string, ownId?: number): Promise<{ name: string; all: Row[] }> {
  const name = plain(wanted);
  if (!name) throw new ValidationError('نام مرکز هزینه را بنویسید.', { field: 'name' }, 'COST_CENTER_NAME_REQUIRED');
  await tx.execute(sql`LOCK TABLE cost_centers IN SHARE ROW EXCLUSIVE MODE`);
  const all = await tx.select().from(costCenters);
  if (compared(name) === compared(GENERAL_COST_CENTER)) {
    throw new ConflictError(`«${GENERAL_COST_CENTER}» نام هزینه‌های بی مرکز است؛ نام دیگری بنویسید.`, undefined, 'COST_CENTER_NAME_TAKEN');
  }
  const twin = all.find(row => row.id !== ownId && compared(row.name) === compared(name));
  if (twin) {
    throw new ConflictError(`مرکز هزینهٔ «${twin.name}» از پیش هست${twin.isActive === 0 ? ' و کنار گذاشته شده است؛ همان را دوباره به کار بگیرید' : ''}.`, undefined, 'COST_CENTER_NAME_TAKEN');
  }
  return { name, all };
}

export async function createCostCenter(input: { name: string }, by: CostCenterActor): Promise<CostCenter> {
  return idempotentTransaction(async (tx) => {
    const { name, all } = await freeName(tx, input.name);
    const [row] = await tx.insert(costCenters).values({ name, sortOrder: Math.max(0, ...all.map(center => center.sortOrder)) + 1 }).returning();
    await logActivity({
      tx, ...by, action: 'CREATE', entity: ENTITY, entityId: String(row.id),
      description: `افزودن مرکز هزینهٔ «${name}»`, details: { before: null, after: { name } },
    });
    return toCenter(row);
  });
}

export async function updateCostCenter(id: number, input: { name: string; isActive: boolean; version: number }, by: CostCenterActor): Promise<CostCenter> {
  return idempotentTransaction(async (tx) => {
    const { name, all } = await freeName(tx, input.name, id);
    const before = all.find(row => row.id === id);
    if (!before) throw new NotFoundError('مرکز هزینه پیدا نشد.');
    checkOccVersion(before, { entityType: 'cost_center', entityId: id, expectedVersion: input.version });
    const [row] = await tx.update(costCenters).set({ name, isActive: input.isActive ? 1 : 0, updatedAt: sql`now()` }).where(eq(costCenters.id, id)).returning();
    await logActivity({
      tx, ...by, action: 'UPDATE', entity: ENTITY, entityId: String(id),
      description: `ویرایش مرکز هزینهٔ «${name}»`,
      details: { before: { name: before.name, isActive: before.isActive !== 0 }, after: { name, isActive: input.isActive } },
    });
    return toCenter(row);
  });
}
