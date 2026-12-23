import { balanceOf, clearSideOf, dayReader, isOpeningText, namesSideAlone, numberOf, sideOf } from './bankStatementCells';
import type { SkipReason } from './bankStatementRows';
import { AGAINST_WORD, MARGIN, near, readSides, type SideRow, type SidesReading } from './bankStatementSides';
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
    const written = balanceOf(cell('balance'), cell('balanceSide'));
    const amount = Math.abs(deposit || withdrawal || single || 0);
    // «مانده از قبل» with the balance written once more (or only) in the column of an amount is no transaction
    const opening = amount !== 0 && isOpeningText(cell('description')) && (written === undefined || near(Math.abs(written), amount));
    const row = { line, cells, named: null, inColumn: false, balance: opening ? written ?? (withdrawal ? -amount : amount) : written, day: dayOf(cell('date')) };
    const refuse = (refused: SkipReason): StatementEntry => ({ ...row, value: refused === 'no_amount' || refused === 'opening' ? 0 : Number.NaN, refused });
    if (deposit === null || withdrawal === null || (single === null && !deposit && !withdrawal)) return refuse('bad_amount');
    if (deposit !== 0 && withdrawal !== 0) return refuse('both_sides');
    if (opening) return refuse('opening');
    if (deposit !== 0) return { ...row, value: deposit, named: 'receipt', inColumn: true, refused: null };
    if (withdrawal !== 0) return { ...row, value: withdrawal, named: 'payment', inColumn: true, refused: null };
    return single ? { ...row, value: single, named: clearSideOf(sideCell(columns, cells)), refused: null } : refuse('no_amount');
  });
}

/** the sides of the entries; a line with a balance alone («مانده از قبل») is no row, but the row after it is measured from it */
export function entrySides(entries: StatementEntry[], columns: StatementColumns): SidesReading {
  const signed = columns.balanceSide !== undefined || entries.some(e => (e.balance ?? 0) < 0 || sideOf(cellOf(columns, e.cells, 'balance')) !== null);
  const named = entries.filter(e => e.named !== null && !e.inColumn);
  // without a balance to ask, such a word may as well be the side of the account
  const ofRows = columns.balance !== undefined && named.every(e => namesSideAlone(sideCell(columns, e.cells)));
  return readSides(entries, signed, ofRows ? 'sides' : namesFew(entries) ? 'kinds' : 'words');
}

/** a kind column that names a side on fewer than half of its rows holds the names of kinds, some of which happen to be such a word («کارمزد واریز») */
const namesFew = (entries: StatementEntry[]) => {
  const alone = entries.filter(e => !e.refused && !e.inColumn);
  return alone.filter(e => e.named !== null).length * 2 < alone.length;
};

/** «بد» for nearly every balance is an account that owes its bank all along; where only that column would tell the sides, a list of withdrawals is more common, most of all when it does not stand right after the balance */
const [OWED_THROUGHOUT, OWED_BESIDE] = [6, 1.5];
const mostlyOwed = (entries: StatementEntry[]) => {
  const balances = entries.flatMap(e => (e.balance ? [e.balance] : []));
  return balances.filter(b => b < 0).length * 2 > balances.length;
};

/**
 * «بد» or «بس» is the side of the balance in one bank's file and of the row in another's. Unless the header names the
 * balance, the table is read both ways and the way that leaves less unexplained is taken. When neither is clearly better the
 * column stays with the balance, and `other` tells the reader to take only the rows on which both ways agree. `words`: a
 * second column that names sides, beside the one that was taken for the side of the row; the balances may show that it holds
 * the names of kinds («واریز پایا» for money sent).
 */
