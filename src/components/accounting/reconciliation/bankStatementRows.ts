import { balanceOf, dayReader, digitsOf, isBlank, numberOf, sideOf } from './bankStatementCells';
import { settledSide, witnessesOf, type ClaimedRow } from './bankStatementClaims';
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

const rowText = (cells: unknown[]) => cells.filter(c => !isBlank(c)).map(c => String(c).trim()).join(' · ').slice(0, 160);

/** a filled row in the order of the file */
interface Entry extends ClaimedRow { line: number; cells: unknown[]; refused: SkipReason | null }

/** `others`: the sides another reading of the same table gives; a row they do not share is left aside */
function readBy(table: StatementTable, columns: StatementColumns, others?: Map<number, StatementRow['type']>): StatementReading {
  const skipped: SkippedRow[] = [];
  const cell = (cells: unknown[], kind: StatementColumn): unknown => { const i = columns[kind]; return i === undefined ? '' : cells[i]; };
  const unit = table.inToman ? 10 : 1;
  const dayOf = dayReader(table.body.map(r => cell(r.cells, 'date')));
  const leave = ({ line, cells }: { line: number; cells: unknown[] }, reason: SkipReason) => {
    skipped.push({ line, reason, text: rowText(cells) });
  };

  const entries = table.body.map(({ line, cells }): Entry => {
    const [deposit, withdrawal, single] = [numberOf(cell(cells, 'deposit')), numberOf(cell(cells, 'withdrawal')), numberOf(cell(cells, 'amount'))];
    const row = { line, cells, word: cell(cells, 'direction'), balance: balanceOf(cell(cells, 'balance'), cell(cells, 'balanceSide')), day: dayOf(cell(cells, 'date')) };
    const refuse = (refused: SkipReason): Entry => ({ ...row, value: refused === 'no_amount' ? 0 : Number.NaN, column: null, read: false, refused });
    if (deposit === null || withdrawal === null || (single === null && !deposit && !withdrawal)) return refuse('bad_amount');
    if (deposit !== 0 && withdrawal !== 0) return refuse('both_sides');
    const value = deposit || withdrawal || single || 0;
    if (value === 0) return refuse('no_amount');
    return { ...row, value, column: deposit !== 0 ? 'receipt' : withdrawal !== 0 ? 'payment' : null, read: true, refused: null };
  });

  // a line with a balance alone («مانده از قبل») is no row, but the row after it is measured from it
  const signedBalance = columns.balanceSide !== undefined || entries.some(e => (e.balance ?? 0) < 0 || sideOf(cell(e.cells, 'balance')) !== null);
  const { claims, sides: witnesses, unclear } = witnessesOf(entries, signedBalance);
  const read = entries.filter(e => e.read);
  const sideless = read.length > 0 && columns.direction === undefined && !unclear && witnesses.every(w => w === null) && read.every(e => e.column === null && e.value > 0);
  const rows: StatementRow[] = [];
  const seen = new Map<string, number>();
  entries.forEach((entry, i) => {
    if (entry.refused) { leave(entry, entry.refused); return; }
    if (!entry.day) { leave(entry, 'no_date'); return; }
    const type = sideless ? 'receipt' : settledSide(claims[i], witnesses[i]);
    if (type === 'no_direction' || type === 'side_conflict') { leave(entry, type); return; }
    if (others && others.get(entry.line) !== type) { leave(entry, 'no_direction'); return; }
    const row: StatementRow = {
      rowNo: rows.length + 1, line: entry.line, date: entry.day, amount: Math.abs(entry.value) * unit, type,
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
  return { rows, skipped, sideUnknown: sideless };
}

/** the rows of the table by its columns; where the file supports two readings of its side column, a row is read when both agree */
export function readStatementRows(table: StatementTable, columns: StatementColumns = table.columns): StatementReading {
  const { doubt } = table;
  if (!doubt || columns.direction !== undefined || columns.balanceSide !== doubt.direction) return readBy(table, columns);
  return readBy(table, columns, new Map(readBy(table, doubt).rows.map(r => [r.line ?? 0, r.type])));
}
