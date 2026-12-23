import { and, eq, inArray, sql } from 'drizzle-orm';
import { orm } from '../../../db/drizzle.js';
import { bankAccounts, cheques } from '../../../db/schema.js';
import { fin } from '../../../lib/financialDecimal.js';
import { isRialCurrency } from '../../../lib/rialDisplay.js';
import type { ChequeFundsRow } from '../../../lib/treasury/chequeFunds.js';
import { UNSETTLED_CHEQUE_STATUSES } from '../../../lib/treasury/chequeList.js';
import { isChequeClearingAccountType } from '../../../lib/treasury/chequeTransitions.js';

/** `isRialCurrency` in SQL: a cheque from before the cheque book was rial only may be in another currency */
const rialCheque = sql`upper(btrim(COALESCE(${cheques.currency}, ''))) IN ('', 'IRR', 'ریال')`;

/**
 * Full review fixes, package 11: the open paid cheques and what their account lacks for them (`ChequeFundsRow`). A cheque
 * without a bank or cash account in rials has a row without an account: it is not known where it will be cleared from.
 */
export async function listChequeFunds(): Promise<ChequeFundsRow[]> {
  const rows = await orm.select({
    chequeId: cheques.id,
    bankAccountTitle: bankAccounts.title,
    type: bankAccounts.type,
    currency: bankAccounts.currency,
    // the window's default frame takes every cheque of the same due day with it
    left: sql<string>`(COALESCE(${bankAccounts.currentBalance}, 0) - SUM(${cheques.amount}) OVER (PARTITION BY ${cheques.bankAccountId} ORDER BY ${cheques.dueDate}))::text`,
  }).from(cheques)
    .leftJoin(bankAccounts, and(eq(bankAccounts.id, cheques.bankAccountId), eq(bankAccounts.isDeleted, 0)))
    .where(and(eq(cheques.isDeleted, 0), eq(cheques.type, 'paid'), rialCheque, inArray(cheques.status, [...UNSETTLED_CHEQUE_STATUSES])))
    .orderBy(cheques.dueDate, cheques.id);
  return rows.map(({ chequeId, bankAccountTitle, type, currency, left }) => {
    if (bankAccountTitle === null || !isChequeClearingAccountType(type) || !isRialCurrency(currency)) return { chequeId, bankAccountTitle: null, shortage: 0 };
    return { chequeId, bankAccountTitle, shortage: fin(left).lessThan(0) ? fin(left).negate().toNumber() : 0 };
  });
}
