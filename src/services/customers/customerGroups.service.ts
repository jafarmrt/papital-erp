import type { Request } from 'express';
import { and, asc, eq, inArray, isNull, ne, or, sql, type SQL } from 'drizzle-orm';
import { orm, type DbExecutor } from '../../db/drizzle.js';
import { customerGroups, customers } from '../../db/schema.js';
import { ConflictError, NotFoundError, ValidationError } from '../../errors/customErrors.js';
import { logActivity } from '../../lib/auditLogger.js';
import { nextVersion, OptimisticLockError } from '../../lib/occHelper.js';
import {
  CUSTOMER_GROUP_LABEL, NO_CUSTOMER_GROUP_FILTER, NO_CUSTOMER_GROUP_LABEL, customerGroupNameError,
  type CustomerGroup, type CustomerGroupFilter, type CustomerGroupRow,
} from '../../lib/customers/customerGroups.js';

/**
 * v12: customer groups (docs/rules/crm.md «Customer Groups»). Every write has its audit row in the same `tx`. A writer that puts a
 * customer in a group reads the group `FOR SHARE` before it touches the customer, and deleting a group locks the group first and
 * then takes its customers out with a new version, so no customer is ever left in a deleted group.
 */
const NAME_UNIQUE_INDEX = 'uq_customer_groups_name_active';
const SITE_UNIQUE_INDEX = 'uq_customer_groups_site_default';

type GroupTableRow = typeof customerGroups.$inferSelect;

export interface CustomerGroupInput {
  name: string;
  isSiteDefault?: boolean;
}

const takenMessage = (name: string): string => `گروه «${name.trim()}» از قبل هست؛ نام دیگری بنویسید.`;
const snapshot = (row: GroupTableRow) => ({ name: row.name, isSiteDefault: row.isSiteDefault === 1 });

function checkedName(name: string): string {
  const error = customerGroupNameError(name);
  if (error) throw new ValidationError(error, undefined, 'CUSTOMER_GROUP_NAME_INVALID');
  return name.trim();
}

async function assertNameFree(tx: DbExecutor, name: string, excludeId?: number): Promise<void> {
  const [taken] = await tx.select({ id: customerGroups.id }).from(customerGroups).where(and(
    eq(customerGroups.isDeleted, 0), sql`lower(btrim(${customerGroups.name})) = lower(btrim(${name}::text))`,
    excludeId === undefined ? undefined : ne(customerGroups.id, excludeId),
  )).limit(1);
  if (taken) throw new ConflictError(takenMessage(name), undefined, 'CUSTOMER_GROUP_NAME_TAKEN');
}

/** The unique indexes answer in Persian too, when two people save at the same moment */
async function guardIndexes<T>(name: string, write: () => Promise<T>): Promise<T> {
  try {
    return await write();
  } catch (err) {
    for (let e: unknown = err, depth = 0; e && typeof e === 'object' && depth < 3; e = (e as { cause?: unknown }).cause, depth++) {
      const pg = e as { code?: unknown; constraint?: unknown };
      if (pg.code !== '23505') continue;
      if (pg.constraint === NAME_UNIQUE_INDEX) throw new ConflictError(takenMessage(name), undefined, 'CUSTOMER_GROUP_NAME_TAKEN');
      if (pg.constraint === SITE_UNIQUE_INDEX) throw new ConflictError('همین حالا گروه دیگری گروه خریداران سایت شد؛ پنجره را دوباره باز کنید.', undefined, 'CUSTOMER_GROUP_SITE_TAKEN');
    }
    throw err;
  }
}

/** The group, locked; choosing the site's group locks every live group in id order, because the one that had it loses it */
async function lockGroup(tx: DbExecutor, id: number, all: boolean): Promise<GroupTableRow> {
  const rows = await tx.select().from(customerGroups)
    .where(and(eq(customerGroups.isDeleted, 0), all ? undefined : eq(customerGroups.id, id))).orderBy(asc(customerGroups.id)).for('update');
  const row = rows.find(r => r.id === id);
  if (!row) throw new NotFoundError('گروه پیدا نشد یا حذف شده است.', undefined, 'CUSTOMER_GROUP_NOT_FOUND');
  return row;
}

async function leaveSiteDefault(tx: DbExecutor, exceptId?: number): Promise<void> {
  await tx.update(customerGroups).set({ isSiteDefault: 0, version: sql`${customerGroups.version} + 1`, updatedAt: sql`now()` })
    .where(and(eq(customerGroups.isSiteDefault, 1), eq(customerGroups.isDeleted, 0), exceptId === undefined ? undefined : ne(customerGroups.id, exceptId)));
}

