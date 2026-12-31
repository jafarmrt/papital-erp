import { toLatinDigits } from '../numericInput.js';

/**
 * v12 evaluation: «شماره فاکتور کاغذی» (`documents.paper_number`), the number printed on the paper invoice the buyer got. It is
 * optional and only for finding and printing: the number of the document stays the server's own series, and two documents may
 * have one paper number.
 */
export const PAPER_NUMBER_LABEL = 'شماره فاکتور کاغذی';
export const PAPER_NUMBER_MAX = 50;
export const PAPER_NUMBER_TOO_LONG = `${PAPER_NUMBER_LABEL} حداکثر ۵۰ نویسه دارد.`;

/** The sales documents; a purchase has the number of its supplier in its own number */
const PAPER_NUMBER_TYPES: readonly string[] = ['invoice', 'proforma'];

export function takesPaperNumber(docType: string | null | undefined): boolean {
  return PAPER_NUMBER_TYPES.includes(docType ?? '');
}

/** As it is kept: digits in Latin, spaces at the ends and doubled ones gone; '' for none */
export function cleanPaperNumber(raw: unknown): string {
  return toLatinDigits(String(raw ?? '')).replace(/\s+/g, ' ').trim();
}
