/**
 * v12 evaluation: the amount of a sales file. A won file is worth what its final invoice says, in the invoice's currency
 * (`saleAmount`, sent by the server to those who may read a document); any other file is worth what the seller estimated.
 * Before, a won file kept its estimate everywhere, whatever it was sold for.
 */
export interface LeadAmountSource<V = number> {
  estimatedValue?: V;
  currency?: string | null;
  saleAmount?: number | null;
  saleCurrency?: string | null;
}

export interface LeadAmount<V = number> {
  value: V | number;
  currency: string | null | undefined;
  /** from the invoice, not the estimate */
  isSale: boolean;
}

export function leadAmount<V = number>(lead: LeadAmountSource<V>): LeadAmount<V> {
  return lead.saleAmount === null || lead.saleAmount === undefined
    ? { value: lead.estimatedValue ?? 0, currency: lead.currency, isSale: false }
    : { value: lead.saleAmount, currency: lead.saleCurrency, isSale: true };
}
