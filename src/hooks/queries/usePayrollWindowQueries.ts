import { queryOptions, useQuery } from '@tanstack/react-query';
import { fetchJson } from '../../api';
import type { PieceworkPayroll, PieceworkTaskRateHistory } from '../../types';
import { QUERY_KEYS } from '../../lib/queryKeys';
import type { EidiReport } from '../../lib/payroll/eidiReport';
import type { StatutoryReport } from '../../lib/payroll/statutoryReport';
import { READ_ON_EVERY_OPENING } from './readOnEveryOpening';
import type { PayrollMonthEntry, PayrollMonthPreview } from '../../lib/payroll/payrollMonthIssue';
import { computedDecimalText } from '../../lib/numericInput';

/**
 * 10.3 (ARCH review finding 3): the payroll windows (payment and its history, advance balance, eidi and statutory previews
 * and reports, rate history, «my payslips») read through the shared cache under `piecework`. A payment, void, approval,
 * draft edit or any treasury or voucher change invalidates that domain, so a window that is open shows the new figures
 * instead of the ones it read when it opened; each window still reads again every time it opens (READ_ON_EVERY_OPENING).
 */
const PAYROLL_WINDOW_READ = READ_ON_EVERY_OPENING;

const arrayOf = <T,>(res: unknown): T[] => (Array.isArray(res) ? res as T[] : []);

export interface PayrollPaymentRowData {
  id: number;
  transactionNumber?: string;
  amount: number;
  status?: string;
  bankAccountTitle?: string | null;
  trackingNumber?: string | null;
  date?: string;
}

/**
 * 10.3 (part 15): one payslip as its window shows it. The click that opens the window reads it first (`staleTime: 0`
 * there) and the window opens only on that answer, as before; the window never reads on its own (`staleTime: Infinity`),
 * only when a payment, status change or void invalidates `piecework` while it is open.
 */
export const pieceworkPayrollQuery = (id: number) => queryOptions({
  queryKey: QUERY_KEYS.piecework.payroll(id),
  queryFn: ({ signal }) => fetchJson<PieceworkPayroll>(`/piecework/payrolls/${id}`, { signal }),
  retry: false,
  refetchOnWindowFocus: false,
  refetchOnReconnect: false,
  networkMode: 'always',
});

export function usePieceworkPayrollQuery(id: number | null) {
  return useQuery({ ...pieceworkPayrollQuery(id ?? 0), enabled: id !== null, staleTime: Infinity });
}

/** the payments of a payslip (`GET /piecework/payrolls/:id/payments`); none while no payslip is open */
export function usePayrollPaymentsQuery(payrollId: number | null) {
  return useQuery<PayrollPaymentRowData[]>({
    queryKey: QUERY_KEYS.piecework.payrollPayments(payrollId ?? 0),
    queryFn: async ({ signal }) => arrayOf<PayrollPaymentRowData>(await fetchJson(`/piecework/payrolls/${payrollId}/payments`, { signal })),
    ...PAYROLL_WINDOW_READ,
    enabled: payrollId !== null,
  });
}

/** the signed-in user's own payslips; an empty answer means no linked personnel or no payslip */
export function useMyPayrollsQuery() {
  return useQuery<PieceworkPayroll[]>({
    queryKey: QUERY_KEYS.piecework.myPayrolls(),
    queryFn: async ({ signal }) => arrayOf<PieceworkPayroll>(await fetchJson('/piecework/payrolls/mine', { signal })),
    ...PAYROLL_WINDOW_READ,
  });
}

export interface AdvanceBalance {
  outstandingAdvance: number;
  totalAdvances: number;
  totalDeducted: number;
  /** v12 colleague sales part B: what the colleague owes on their running account (3208) */
  runningAccountDebt: number;
}

/** what a personnel still owes from advances (`GET /piecework/personnel/:id/advance-balance`) */
export function useAdvanceBalanceQuery(personnelId: number | null) {
  return useQuery<AdvanceBalance | null>({
    queryKey: QUERY_KEYS.piecework.advanceBalance(personnelId ?? 0),
    queryFn: async ({ signal }) => {
      const data = await fetchJson<Partial<AdvanceBalance> | null>(`/piecework/personnel/${personnelId}/advance-balance`, { signal });
      if (!data) return null;
      return {
        outstandingAdvance: Number(data.outstandingAdvance || 0),
        totalAdvances: Number(data.totalAdvances || 0),
        totalDeducted: Number(data.totalDeducted || 0),
        runningAccountDebt: Number(data.runningAccountDebt || 0),
      };
    },
    ...PAYROLL_WINDOW_READ,
    enabled: personnelId !== null,
  });
}

