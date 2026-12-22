import { and, eq, sql } from 'drizzle-orm';
import type { DbExecutor } from '../../db/drizzle.js';
import { roles, users } from '../../db/schema.js';
import { AppError } from '../../errors/customErrors.js';
import { permissionDefinition, SYSTEM_ADMIN_ROLE } from '../../lib/permissions/permissionCatalog.js';

/**
 * v11 phase 6.4 (C3): the holders of a permission, the system admins included, read in the caller's transaction (the
 * «معامله موفق» notice of a finalize, the approvers of an order's price)
 */
export async function permissionHolderUserIdsWith(executor: DbExecutor, permission: string): Promise<number[]> {
  if (!permissionDefinition(permission)) throw new AppError(`Unknown permission key for notification recipients: ${permission}`, 500, 'NOTIFICATION_PERMISSION_UNKNOWN');
  const rows = await executor.select({ id: users.id }).from(users)
    .leftJoin(roles, eq(roles.code, users.role))
    .where(and(eq(users.isDeleted, 0), sql`(${users.role} = ${SYSTEM_ADMIN_ROLE} OR coalesce(${roles.permissions}, '[]'::jsonb) ? ${permission})`))
    .orderBy(users.id);
  return rows.map(r => r.id);
}
