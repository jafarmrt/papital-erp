import { balanceOf, dayReader, digitsOf, isBlank, numberOf, sideOf } from './bankStatementCells';
import { statementLineKey } from './bankStatementKey';
import type { StatementRow } from './bankStatementMatcher';
import type { StatementColumn, StatementColumns, StatementTable } from './bankStatementTable';

/**
 * v12 (full review fixes, package 7): the rows of a bank's table by its chosen columns. Every filled row is either read or
 * left aside with its reason; an amount or a side that the file does not say clearly is never guessed.
 */
export type SkipReason = 'no_date' | 'no_amount' | 'bad_amount' | 'both_sides' | 'no_direction' | 'side_conflict';

export const SKIP_REASON_LABELS: Record<SkipReason, string> = {
  no_date: 'تاریخ ندارد یا تاریخش خوانده نشد',
  no_amount: 'مبلغ ندارد',
  bad_amount: 'مبلغش خوانده نشد',
  both_sides: 'هم واریز دارد و هم برداشت',
  no_direction: 'معلوم نیست واریز است یا برداشت',
  side_conflict: 'واریز یا برداشت بودنش با تغییر مانده نمی‌خواند',
};

export interface SkippedRow { line: number; reason: SkipReason; text: string }

export interface StatementReading {
  rows: StatementRow[];
  skipped: SkippedRow[];
  /** a file with one amount column that never says which side a row is on: every row was read as a deposit */
  sideUnknown: boolean;
}

type Side = StatementRow['type'];

/** a row whose amount was read; `sure` is false when only a word or a minus among plus amounts says its side */
interface Entry { line: number; cells: unknown[]; amount: number; side: Side | null; sure: boolean; balance: number | undefined; day: string | null }

/**
 * The side of each row by the change of the balance from the row before it, for the rows whose balance changes by exactly
 * their amount. The rows run from the first to the last or the other way round, which the amounts themselves say.
 */
function sidesByBalance(entries: Entry[]): (Side | null)[] {
  const change = (from: Entry | undefined, to: Entry | undefined) => (from?.balance === undefined || to?.balance === undefined ? null : to.balance - from.balance);
  const sideIf = (delta: number | null, amount: number): Side | null => (delta === null || Math.abs(Math.abs(delta) - amount) > 0.005 ? null : delta > 0 ? 'receipt' : 'payment');
  const downward = entries.map((e, i) => sideIf(change(entries[i - 1], e), e.amount));
  const upward = entries.map((e, i) => sideIf(change(entries[i + 1], e), e.amount));
  const count = (sides: (Side | null)[]) => sides.filter(Boolean).length;
  if (count(downward) !== count(upward)) return count(downward) > count(upward) ? downward : upward;
  const days = entries.map(e => e.day).filter((d): d is string => d !== null);
  if (days.length === 0 || days[0] === days[days.length - 1]) return entries.map(() => null);
  return days[0] < days[days.length - 1] ? downward : upward;
}

/** a column of deposits or withdrawals with nothing but negative amounts writes the minus for its side, not for a return */
function minusIsNotation(table: StatementTable, column: number | undefined): boolean {
  const amounts = column === undefined ? [] : table.body.map(r => numberOf(r.cells[column]) ?? 0).filter(n => n !== 0);
  return amounts.length > 0 && amounts.every(n => n < 0);
}

export function readStatementRows(table: StatementTable, columns: StatementColumns = table.columns): StatementReading {
  const skipped: SkippedRow[] = [];
  const cell = (cells: unknown[], kind: StatementColumn): unknown => { const i = columns[kind]; return i === undefined ? '' : cells[i]; };
  const unit = table.inToman ? 10 : 1;
  const dayOf = dayReader(table.body.map(r => cell(r.cells, 'date')));
  const [depositSign, withdrawalSign] = [columns.deposit, columns.withdrawal].map(c => (minusIsNotation(table, c) ? -1 : 1));
  const bySign = columns.direction === undefined && table.body.some(r => (numberOf(cell(r.cells, 'amount')) ?? 0) < 0);
  const leave = ({ line, cells }: { line: number; cells: unknown[] }, reason: SkipReason) => {
    skipped.push({ line, reason, text: cells.filter(c => !isBlank(c)).map(c => String(c).trim()).join(' · ').slice(0, 160) });
  };

  const entries: Entry[] = [];
  for (const { line, cells } of table.body) {
    const [deposit, withdrawal, single] = [numberOf(cell(cells, 'deposit')), numberOf(cell(cells, 'withdrawal')), numberOf(cell(cells, 'amount'))];
    if (deposit === null || withdrawal === null || (single === null && !deposit && !withdrawal)) { leave({ line, cells }, 'bad_amount'); continue; }
    if (deposit !== 0 && withdrawal !== 0) { leave({ line, cells }, 'both_sides'); continue; }
    const sided = deposit * depositSign - withdrawal * withdrawalSign;
    const amount = sided || single || 0;
    if (amount === 0) { leave({ line, cells }, 'no_amount'); continue; }
    // one amount column: a minus is a withdrawal, a plus is what the row says it is, or a deposit when the file uses the minus
    const singleSide: Side | null = amount < 0 ? 'payment' : sideOf(cell(cells, 'direction')) ?? (bySign ? 'receipt' : null);
    const side: Side | null = sided === 0 ? singleSide : sided > 0 ? 'receipt' : 'payment';
    // a minus among the plus amounts of a side is one that the bank took back; the balance has to agree with it
    const sure = sided !== 0 ? deposit * depositSign > 0 || withdrawal * withdrawalSign > 0 : amount < 0 || bySign;
    const balance = balanceOf(cell(cells, 'balance'), cell(cells, 'balanceSide'));
    entries.push({ line, cells, amount: Math.abs(amount), side, sure, balance, day: dayOf(cell(cells, 'date')) });
  }

  const byBalance = sidesByBalance(entries);
  const sideless = entries.length > 0 && columns.direction === undefined && byBalance.every(s => s === null) && entries.every(e => e.side === null);
  const rows: StatementRow[] = [];
  const seen = new Map<string, number>();
  entries.forEach((entry, i) => {
    const type = sideless ? 'receipt' : entry.side ?? byBalance[i];
    if (!entry.day) { leave(entry, 'no_date'); return; }
    if (!type) { leave(entry, 'no_direction'); return; }
    if (!entry.sure && byBalance[i] !== null && byBalance[i] !== type) { leave(entry, 'side_conflict'); return; }
    const row: StatementRow = {
      rowNo: rows.length + 1, line: entry.line, date: entry.day, amount: entry.amount * unit, type,
      description: String(cell(entry.cells, 'description') ?? '').trim(),
      tracking: digitsOf(cell(entry.cells, 'tracking')),
      chequeNumber: digitsOf(cell(entry.cells, 'cheque')),
      balance: entry.balance === undefined ? undefined : entry.balance * unit,
    };
    // the second of two lines that are alike to the last digit has its own number
    const key = statementLineKey(row);
    const count = (seen.get(key) ?? 0) + 1;
    seen.set(key, count);
    rows.push({ ...row, key: count === 1 ? key : `${key}#${count}` });
  });
  return { rows, skipped: skipped.sort((a, b) => a.line - b.line), sideUnknown: sideless };
}
