import { isRialCurrency } from '../rialDisplay.js';
import type { Cheque } from '../../types/accounting.types.js';
import { chequeMatchesStatusFilter, UNSETTLED_CHEQUES_FILTER } from './chequeList.js';

/**
 * Full review fixes, package 11: whether the account of an open paid cheque holds enough for it, one row of
 * `GET /accounting/cheques/funds`. The account's balance of today is set against all its open paid cheques due up to and
 * including this cheque's due day, so two cheques of one day never both count on the same money.
 */
export interface ChequeFundsRow {
  chequeId: number;
  /** null when the cheque names no bank or cash account in rials */
  bankAccountTitle: string | null;
  /** rials missing for the cheques up to that day; 0 when the balance is enough */
  shortage: number;
}

/** Only a paid cheque in rials that is not settled yet draws on an account (a foreign one is from before the cheque book was rial only) */
export function chequeNeedsFunds(cheque: Pick<Cheque, 'type' | 'status' | 'currency'>): boolean {
  return cheque.type === 'paid' && isRialCurrency(cheque.currency) && chequeMatchesStatusFilter(cheque.status, UNSETTLED_CHEQUES_FILTER);
}
