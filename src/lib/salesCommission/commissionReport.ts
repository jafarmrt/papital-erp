import type { CommissionTermView } from './commissionTerms.js';

/**
 * v12 evaluation: what the page «پورسانت فروش» reads, one contract for the server and the page. Amounts are decimal text in
 * rials. A month that is not over is counted up to today.
 */

/** «مشاهده پورسانت همه فروشندگان» */
export const COMMISSION_VIEW_PERMISSION = 'sales_commission.view';
/** «تعیین هدف و پورسانت فروشنده» */
export const COMMISSION_MANAGE_PERMISSION = 'sales_commission.manage';

export interface SellerMonthFigures {
  personnelId: number;
  fullName: string;
  /** after discount, without VAT and shipping, less returns; what colleagues and partners bought is not in it */
  sales: string;
  /** the percent in force on the last day counted */
  percent: string;
  target: string;
  targetBonus: string;
  targetReached: boolean;
  /** the part of the money received this month that is for the goods */
  base: string;
  /** earned on that money */
  commission: string;
  /** the bonus of the target; 0 until the month is over */
  bonus: string;
  /** commission + bonus */
  total: string;
  /** everything earned up to the last day counted that no payslip gave yet; a minus waits for the next payslip */
  left: string;
}

export interface CommissionPayslipView { id: number; payrollNumber: string; status: string; endDate: string; calculated: string; paid: string; reason: string }

/** One invoice behind the numbers of the month */
export interface CommissionInvoiceView {
  invoiceId: number;
  refNumber: string;
  customer: string;
  date: string;
  /** what it, its returns and its corrections did to the sales of the month */
  sales: string;
  returned: boolean;
  base: string;
  commission: string;
}

export interface SellerMonthDetail {
  year: number;
  month: number;
  /** the last day counted: the end of the month, or today inside it */
  countedTo: string;
  monthOver: boolean;
  /** null: no percent or target was ever set for this personnel, and nothing was sold in the month */
  seller: SellerMonthFigures | null;
  invoices: CommissionInvoiceView[];
  payslips: CommissionPayslipView[];
  terms: CommissionTermView[];
  /** foreign invoices without a rate: they earn nothing until one is written */
  invoicesWithoutRate: string[];
}

/** Money from a customer that sits on no invoice, so no seller earns on it */
export interface UnplacedReceipt { kind: 'treasury' | 'cheque'; id: number; number: string; date: string; party: string; amount: string; left: string; currency: string }

export interface CommissionMonth {
  year: number;
  month: number;
  countedTo: string;
  monthOver: boolean;
  sellers: SellerMonthFigures[];
  /** the newest ones of the month, at most `UNPLACED_LIMIT` */
  unplaced: UnplacedReceipt[];
  unplacedCount: number;
}

export const UNPLACED_LIMIT = 100;

/** whether the page has anything for the signed-in user (`GET /sales-commission/mine` answers 200 either way) */
export const isSeller = (detail: Pick<SellerMonthDetail, 'seller' | 'terms' | 'payslips'> | undefined): boolean =>
  Boolean(detail && (detail.seller || detail.terms.length > 0 || detail.payslips.length > 0));
