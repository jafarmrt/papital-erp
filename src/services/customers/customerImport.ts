import type { Request } from 'express';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import type { DbExecutor } from '../../db/drizzle.js';
import { customers } from '../../db/schema.js';
import { ADVISORY_LOCK_KEYS } from '../../lib/advisoryLock.js';
import { logActivity } from '../../lib/auditLogger.js';
import { systemNowUtcIso } from '../../lib/businessClock.js';
import {
  changedSincePreview, PARTY_IMPORT_DECISIONS, planPartyRow, type PartyImportDecision, type PartyImportPlan, type PartyImportRow,
} from '../../lib/customers/partyImportPlan.js';
import type { CustomerGroup } from '../../lib/customers/customerGroups.js';
import { PartyIndex } from '../../lib/customers/partyMatch.js';
import { parsePartyTypeCell } from '../../lib/customers/partyTypeCell.js';
import { nextVersion } from '../../lib/occHelper.js';
import { logger } from '../../middleware/logger.js';
import { liveCustomerGroups, requireCustomerGroup } from './customerGroups.service.js';
import { CUSTOMER_NAME_TAKEN_MESSAGE, isCustomerNameUniqueViolation } from './customerIdentity.js';

type CustomerRow = typeof customers.$inferSelect;
type IndexedCustomer = CustomerRow & { sheetRow?: number };

/** One row of the party Excel file as the browser sends it: plain cells, checked here (TD-979) */
export type CustomerImportInput = Record<string, unknown>;

/** the row waits for the user's answer; or what it would write is no longer what its preview showed */
type PartyRowRefusalCode = 'PARTY_DECISION_NEEDED' | 'PARTY_PREVIEW_STALE';

export interface CustomerImportResult {
  success: boolean;
  createdCount: number;
  updatedCount: number;
  /** rows of existing parties that change nothing: not written, so their version stays */
  unchangedCount: number;
  totalProcessed: number;
  errors: Array<{ row: number; name?: string; message: string; code?: PartyRowRefusalCode }>;
}

/**
 * v10.1.51 (OBS-R2-25): the number an import error names is the Excel row, header included, like the item import (`i + 2`);
 * the window sends each row's own number because it leaves out rows with issues. It was the position among the sent rows.
 */
export function customerImportRowNumber(row: { sheetRow?: unknown }, index: number): number {
  const sheetRow = Number(row.sheetRow);
  return Number.isInteger(sheetRow) && sheetRow >= 2 ? sheetRow : index + 2;
}

function readSeen(input: unknown): PartyImportRow['seen'] {
  if (input === undefined || input === null) return input;
  const { partyId, version } = input as { partyId?: unknown; version?: unknown };
  return { partyId: Number(partyId), version: Number(version) };
}

function readRow(input: CustomerImportInput): PartyImportRow {
  const bank = (input.bankInfo ?? {}) as Record<string, unknown>;
  const cell = (value: unknown): string => String(value ?? '').trim();
  const id = Number(input.id);
  const decision = PARTY_IMPORT_DECISIONS.find((d): d is PartyImportDecision => d === input.decision);
  return {
    id: cell(input.id) !== '' && Number.isInteger(id) && id > 0 ? id : undefined,
    version: cell(input.version) === '' ? undefined : cell(input.version),
    name: cell(input.name), contactName: cell(input.contactName), phone: cell(input.phone),
    // v9.0.9 (TD-421): نوع خالی undefined است؛ رکورد موجود نوعش را نگه می‌دارد و رکورد تازه «مشتری» می‌شود
    partyType: parsePartyTypeCell(input.partyType),
    supplierCategory: cell(input.supplierCategory), country: cell(input.country), province: cell(input.province),
    city: cell(input.city), address: cell(input.address), notes: cell(input.notes),
    bankName: cell(input.bankName || bank.bankName), accountNumber: cell(input.accountNumber || bank.accountNumber),
    shaba: cell(input.shaba || bank.shaba), cardNumber: cell(input.cardNumber || bank.cardNumber),
    website: cell(input.website), email: cell(input.email), instagram: cell(input.instagram),
    paymentDays: cell(input.paymentDays), discountPercent: cell(input.discountPercent), groupName: cell(input.groupName),
    decision, decisionPartyId: decision ? Number(input.decisionPartyId) : undefined,
    seen: readSeen(input.seen),
  };
}

type CreatePlan = Extract<PartyImportPlan<IndexedCustomer>, { action: 'create' }>;
type UpdatePlan = Extract<PartyImportPlan<IndexedCustomer>, { action: 'update' }>;

