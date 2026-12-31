import { and, eq } from 'drizzle-orm';
import { orm } from '../../db/drizzle.js';
import { cheques, customers, settlementAllocations, treasuryTransactions } from '../../db/schema.js';
import { NotFoundError } from '../../errors/customErrors.js';
import { fin } from '../../lib/financialDecimal.js';
import { settlingSide } from '../../lib/treasury/foreignSettlement.js';
import { CREDIT_PURCHASE_TYPE, SETTLEABLE_DOCUMENT_STATUSES, settlementTargetKey, type OpenSettlementDocument } from '../../lib/treasury/settlementAllocation.js';
import { creditPurchaseTitle } from '../../lib/treasury/creditPurchase.js';
import { creditPurchasesOf } from '../accounting/treasury/creditPurchaseSettlement.js';
import { DocumentQueryService } from './documentQuery.service.js';
import type { FormattedDocument } from './types.js';
import { openSiteOrderDocumentIds } from '../accounting/treasury/siteOrderSettlement.js';

/**
 * v11 phase 6.1t (M11 / U2, decision ت۵۲-۵): the documents a receipt, payment or cheque can settle, oldest first (day,
 * then id), with what is left on each by the rule of the document list (`remainingAmount`: payable less settlements and
 * final returns). The rule of a direct link: a receipt settles the customer's sales invoices and proformas, a payment the
 * supplier's purchase documents, of the same currency; the party by id, and a legacy document without one by its exact
 * name; a draft is left out (`SETTLEABLE_DOCUMENT_STATUSES`). Only reading: the server checks everything again under its
 * locks when the parts are written.
 *
 * v12 request 20: a payment's list also holds the supplier's purchases on credit (`credit_purchases`), in the same order.
 *
 * With a source (the window of a recorded receipt or cheque) the party, side and currency are the source's own, and a
 * document it already settles stays in the list with that amount (`allocatedHere`), also when its remaining is zero. A rial
 * row that settles a foreign balance lists the documents of that currency (`settlingSide`).
 */

export const RECEIPT_SETTLED_TYPES = ['invoice', 'proforma'];
export const PAYMENT_SETTLED_TYPES = ['purchase', 'receipt'];
const OPEN_DOCUMENTS_LIMIT = 200;

export interface OpenDocumentsQuery {
  direction: 'receipt' | 'payment';
  partyType: string;
  partyId: number | null;
  partyName: string;
  currency: string;
}

async function sourceQuery(source: { treasuryId: number } | { chequeId: number }): Promise<{ query: OpenDocumentsQuery; here: Map<string, number> }> {
  const here = new Map<string, number>();
  if ('treasuryId' in source) {
    const [row] = await orm.select().from(treasuryTransactions)
      .where(and(eq(treasuryTransactions.id, source.treasuryId), eq(treasuryTransactions.isDeleted, 0)));
    if (!row) throw new NotFoundError('تراکنش خزانه یافت نشد');
    const side = settlingSide(row);
    if (row.documentId) here.set(settlementTargetKey({ documentId: row.documentId }), fin(side.amount).toNumber());
    const parts = await orm.select({ documentId: settlementAllocations.documentId, creditPurchaseId: settlementAllocations.creditPurchaseId, amount: settlementAllocations.amount })
      .from(settlementAllocations)
      .where(and(eq(settlementAllocations.treasuryTransactionId, row.id), eq(settlementAllocations.isDeleted, 0)));
    for (const p of parts) here.set(settlementTargetKey(p), fin(p.amount).toNumber());
    return {
      query: {
        direction: row.type === 'payment' ? 'payment' : 'receipt',
        partyType: row.partyType || 'other', partyId: row.partyId ?? null, partyName: row.partyName, currency: side.currency,
      },
      here,
    };
  }
  const [cheque] = await orm.select().from(cheques).where(and(eq(cheques.id, source.chequeId), eq(cheques.isDeleted, 0)));
  if (!cheque) throw new NotFoundError('چک یافت نشد');
  const parts = await orm.select({ documentId: settlementAllocations.documentId, creditPurchaseId: settlementAllocations.creditPurchaseId, amount: settlementAllocations.amount })
    .from(settlementAllocations)
    .where(and(eq(settlementAllocations.chequeId, cheque.id), eq(settlementAllocations.isDeleted, 0)));
  for (const p of parts) here.set(settlementTargetKey(p), fin(p.amount).toNumber());
  return {
    query: {
      direction: cheque.type === 'paid' ? 'payment' : 'receipt',
      partyType: cheque.partyType || (cheque.type === 'paid' ? 'supplier' : 'customer'),
      partyId: cheque.partyId ?? null, partyName: cheque.partyName, currency: cheque.currency || 'IRR',
    },
    here,
  };
}

