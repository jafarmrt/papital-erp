/**
 * v10.0.254 (TD-971، OBS-R1-66): چک وصول‌شده‌ای که در تطبیق صورت‌حساب حساب بانکی نامزد است؛ قرارداد مشترک سرور
 * (`GET /accounting/treasury/reconcile-cheques`) و پنجره تطبیق.
 */
export interface ReconcilableCheque {
  id: number;
  chequeNumber: string;
  /** چک دریافتی واریز به حساب است و چک پرداختی برداشت از آن */
  type: 'receipt' | 'payment';
  amount: number;
  /** تاریخ وصول از تاریخچه چک، وگرنه سررسید */
  date: string;
  partyName: string;
  reconciled: number;
  /** v12: see `BankMatchLine` */
  reconciledBatch: string;
}

/**
 * v12 (full review fixes, package 7): the line of the bank's statement a match is recorded with, kept in `reconciled_batch`:
 * its day, side, amount, number and balance. The same line in a later file is known by it.
 */
export interface BankMatchLine {
  kind: 'treasury' | 'cheque';
  id: number;
  line: string;
}

/** v12: the account's balance in the program at the end of a day (`GET /accounting/treasury/reconcile-balance`) */
export interface BankBookBalance {
  bankAccountId: number;
  /** ISO day */
  asOf: string;
  /** exact decimal text in the account's currency */
  balance: string;
}
