import { balanceOf, dayReader, isVagueSide, numberOf, sideOf } from './bankStatementCells';
import type { StatementColumns, StatementTable } from './bankStatementTable';

/**
 * v12 (full review fixes, package 7): what the balance of a statement says about the side of its rows. A bank's file may
 * name the side in a word, in a sign or not at all; the balance after each row is the one witness that every file shares.
 */
export type Side = 'receipt' | 'payment';

export const otherSide = (side: Side): Side => (side === 'receipt' ? 'payment' : 'receipt');

/** a line in the order of the file: an amount of 0 is a line with a balance alone, NaN is one whose amount was not read */
export interface BalanceStep {
  amount: number;
  balance: number | undefined;
  day: string | null;
  /** the side the file itself names clearly; it tells on which side of zero a balance without its sign stands */
  vote: Side | null;
  /** the vote comes from a column of deposits or withdrawals, not from a word or a sign */
  inColumn?: boolean;
}

/** `torn`: the lines around it name sides that no reading of the balance can bring together */
export type BalanceWitness = Side | 'torn' | null;

export interface BalanceSides {
  sides: BalanceWitness[];
  /** the balance moves by the amounts of the rows, but what it says about their side is not known */
  unclear: boolean;
}

/** a line whose balance came from the line before it in time by exactly its amount, read as an account above zero */
interface Move { at: number; side: Side }
interface Moves { runs: Move[][]; crossed: boolean; proven: Move[] }

const near = (a: number, b: number) => Math.abs(a - b) <= 0.005;

/** the unbroken runs of moves of the lines in one order of time; an unsigned balance may go through zero on its way */
function movesIn(steps: BalanceStep[], order: number[], signed: boolean): Moves {
  const runs: Move[][] = [];
  let [run, below, crossed]: [Move[] | null, boolean, boolean] = [null, false, false];
  order.forEach((at, i) => {
    const [from, to, amount] = [i > 0 ? steps[order[i - 1]].balance : undefined, steps[at].balance, steps[at].amount];
    const straight = from !== undefined && to !== undefined && near(Math.abs(to - from), amount);
    const crosses = !straight && !signed && from !== undefined && to !== undefined && from > 0 && to > 0 && near(from + to, amount);
    if (from === undefined || to === undefined || (!straight && !crosses)) { run = null; below = false; return; }
    if (!run) { run = []; runs.push(run); }
    run.push({ at, side: (crosses ? below : to > from !== below) ? 'receipt' : 'payment' });
    if (crosses) { below = !below; crossed = true; }
  });
  return { runs, crossed, proven: runs.flat().filter(m => steps[m.at].amount > 0) };
}

/** whether the moves run with the days of the file (above zero) or against them (below) */
const steersOf = (steps: BalanceStep[], { proven }: Moves, order: number[]): number => {
  const place = new Map(order.map((at, i) => [at, i]));
  return proven.reduce((sum, { at }) => {
    const [before, day] = [steps[order[(place.get(at) ?? 0) - 1]]?.day, steps[at].day];
    return sum + (!before || !day || before === day ? 0 : day > before ? 1 : -1);
  }, 0);
};

/**
 * The moves in the order the amounts themselves show (the first line first or last), or null when they show none. Moves that
 * run against the days of the file belong to a balance that stands before each row, where a rise reads as a fall.
 */
function movesOf(steps: BalanceStep[], signed: boolean): Moves | null {
  const down = steps.map((_, i) => i);
  const up = [...down].reverse();
  const [first, last] = [movesIn(steps, down, signed), movesIn(steps, up, signed)];
  let downward = first.proven.length > last.proven.length;
  if (first.proven.length === last.proven.length) {
    const days = steps.map(s => s.day).filter((d): d is string => d !== null);
    if (days.length === 0 || days[0] === days[days.length - 1]) return null;
    downward = days[0] < days[days.length - 1];
  }
  const moves = downward ? first : last;
  if (steersOf(steps, moves, downward ? down : up) >= 0) return moves;
  const turn = (m: Move): Move => ({ ...m, side: otherSide(m.side) });
  return { ...moves, runs: moves.runs.map(run => run.map(turn)), proven: moves.proven.map(turn) };
}

const votesOf = (steps: BalanceStep[], run: Move[]) => {
  const voted = run.filter(m => steps[m.at].amount > 0 && steps[m.at].vote !== null);
  return { withIt: voted.filter(m => steps[m.at].vote === m.side), against: voted.filter(m => steps[m.at].vote !== m.side) };
};

/**
 * Whether an unsigned balance of a run stands below zero, so that a rise is a withdrawal. Only the lines whose side is named
 * can tell; an account is above zero until rows of both sides, or a column of its own, say otherwise.
 */
