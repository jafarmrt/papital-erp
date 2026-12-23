import { eq } from 'drizzle-orm';
import type { AnyPgColumn, PgTable } from 'drizzle-orm/pg-core';
import { orm } from '../../db/drizzle.js';
import {
  accounts, bankAccounts, categories, crmLeads, documents, eventActionRules, pendingMaterials, pieceworkTasks, projectStages,
  purchaseRequisitions, roles, users, warehouses, webhookSubscriptions,
} from '../../db/schema.js';

type VersionedTable = PgTable & { id: AnyPgColumn; version: AnyPgColumn };

/** The edit routes whose form sends the version of the record it was opened with (AGENTS.md §2.7) */
const FORM_ROUTES: Array<[RegExp, VersionedTable]> = [
  [/^\/api\/accounting\/accounts\/(\d+)$/, accounts],
  [/^\/api\/accounting\/(?:bank-accounts|banks)\/(\d+)$/, bankAccounts],
  [/^\/api\/categories\/(\d+)$/, categories],
  [/^\/api\/crm\/leads\/(\d+)$/, crmLeads],
  [/^\/api\/documents\/(\d+)\/notes$/, documents],
  [/^\/api\/events\/(?:action-rules|rules)\/(\d+)$/, eventActionRules],
  [/^\/api\/events\/webhooks\/(\d+)$/, webhookSubscriptions],
  [/^\/api\/pending-materials\/(\d+)(?:\/approve)?$/, pendingMaterials],
  [/^\/api\/piecework\/tasks\/(\d+)$/, pieceworkTasks],
  [/^\/api\/procurement\/requisitions\/(\d+)$/, purchaseRequisitions],
  [/^\/api\/projects\/\d+\/stages\/(\d+)$/, projectStages],
  [/^\/api\/roles\/(\d+)$/, roles],
  [/^\/api\/users\/(\d+)$/, users],
  [/^\/api\/warehouses\/(\d+)$/, warehouses],
];

/**
 * The body of an edit as its form sends it when it was opened just now: the stored version is added to a body that names none.
 * A test of the version itself passes its own `version` (also `undefined`), and nothing is added.
 */
export async function openedNow(url: string, body: unknown): Promise<object> {
  const fields = (body ?? {}) as object;
  if ('version' in fields) return fields;
  for (const [route, table] of FORM_ROUTES) {
    const id = route.exec(url)?.[1];
    if (!id) continue;
    const [row] = await orm.select({ version: table.version }).from(table).where(eq(table.id, Number(id)));
    return { ...fields, version: row?.version ?? 1 };
  }
  return fields;
}
