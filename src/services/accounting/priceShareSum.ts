import { sql, type SQL } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';

/**
 * v12: what the corrections of purchase prices added to the cost of one Kardex row (`purchase_correction_shares`), as SQL for a
 * report that adds it to the row's own cost. Goods that come back after the correction carry their part themselves
 * (`withCorrectedShare` in `src/services/inventory/priceCorrectionShares.ts`).
 */
export const correctedShareSum = (transactionId: SQL | AnyPgColumn): SQL<string> =>
  sql<string>`(SELECT COALESCE(SUM(s.amount), 0) FROM purchase_correction_shares s WHERE s.transaction_id = ${transactionId})`;
