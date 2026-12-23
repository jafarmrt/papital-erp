import { balanceOf, clearSideOf, dayReader, isOpeningText, namesSideAlone, numberOf, sideOf } from './bankStatementCells';
import type { SkipReason } from './bankStatementRows';
import { MARGIN, near, readSides, type SideRow, type SidesReading } from './bankStatementSides';
import type { StatementColumn, StatementColumns, StatementTable } from './bankStatementTable';

/** v12 (full review fixes, package 7): the filled rows of a bank's table by its chosen columns, before their sides are known. */
export interface StatementEntry extends SideRow { line: number; cells: unknown[]; refused: SkipReason | null }

export const cellOf = (columns: StatementColumns, cells: unknown[], kind: StatementColumn): unknown => {
  const i = columns[kind];
  return i === undefined ? '' : cells[i];
};

/** the cell that names the side of a row with one amount: its own column, or the amount itself («۵۰۰۰ بد») */
const sideCell = (columns: StatementColumns, cells: unknown[]): unknown => {
  const beside = cellOf(columns, cells, 'direction');
  return clearSideOf(beside) === null && sideOf(cellOf(columns, cells, 'amount')) !== null ? cellOf(columns, cells, 'amount') : beside;
};

export function statementEntries(body: StatementTable['body'], columns: StatementColumns): StatementEntry[] {
  const dayOf = dayReader(body.map(r => cellOf(columns, r.cells, 'date')));
  return body.map(({ line, cells }): StatementEntry => {
    const cell = (kind: StatementColumn) => cellOf(columns, cells, kind);
    const [deposit, withdrawal, single] = [numberOf(cell('deposit')), numberOf(cell('withdrawal')), numberOf(cell('amount'))];
    const row = { line, cells, named: null, inColumn: false, balance: balanceOf(cell('balance'), cell('balanceSide')), day: dayOf(cell('date')) };
    const refuse = (refused: SkipReason): StatementEntry => ({ ...row, value: refused === 'no_amount' || refused === 'opening' ? 0 : Number.NaN, refused });
    if (deposit === null || withdrawal === null || (single === null && !deposit && !withdrawal)) return refuse('bad_amount');
    if (deposit !== 0 && withdrawal !== 0) return refuse('both_sides');
    // «مانده از قبل» with the balance written once more in the column of an amount is no transaction
    if (isOpeningText(cell('description')) && near(Math.abs(row.balance ?? Number.NaN), Math.abs(deposit || withdrawal || (single ?? 0)))) return refuse('opening');
    if (deposit !== 0) return { ...row, value: deposit, named: 'receipt', inColumn: true, refused: null };
    if (withdrawal !== 0) return { ...row, value: withdrawal, named: 'payment', inColumn: true, refused: null };
    return single ? { ...row, value: single, named: clearSideOf(sideCell(columns, cells)), refused: null } : refuse('no_amount');
  });
}

/** the sides of the entries; a line with a balance alone («مانده از قبل») is no row, but the row after it is measured from it */
export function entrySides(entries: StatementEntry[], columns: StatementColumns): SidesReading {
  const signed = columns.balanceSide !== undefined || entries.some(e => (e.balance ?? 0) < 0 || sideOf(cellOf(columns, e.cells, 'balance')) !== null);
  const words = entries.filter(e => e.named !== null && !e.inColumn).map(e => sideCell(columns, e.cells));
  return readSides(entries, signed, words.every(namesSideAlone));
}

/** the same columns with «بد/بس» as the side of the row; a file that has its own column for that keeps it */
export function sideAsDirection({ balanceSide, ...rest }: StatementColumns): StatementColumns {
  const named = rest.direction !== undefined || rest.deposit !== undefined || rest.withdrawal !== undefined;
  return named ? rest : { ...rest, direction: balanceSide };
}

/**
 * «بد» or «بس» beside the balance is the side of the balance in one bank's file and of the row in another's. Unless the header
 * names the balance, the table is read both ways and the way that leaves less unexplained is taken. When neither is clearly
 * better the column stays with the balance and `inDoubt` tells the reader to take only the rows that both ways agree on.
 */
export function settleSideColumn(columns: StatementColumns, body: StatementTable['body'], namesBalance: boolean): { columns: StatementColumns; inDoubt: boolean } {
  if (columns.balanceSide === undefined || columns.balance === undefined || namesBalance) return { columns, inDoubt: false };
  const ofRow = sideAsDirection(columns);
  const priceOf = (chosen: StatementColumns) => entrySides(statementEntries(body, chosen), chosen).cost;
  // beside a row that already has its side, the column would have to say the same
  const opposed = statementEntries(body, ofRow).filter(e => {
    const beside = clearSideOf(cellOf(columns, e.cells, 'balanceSide'));
    return e.value > 0 && e.named !== null && beside !== null && beside !== e.named;
  }).length;
  const [asBalance, asRow] = [priceOf(columns), priceOf(ofRow) + MARGIN * opposed];
  if (asRow + MARGIN <= asBalance) return { columns: ofRow, inDoubt: false };
  return { columns, inDoubt: asBalance + MARGIN >= asRow };
}
