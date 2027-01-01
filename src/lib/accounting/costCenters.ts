import type { UncountedDrafts } from './uncountedDrafts.js';

/**
 * v12: cost centres, shared by the forms, the report and the server. The account of an expense says what kind it is, its
 * centre says which part of the business it was for. Always optional: a row without one is «عمومی».
 */
export const COST_CENTER_TITLE = 'مرکز هزینه';
/** the rows that name no centre; never a centre of the list */
export const GENERAL_COST_CENTER = 'عمومی';
export const COST_CENTER_NAME_MAX = 60;

export interface CostCenter {
  id: number;
  name: string;
  isActive: boolean;
  version: number;
}

const COST_CENTER_ACCOUNT_TYPES: ReadonlySet<string> = new Set(['expense', 'cost_of_sales']);

/** whether a form offers the field on a row of this account; the server also refuses the two accounts that are no kind of expense */
export const takesCostCenter = (accountType: string | null | undefined): boolean => COST_CENTER_ACCOUNT_TYPES.has(accountType ?? '');

/** the centre a form sends for a row: none once its account was changed to one that takes no centre */
export const sentCostCenter = (accounts: ReadonlyArray<{ id: number; accountType?: string | null }>, row: { accountId: number | '' | null; costCenterId?: number | null }): number | null =>
  (row.costCenterId && takesCostCenter(accounts.find(account => account.id === Number(row.accountId))?.accountType) ? row.costCenterId : null);

/** the centres a form offers: those in use, and the one the row already has */
export const offeredCostCenters = (centers: readonly CostCenter[], current?: number | null): CostCenter[] =>
  centers.filter(center => center.isActive || center.id === current);

/** one kind of expense of a centre, or the centre itself: twelve months in rials */
export interface CostCenterKind {
  accountId: number;
  code: string;
  name: string;
  months: string[];
}

export interface CostCenterLine {
  /** null = «عمومی» */
  id: number | null;
  name: string;
  isActive: boolean;
  months: string[];
  kinds: CostCenterKind[];
}

/** the expenses of a year by centre and month; their sum is «جمع هزینه‌ها» of the budget of the same year */
export interface CostCenterReport {
  year: number;
  includeDrafts: boolean;
  drafts: UncountedDrafts;
  centers: CostCenterLine[];
}

/** one voucher row behind a figure of the report */
export interface CostCenterRow {
  id: number;
  voucherId: number;
  voucherNumber: number;
  voucherStatus: string;
  date: string;
  accountCode: string;
  accountName: string;
  description: string;
  /** debit less credit, in rials */
  amount: string;
  costCenterId: number | null;
  /** the reversal of another voucher: its centre follows the row it takes back */
  follows: boolean;
}

export interface CostCenterRows {
  rows: CostCenterRow[];
  /** every row of the choice and their sum, also those past the page */
  total: number;
  amount: string;
}

export const COST_CENTER_ROWS_LIMIT = 100;

/** the rows of one centre and month, and of one kind of expense when it is given */
export interface CostCenterRowsChoice {
  year: number;
  /** 1 to 12, or null for the whole year */
  month: number | null;
  centerId: number | null;
  accountId: number | null;
  includeDrafts: boolean;
  page: number;
}

/** a cost centre of the old Excel files, as it stands in the description of imported rows that have no centre yet */
export interface ImportedCostCenter {
  text: string;
  rows: number;
  amount: string;
}
