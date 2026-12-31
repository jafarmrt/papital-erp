/**
 * v11 history import (tool 1 of the 1405 replay): the contract between the treasury Excel import window and the server.
 * The window reads the sheets «دریافت و پرداخت» and «هزینه‌ها», the user maps each name once (bank, party, expense type),
 * and the window sends one resolved row per Excel row. The server previews them (the real services in a transaction that
 * is rolled back) or posts them all in one transaction, in date order; one refused row posts nothing.
 */

/** one month at a time: a month of 1405 has about 150 rows, and a post (a preview pass, then the real one) must answer
 * well within the proxy's two minutes */
export const TREASURY_IMPORT_MAX_ROWS = 250;

/**
 * What one Excel row becomes: a receipt or payment of the treasury form, a transfer between two of our accounts, a
 * payment of the payslips of a colleague (wages are paid only through a payslip), or (tool 4) an expense a colleague paid
 * from their own pocket («هزینهٔ پرداختی همکار»: no account of ours moves, `bankAccountId` is 0).
 * Request 20, no account of ours moves either: a purchase on credit with no warehouse receipt («خرید نسیه»), and goods of a
 * supplier a colleague paid themselves, which settle the receipt their number names.
 */
export type TreasuryImportKind = 'receipt' | 'payment' | 'transfer' | 'payslip' | 'colleague_expense' | 'credit_purchase' | 'colleague_purchase';

/** The kinds that move no account of ours (`bankAccountId` 0) */
export const NO_BANK_KINDS: readonly TreasuryImportKind[] = ['colleague_expense', 'credit_purchase', 'colleague_purchase'];

export type TreasuryImportPartyType = 'customer' | 'supplier' | 'personnel' | 'other';

export interface TreasuryImportRow {
  /** the Excel row number, for messages */
  rowNo: number;
  /** the sheet the row came from */
  sheet: string;
  /** the date as written in Excel (Jalali, `1405-01-05` or `1405/01/05`) */
  date: string;
  kind: TreasuryImportKind;
  /** the account the money leaves (payment, transfer, payslip) or enters (receipt) */
  bankAccountId: number;
  /** transfer only: the account the money enters */
  toBankAccountId?: number | null;
  /** the amount as decimal text, in the account's currency */
  amount: string;
  /** receipt and payment: the party, as the treasury form takes it */
  partyType?: TreasuryImportPartyType;
  partyId?: number | null;
  partyName?: string;
  /** a colleague's receipt or payment: `advance` (مساعده), `colleague_account` (their running account) or `other` (with a counter account) */
  purpose?: 'advance' | 'colleague_account' | 'partner_account' | 'other' | null;
  /**
   * The «نرخ تسعیر» column: the rate of a foreign account on the row's day (rials per unit, required), a partner row's euro
   * rate (rials per euro), or the agreed rate of a customer's rials that name a euro invoice (required there; refused beside
   * an invoice that cannot be read or is not in the app). On any other rial row the cell is not read
   */
  rate?: string | null;
  /** party «other», a colleague's `other`, and the account of a `colleague_expense` or `credit_purchase` */
  contraAccountId?: number | null;
  /** payslip: the colleague whose payslips are paid; colleague_expense and colleague_purchase: the colleague who paid */
  personnelId?: number | null;
  /** the Excel reference or invoice number (شماره مرجع-فاکتور), kept in the description */
  invoiceRef?: string;
  /** the Excel cost centre (مرکز هزینه), kept in the description */
  costCenter?: string;
  /**
   * tool 5: the production project the cost centre was mapped to, on a miscellaneous receipt or payment (party «other») or
   * a colleague's out-of-pocket expense; its voucher's expense line carries the project
   */
  projectId?: number | null;
  description?: string;
  /** a customer receipt or supplier payment settles that party's open documents, oldest first */
  settleOldest?: boolean;
  /**
   * tool 6: a supplier payment of the «هزینه‌ها» sheet that names the supplier's invoice («شماره مرجع-فاکتور»): it settles
   * the purchase receipts the warehouse import recorded with that number first; a number with no receipt waits for the user (`receiptAwaited`)
   */
  purchaseRef?: string;
  /** request 20: an expense row whose «طرف حساب» is a supplier; with the number of a purchase on credit, the preview asks whether it is that debt's payment */
  namedSupplierId?: number | null;
  /** the user has seen that this row looks like one already recorded and wants it recorded again */
  duplicateAccepted?: boolean;
  /**
   * payslip: the part of the amount without an approved payslip that the user accepted as an advance, as the preview's
   * `wages.advance` showed it; when the part is another by now, the row waits for the user again
   */
  advanceAccepted?: string;
  /**
   * a supplier payment (`purchaseRef`): the numbers whose goods the user said have not come in, as the preview's
   * `awaitsReceipt.refs` showed them (`awaitedReceiptKey`); when other numbers have no receipt by now, the row waits again
   */
  receiptAwaited?: string;
}

/** The form in which the user's word on numbers without a receipt is sent back */
export const awaitedReceiptKey = (refs: readonly string[]): string => refs.join('+');

export type TreasuryImportRowStatus = 'ok' | 'error' | 'duplicate';