export function settleSideColumn(
  found: StatementColumns, body: StatementTable['body'], header: { namesBalance: boolean; bareDirection: boolean; words?: number },
): { columns: StatementColumns; other: StatementColumns | null } {
  const { direction, balanceSide, ...rest } = found;
  if (found.balance === undefined || header.namesBalance) return { columns: found, other: null };
  const entries = statementEntries(body, found);
  // «تشخیص» away from the balance, with nothing but «بد» and «بس» in it, may be the side of the balance too
  const mayBeOfBalance = balanceSide === undefined && direction !== undefined && header.bareDirection
    && body.every(r => namesSideAlone(cellOf(found, r.cells, 'direction')));
  if (balanceSide === undefined && !mayBeOfBalance) return { columns: found, other: null };
  const side = balanceSide ?? direction;
  const readingOf = (chosen: StatementColumns) => entrySides(statementEntries(body, chosen), chosen);
  const alone: StatementColumns = mayBeOfBalance ? { ...rest, balanceSide: side } : found;
  const worded: StatementColumns = mayBeOfBalance && header.words !== undefined ? { ...alone, direction: header.words } : alone;
  const aloneReading = readingOf(alone);
  // words that say the same as the column on every row are no names of kinds, unless they all name one side and the balances agree with
  // some of them only, or they name both and the balances follow each other with the column as their own side
  const pairs = statementEntries(body, worded).flatMap((e, i) => (e.refused || e.named === null ? []
    : [{ word: e.named, beside: clearSideOf(cellOf(worded, e.cells, 'balanceSide')), read: aloneReading.sides[i] }]));
  const bothSides = new Set(pairs.map(p => p.word)).size > 1;
  const agree = pairs.length > 0 && pairs.every(p => p.beside === p.word) && (bothSides ? !aloneReading.unbroken : pairs.every(p => p.read !== p.word));
  const ofBalance = agree || readingOf(worded).cost < aloneReading.cost + MARGIN ? worded : alone;
  const inColumns = found.deposit !== undefined || found.withdrawal !== undefined;
  // a file that has its own column for the side of the row keeps it, unless that one names few of them
  const ownDirection = !mayBeOfBalance && direction !== undefined && !namesFew(entries);
  const ofRow: StatementColumns = inColumns || ownDirection ? { ...rest, ...(direction === undefined ? {} : { direction }) } : { ...rest, direction: side };
  const [balanceReading, rowReading] = [readingOf(ofBalance), readingOf(ofRow)];
  const givesSide = ofRow.direction === side;
  // beside a row that already has its side, the column would have to say the same
  const others = statementEntries(body, givesSide ? ofBalance : ofRow);
  const opposed = others.filter(e => {
    const beside = clearSideOf(cellOf(ofBalance, e.cells, 'balanceSide'));
    return e.value > 0 && e.named !== null && beside !== null && beside !== e.named;
  }).length;
  const owed = mostlyOwed(statementEntries(body, ofBalance));
  const afterBalance = side === found.balance + 1;
  // words that agree with the column tell the sides whoever it belongs to; a row whose balance rises by its own amount, with no
  // row hidden beside it, makes a list of withdrawals as doubtful as an account in debt
  const told = !givesSide || (opposed === 0 && !namesFew(others));
  const contradicted = rowReading.unbroken && rowReading.conflicts.some(Boolean);
  const doubt = Math.min(afterBalance ? OWED_BESIDE : OWED_THROUGHOUT, contradicted ? AGAINST_WORD : Infinity);
  const [asBalance, asRow] = [
    balanceReading.cost + (owed && !told ? doubt : 0),
    // «واریز» on every row may be the name of a kind («واریز پایا» for money sent)
    rowReading.cost + (givesSide ? Math.min(MARGIN * opposed, OWED_THROUGHOUT) : MARGIN * opposed),
  ];
  if (asRow + MARGIN <= asBalance) return { columns: ofRow, other: null };
  // away from the balance, one deposit whose balance goes against its «بس» is not enough to take the column for the balance's
  return { columns: ofBalance, other: asBalance + (owed || afterBalance ? MARGIN : AGAINST_WORD) >= asRow ? ofRow : null };
}
