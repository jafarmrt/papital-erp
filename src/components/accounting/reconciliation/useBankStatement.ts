import { useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { bankReconcileCandidatesQuery, useBankReconcileChequesQuery } from '../../../hooks/accounting/useTreasuryQueries';
import { isRialCurrency } from '../../../lib/rialDisplay';
import {
  amountTolerance, candidateKey, reconcileStatement, statementCandidateRange,
  type ReconcileMatchedRow, type TreasuryTxCandidate,
} from './bankStatementMatcher';
import { missingInBank } from './bankStatementBalance';
import {
  findStatementTable, firstStatementTable, readStatementFile, statementTableAt, type StatementColumns, type StatementSheet, type StatementTable,
} from './bankStatementTable';
import { readStatementRows, type StatementReading } from './bankStatementRows';

interface LoadedStatement {
  fileName: string;
  sheets: StatementSheet[];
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
        reconciled: t.reconciled, reconciledBatch: t.reconciledBatch, status: t.status, reversalOfId: t.reversalOfId, method: t.method,
      })),
      ...cheques.map((c): TreasuryTxCandidate => ({
        id: c.id, source: 'cheque', transactionNumber: `چک ${c.chequeNumber}`, chequeNumber: c.chequeNumber, date: c.date, type: c.type,
        amount: c.amount, partyName: c.partyName, reconciled: c.reconciled, reconciledBatch: c.reconciledBatch,
      })),
    ];
  };

  const load = async (fileName: string, sheets: StatementSheet[], table: StatementTable, columns: StatementColumns = table.columns): Promise<LoadedStatement> => {
    if (bankAccountId === null) throw new Error('لطفاً ابتدا حساب بانکی مورد نظر را انتخاب کنید.');
    const reading = readStatementRows(table, columns);
    const next = { fileName, sheets, table, columns, reading, candidates: await loadCandidates(bankAccountId, reading) };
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
      const sheets = await readStatementFile(await file.arrayBuffer());
      return load(file.name, sheets, firstStatementTable(sheets));
    },
    /** the user said which column tells what, so a side column that the file leaves open is no longer read both ways */
    changeColumns: async (columns: StatementColumns, sideSettled = false) => {
      if (!loaded) return;
      const settled = sideSettled || columns.direction !== loaded.columns.direction || columns.balanceSide !== loaded.columns.balanceSide;
      await load(loaded.fileName, loaded.sheets, settled ? { ...loaded.table, otherColumns: null } : loaded.table, columns);
    },
    /** another sheet of the file, or another row as the one with the headers */
    changeTable: async (sheet: number, header?: number) => {
      if (loaded) await load(loaded.fileName, loaded.sheets, header === undefined ? findStatementTable(loaded.sheets, sheet) : statementTableAt(loaded.sheets, sheet, header));
    },
    clear: () => { setLoaded(null); setChoices(new Map()); },
    choose: (rowNo: number, picked: TreasuryTxCandidate[]) => setChoices(prev => {
      const keys = new Set(picked.map(candidateKey));
      // a row of the program stands for one line only: picking it here takes it from the line that had it by hand
      const next = new Map([...prev].map(([line, list]): [number, TreasuryTxCandidate[]] => [line, list.filter(t => !keys.has(candidateKey(t)))]));
      return next.set(rowNo, picked);
    }),
    /** what was recorded on the server or taken off there, on the rows of the window: the statement line of each row, or null */
    markReconciled: (lineOf: ReadonlyMap<string, string | null>) => {
      const mark = (t: TreasuryTxCandidate) => {
        const line = lineOf.get(candidateKey(t));
        return line === undefined ? t : { ...t, reconciled: line === null ? 0 : 1, reconciledBatch: line ?? '' };
      };
      setLoaded(prev => prev && { ...prev, candidates: prev.candidates.map(mark) });
      setChoices(prev => new Map([...prev].map(([line, list]): [number, TreasuryTxCandidate[]] => [line, list.map(mark)])));
    },
  };
}

export type BankStatement = ReturnType<typeof useBankStatement>;
