import type { Request } from 'express';
import { and, asc, eq } from 'drizzle-orm';
import type { DbExecutor } from '../../db/drizzle.js';
import { customers } from '../../db/schema.js';
import { logActivity } from '../../lib/auditLogger.js';
import { systemNowUtcIso } from '../../lib/businessClock.js';
import { PARTY_IMPORT_DECISIONS, planPartyRow, type PartyImportDecision, type PartyImportPlan, type PartyImportRow } from '../../lib/customers/partyImportPlan.js';
import { PartyIndex } from '../../lib/customers/partyMatch.js';
import { parsePartyTypeCell } from '../../lib/customers/partyTypeCell.js';
import { nextVersion } from '../../lib/occHelper.js';
import { logger } from '../../middleware/logger.js';
import { CUSTOMER_NAME_TAKEN_MESSAGE, isCustomerNameUniqueViolation } from './customerIdentity.js';

type CustomerRow = typeof customers.$inferSelect;
type IndexedCustomer = CustomerRow & { sheetRow?: number };

/** One row of the party Excel file as the browser sends it: plain cells, checked here (TD-979) */
export type CustomerImportInput = Record<string, unknown>;

export interface CustomerImportResult {
  success: boolean;
  createdCount: number;
  updatedCount: number;
  /** rows of existing parties that change nothing: not written, so their version stays */
  unchangedCount: number;
  totalProcessed: number;
  errors: Array<{ row: number; name?: string; message: string; code?: 'PARTY_DECISION_NEEDED' }>;
}

/**
 * v10.1.51 (OBS-R2-25): the number an import error names is the Excel row, header included, like the item import (`i + 2`);
 * the window sends each row's own number because it leaves out rows with issues. It was the position among the sent rows.
 */
export function customerImportRowNumber(row: { sheetRow?: unknown }, index: number): number {
  const sheetRow = Number(row.sheetRow);
  return Number.isInteger(sheetRow) && sheetRow >= 2 ? sheetRow : index + 2;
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
    decision, decisionPartyId: decision ? Number(input.decisionPartyId) : undefined,
  };
}

const auditEntity = (partyType: string | null): string => (partyType === 'supplier' ? 'تامین‌کننده' : 'طرف حساب');

type CreatePlan = Extract<PartyImportPlan<IndexedCustomer>, { action: 'create' }>;
type UpdatePlan = Extract<PartyImportPlan<IndexedCustomer>, { action: 'update' }>;

async function createParty(tx: DbExecutor, plan: CreatePlan, req: Request | undefined): Promise<CustomerRow> {
  const { values } = plan;
  const [created] = await tx.insert(customers).values({
    ...values,
    contacts: values.contactName || values.phone
      ? [{ id: '1', name: values.contactName, role: 'رابط اصلی', phone: values.phone, isPrimary: true }] : [],
    createdAt: systemNowUtcIso(),
    isDeleted: 0,
    version: 1,
  }).returning();
  await logActivity({
    tx, req, action: 'CREATE', entity: auditEntity(created.partyType), entityId: created.id,
    description: `ثبت دسته‌ای طرف حساب جدید "${created.name}" از طریق فایل اکسل`,
    details: { after: { id: created.id, ...values } },
  });
  return created;
}

/** The party at its new values, or null when someone edited it since the import read it */
async function updateParty(tx: DbExecutor, plan: UpdatePlan, req: Request | undefined): Promise<CustomerRow | null> {
  const { party, values } = plan;
  const [saved] = await tx.update(customers).set({ ...values, version: nextVersion(party.version) })
    .where(and(eq(customers.id, party.id), eq(customers.version, party.version), eq(customers.isDeleted, 0))).returning();
  if (!saved) return null;
  const before = Object.fromEntries(Object.keys(values).map(key => [key, party[key as keyof CustomerRow]]));
  await logActivity({
    tx, req, action: 'UPDATE', entity: auditEntity(saved.partyType), entityId: saved.id,
    description: `به‌روزرسانی دسته‌ای طرف حساب "${saved.name}" از طریق فایل اکسل`,
    details: { before, after: values, matchedBy: plan.by },
  });
  return saved;
}

/**
 * Party Excel import: every row runs the plan the preview window showed (`planPartyRow`), and is written with its audit
 * row in one transaction of its own, so a refused row leaves nothing and the others are kept.
 */
export async function importCustomerRows(
  rows: readonly CustomerImportInput[], options: { updateIfExists: boolean; req?: Request }, db: DbExecutor,
): Promise<CustomerImportResult> {
  const live = await db.select().from(customers).where(eq(customers.isDeleted, 0)).orderBy(asc(customers.id));
  const index = new PartyIndex<IndexedCustomer>(live);
  const result: CustomerImportResult = { success: true, createdCount: 0, updatedCount: 0, unchangedCount: 0, totalProcessed: rows.length, errors: [] };

  for (const [i, input] of rows.entries()) {
    const sheetRow = customerImportRowNumber(input, i);
    const row = readRow(input);
    const refuse = (message: string, code?: 'PARTY_DECISION_NEEDED') =>
      result.errors.push({ row: sheetRow, ...(row.name ? { name: row.name } : {}), message, ...(code ? { code } : {}) });
    const plan = planPartyRow(index, row, options.updateIfExists);

    if (plan.action === 'error') { refuse(plan.message); continue; }
    if (plan.action === 'ask') {
      refuse(`${plan.message} این ردیف ثبت نشد؛ در پیش‌نمایش بگویید همان طرف حساب است یا طرف حساب دیگری.`, 'PARTY_DECISION_NEEDED');
      continue;
    }
    if (plan.action === 'update' && plan.changes.length === 0) {
      index.set({ ...plan.party, sheetRow });
      result.unchangedCount++;
      continue;
    }
    try {
      const saved = await db.transaction(tx => (plan.action === 'create' ? createParty(tx, plan, options.req) : updateParty(tx, plan, options.req)));
      if (!saved) { refuse(`طرف حساب «${row.name}» هم‌زمان ویرایش شد؛ این ردیف اعمال نشد.`); continue; }
      index.set({ ...saved, sheetRow });
      if (plan.action === 'create') result.createdCount++;
      else result.updatedCount++;
    } catch (err: unknown) {
      if (isCustomerNameUniqueViolation(err)) { refuse(CUSTOMER_NAME_TAKEN_MESSAGE); continue; }
      // the rows before it are already kept, so one row's failure is that row's error and never the answer of the whole file
      logger.error('[CustomerImport] a row could not be written', { sheetRow, error: err instanceof Error ? err.message : String(err) });
      refuse('این ردیف به‌خاطر خطای سرور ثبت نشد؛ دوباره بارگذاری کنید.');
    }
  }
  return result;
}
