/** v12: the draft vouchers of a report's own range, which the report leaves out unless `counted` (`src/services/accounting/uncountedDrafts.ts`) */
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
  /** the report was read «با پیش‌نویس‌ها»: these vouchers are in its numbers, so it is a preview */
  counted?: boolean;
  /** only the vouchers with a row of the account card on screen, one that names a project, or one on an account of the production cost report, and those rows' amount */
  rowsOf?: 'account' | 'project' | 'cost';
}

/** the report on screen holds vouchers that are not approved; false when it had none to add */
export function isDraftPreview(drafts: UncountedDrafts | null | undefined): boolean {
  return Boolean(drafts?.counted && drafts.count > 0);
}
