import { orm } from '../../db/drizzle.js';
import { documents } from '../../db/schema.js';
import { businessTodayIsoDate } from '../../lib/businessClock.js';
import { documentSummaryKind, type DocumentListSummary } from '../../lib/documents/documentListSummary.js';
import { fin, type FinancialDecimal } from '../../lib/financialDecimal.js';
import { showsCost } from '../../lib/transactions/documentAmounts.js';
import { isOverdue } from '../../lib/transactions/documentDueDate.js';
import { documentListWhere } from './documentListFilter.js';
import { payableOfDocuments, remainingOfDocuments } from './documentRemainingAmount.js';
import type { GetDocumentsFilter } from './types.js';

/** documents asked about in one query: each is a parameter of it, and PostgreSQL takes 65,535 */
const SUMMARY_CHUNK = 5_000;

class Totals {
  private readonly byCurrency = new Map<string, FinancialDecimal>();
  add(currency: string, amount: FinancialDecimal): void {
    this.byCurrency.set(currency, (this.byCurrency.get(currency) ?? fin(0)).add(amount));
  }
  toNumbers(): Record<string, number> {
    return Object.fromEntries([...this.byCurrency].map(([currency, amount]) => [currency, amount.toNumber()]));
  }
}

/**
 * v12 evaluation: the cards above the document list for every document of the filter, not of one page. An amount is the
 * payable amount the row of its document shows, and «سررسید گذشته» is what `overdueDocumentIds` finds of it. Without `costs`
 * (`READ_PERMISSIONS.documentCosts`) a document whose row comes without amounts (`documentsForReader`) is counted, not added.
 */
export async function documentListSummary(filter: GetDocumentsFilter, { costs }: { costs: boolean }): Promise<DocumentListSummary> {
  const today = await businessTodayIsoDate();
  const docs = await orm.select({ id: documents.id, type: documents.type, status: documents.status, currency: documents.currency, dueDate: documents.dueDate })
    .from(documents).where(await documentListWhere(filter));
  const counts = { proforma: 0, sales: 0, purchase: 0, other: 0 };
  const hidden = { proforma: 0, sales: 0, purchase: 0 };
  const totals = { proforma: new Totals(), sales: new Totals(), purchase: new Totals() };
  const overdue = { sales: new Totals(), purchase: new Totals() };
  const valued: Array<(typeof docs)[number] & { kind: keyof typeof totals }> = [];
  for (const doc of docs) {
    const kind = documentSummaryKind(doc);
    counts[kind] += 1;
    if (kind === 'other') continue;
    if (!costs && showsCost(doc.type)) hidden[kind] += 1;
    else valued.push({ ...doc, kind });
  }
  for (let from = 0; from < valued.length; from += SUMMARY_CHUNK) {
    const chunk = valued.slice(from, from + SUMMARY_CHUNK);
    const payable = await payableOfDocuments(orm, chunk.map(d => d.id));
    const remaining = await remainingOfDocuments(orm, chunk.filter(d => d.dueDate && d.dueDate < today).map(d => d.id));
    for (const doc of chunk) {
      const currency = doc.currency || 'IRR';
      totals[doc.kind].add(currency, payable.get(doc.id)?.payable ?? fin(0));
      const rest = remaining.get(doc.id);
      if (rest && doc.kind !== 'proforma' && isOverdue({ ...doc, remainingAmount: rest }, today)) overdue[doc.kind].add(currency, rest);
    }
  }
  return {
    salesTotals: totals.sales.toNumbers(),
    salesCount: counts.sales,
    purchaseTotals: totals.purchase.toNumbers(),
    purchaseCount: counts.purchase,
    purchasesHidden: hidden.purchase,
    overdueSales: overdue.sales.toNumbers(),
    overduePurchases: overdue.purchase.toNumbers(),
    proformaTotals: totals.proforma.toNumbers(),
    proformaCount: counts.proforma,
    proformasHidden: hidden.proforma,
    otherCount: counts.other,
  };
}
