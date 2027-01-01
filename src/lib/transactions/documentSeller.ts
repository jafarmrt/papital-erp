/**
 * v12 evaluation: the seller («فروشنده») of a sales invoice or proforma, one of the personnel (`documents.seller_personnel_id`).
 * It says whose sale it is, for the sales report and later the seller's target; a return counts for the seller of its invoice.
 * It is not printed: «مشخصات فروشنده» of the printed invoice is the company.
 */
export const SELLER_DOCUMENT_TYPES: readonly string[] = ['invoice', 'proforma'];

export const takesSeller = (docType: string | null | undefined): boolean => SELLER_DOCUMENT_TYPES.includes(docType ?? '');

/** A person who is the seller of some recorded document (`GET /documents/sellers`), for the filter of the list and the sales report */
export interface DocumentSellerOption { id: number; name: string }
