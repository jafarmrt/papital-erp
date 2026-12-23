import { balanceOf, dayReader, numberOf, sideOf } from './bankStatementCells';
import type { StatementColumns, StatementTable } from './bankStatementTable';

/**
 * v12 (full review fixes, package 7): what the balance of a statement says about the side of its rows. A bank's file may
 * name the side in a word, in a sign or not at all; the balance after each row is the one witness that every file shares.
 */
export type Side = 'receipt' | 'payment';

/** a line in the order of the file: an amount of 0 is a line with a balance alone, NaN is one whose amount was not read */
export interface BalanceStep { amount: number; balance: number | undefined; day: string | null; said: Side | null }

const near = (a: number, b: number) => Math.abs(a - b) <= 0.005;
const other = (side: Side): Side => (side === 'receipt' ? 'payment' : 'receipt');

/** `crosses`: the balance is written without its sign and went from one side of zero to the other */
interface Move { rise: boolean; crosses: boolean }

/** how the balance came to each line from the line before it in time, or null when it did not change by exactly its amount */
const movesOf = (steps: BalanceStep[], signed: boolean): (Move | null)[] => steps.map((step, i) => {
  const [from, to] = [steps[i - 1]?.balance, step.balance];
  if (from === undefined || to === undefined) return null;
  if (near(Math.abs(to - from), step.amount)) return { rise: to > from, crosses: false };
  return !signed && from > 0 && to > 0 && near(from + to, step.amount) ? { rise: false, crosses: true } : null;
});

/**
 * The sides of lines in the order of time, one unbroken run of moves after the other. A balance without its sign that
 * crossed zero stands above or below it, which only the lines whose side is said can tell: a run without one is not read.
 */
function sidesInTime(steps: BalanceStep[], moves: (Move | null)[], crossed: boolean): (Side | null)[] {
  const sides: (Side | null)[] = steps.map(() => null);
  let at = 0;
  while (at < moves.length) {
    const run: Side[] = [];
    let below = false;
    for (let move = moves[at]; move; move = moves[at + run.length]) {
      run.push((move.crosses ? below : move.rise !== below) ? 'receipt' : 'payment');
      if (move.crosses) below = !below;
    }
    const said = run.map((side, i) => { const word = steps[at + i].said; return word === null ? 0 : word === side ? 1 : -1; });
    const turned = crossed && said.reduce<number>((sum, n) => sum + n, 0) < 0;
    const known = !crossed || said.some(n => n !== 0);
    run.forEach((side, i) => { if (known && steps[at + i].amount > 0) sides[at + i] = turned ? other(side) : side; });
    at += run.length || 1;
  }
  return sides;
}

export interface BalanceSides {
  sides: (Side | null)[];
  /** the balance is written without its sign and went through zero, so by itself it says nothing about a side */
  crossed: boolean;
}

/**
 * The side of each line whose balance changes by exactly its amount. The lines run from the first to the last or the other
 * way round, which the amounts themselves say. `signed`: the file writes which side of zero a balance is on.
 */
export function sidesByBalance(steps: BalanceStep[], signed: boolean): BalanceSides {
  const backward = [...steps].reverse();
  const [down, up] = [movesOf(steps, signed), movesOf(backward, signed)];
  const [downCount, upCount] = [steps.filter((s, i) => down[i] && s.amount > 0).length, backward.filter((s, i) => up[i] && s.amount > 0).length];
  let firstToLast = downCount > upCount;
  if (downCount === upCount) {
    const days = steps.map(s => s.day).filter((d): d is string => d !== null);
    if (days.length === 0 || days[0] === days[days.length - 1]) return { sides: steps.map(() => null), crossed: false };
    firstToLast = days[0] < days[days.length - 1];
  }
  const crossed = (firstToLast ? down : up).some(m => m?.crosses);
  return { sides: firstToLast ? sidesInTime(steps, down, crossed) : sidesInTime(backward, up, crossed).reverse(), crossed };
}

/**
 * «بد» or «بس» beside the balance is the side of the balance in one bank's file and of the row in another's. With one amount
 * column and no other word for the side, the balances themselves tell: the reading that more of them agree with is taken.
 */
export function settleSideColumn(columns: StatementColumns, body: StatementTable['body']): StatementColumns {
  const { amount, balance, balanceSide, direction, deposit, withdrawal, date } = columns;
  if (balanceSide === undefined || balance === undefined || amount === undefined || direction !== undefined || deposit !== undefined || withdrawal !== undefined) return columns;
  const dayOf = dayReader(date === undefined ? [] : body.map(r => r.cells[date]));
  const agreeing = (ofTheRow: boolean): number => {
    const steps = body.map(({ cells }): BalanceStep => ({
      amount: Math.abs(numberOf(cells[amount]) ?? Number.NaN), balance: balanceOf(cells[balance], ofTheRow ? '' : cells[balanceSide]),
      day: date === undefined ? null : dayOf(cells[date]), said: ofTheRow ? sideOf(cells[balanceSide]) : null,
    }));
    return sidesByBalance(steps, !ofTheRow).sides.filter((side, i) => side !== null && (!ofTheRow || side === steps[i].said)).length;
  };
  if (agreeing(false) > agreeing(true)) return columns;
  const { balanceSide: ofTheRow, ...rest } = columns;
  return { ...rest, direction: ofTheRow };
}
