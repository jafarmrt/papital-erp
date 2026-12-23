import { balanceOf, dayReader, digitsOf, isBlank, numberOf, sideOf } from './bankStatementCells';
import { statementLineKey } from './bankStatementKey';
import type { StatementRow } from './bankStatementMatcher';
import { sidesByBalance, type Side } from './bankStatementSides';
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

/** a filled row in the order of the file; `value` is its amount with the sign the file wrote, 0 for none and NaN for one not read */
interface Entry {
  line: number;
  cells: unknown[];
  value: number;
  /** the side its column or its own word names */
  named: Side | null;
  inColumn: boolean;
  balance: number | undefined;
  day: string | null;
  refused: SkipReason | null;
}

/** a side read from the file, and whether the balance is still asked about it */
interface ReadSide { side: Side | null; sure: boolean }

const opposite = (side: Side): Side => (side === 'receipt' ? 'payment' : 'receipt');

/**
 * What the file says about the side of its rows. A row stands in a column of deposits or withdrawals or has a word for its
 * side; among the amounts of one side the rarer sign is a return (most banks write every withdrawal with a minus, or none).
 * One amount column without such a word is read by its signs, unless the balance goes against them more often than not.
 * Only a side without any minus is sure; everything else is compared with the balance.
 */
function readSides(entries: Entry[], byBalance: (Side | null)[], hasWords: boolean): ReadSide[] {
  const dated = entries.filter(e => e.day !== null && e.refused === null);
  const signsOf = (side: Side) => {
    const own = dated.filter(e => e.named === side);
    const minus = own.filter(e => e.value < 0).length;
    return { minus, minusIsSide: minus * 2 > own.length };
  };
  const signs = { receipt: signsOf('receipt'), payment: signsOf('payment') };
  const bySign = (e: Entry): Side => (e.value < 0 ? 'payment' : 'receipt');
  const agreement = entries.reduce((sum, e, i) => sum + (e.named !== null || byBalance[i] === null ? 0 : byBalance[i] === bySign(e) ? 1 : -1), 0);
  const signsSay = !hasWords && dated.some(e => e.named === null && e.value < 0) && agreement >= 0;
  return entries.map(e => {
    if (e.named !== null) {
      const { minus, minusIsSide } = signs[e.named];
      return { side: (e.value < 0) === minusIsSide ? e.named : opposite(e.named), sure: e.inColumn && minus === 0 };
    }
    return { side: signsSay || (hasWords && e.value < 0) ? bySign(e) : null, sure: false };
  });
}

export function readStatementRows(table: StatementTable, columns: StatementColumns = table.columns): StatementReading {
  const skipped: SkippedRow[] = [];
  const cell = (cells: unknown[], kind: StatementColumn): unknown => { const i = columns[kind]; return i === undefined ? '' : cells[i]; };
  const unit = table.inToman ? 10 : 1;
  const dayOf = dayReader(table.body.map(r => cell(r.cells, 'date')));
  const leave = ({ line, cells }: { line: number; cells: unknown[] }, reason: SkipReason) => {
    skipped.push({ line, reason, text: cells.filter(c => !isBlank(c)).map(c => String(c).trim()).join(' · ').slice(0, 160) });
  };

  const entries = table.body.map(({ line, cells }): Entry => {
    const [deposit, withdrawal, single] = [numberOf(cell(cells, 'deposit')), numberOf(cell(cells, 'withdrawal')), numberOf(cell(cells, 'amount'))];
    const row = { line, cells, balance: balanceOf(cell(cells, 'balance'), cell(cells, 'balanceSide')), day: dayOf(cell(cells, 'date')) };
    const refuse = (refused: SkipReason): Entry => ({ ...row, value: refused === 'no_amount' ? 0 : Number.NaN, named: null, inColumn: false, refused });
    if (deposit === null || withdrawal === null || (single === null && !deposit && !withdrawal)) return refuse('bad_amount');
    if (deposit !== 0 && withdrawal !== 0) return refuse('both_sides');
    const value = deposit || withdrawal || single || 0;
    if (value === 0) return refuse('no_amount');
    const inColumn = deposit !== 0 || withdrawal !== 0;
    return { ...row, value, inColumn, named: deposit !== 0 ? 'receipt' : withdrawal !== 0 ? 'payment' : sideOf(cell(cells, 'direction')), refused: null };
  });

  // a line with a balance alone («مانده از قبل») is no row, but the row after it is measured from it
  const signedBalance = columns.balanceSide !== undefined || entries.some(e => (e.balance ?? 0) < 0 || sideOf(cell(e.cells, 'balance')) !== null);
  const { sides: byBalance, crossed } = sidesByBalance(entries.map(e => ({ amount: Math.abs(e.value), balance: e.balance, day: e.day, said: e.value > 0 ? e.named : null })), signedBalance);
  const sides = readSides(entries, byBalance, columns.direction !== undefined);
  const read = entries.map((e, i) => ({ e, i })).filter(({ e }) => e.refused === null);
  const sideless = read.length > 0 && !crossed && columns.direction === undefined && read.every(({ i }) => byBalance[i] === null && sides[i].side === null);
  const rows: StatementRow[] = [];
  const seen = new Map<string, number>();
  entries.forEach((entry, i) => {
    if (entry.refused) { leave(entry, entry.refused); return; }
    const { side, sure } = sides[i];
    const type = sideless ? 'receipt' : side ?? byBalance[i];
    if (!entry.day) { leave(entry, 'no_date'); return; }
    if (!type) { leave(entry, 'no_direction'); return; }
    if (!sure && byBalance[i] !== null && byBalance[i] !== type) { leave(entry, 'side_conflict'); return; }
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
