import { fin, type FinancialDecimal } from '../../../lib/financialDecimal';
import { normalizeDateToIso } from './bankStatementDays';
import { recordedLine } from './bankStatementKey';
import { candidateKey, isWholeMatch, standsForMoney, type ReconcileMatchedRow, type StatementRow, type TreasuryTxCandidate } from './bankStatementMatcher';

/**
 * v12 (full review fixes, package 7): the other half of a reconciliation. The rows of the program that the bank does not
 * show, and why the closing balance of the statement and the balance of the program are not the same.
 */

const signed = (row: { type: 'receipt' | 'payment'; amount: number | string }): FinancialDecimal => (row.type === 'receipt' ? fin(row.amount) : fin(row.amount).negate());
const sumOf = (rows: { type: 'receipt' | 'payment'; amount: number | string }[]): FinancialDecimal => rows.reduce((sum, r) => sum.add(signed(r)), fin(0));

export interface StatementPeriod { first: string; last: string }

/** the first and the last day of the statement's rows */
export function statementPeriod(rows: Pick<StatementRow, 'date'>[]): StatementPeriod | null {
  const days = rows.map(r => normalizeDateToIso(r.date)).filter((d): d is string => d !== null).sort();
  return days.length === 0 ? null : { first: days[0], last: days[days.length - 1] };
}

/**
 * The rows of the program on the statement's days that no line stands for. A row recorded with a line of another statement is
 * not one of them; one recorded with a line of these very days that the file does not hold is, and its `reconciled` says so.
 */
export function missingInBank(rows: ReconcileMatchedRow[], candidates: TreasuryTxCandidate[]): TreasuryTxCandidate[] {
  const period = statementPeriod(rows);
  if (!period) return [];
  const used = new Set(rows.flatMap(r => r.matched).map(candidateKey));
  const inside = (day: string | null) => day !== null && day >= period.first && day <= period.last;
  return candidates.filter(t => standsForMoney(t) && !used.has(candidateKey(t)) && inside(normalizeDateToIso(t.date))
    && (!t.reconciled || inside(recordedLine(t)?.day ?? null)))
    .sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id);
}

export interface StatementClosing {
  /** the balance after the last row, and before the first one */
  closing: string;
  opening: string;
  /** false: the rows do not add up to the change of the balance, so a row is missing or was not read */
  addsUp: boolean;
}

/**
 * The closing balance of a statement. A bank writes its rows from the first to the last or the other way round, which the
 * balances themselves say: the balance after a row is the one before it and the row's amount.
 */
export function statementClosing(rows: StatementRow[]): StatementClosing | null {
  const known = rows.filter((r): r is StatementRow & { balance: number } => r.balance !== undefined);
  if (known.length === 0) return null;
  let forward = 0;
  let backward = 0;
  known.slice(1).forEach((row, i) => {
    const before = known[i];
    if (fin(before.balance).add(signed(row)).equals(fin(row.balance))) forward += 1;
    if (fin(row.balance).add(signed(before)).equals(fin(before.balance))) backward += 1;
  });
  const lastFirst = backward !== forward ? backward > forward : known[0].date > known[known.length - 1].date;
  const ordered = lastFirst ? [...rows].reverse() : rows;
  // the first or the last line without a balance of its own: the edges are worked out from the nearest one
  const firstKnown = ordered.findIndex(r => r.balance !== undefined);
  const lastKnown = ordered.length - 1 - [...ordered].reverse().findIndex(r => r.balance !== undefined);
  const opening = fin(ordered[firstKnown].balance ?? 0).subtract(sumOf(ordered.slice(0, firstKnown + 1)));
  const closing = fin(ordered[lastKnown].balance ?? 0).add(sumOf(ordered.slice(lastKnown + 1)));
  return { opening: opening.toString(), closing: closing.toString(), addsUp: opening.add(sumOf(ordered)).equals(closing) };
}

export interface BalanceComparison {
  /** the bank's closing balance less the program's */
  difference: string;
  /** what the rows that only the bank has add to it, and what the rows that only the program has take from it */
  onlyBank: string;
  onlyProgram: string;
  /** the part from before the statement, or from a void that was recorded on another day */
  rest: string;
}

export function compareBalances(bankClosing: string, programBalance: string, rows: ReconcileMatchedRow[], missing: TreasuryTxCandidate[]): BalanceComparison {
  const difference = fin(bankClosing).subtract(fin(programBalance));
  const onlyBank = sumOf(rows.filter(r => !isWholeMatch(r)).map(r => ({ type: r.type, amount: r.rest || r.amount })));
  const onlyProgram = sumOf(missing);
  return {
    difference: difference.toString(), onlyBank: onlyBank.toString(), onlyProgram: onlyProgram.toString(),
    rest: difference.subtract(onlyBank).add(onlyProgram).toString(),
  };
}

/** the sum of the rows a user picks for one line, on the line's side */
export const pickedSum = (picked: TreasuryTxCandidate[]): FinancialDecimal => picked.reduce((sum, t) => sum.add(fin(t.amount)), fin(0));
