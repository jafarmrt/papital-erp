import { useMemo, useState } from 'react';
import { fin } from '../lib/financialDecimal';
import type { PayrollMonthEntry, PayrollMonthRow } from '../lib/payroll/payrollMonthIssue';
import { useDebounce } from './useDebounce';
import { usePayrollMonthQuery } from './queries/usePayrollWindowQueries';

/** What the user typed for one colleague; a field left alone is not here, so the server's own amount stands */
export type PayrollMonthEdit = Omit<Partial<PayrollMonthEntry>, 'personnelId'>;

const NO_ROWS: PayrollMonthRow[] = [];

/** A row that can be ticked: something is left to issue. A row with a fault keeps its tick until the user takes it off. */
export const canTick = (row: PayrollMonthRow): boolean => !row.nothingLeft;

/**
 * v12, request 22: the state of «صدور فیش‌های ماه». The server works out every row (`usePayrollMonthQuery`); the window
 * keeps only what the user typed and the ticks. Nothing is sent before the rows on screen are the answer to what is typed.
 */
export function usePayrollMonthIssue(initialYear: number) {
  const [period, setPeriod] = useState<{ year: number; month: number | null }>({ year: initialYear, month: null });
  const [edits, setEdits] = useState<Record<number, PayrollMonthEdit>>({});
  const [ticks, setTicks] = useState<Record<number, boolean>>({});

  const entries = useMemo<PayrollMonthEntry[]>(
    () => Object.entries(edits).map(([id, edit]) => ({ ...edit, personnelId: Number(id) })), [edits],
  );
  const sentEntries = useDebounce(entries, 400);
  const query = usePayrollMonthQuery(period.year, period.month, sentEntries);
  const rows = query.data?.rows ?? NO_ROWS;
  // a colleague who already has a payslip of the month is shown without a tick
  const isTicked = (row: PayrollMonthRow) => canTick(row) && (ticks[row.personnelId] ?? row.payslips.length === 0);
  const ticked = rows.filter(isTicked);
  const total = ticked.reduce((sum, row) => sum.add(row.figures?.net ?? 0), fin(0)).toNumber();

  return {
    ...period,
    /** another month starts anew: the amounts belong to the month they were typed for */
    choose: (year: number, month: number | null) => {
      setPeriod({ year, month });
      setEdits({});
      setTicks({});
    },
    rows,
    query,
    /** the rows on screen are the server's last answer to exactly what is typed */
    settled: period.month !== null && entries === sentEntries && !query.isFetching && !query.isPlaceholderData && !query.isError && query.data !== undefined,
    edits,
    edit: (personnelId: number, change: PayrollMonthEdit) => setEdits(all => ({ ...all, [personnelId]: { ...all[personnelId], ...change } })),
    /** the advance follows the server's offer again */
    offerAdvance: (personnelId: number) => setEdits(all => {
      const { advanceDeduction: _typed, ...rest } = all[personnelId] ?? {};
      return { ...all, [personnelId]: rest };
    }),
    ticks,
    isTicked,
    tick: (personnelId: number, on: boolean) => setTicks(all => ({ ...all, [personnelId]: on })),
    tickAll: (on: boolean) => setTicks(Object.fromEntries(rows.map(row => [row.personnelId, on]))),
    ticked,
    faulty: ticked.filter(row => row.figures === null).length,
    total,
    /** the body of the issue: each ticked row with the net on screen */
    payload: () => ({
      year: period.year,
      month: period.month,
      rows: ticked.map(row => ({
        ...edits[row.personnelId], personnelId: row.personnelId,
        advanceDeduction: row.figures?.advanceDeduction ?? 0, expectedNetPayable: row.figures?.net ?? 0,
      })),
    }),
  };
}

export type PayrollMonthIssue = ReturnType<typeof usePayrollMonthIssue>;
