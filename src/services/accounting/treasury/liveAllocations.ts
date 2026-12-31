import { and, eq, isNotNull, isNull, notInArray, or } from 'drizzle-orm';
import { cheques, settlementAllocations, treasuryTransactions } from '../../../db/schema.js';
import { LAPSED_CHEQUE_STATUSES } from '../../../lib/treasury/settlementAllocation.js';

/**
 * v11 phase 6.1t (M11 / U2, decision ت۵۲-۵): when a part of `settlement_allocations` settles something. A part is live while
 * it is not replaced and its source is live: the treasury row completed, not deleted and not itself a reversal (its void
 * makes it `voided`), the cheque not deleted and not bounced or returned. The query joins `treasury_transactions` and
 * `cheques` on the part's sources. One rule for documents and (v12 request 20) for purchases on credit.
 */
export const liveAllocationCondition = and(
  eq(settlementAllocations.isDeleted, 0),
  or(
    and(
      eq(treasuryTransactions.isDeleted, 0),
      eq(treasuryTransactions.status, 'completed'),
      isNull(treasuryTransactions.reversalOfId),
    ),
    and(
      eq(cheques.isDeleted, 0),
      // a cheque without a status (imported rows) is live, as the window of its parts treats it (review of M11)
      or(isNull(cheques.status), notInArray(cheques.status, [...LAPSED_CHEQUE_STATUSES])),
    ),
    // v12 colleague sales: the «تسویه از حساب جاری» of a stamped invoice is live while it is not replaced
    isNotNull(settlementAllocations.runningAccountPersonnelId),
    // v12 request 20: what a colleague paid is taken off with the void of their expense
    isNotNull(settlementAllocations.colleagueExpenseId),
  ),
);
