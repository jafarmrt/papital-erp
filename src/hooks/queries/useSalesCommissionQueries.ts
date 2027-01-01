import { useQuery } from '@tanstack/react-query';
import { fetchJson } from '../../api';
import { QUERY_KEYS } from '../../lib/queryKeys';
import { readStateOf } from '../../lib/readState';
import type { CommissionMonth, SellerMonthDetail } from '../../lib/salesCommission/commissionReport';
import type { CommissionTermsView } from '../../lib/salesCommission/commissionTerms';
import type { PayslipCommissionPreview } from '../../lib/salesCommission/payslipCommission';
import { READ_ON_EVERY_OPENING, useOpeningRead } from './readOnEveryOpening';

/**
 * v12 evaluation: the reads of «پورسانت فروش». They are under `piecework`, which every payslip, treasury and voucher change
 * invalidates, and read again on every opening, since an invoice or a receipt elsewhere moves them too.
 */
const monthText = (year: number, month: number) => `year=${year}&month=${month}`;

export function useCommissionMonthQuery(year: number, month: number) {
  return useQuery({
    queryKey: QUERY_KEYS.piecework.commissionMonth(year, month),
    queryFn: ({ signal }) => fetchJson<CommissionMonth>(`/sales-commission?${monthText(year, month)}`, { signal }),
    ...READ_ON_EVERY_OPENING,
  });
}

/** the month of one seller; `mine` = the signed-in user's own */
export function useSellerMonthQuery(seller: number | 'mine', year: number, month: number, enabled = true) {
  return useQuery({
    queryKey: QUERY_KEYS.piecework.commissionSeller(seller, year, month),
    queryFn: ({ signal }) => fetchJson<SellerMonthDetail>(`/sales-commission/${seller === 'mine' ? 'mine' : `sellers/${seller}`}?${monthText(year, month)}`, { signal }),
    ...READ_ON_EVERY_OPENING,
    enabled,
  });
}

export function useCommissionTermsQuery(personnelId: number) {
  return useQuery({
    queryKey: QUERY_KEYS.piecework.commissionTerms(personnelId),
    queryFn: ({ signal }) => fetchJson<CommissionTermsView>(`/sales-commission/sellers/${personnelId}/terms`, { signal }),
    ...READ_ON_EVERY_OPENING,
  });
}

const NO_COMMISSION: PayslipCommissionPreview = { calculated: null, ofPeriod: '0', earlier: '0', carried: '0' };

export interface PayslipCommissionParams {
  personnelId: number;
  /** the period in ISO */
  startDate: string;
  endDate: string;
  /** the draft payslip under edit */
  payrollId?: number;
}

/** The commission a payslip window offers. `ready` is false while it is on its way or was not read, and nothing is saved then. */
export function usePayslipCommission(params: PayslipCommissionParams | null, open: boolean) {
  const query = useQuery({
    queryKey: QUERY_KEYS.piecework.commissionPreview(params ?? {}),
    queryFn: ({ signal }) => {
      const p = params as PayslipCommissionParams;
      const search = new URLSearchParams({ personnelId: String(p.personnelId), startDate: p.startDate, endDate: p.endDate });
      if (p.payrollId !== undefined) search.set('payrollId', String(p.payrollId));
      return fetchJson<PayslipCommissionPreview>(`/piecework/commission-preview?${search.toString()}`, { signal });
    },
    ...READ_ON_EVERY_OPENING,
    enabled: open && params !== null,
  });
  const opening = useOpeningRead(query, open);
  // an answer without the amount is that of someone who has no commission
  const answer = params === null ? null : opening.current ?? null;
  const preview = answer && typeof answer.calculated !== 'string' ? NO_COMMISSION : answer;
  return { preview, ready: params === null || preview !== null, read: readStateOf(query) };
}
