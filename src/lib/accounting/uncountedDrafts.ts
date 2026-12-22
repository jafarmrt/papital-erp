/** v12: the draft vouchers of a report's own range, which the report leaves out (`src/services/accounting/uncountedDrafts.ts`) */
export interface UncountedDrafts {
  count: number;
  /** the sum of the vouchers' amounts, decimal text in `currency` (rials, or the one currency the report is of) */
  amount: string;
  currency: string;
  /** the one currency the report is of, empty in the view of all currencies */
  onlyCurrency: string;
  /** ISO days; empty = no limit on that side */
  startDate: string;
  endDate: string;
}