export async function listCustomerGroups(): Promise<CustomerGroupRow[]> {
  const rows = await orm.select({
    id: customerGroups.id, name: customerGroups.name, version: customerGroups.version, isSiteDefault: customerGroups.isSiteDefault,
    customerCount: sql`(SELECT count(*) FROM customers c WHERE c.group_id = customer_groups.id AND c.is_deleted = 0)`.mapWith(Number),
  }).from(customerGroups).where(eq(customerGroups.isDeleted, 0)).orderBy(asc(customerGroups.id));
  return rows.map(r => ({ ...r, isSiteDefault: r.isSiteDefault === 1 }));
}

/** The live groups, oldest first, for the Excel import and for the names on a list */
export async function liveCustomerGroups(executor: DbExecutor): Promise<CustomerGroup[]> {
  return executor.select({ id: customerGroups.id, name: customerGroups.name }).from(customerGroups)
    .where(eq(customerGroups.isDeleted, 0)).orderBy(asc(customerGroups.id));
}

export async function createCustomerGroup(req: Request, input: CustomerGroupInput): Promise<GroupTableRow> {
  const name = checkedName(input.name);
  return guardIndexes(name, () => orm.transaction(async (tx) => {
    await assertNameFree(tx, name);
    if (input.isSiteDefault) await leaveSiteDefault(tx);
    const [created] = await tx.insert(customerGroups).values({ name, isSiteDefault: input.isSiteDefault ? 1 : 0, createdById: req.user?.id ?? null }).returning();
    await logActivity({
      req, tx, action: 'CREATE', entity: CUSTOMER_GROUP_LABEL, entityId: created.id,
      description: `ساخت گروه مشتری «${created.name}»`, details: { after: snapshot(created) },
    });
    return created;
  }));
}

export async function updateCustomerGroup(req: Request, id: number, input: CustomerGroupInput & { version: number }): Promise<GroupTableRow> {
  const name = checkedName(input.name);
  return guardIndexes(name, () => orm.transaction(async (tx) => {
    const before = await lockGroup(tx, id, input.isSiteDefault === true);
    if (before.version !== input.version) throw new OptimisticLockError({ entityType: 'CustomerGroup', entityId: id, expectedVersion: input.version });
    await assertNameFree(tx, name, id);
    if (input.isSiteDefault) await leaveSiteDefault(tx, id);
    const [after] = await tx.update(customerGroups).set({
      name, isSiteDefault: input.isSiteDefault === undefined ? before.isSiteDefault : input.isSiteDefault ? 1 : 0,
      version: nextVersion(before.version), updatedAt: sql`now()`,
    }).where(eq(customerGroups.id, id)).returning();
    await logActivity({
      req, tx, action: 'UPDATE', entity: CUSTOMER_GROUP_LABEL, entityId: id,
      description: `ویرایش گروه مشتری «${after.name}»`, details: { before: snapshot(before), after: snapshot(after) },
    });
    return after;
  }));
}

/** Soft delete; its customers are left without a group, and the audit row keeps who they were */
export async function deleteCustomerGroup(req: Request, id: number): Promise<{ customerCount: number }> {
  return orm.transaction(async (tx) => {
    const before = await lockGroup(tx, id, false);
    const members = await tx.update(customers).set({ groupId: null, version: sql`${customers.version} + 1` })
      .where(eq(customers.groupId, id)).returning({ id: customers.id, isDeleted: customers.isDeleted });
    await tx.update(customerGroups).set({ isDeleted: 1, version: nextVersion(before.version), updatedAt: sql`now()` }).where(eq(customerGroups.id, id));
    const live = members.filter(m => m.isDeleted !== 1);
    await logActivity({
      req, tx, action: 'DELETE', entity: CUSTOMER_GROUP_LABEL, entityId: id,
      description: `حذف گروه مشتری «${before.name}»`,
      details: { before: snapshot(before), customerCount: live.length, customerIds: members.map(m => m.id).sort((a, b) => a - b) },
    });
    return { customerCount: live.length };
  });
}

/** The live group a customer is put in, held until the end of the transaction; another id is refused */
export async function requireCustomerGroup(tx: DbExecutor, id: number): Promise<CustomerGroup> {
  const [group] = await tx.select({ id: customerGroups.id, name: customerGroups.name }).from(customerGroups)
    .where(and(eq(customerGroups.id, id), eq(customerGroups.isDeleted, 0))).for('share');
  if (!group) throw new ValidationError('گروه انتخاب‌شده دیگر نیست؛ فهرست گروه‌ها را دوباره باز کنید.', { groupId: id }, 'CUSTOMER_GROUP_INVALID');
  return group;
}

