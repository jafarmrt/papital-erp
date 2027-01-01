import { and, asc, eq, inArray, or, sql } from 'drizzle-orm';
import type { DbExecutor } from '../../db/drizzle.js';
import { creditPurchases, documents } from '../../db/schema.js';
import { fin, type FinancialDecimal } from '../../lib/financialDecimal.js';
import type { TreasuryImportRow, TreasuryImportRowOutcome } from '../../lib/historyImport/treasuryHistoryImport.js';
import { MAX_SETTLEMENT_PARTS, SETTLEABLE_DOCUMENT_STATUSES, settlementTargetKey, type SettlementAllocationInput, type SettlementTarget } from '../../lib/treasury/settlementAllocation.js';
import { creditPurchaseRemaining, creditPurchasesOf } from '../accounting/treasury/creditPurchaseSettlement.js';
import { partTitles } from '../accounting/treasury/settlementAllocationWrite.js';
import { notOpenSiteOrderDocument } from '../accounting/treasury/siteOrderSettlement.js';
import { readDocumentPayableAndSettled } from '../documents/documentRemainingAmount.js';
import { receiptsWithPurchaseRef, type NamedPurchases } from './treasuryImportPurchases.js';
import type { NamedInvoice } from './treasuryImportSettlement.js';

/** v11 history import: which documents and purchases on credit a treasury row's money goes to */

// a past receipt settles invoices only (never a quote), and only those dated on or before it but for the one it names
const RECEIPT_DOCUMENT_TYPES = ['invoice'];
const PAYMENT_DOCUMENT_TYPES = ['purchase', 'receipt'];

interface Candidate { target: SettlementTarget; day: string; numbered: boolean }

/** What a document or a purchase on credit still owes; zero for one that is not live */
export async function leftOfTarget(tx: DbExecutor, target: SettlementTarget): Promise<FinancialDecimal> {
  if (target.creditPurchaseId !== undefined) {
    const [purchase] = await tx.select().from(creditPurchases).where(eq(creditPurchases.id, target.creditPurchaseId));
    return purchase ? creditPurchaseRemaining(tx, purchase) : fin(0);
  }
  const doc = await readDocumentPayableAndSettled(tx, target.documentId);
  if (!doc) return fin(0);
  return doc.payable.subtract(doc.settled.isNegative() ? 0 : doc.settled).subtract(doc.returned).round(4);
}

/** The parts as the preview names them */
export async function settledOutcome(tx: DbExecutor, parts: readonly SettlementAllocationInput[], currency: string): Promise<NonNullable<TreasuryImportRowOutcome['settled']>> {
  if (parts.length === 0) return [];
  const titles = await partTitles(tx, parts);
  return parts.map((part, i) => ({ refNumber: titles[i], amount: Number(part.amount), currency, ...(part.creditPurchaseId !== undefined ? { creditPurchase: true } : {}) }));
}

/**
 * The open documents of a customer (receipt) or supplier (payment) in the row's currency, dated on or before the row, oldest first, with what each
 * has left, read in the import's transaction, so a document an earlier row of the same import settled shows what it still has left.
 * `settling` is what the row settles: its own amount and currency, or the units its rials come to on a named euro invoice.
 * Request 15: the invoice a receipt names comes first whatever its day; money that names one this customer does not have here,
 * or one settled from a running account, stays on account, never on another invoice.
 * Request 20: a supplier's open purchases on credit stand among the documents, in the same order.
 */
