/** v12: the documents whose goods can get another cost after they entered the stock, and the Kardex rows that carry it */

/** The document types whose lines have a purchase price */
export const PURCHASE_CORRECTION_TYPES: readonly string[] = ['receipt', 'purchase'];

/** Goods of such a document that went back to the supplier: a document of its own, and the `document_type` of its Kardex rows */
export const PURCHASE_RETURN_TYPE = 'purchase_return';

/** A stock count: the goods it found without a cost get their first cost by the same correction, owed to nobody */
export const COUNT_DOCUMENT_TYPE = 'audit';
export const PRICE_CORRECTION_TYPES: readonly string[] = [...PURCHASE_CORRECTION_TYPES, COUNT_DOCUMENT_TYPE];

/** `document_type` of the Kardex row that carries the stock's share of a corrected price */
export const PRICE_CORRECTION_KARDEX_TYPE = 'price_correction';

/** The same for a cost beside the price, such as freight */
export const PURCHASE_COST_KARDEX_TYPE = 'purchase_cost';

/** The same for another price of an item's opening stock; the row names no document, so it carries this text as its reference */
export const OPENING_CORRECTION_KARDEX_TYPE = 'opening_correction';
export const OPENING_CORRECTION_KARDEX_REF = 'اصلاح موجودی اولیه';