/** The group a saved party goes in: what the form sent, else what it had; a supplier has none */
export async function resolvePartyGroup(
  tx: DbExecutor, sent: number | null | undefined, current: number | null, partyType: string,
): Promise<number | null> {
  if (partyType === 'supplier' || sent === null) return null;
  // the group it already has stays: a deleted group leaves its customers under its own lock, with a new version of each
  if (sent === undefined || sent === current) return current;
  return (await requireCustomerGroup(tx, sent)).id;
}

/** The group of the parties a site order makes, or null when no group is chosen for them */
export async function siteCustomerGroupId(tx: DbExecutor): Promise<number | null> {
  const [group] = await tx.select({ id: customerGroups.id }).from(customerGroups)
    .where(and(eq(customerGroups.isSiteDefault, 1), eq(customerGroups.isDeleted, 0))).limit(1).for('share');
  return group?.id ?? null;
}

export async function customerGroupName(executor: DbExecutor, id: number | null): Promise<string> {
  if (id === null) return '';
  const [group] = await executor.select({ name: customerGroups.name }).from(customerGroups).where(eq(customerGroups.id, id));
  return group?.name ?? '';
}

/** The condition of the party list; suppliers have no group, so they are not among «بی گروه» */
export function customerInGroupCondition(filter: CustomerGroupFilter): SQL {
  if (filter !== NO_CUSTOMER_GROUP_FILTER) return eq(customers.groupId, filter);
  return and(isNull(customers.groupId), or(isNull(customers.partyType), ne(customers.partyType, 'supplier'))) as SQL;
}

/**
 * Puts several customers in one group, or takes them out of theirs (`groupId` null): all of them or none. Each is sent with the
 * version the list showed; one that changed since, or was removed, refuses the whole.
 */
export async function assignCustomerGroup(
  req: Request, input: { groupId: number | null; parties: ReadonlyArray<{ id: number; version: number }> },
): Promise<{ updatedCount: number }> {
  const versions = new Map(input.parties.map(p => [p.id, p.version]));
  return orm.transaction(async (tx) => {
    const group = input.groupId === null ? null : await requireCustomerGroup(tx, input.groupId);
    const rows = await tx.select({ id: customers.id, name: customers.name, version: customers.version, partyType: customers.partyType, groupId: customers.groupId, groupName: customerGroups.name })
      .from(customers).leftJoin(customerGroups, eq(customerGroups.id, customers.groupId))
      .where(and(inArray(customers.id, [...versions.keys()]), eq(customers.isDeleted, 0)))
      .orderBy(asc(customers.id)).for('update', { of: customers });
    const found = new Set(rows.map(r => r.id));
    const gone = [...versions.keys()].filter(id => !found.has(id));
    if (gone.length > 0) throw new ConflictError('یکی از مشتری‌های انتخاب‌شده دیگر در فهرست نیست؛ صفحه را تازه کنید و دوباره انتخاب کنید.', { ids: gone }, 'OCC_CONFLICT');
    const stale = rows.find(r => r.version !== versions.get(r.id));
    if (stale) throw new ConflictError(`«${stale.name}» پس از باز شدن این فهرست عوض شده است؛ صفحه را تازه کنید و دوباره انتخاب کنید.`, { id: stale.id }, 'OCC_CONFLICT');
    const supplier = rows.find(r => r.partyType === 'supplier');
    if (supplier) throw new ValidationError(`«${supplier.name}» تأمین‌کننده است و گروه مشتری ندارد؛ آن را از انتخاب بردارید.`, { id: supplier.id }, 'CUSTOMER_GROUP_SUPPLIER');

    const changed = rows.filter(r => r.groupId !== (group?.id ?? null));
    if (changed.length === 0) return { updatedCount: 0 };
    await tx.update(customers).set({ groupId: group?.id ?? null, version: sql`${customers.version} + 1` }).where(inArray(customers.id, changed.map(r => r.id)));
    for (const row of changed) {
      await logActivity({
        req, tx, action: 'UPDATE', entity: 'طرف حساب', entityId: row.id,
        description: group ? `گذاشتن «${row.name}» در گروه مشتری «${group.name}»` : `برداشتن «${row.name}» از گروه مشتری «${row.groupName ?? NO_CUSTOMER_GROUP_LABEL}»`,
        details: { before: { customerGroup: row.groupName ?? '' }, after: { customerGroup: group?.name ?? '' } },
      });
    }
    return { updatedCount: changed.length };
  });
}