/** the suggested eidi of a personnel for a Jalali year (`GET /piecework/eidi-preview`) */
export function useEidiPreviewQuery<T>(personnelId: number | null, year: number) {
  return useQuery<T>({
    queryKey: QUERY_KEYS.piecework.eidiPreview(personnelId ?? 0, year),
    queryFn: ({ signal }) => fetchJson<T>(`/piecework/eidi-preview?personnelId=${personnelId}&year=${year}`, { signal }),
    ...PAYROLL_WINDOW_READ,
    enabled: personnelId !== null,
  });
}

export interface StatutoryPreviewParams {
  personnelId: number;
  startDate: string;
  endDate: string;
  gross: number;
  /** the part of the gross that is «پورسانت فروش»: a setting of the year may leave it out of insurance or tax */
  commission?: number;
  /** the draft payslip under edit, so that the month's total does not count it twice */
  payrollId?: number;
}

/** the suggested insurance and tax of a payslip form (`GET /piecework/statutory-preview`); null without a full period */
export function useStatutoryPreviewQuery<T>(params: StatutoryPreviewParams | null) {
  return useQuery<T>({
    queryKey: QUERY_KEYS.piecework.statutoryPreview(params ?? {}),
    queryFn: ({ signal }) => {
      const p = params as StatutoryPreviewParams;
      // v11 phase 6.1a (reviews of #403): the gross is a sum of the form's amounts, sent without its float noise; a sum
      // of many amounts can carry more noise than that allows, and as a sum of 4-decimal amounts it is read to 4 decimals
      const gross = Math.max(0, p.gross || 0);
      const query = new URLSearchParams({ personnelId: String(p.personnelId), startDate: p.startDate, endDate: p.endDate, gross: computedDecimalText(gross) ?? gross.toFixed(4) });
      if (p.commission) query.set('commission', computedDecimalText(p.commission) ?? p.commission.toFixed(4));
      if (p.payrollId !== undefined) query.set('payrollId', String(p.payrollId));
      return fetchJson<T>(`/piecework/statutory-preview?${query.toString()}`, { signal });
    },
    ...PAYROLL_WINDOW_READ,
    enabled: params !== null,
  });
}

/** the monthly insurance and tax list (`GET /piecework/reports/statutory`) */
export function useStatutoryReportQuery(year: number, month: number) {
  return useQuery<StatutoryReport>({
    queryKey: QUERY_KEYS.piecework.statutoryReport(year, month),
    queryFn: ({ signal }) => fetchJson<StatutoryReport>(`/piecework/reports/statutory?year=${year}&month=${month}`, { signal }),
    ...PAYROLL_WINDOW_READ,
  });
}

/** the yearly eidi list (`GET /piecework/reports/eidi`) */
export function useEidiReportQuery(year: number) {
  return useQuery<EidiReport>({
    queryKey: QUERY_KEYS.piecework.eidiReport(year),
    queryFn: ({ signal }) => fetchJson<EidiReport>(`/piecework/reports/eidi?year=${year}`, { signal }),
    ...PAYROLL_WINDOW_READ,
  });
}

/**
 * the payslips a month would give, with the amounts typed so far (v12, request 22; a POST that writes nothing). The rows of
 * the same month stay on screen while the next answer is on its way; `isPlaceholderData` says they are not it yet.
 */
export function usePayrollMonthQuery(year: number, month: number | null, entries: PayrollMonthEntry[]) {
  return useQuery<PayrollMonthPreview>({
    queryKey: QUERY_KEYS.piecework.payrollMonth(year, month ?? 0, entries),
    queryFn: ({ signal }) => fetchJson<PayrollMonthPreview>('/piecework/payrolls/month/preview', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ year, month, entries }), signal,
    }),
    ...PAYROLL_WINDOW_READ,
    enabled: month !== null,
    placeholderData: previous => (previous && previous.year === year && previous.month === month ? previous : undefined),
  });
}

/** the rate history of one title, or of every title when `taskId` is null; read only while the window is open */
export function useTaskRateHistoryQuery(taskId: number | null, open: boolean) {
  return useQuery<PieceworkTaskRateHistory[]>({
    queryKey: QUERY_KEYS.piecework.taskRateHistory(taskId),
    queryFn: async ({ signal }) => arrayOf<PieceworkTaskRateHistory>(
      await fetchJson(taskId !== null ? `/piecework/tasks/${taskId}/history` : '/piecework/tasks-history', { signal }),
    ),
    ...PAYROLL_WINDOW_READ,
    enabled: open,
  });
}