/** The supplier's live purchases on credit, as lines of the list; `here` is what the source already puts on each */
async function openCreditPurchases(supplierId: number, here: ReadonlyMap<string, number>): Promise<OpenSettlementDocument[]> {
  return (await creditPurchasesOf(orm, supplierId)).map(({ purchase, settled, remaining }) => ({
    id: purchase.id,
    refNumber: creditPurchaseTitle(purchase),
    type: CREDIT_PURCHASE_TYPE,
    status: 'final',
    date: purchase.date,
    currency: 'IRR',
    payable: fin(purchase.amount).toNumber(),
    settled: settled.toNumber(),
    remaining: remaining.toNumber(),
    allocatedHere: here.get(settlementTargetKey({ creditPurchaseId: purchase.id })) ?? 0,
  }));
}

export async function listOpenSettlementDocuments(
  input: OpenDocumentsQuery | { source: { treasuryId: number } | { chequeId: number } },
): Promise<OpenSettlementDocument[]> {
  const { query, here } = 'source' in input ? await sourceQuery(input.source) : { query: input, here: new Map<string, number>() };
  if (query.partyType !== (query.direction === 'receipt' ? 'customer' : 'supplier')) return [];
  let legacyName = query.partyName.trim();
  if (query.partyId) {
    const [party] = await orm.select({ name: customers.name }).from(customers).where(eq(customers.id, query.partyId));
    if (party) legacyName = party.name.trim();
  }
  if (!query.partyId && !legacyName) return [];
  const found = await DocumentQueryService.getDocuments({
    types: query.direction === 'receipt' ? RECEIPT_SETTLED_TYPES : PAYMENT_SETTLED_TYPES,
    ...(query.partyId ? { party: { id: query.partyId, legacyName } } : { buyerName: legacyName }),
    // also a document whose party goes by another name now: its part shows in the window and can be taken off
    alsoIds: [...here.keys()].filter(key => key.startsWith('document:')).map(key => Number(key.slice('document:'.length))),
    isExport: true,
  });
  const docs: FormattedDocument[] = Array.isArray(found) ? found : found.data;
  const currency = (query.currency || 'IRR').trim().toUpperCase();
  // v12 phase 10 (TD-1393): an open site order's proforma takes no new part, so it is offered only where this source
  // already has one (which may stay or shrink)
  const siteOpen = await openSiteOrderDocumentIds(orm, docs.map(d => d.id));
  const open: OpenSettlementDocument[] = docs
    .filter(d => ((d.currency || 'IRR').trim().toUpperCase()) === currency)
    .map(d => ({
      id: d.id,
      refNumber: String(d.refNumber ?? d.id),
      type: d.type,
      status: d.status ?? '',
      date: d.date ? String(d.date).slice(0, 10) : '',
      currency,
      payable: Number(d.payableAmount) || 0,
      settled: Number(d.paidAmount) || 0,
      remaining: Number(d.remainingAmount) || 0,
      allocatedHere: here.get(settlementTargetKey({ documentId: d.id })) ?? 0,
    }));
  if (query.direction === 'payment' && query.partyId && currency === 'IRR') open.push(...await openCreditPurchases(query.partyId, here));
  return open
    .filter(d => (d.remaining > 0 && SETTLEABLE_DOCUMENT_STATUSES.includes(d.status) && !(d.type !== CREDIT_PURCHASE_TYPE && siteOpen.has(d.id))) || d.allocatedHere > 0)
    .sort((a, b) => (a.date === b.date ? a.id - b.id : a.date < b.date ? -1 : 1))
    // the oldest open documents up to the limit, and every document this source already settles
    .filter((d, i) => i < OPEN_DOCUMENTS_LIMIT || d.allocatedHere > 0);
}
