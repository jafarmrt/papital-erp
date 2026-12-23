import { useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { bankReconcileCandidatesQuery, useBankReconcileChequesQuery } from '../../../hooks/accounting/useTreasuryQueries';
import { isRialCurrency } from '../../../lib/rialDisplay';
import {
  amountTolerance, candidateKey, reconcileStatement, statementCandidateRange,
  type ReconcileMatchedRow, type TreasuryTxCandidate,
} from './bankStatementMatcher';
import { missingInBank } from './bankStatementBalance';
import { readStatementRows, readStatementTable, type StatementColumns, type StatementReading, type StatementTable } from './bankStatementTable';

interface LoadedStatement {
  fileName: string;
  table: StatementTable;
  columns: StatementColumns;
  reading: StatementReading;
  candidates: TreasuryTxCandidate[];
}

const NO_ROWS: ReconcileMatchedRow[] = [];
const NO_CANDIDATES: TreasuryTxCandidate[] = [];

/**
 * v12 (full review fixes, package 7): the state of the reconciliation window. A read file with its chosen columns, the rows
 * of the program on its days, and what the user matched or took off by hand (`choices`, by the line's number).
 */
export function useBankStatement(bankAccountId: number | null, currency: string | null | undefined) {
  const queryClient = useQueryClient();
  // v10.0.254 (TD-971): چک وصول‌شده در مانده خزانه حساب است، پس نامزد تطبیق هم هست
  const chequesQuery = useBankReconcileChequesQuery(bankAccountId);
  const [loaded, setLoaded] = useState<LoadedStatement | null>(null);
  const [choices, setChoices] = useState<ReadonlyMap<number, TreasuryTxCandidate[]>>(new Map());

  // v11 phase 6.1ch (M13): only the account's rows within the statement's days are read (`statementCandidateRange`)
  const loadCandidates = async (accountId: number, reading: StatementReading): Promise<TreasuryTxCandidate[]> => {
    if (reading.rows.length === 0) return [];
    const rows = await queryClient.fetchQuery({ ...bankReconcileCandidatesQuery(accountId, statementCandidateRange(reading.rows)), staleTime: 0 });
    const cheques = (await chequesQuery.refetch({ throwOnError: true })).data ?? [];
    return [
      ...rows.filter(t => t.bankAccountId === accountId).map((t): TreasuryTxCandidate => ({
        id: t.id, transactionNumber: t.transactionNumber, date: t.date, type: t.type, amount: t.amount, partyName: t.partyName, trackingNumber: t.trackingNumber,
        reconciled: t.reconciled, status: t.status, reversalOfId: t.reversalOfId, method: t.method,
      })),
      ...cheques.map((c): TreasuryTxCandidate => ({
        id: c.id, source: 'cheque', transactionNumber: `چک ${c.chequeNumber}`, chequeNumber: c.chequeNumber, date: c.date, type: c.type,
        amount: c.amount, partyName: c.partyName, reconciled: c.reconciled,
      })),
    ];
  };

  const load = async (fileName: string, table: StatementTable, columns: StatementColumns): Promise<LoadedStatement> => {
    if (bankAccountId === null) throw new Error('لطفاً ابتدا حساب بانکی مورد نظر را انتخاب کنید.');
    const reading = readStatementRows(table, columns);
    const next = { fileName, table, columns, reading, candidates: await loadCandidates(bankAccountId, reading) };
    setLoaded(next);
    setChoices(new Map());
    return next;
  };

  const matching = useMemo(() => {
    if (!loaded) return { rows: NO_ROWS, missing: NO_CANDIDATES };
    const rows = reconcileStatement(loaded.reading.rows, loaded.candidates, choices, amountTolerance(isRialCurrency(currency)));
    return { rows, missing: missingInBank(rows, loaded.candidates) };
  }, [loaded, choices, currency]);

  return {
    loaded,
    rows: matching.rows,
    missing: matching.missing,
    readFile: async (file: File) => {
      const table = await readStatementTable(await file.arrayBuffer());
      return load(file.name, table, table.columns);
    },
    changeColumns: (columns: StatementColumns) => (loaded ? load(loaded.fileName, loaded.table, columns) : Promise.resolve(null)),
    clear: () => { setLoaded(null); setChoices(new Map()); },
    choose: (rowNo: number, picked: TreasuryTxCandidate[]) => setChoices(prev => {
      const keys = new Set(picked.map(candidateKey));
      // a row of the program stands for one line only: picking it here takes it from the line that had it by hand
      const next = new Map([...prev].map(([line, list]): [number, TreasuryTxCandidate[]] => [line, list.filter(t => !keys.has(candidateKey(t)))]));
      return next.set(rowNo, picked);
    }),
    /** what was recorded on the server, on the rows of the window */
    markReconciled: (changed: TreasuryTxCandidate[], reconciled: boolean) => {
      const keys = new Set(changed.map(candidateKey));
      const mark = (t: TreasuryTxCandidate) => (keys.has(candidateKey(t)) ? { ...t, reconciled: reconciled ? 1 : 0 } : t);
      setLoaded(prev => prev && { ...prev, candidates: prev.candidates.map(mark) });
      setChoices(prev => new Map([...prev].map(([line, list]): [number, TreasuryTxCandidate[]] => [line, list.map(mark)])));
    },
  };
}

export type BankStatement = ReturnType<typeof useBankStatement>;
