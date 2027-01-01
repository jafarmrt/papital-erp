/**
 * v12: the contract of «گزارش جریان نقدینگی», shared by the server (`GET /accounting/reports/cash-flow`) and the window of
 * the treasury page, so neither can rename a field alone. Amounts are decimal text in the account's own currency; amounts of
 * two currencies are never added together.
 */

export interface CashFlowAmounts {
  /** the balance at the start of the period */
  opening: string;
  /** the first balance of accounts that started inside the period, after its first day */
  started: string;
  /** money that came in from outside, a voided receipt taken off on the day it was voided */
  receipts: string;
  /** money that went out, a voided payment taken off on the day it was voided */
  payments: string;
  /** moves between the business's own accounts: in less out (zero over a currency, but for an old transfer voided on one side) */
  transfers: string;
  /** opening + started + receipts − payments + transfers: the account card's balance when the period runs to today */
  closing: string;
}

export interface CashFlowAccountRow extends CashFlowAmounts {
  accountId: number;
  title: string;
  /** 'bank' | 'cash' | 'pos' | 'petty_cash' */
  type: string;
  active: boolean;
}

export interface CashFlowMonth {
  /** a Jalali month, «1405/07» */
  month: string;
  receipts: string;
  payments: string;
  net: string;
}

export interface CashFlowCurrency {
  currency: string;
  totals: CashFlowAmounts & { net: string };
  /** the part of `totals.receipts` that customers paid; the rest came from partners, suppliers, colleagues and others */
  fromCustomers: string;
  accounts: CashFlowAccountRow[];
  /** the months of the period that hold a receipt or a payment, in order */
  months: CashFlowMonth[];
}

export interface CashFlowReport {
  /** ISO days; null is an open end */
  period: { startDate: string | null; endDate: string | null };
  /** rial first, then the other currencies by code */
  currencies: CashFlowCurrency[];
  /** old receipts, payments and cleared cheques of the period that name no treasury account and so change no balance */
  withoutAccount: number;
}

/** the kinds of a treasury account as the report names them */
export const CASH_FLOW_ACCOUNT_TYPES: Readonly<Record<string, string>> = {
  bank: 'بانک',
  cash: 'صندوق',
  pos: 'کارتخوان',
  petty_cash: 'تنخواه‌گردان',
};
