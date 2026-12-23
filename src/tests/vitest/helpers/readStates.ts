import type { ReadState } from '../../../lib/readState';

/** the answer came: what a screen passes when its read is well */
export const READ_OK: ReadState = { loading: false, error: null, known: true, retry: () => undefined };
export const READ_LOADING: ReadState = { ...READ_OK, loading: true, known: false };
export const readFailed = (retry: () => unknown = () => undefined): ReadState =>
  ({ loading: false, error: new Error('Internal Server Error'), known: false, retry });

/** the reads the reports page of accounting gets */
export const REPORT_READS_OK = { trial: READ_OK, income: READ_OK, balance: READ_OK, ledger: READ_OK };
export const DASHBOARD_READS_OK = { summary: READ_OK, vouchers: READ_OK, cheques: READ_OK };
export const ACCOUNT_READS_OK = { accounts: READ_OK, tree: READ_OK };
