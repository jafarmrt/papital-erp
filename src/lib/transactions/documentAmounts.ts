/**
 * v12: which amounts of a document its reader gets. A sale is read with the keys of the documents section; every other type
 * carries what the goods cost and is read with `READ_PERMISSIONS.documentCosts` too. Without it the document comes with its
 * goods, quantities and party, its amounts null and `amountsHidden` true. A type that is not named here counts as a cost.
 */
export const SALES_AMOUNT_DOCUMENT_TYPES: readonly string[] = ['invoice', 'proforma', 'return'];

export const showsCost = (type: string | null | undefined): boolean => !SALES_AMOUNT_DOCUMENT_TYPES.includes(type ?? '');

/** what a screen says in place of the amounts */
export const HIDDEN_AMOUNTS_TEXT = 'مبلغ‌های این سند برای کسی نشان داده می‌شود که دسترسی «مشاهده کالاها و موجودی» دارد.';

const DOCUMENT_AMOUNTS = [
  'totalAmount', 'total_amount', 'grossAmount', 'totalDiscount', 'vatAmount', 'vat_amount', 'vatPercent', 'vat_percent',
  'serviceChargeAmount', 'service_charge_amount', 'payableAmount', 'payable_amount', 'paidAmount', 'returnedAmount',
  'correctedAmount', 'remainingAmount', 'settlementStatus', 'exchangeRate', 'conversionExtraCost',
] as const;
const LINE_AMOUNTS = ['unit_price', 'unitPrice', 'discount'] as const;

/** the amounts in the summary of a document its workflow reads (`getEntityContext`) */
export const WORKFLOW_DOCUMENT_AMOUNTS: readonly string[] = ['amount', 'finalAmount', 'totalAmount', 'amountInCurrency', 'exchangeRate'];

const blank = <T extends object>(row: T, keys: readonly string[]): T => (
  { ...row, ...Object.fromEntries(keys.filter(key => key in row).map(key => [key, null])) }
);

export function withoutAmounts<T extends { items?: readonly object[] | null }>(doc: T): T & { amountsHidden: true } {
  return {
    ...blank(doc, DOCUMENT_AMOUNTS),
    // the receipts and payments of the document say its amounts again
    settlements: undefined,
    allocations: undefined,
    ...(doc.items ? { items: doc.items.map(line => blank(line, LINE_AMOUNTS)) } : {}),
    amountsHidden: true,
  };
}
