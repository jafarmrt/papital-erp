import { inArray } from 'drizzle-orm';
import type { DbExecutor } from '../../db/drizzle.js';
import { customers, type crmLeads } from '../../db/schema.js';
import { partyNumbersOf } from '../../lib/customers/partyMatch.js';
import { nextFollowupDatesByLead } from './crmFollowups.js';
import { leadDocuments, type LeadSale } from './leadDocumentPort.js';

type Lead = typeof crmLeads.$inferSelect;

/** What the screens show of a sales file beside its own row */
export interface LeadShown {
  /** v10.1.24 (N-02 بخش ۳): نزدیک‌ترین سررسید پیگیری باز پرونده */
  nextFollowUpDate: string | null;
  /** the numbers to call: those of the file, else those of its party */
  contactPhones: string;
  /** the payable of the final invoice of a won file, for the readers of a document; null: the estimate stands */
  saleAmount: number | null;
  saleCurrency: string | null;
}

/** The sale of each won file whose document is a final invoice */
export async function leadSales(db: DbExecutor, leads: ReadonlyArray<Pick<Lead, 'id' | 'stage' | 'hasProforma' | 'proformaId'>>): Promise<Map<number, LeadSale>> {
  const documentOf = new Map(leads.flatMap(l => (l.stage === 'won' && Number(l.hasProforma) === 1 && l.proformaId ? [[l.id, l.proformaId] as const] : [])));
  if (documentOf.size === 0) return new Map();
  const sales = await leadDocuments().sales(db, [...new Set(documentOf.values())]);
  return new Map([...documentOf].flatMap(([leadId, documentId]) => {
    const sale = sales.get(documentId);
    return sale ? [[leadId, sale] as const] : [];
  }));
}

/**
 * v12 evaluation: a file whose own phone is empty showed «-» although its party has a number. The party's numbers are read
 * for it here; the file's own field stays empty, so an edit does not copy them.
 */
async function partyPhones(db: DbExecutor, leads: readonly Lead[]): Promise<Map<number, string>> {
  const partyIds = [...new Set(leads.flatMap(l => (!l.phone?.trim() && l.customerId ? [l.customerId] : [])))];
  if (partyIds.length === 0) return new Map();
  const parties = await db.select({ id: customers.id, phone: customers.phone, contacts: customers.contacts }).from(customers).where(inArray(customers.id, partyIds));
  return new Map(parties.map(p => [p.id, partyNumbersOf(p).join('، ')]));
}

export async function leadsShown(db: DbExecutor, leads: readonly Lead[], reader: { seesDocuments: boolean }): Promise<(lead: Lead) => LeadShown> {
  const next = await nextFollowupDatesByLead(leads.map(l => l.id));
  const phones = await partyPhones(db, leads);
  const sales = reader.seesDocuments ? await leadSales(db, leads) : new Map<number, LeadSale>();
  return (lead) => {
    const sale = sales.get(lead.id);
    return {
      nextFollowUpDate: next.get(lead.id) ?? null,
      contactPhones: lead.phone?.trim() || (lead.customerId ? phones.get(lead.customerId) ?? '' : ''),
      saleAmount: sale?.amount ?? null,
      saleCurrency: sale?.currency ?? null,
    };
  };
}