export async function oldestFirstParts(tx: DbExecutor, row: TreasuryImportRow, isoDate: string, settling: { currency: string; amount: string }, invoice: NamedInvoice | null, purchases: NamedPurchases | null): Promise<SettlementAllocationInput[]> {
  const isReceipt = row.kind === 'receipt';
  if (!row.partyId || row.partyType !== (isReceipt ? 'customer' : 'supplier')) return [];
  if (invoice?.missing || invoice?.runningAccount) return [];
  const named = invoice?.id ?? null;
  const { currency, amount } = settling;
  const found = await tx.select({ id: documents.id, day: sql<string>`to_char(${documents.date}::date, 'YYYY-MM-DD')` }).from(documents)
    .where(and(
      eq(documents.partyId, row.partyId),
      eq(documents.isDeleted, 0),
      inArray(documents.type, isReceipt ? RECEIPT_DOCUMENT_TYPES : PAYMENT_DOCUMENT_TYPES),
      inArray(documents.status, [...SETTLEABLE_DOCUMENT_STATUSES]),
      // v12 full review, package 5: a part is in the currency of its row, so a euro receipt goes to the euro invoices; before,
      // it was offered the rial ones, and the row of a customer with an open rial invoice was refused
      sql`upper(coalesce(nullif(trim(${documents.currency}), ''), 'IRR')) = ${currency}`,
      or(sql`${documents.date}::date <= ${isoDate}::date`, isReceipt && named !== null ? eq(documents.id, named) : undefined),
      // v12 phase 10 (TD-1393): an open site order's proforma takes no receipt; the next document does
      notOpenSiteOrderDocument(documents.id),
    ))
    .orderBy(asc(documents.date), asc(documents.id));
  const candidates: Candidate[] = found.map(d => ({ target: { documentId: d.id }, day: d.day, numbered: false }));
  // tool 3: a receipt that names a past sales invoice by its Excel number settles that invoice first
  if (named !== null) candidates.sort((a, b) => Number(b.target.documentId === named) - Number(a.target.documentId === named));
  if (!isReceipt) {
    // tool 6: a receipt that carries a supplier invoice number waits for the payment row that names it, so a payment
    // with no number (or what a named payment has left) goes to the oldest documents without a number first
    const numbered = await receiptsWithPurchaseRef(tx, found.map(c => c.id));
    for (const c of candidates) c.numbered = numbered.has(Number(c.target.documentId));
    if (currency === 'IRR') {
      for (const { purchase } of await creditPurchasesOf(tx, row.partyId, { until: isoDate })) {
        candidates.push({ target: { creditPurchaseId: purchase.id }, day: purchase.date, numbered: purchase.referenceKey !== '' });
      }
    }
    candidates.sort((a, b) => Number(a.numbered) - Number(b.numbered) || a.day.localeCompare(b.day));
  }
  // tool 6: a supplier payment that names the supplier's invoice settles its receipts first (oldest of them first), also
  // a receipt dated after the payment (goods paid before they came in); what is left goes to the oldest open documents
  // request 18: while a number it names has no receipt, what is left waits on account for that receipt instead
  if (purchases) {
    const own = new Set(purchases.targets.map(settlementTargetKey));
    const others = purchases.missing.length > 0 ? [] : candidates.filter(c => !own.has(settlementTargetKey(c.target)));
    candidates.splice(0, candidates.length, ...purchases.targets.map(target => ({ target, day: '', numbered: true })), ...others);
  }
  const parts: SettlementAllocationInput[] = [];
  let left = fin(amount);
  for (const [i, { target }] of candidates.entries()) {
    // request 20: money kept for a purchase on credit later in the file, once the recorded ones of its number took theirs
    if (purchases?.reserved && i === purchases.reserved.credit) left = left.subtract(purchases.reserved.amount);
    if (!left.greaterThan(0) || parts.length >= MAX_SETTLEMENT_PARTS) break;
    const remaining = await leftOfTarget(tx, target);
    if (!remaining.greaterThan(0)) continue;
    const part = left.lessThan(remaining) ? left : remaining;
    parts.push({ ...target, amount: part.round(4).toNumber() });
    left = left.subtract(part);
  }
  // request 21: foreign money whose named invoice can take none of it (paid but for a rounding of up to 0.01) stays on account, never on another invoice
  if (named !== null && currency !== 'IRR' && (parts[0]?.documentId !== named || (parts[0].amount <= 0.01 && fin(amount).greaterThan(0.01)))) return [];
  return parts;
}