/** What the audit keeps of the written values: the group by its name */
const audited = <T extends { groupId?: number | null }>({ groupId, ...values }: T, groups: readonly CustomerGroup[]) =>
  ({ ...values, customerGroup: groups.find(g => g.id === groupId)?.name ?? '' });

async function createParty(tx: DbExecutor, plan: CreatePlan, groups: readonly CustomerGroup[], req: Request | undefined): Promise<CustomerRow> {
  const { values } = plan;
  const [created] = await tx.insert(customers).values({
    ...values,
    createdAt: systemNowUtcIso(),
    isDeleted: 0,
    version: 1,
  }).returning();
  await logActivity({
    tx, req, action: 'CREATE', entity: created.partyType === 'supplier' ? 'تامین‌کننده' : 'طرف حساب', entityId: created.id,
    description: `ثبت دسته‌ای طرف حساب جدید "${created.name}" از طریق فایل اکسل`,
    details: { after: { id: created.id, ...audited(values, groups) } },
  });
  return created;
}

/** The party at its new values, or null when the row it was planned on is no longer there */
async function updateParty(tx: DbExecutor, plan: UpdatePlan, groups: readonly CustomerGroup[], req: Request | undefined): Promise<CustomerRow | null> {
  const { party, values } = plan;
  const [saved] = await tx.update(customers).set({ ...values, version: nextVersion(party.version) })
    .where(and(eq(customers.id, party.id), eq(customers.version, party.version), eq(customers.isDeleted, 0))).returning();
  if (!saved) return null;
  const before = Object.fromEntries(Object.keys(values).map(key => [key, party[key as keyof CustomerRow]]));
  await logActivity({
    tx, req, action: 'UPDATE', entity: saved.partyType === 'supplier' ? 'تامین‌کننده' : 'طرف حساب', entityId: saved.id,
    description: `به‌روزرسانی دسته‌ای طرف حساب "${saved.name}" از طریق فایل اکسل`,
    details: { before: audited({ ...before, groupId: party.groupId }, groups), after: audited(values, groups), matchedBy: plan.by },
  });
  return saved;
}

interface LiveStamp { count: number; ids: number; versions: number }

/** How many live parties there are and the sums of their ids and versions: it differs once one is made, edited or removed */
async function liveStamp(tx: DbExecutor): Promise<LiveStamp> {
  const [row] = await tx.select({
    count: sql`count(*)`.mapWith(Number), ids: sql`coalesce(sum(${customers.id}), 0)`.mapWith(Number),
    versions: sql`coalesce(sum(${customers.version}), 0)`.mapWith(Number),
  }).from(customers).where(eq(customers.isDeleted, 0));
  return row;
}

/**
 * The live parties the rows are judged against, with the ones the file already wrote marked by their row. They are read
 * again when someone made or changed a party while the file was running, so a name or a number taken meanwhile is seen.
 */
class LiveParties {
  index = new PartyIndex<IndexedCustomer>([]);
  groups: CustomerGroup[] = [];
  private stamp: LiveStamp = { count: -1, ids: 0, versions: 0 };
  private readonly rowOf = new Map<number, number>();