/** What a wages row becomes: the payslips it pays, and the advance when a part of it (or all of it) has no approved payslip. */
export interface TreasuryImportWageSplit {
  /** `month`: the Jalali month the payslip's period ends in, `YYYY/MM`; `isEidi`: the payslip pays the eidi of its year */
  payslips: Array<{ payrollNumber: string; month: string; amount: string; isEidi?: boolean }>;
  /** the rest, recorded as the colleague's advance once the user accepts it (decimal text); `0` when the payslips take it all */
  advance: string;
  /** a reference that was not understood, why money became an advance, and what the user may want to do first: a draft payslip, one dated after the payment, a paid one */
  notes: string[];
}

export interface TreasuryImportRowOutcome {
  rowNo: number;
  sheet: string;
  status: TreasuryImportRowStatus;
  /** the reason of an error or a duplicate, in Persian */
  message?: string;
  /** the numbers of what the row made (treasury numbers), on a posted import; placeholders on a preview are not sent */
  created?: string[];
  /** the documents a receipt or payment settled: reference number and amount, in the documents' currency */
  settled?: Array<{ refNumber: string; amount: number; currency: string; /** `refNumber` says it is a purchase on credit */ creditPurchase?: boolean }>;
  /** rials that name a euro invoice: what they settle, at the row's «نرخ تسعیر» (rials per unit); decimal text */
  settlement?: { currency: string; rate: string; amount: string };
  /** an accepted row's remark, in Persian: what a customer's named invoice did not take, or that it is dated after the money */
  notice?: string;
  /** a wages row with an advance in it; on a row with status «error» the advance waits for the user's tick */
  wages?: TreasuryImportWageSplit;
  /**
   * a supplier payment that names numbers no purchase receipt has: the numbers and the money that stays on account for them
   * (decimal text); on a row with status «error» it waits for the user's tick. No numbers: every receipt came in since the
   * tick (`receiptAwaited`), which the window drops
   */
  awaitsReceipt?: { refs: string[]; amount: string };
}

/**
 * v12 request 19: one account of the file, day by day, as if every row the file holds went through, a row refused for want of
 * money included. Amounts are decimal text in the account's currency, days ISO.
 */
export interface TreasuryImportAccountDays {
  bankAccountId: number;
  currency: string;
  /** what the account holds in the books before the file */
  opening: string;
  /** the balance at the end of each day the file moves the account on */
  days: Array<{ date: string; balance: string }>;
  /** the lowest of `days`, the first one when several are equal */
  lowest?: { date: string; balance: string };
  /** the first day the money runs out: how much is missing that day, and the row that takes the account below zero */
  shortfall?: { date: string; amount: string; sheet: string; rowNo: number };
  /** rows of the account that are not counted: like one in the books or in the file, dated too early, unreadable or never postable */
  leftOut: number;
}

export interface TreasuryImportResult {
  /** true only when every row was posted */
  committed: boolean;
  rows: TreasuryImportRowOutcome[];
  okCount: number;
  errorCount: number;
  duplicateCount: number;
  /** request 19, for the eyes only: a shortage here refuses nothing by itself */
  accounts: TreasuryImportAccountDays[];
}

const KIND_ORDER: Record<TreasuryImportKind, number> = { receipt: 0, transfer: 1, credit_purchase: 1, payment: 2, colleague_expense: 2, colleague_purchase: 2, payslip: 3 };

/**
 * The order rows are posted in: by day, and within a day money in first, then transfers, then money out, then the Excel
 * order; a purchase on credit comes before the payments of its day. The Excel sheets are not in date order, and an account must not go below zero on a day it ends above zero.
 */
export function treasuryImportOrder<T extends { isoDate: string; row: Pick<TreasuryImportRow, 'kind' | 'rowNo' | 'sheet'> }>(rows: T[]): T[] {
  return [...rows].sort((a, b) => {
    if (a.isoDate !== b.isoDate) return a.isoDate < b.isoDate ? -1 : 1;
    const k = KIND_ORDER[a.row.kind] - KIND_ORDER[b.row.kind];
    if (k !== 0) return k;
    if (a.row.sheet !== b.row.sheet) return a.row.sheet < b.row.sheet ? -1 : 1;
    return a.row.rowNo - b.row.rowNo;
  });
}

/** The description a row is recorded with: the Excel text, its invoice or reference number and its cost centre. */
export function treasuryImportDescription(row: Pick<TreasuryImportRow, 'description' | 'invoiceRef' | 'costCenter'>): string {
  const parts = [(row.description ?? '').trim()];
  const ref = (row.invoiceRef ?? '').trim();
  if (ref) parts.push(`(مرجع اکسل: ${ref})`);
  const centre = (row.costCenter ?? '').trim();
  if (centre) parts.push(`(مرکز هزینه: ${centre})`);
  return parts.filter(Boolean).join(' ');
}

/**
 * Two rows are the same payment when they have the same day, kind, accounts, amount and party; a row like one already in
 * the file or in the books is held back until the user accepts it (a bank fee of the same amount on the same day is real).
 */
export function treasuryImportDuplicateKey(
  isoDate: string,
  row: Pick<TreasuryImportRow, 'kind' | 'bankAccountId' | 'toBankAccountId' | 'amount' | 'partyName' | 'personnelId'>,
  normalizedAmount: string,
): string {
  const party = row.kind === 'payslip' || row.kind === 'colleague_expense' || row.kind === 'colleague_purchase' ? `p${row.personnelId ?? ''}` : (row.partyName ?? '').trim();
  return [isoDate, row.kind, row.bankAccountId, row.toBankAccountId ?? '', normalizedAmount, party].join('|');
}
