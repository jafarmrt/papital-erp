/**
 * The cards above the document list: what they count and add up. v12: of every document of the chosen filter, worked out by the
 * server (`GET /documents/summary`); before, of the rows of the page on the screen. Amounts are per currency and never added
 * across currencies, and each is the payable amount its row shows (goods, VAT, service charge and later price corrections).
 */
export interface DocumentListSummary {
  salesTotals: Record<string, number>;
  salesCount: number;
  purchaseTotals: Record<string, number>;
  purchaseCount: number;
  /** v12: how many of them the reader does not see the amount of, so the total leaves them out */
  purchasesHidden: number;
  /** v12: what is still unpaid of these sales and purchases after their payment due day («سررسید گذشته») */
  overdueSales: Record<string, number>;
  overduePurchases: Record<string, number>;
  proformaTotals: Record<string, number>;
  proformaCount: number;
  proformasHidden: number;
  otherCount: number;
}

export type DocumentSummaryKind = 'proforma' | 'sales' | 'purchase' | 'other';

/** The card a document is counted in; a draft is neither a final invoice nor a recorded receipt (TD-235) */
export function documentSummaryKind(doc: { type?: string | null; status?: string | null }): DocumentSummaryKind {
  if (doc.status === 'proforma' || doc.type === 'proforma') return 'proforma';
  if (doc.status !== 'draft' && doc.type === 'invoice') return 'sales';
  if (doc.status !== 'draft' && doc.type === 'receipt') return 'purchase';
  return 'other';
}

export const NO_DOCUMENTS_SUMMARY: DocumentListSummary = {
  salesTotals: {}, salesCount: 0, purchaseTotals: {}, purchaseCount: 0, purchasesHidden: 0, overdueSales: {}, overduePurchases: {}, proformaTotals: {}, proformaCount: 0, proformasHidden: 0, otherCount: 0,
};
