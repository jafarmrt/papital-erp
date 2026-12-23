import { digitsOf, isBlank } from './bankStatementCells';
import { cellOf, entrySides, statementEntries } from './bankStatementEntries';
import { statementLineKey } from './bankStatementKey';
import type { StatementRow } from './bankStatementMatcher';
import type { StatementColumns, StatementTable } from './bankStatementTable';

/**
 * v12 (full review fixes, package 7): the rows of a bank's table by its chosen columns. Every filled row is either read or
 * left aside with its reason; an amount or a side that the file does not say clearly is never guessed.
 */
export type SkipReason = 'no_date' | 'no_amount' | 'opening' | 'bad_amount' | 'both_sides' | 'no_direction' | 'side_conflict';

export const SKIP_REASON_LABELS: Record<SkipReason, string> = {
  no_date: 'تاریخ ندارد یا تاریخش خوانده نشد',
  no_amount: 'مبلغ ندارد',
  opening: 'ماندهٔ از قبل است و تراکنش نیست',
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
  /** the balances of the file go against its columns or words of deposit and withdrawal; the rows are read by those */
  againstBalance: boolean;
  /** a column of «بد» and «بس» that may be the side of the row or of the balance, when rows were left aside for that */
  sideColumn: number | null;
}

const rowText = (cells: unknown[]) => cells.filter(c => !isBlank(c)).map(c => String(c).trim()).join(' · ').slice(0, 160);

/** `others`: the sides another reading of the same table gives; a row they do not share is left aside */
function readBy(table: StatementTable, columns: StatementColumns, others?: Map<number, StatementRow['type']>): StatementReading {
  const skipped: SkippedRow[] = [];
  const unit = table.inToman ? 10 : 1;
  const leave = ({ line, cells }: { line: number; cells: unknown[] }, reason: SkipReason) => {
    skipped.push({ line, reason, text: rowText(cells) });
  };
  const entries = statementEntries(table.body, columns);
  const { sides, conflicts, moves, againstBalance } = entrySides(entries, columns);
  const read = entries.filter(e => !e.refused);
  const sideless = read.length > 0 && !others && columns.direction === undefined && !moves && read.every(e => !e.inColumn && e.named === null && e.value > 0);
  const rows: StatementRow[] = [];
  const seen = new Map<string, number>();
  let disputed = false;
  entries.forEach((entry, i) => {
    if (entry.refused) { leave(entry, entry.refused); return; }
    if (!entry.day) { leave(entry, 'no_date'); return; }
    const type = sideless ? 'receipt' : sides[i];
    if (type === null) { disputed ||= others?.has(entry.line) ?? false; leave(entry, conflicts[i] ? 'side_conflict' : 'no_direction'); return; }
    if (others && others.get(entry.line) !== type) { disputed = true; leave(entry, 'no_direction'); return; }
    const row: StatementRow = {
      rowNo: rows.length + 1, line: entry.line, date: entry.day, amount: Math.abs(entry.value) * unit, type,
      description: String(cellOf(columns, entry.cells, 'description') ?? '').trim(),
      tracking: digitsOf(cellOf(columns, entry.cells, 'tracking')),
      chequeNumber: digitsOf(cellOf(columns, entry.cells, 'cheque')),
      balance: entry.balance === undefined ? undefined : entry.balance * unit,
    };
    // the second of two lines that are alike to the last digit has its own number
    const key = statementLineKey(row);
    const count = (seen.get(key) ?? 0) + 1;
    seen.set(key, count);
    rows.push({ ...row, key: count === 1 ? key : `${key}#${count}` });
  });
  return { rows, skipped, sideUnknown: sideless && rows.length > 0, againstBalance, sideColumn: disputed ? columns.balanceSide ?? null : null };
}

/** the rows of the table by its columns; where the file supports two readings of its side column, a row is read when both agree */
export function readStatementRows(table: StatementTable, columns: StatementColumns = table.columns): StatementReading {
  const { otherColumns: other, columns: own } = table;
  if (!other || columns.balanceSide !== own.balanceSide || columns.direction !== own.direction) return readBy(table, columns);
  const asDirection = readBy(table, { ...columns, direction: other.direction, balanceSide: other.balanceSide });
  return readBy(table, columns, new Map(asDirection.rows.map(r => [r.line ?? 0, r.type])));
}