  /** Under the lock the party form takes too, so two files, or a file and a form, never give one number to two parties */
  async refresh(tx: DbExecutor): Promise<void> {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(${ADVISORY_LOCK_KEYS.PARTY_PHONE_AND_NAME}::bigint)`);
    this.groups = await liveCustomerGroups(tx);
    // the stamp comes first: a change between the two reads leaves it old, and the next row reads the parties again
    const now = await liveStamp(tx);
    if (now.count === this.stamp.count && now.ids === this.stamp.ids && now.versions === this.stamp.versions) return;
    if (this.stamp.count < 0) {
      this.index = new PartyIndex<IndexedCustomer>(await tx.select().from(customers).where(eq(customers.isDeleted, 0)).orderBy(asc(customers.id)));
    } else {
      await this.readChanged(tx);
    }
    this.stamp = now;
  }

  /** Only the parties that differ, so two files running together do not read every party again at each other's rows */
  private async readChanged(tx: DbExecutor): Promise<void> {
    const versions = new Map((await tx.select({ id: customers.id, version: customers.version }).from(customers).where(eq(customers.isDeleted, 0)))
      .map(party => [party.id, party.version]));
    for (const party of this.index.all()) if (!versions.has(party.id)) this.index.remove(party.id);
    const changed = [...versions].filter(([id, version]) => this.index.byId(id)?.version !== version).map(([id]) => id);
    if (changed.length === 0) return;
    const rows = await tx.select().from(customers).where(and(inArray(customers.id, changed), eq(customers.isDeleted, 0))).orderBy(asc(customers.id));
    for (const row of rows) this.index.set({ ...row, sheetRow: this.rowOf.get(row.id) });
  }

  /** The file's own row wrote (or found unchanged) this party; the stamp moves by exactly that, so other changes still show */
  took(party: CustomerRow, sheetRow: number, before?: CustomerRow): void {
    const { count, ids, versions } = this.stamp;
    this.stamp = before
      ? { count, ids, versions: versions + Number(party.version) - Number(before.version) }
      : { count: count + 1, ids: ids + party.id, versions: versions + Number(party.version) };
    this.rowOf.set(party.id, sheetRow);
    this.index.set({ ...party, sheetRow });
  }
}

type RowOutcome =
  | { kind: 'refused'; message: string; code?: PartyRowRefusalCode }
  | { kind: 'created'; party: CustomerRow }
  | { kind: 'updated' | 'unchanged'; party: CustomerRow; before: CustomerRow };

const STALE = {
  kind: 'refused', code: 'PARTY_PREVIEW_STALE',
  message: 'این طرف حساب پس از پیش‌نمایش عوض شده یا تازه ساخته شده است؛ فایل را دوباره بارگذاری کنید و پیش‌نمایش تازه را ببینید.',
} as const;

async function importRow(tx: DbExecutor, live: LiveParties, row: PartyImportRow, options: { updateIfExists: boolean; req?: Request }): Promise<RowOutcome> {
  await live.refresh(tx);
  const plan = planPartyRow(live.index, row, options.updateIfExists, live.groups);
  if (plan.action === 'error') return { kind: 'refused', message: plan.message };
  if (plan.action === 'ask') {
    return {
      kind: 'refused', code: 'PARTY_DECISION_NEEDED',
      message: `${plan.message} این ردیف ثبت نشد؛ فایل را دوباره بارگذاری کنید و در پیش‌نمایش بگویید همان طرف حساب است یا طرف حساب دیگری.`,
    };
  }
  if (plan.action === 'update' && plan.changes.length === 0) return { kind: 'unchanged', party: plan.party, before: plan.party };
  if (changedSincePreview(plan, row)) return STALE;
  const before = plan.action === 'update' ? plan.party.groupId : null;
  if (plan.values.groupId !== null && plan.values.groupId !== before) await requireCustomerGroup(tx, plan.values.groupId);
  if (plan.action === 'create') return { kind: 'created', party: await createParty(tx, plan, live.groups, options.req) };
  const saved = await updateParty(tx, plan, live.groups, options.req);
  return saved ? { kind: 'updated', party: saved, before: plan.party } : STALE;
}

/**
 * Party Excel import: every row runs the plan the preview window showed (`planPartyRow`) on the parties as they are now,
 * and is written with its audit row in one transaction of its own, so a refused row leaves nothing and the others are
 * kept. A row whose plan is no longer the one the user saw is refused, never written.
 */
export async function importCustomerRows(
  rows: readonly CustomerImportInput[], options: { updateIfExists: boolean; req?: Request }, db: DbExecutor,
): Promise<CustomerImportResult> {
  const live = new LiveParties();
  const result: CustomerImportResult = { success: true, createdCount: 0, updatedCount: 0, unchangedCount: 0, totalProcessed: rows.length, errors: [] };

  for (const [i, input] of rows.entries()) {
    const sheetRow = customerImportRowNumber(input, i);
    const row = readRow(input);
    const refuse = (message: string, code?: PartyRowRefusalCode) =>
      result.errors.push({ row: sheetRow, ...(row.name ? { name: row.name } : {}), message, ...(code ? { code } : {}) });
    try {
      const outcome = await db.transaction(tx => importRow(tx, live, row, options));
      if (outcome.kind === 'refused') { refuse(outcome.message, outcome.code); continue; }
      live.took(outcome.party, sheetRow, outcome.kind === 'created' ? undefined : outcome.before);
      if (outcome.kind === 'created') result.createdCount++;
      else if (outcome.kind === 'updated') result.updatedCount++;
      else result.unchangedCount++;
    } catch (err: unknown) {
      if (isCustomerNameUniqueViolation(err)) { refuse(CUSTOMER_NAME_TAKEN_MESSAGE); continue; }
      // the rows before it are already kept, so one row's failure is that row's error and never the answer of the whole file
      logger.error('[CustomerImport] a row could not be written', { sheetRow, error: err instanceof Error ? err.message : String(err) });
      refuse('این ردیف به‌خاطر خطای سرور ثبت نشد؛ دوباره بارگذاری کنید.');
    }
  }
  return result;
}