function standsBelow(steps: BalanceStep[], run: Move[], crossed: boolean): boolean | 'torn' | null {
  const { withIt, against } = votesOf(steps, run);
  if (withIt.length + against.length === 0) return crossed ? null : false;
  if (withIt.length >= 3 * against.length || (!crossed && withIt.length >= against.length)) return false;
  const bothSides = new Set(against.map(m => m.side)).size === 2;
  return against.length >= (crossed ? 3 : 10) * withIt.length && (crossed || bothSides || against.some(m => steps[m.at].inColumn)) ? true : 'torn';
}

/** The side of each line whose balance changes by exactly its amount. `signed`: the file writes which side of zero a balance is on. */
export function sidesByBalance(steps: BalanceStep[], signed: boolean): BalanceSides {
  const sides: BalanceWitness[] = steps.map(() => null);
  const moves = movesOf(steps, signed);
  if (!moves) return { sides, unclear: movesIn(steps, steps.map((_, i) => i), signed).proven.length > 0 };
  for (const run of moves.runs) {
    const below = signed ? false : standsBelow(steps, run, moves.crossed);
    if (below === null) continue;
    for (const { at, side } of run) if (steps[at].amount > 0) sides[at] = below === 'torn' ? 'torn' : below ? otherSide(side) : side;
  }
  return { sides, unclear: moves.proven.length > 0 && sides.every(s => s === null) };
}

/** the signs of a column of amounts are its sides, not returns among amounts without a sign: too many of them have a minus */
export const signsAreSides = (minus: number, all: number) => minus * 3 >= all || (minus > 2 && minus * 10 >= all);

/**
 * «بد» or «بس» beside the balance is the side of the balance in one bank's file and of the row in another's. Unless the header
 * names the balance, the balances tell: the reading that explains more of their moves is taken, against what the file says
 * elsewhere about the side of its rows. When nothing else says it and both explain as many, `doubt` holds the other reading,
 * and a row they do not agree on is not read.
 */
export function settleSideColumn(columns: StatementColumns, body: StatementTable['body'], namesBalance: boolean): { columns: StatementColumns; doubt?: StatementColumns } {
  const { amount, balance, balanceSide, direction, deposit, withdrawal, date } = columns;
  if (balanceSide === undefined || balance === undefined || namesBalance) return { columns };
  const at = (cells: unknown[], column: number | undefined) => (column === undefined ? 0 : numberOf(cells[column]) ?? Number.NaN);
  const dayOf = dayReader(date === undefined ? [] : body.map(r => r.cells[date]));
  const single = body.map(({ cells }) => at(cells, amount)).filter(n => n !== 0 && !Number.isNaN(n));
  const minus = single.filter(n => n < 0).length;
  const lines = body.map(({ cells }) => {
    const [inDeposit, inWithdrawal, alone] = [at(cells, deposit), at(cells, withdrawal), at(cells, amount)];
    const word = direction === undefined || alone < 0 || isVagueSide(cells[direction]) ? null : sideOf(cells[direction]);
    const bySign = direction === undefined && minus > 0 && signsAreSides(minus, single.length) ? (alone < 0 ? 'payment' : 'receipt') : null;
    const told: Side | null = inDeposit > 0 ? 'receipt' : inWithdrawal > 0 ? 'payment' : inDeposit || inWithdrawal ? null : word ?? bySign;
    return { cells, amount: Math.abs(inDeposit || inWithdrawal || alone), told, beside: sideOf(cells[balanceSide]), day: date === undefined ? null : dayOf(cells[date]) };
  });
  const asBalance = lines.map((l): BalanceStep => ({ amount: l.amount, balance: balanceOf(l.cells[balance], l.cells[balanceSide]), day: l.day, vote: null }));
  const asRow = lines.map((l): BalanceStep => ({ amount: l.amount, balance: balanceOf(l.cells[balance]), day: l.day, vote: l.told === null || l.told === l.beside ? l.beside : null }));
  const ofTheBalance = (movesOf(asBalance, true)?.proven ?? []).filter(m => (lines[m.at].told ?? m.side) === m.side).length;
  const ofTheRow = (movesOf(asRow, false)?.runs ?? []).reduce((sum, run) => {
    const { withIt, against } = votesOf(asRow, run);
    return sum + Math.max(withIt.length, against.length);
  }, 0);
  const { balanceSide: side, ...rest } = columns;
  const read = deposit === undefined && withdrawal === undefined ? { ...rest, direction: side } : rest;
  if (ofTheRow > ofTheBalance) return { columns: read };
  return ofTheRow === ofTheBalance && direction === undefined && read.direction === side && minus === 0 ? { columns, doubt: read } : { columns };
}
