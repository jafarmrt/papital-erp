/**
 * v12 (full review fixes, package 7): on which side each row of a bank's file is. No two banks write it alike: a column of
 * deposits and one of withdrawals, a word, a sign or a mix of them; a minus is a withdrawal in one file and a returned
 * amount in the next; the balance stands after or before its row, with or without the side of zero it is on.
 *
 * So the file is read in every way that banks are known to write, and each way has a price for what it leaves unexplained: a
 * word that the balance speaks against, a returned amount, an overdraft that nothing names. A row takes a side only when
 * every way of reading it on the other side is clearly dearer; a row whose two sides cost about the same is left for the user.
 */
export type Side = 'receipt' | 'payment';

export interface SideRow {
  /** the amount with the sign the file wrote; 0 for a line with a balance alone, NaN for an amount not read */
  value: number;
  /** the side its column or its word names clearly */
  named: Side | null;
  /** the name is that of a column of deposits or withdrawals, not of a word beside the amount */
  inColumn: boolean;
  balance: number | undefined;
  day: string | null;
}

export interface SidesReading {
  sides: (Side | null)[];
  /** the rows that the balance and the file's own words or signs put on opposite sides */
  conflicts: boolean[];
  /** the balance changes by the amounts of the rows, whether or not it tells their sides */
  moves: boolean;
  /** the balances are written with their side of zero, and all of them go against the columns or words */
  againstBalance: boolean;
  /** every balance follows from the one beside it, so no row between them is hidden */
  unbroken: boolean;
  /** the price of the cheapest way to read the file; compares two readings of the same table */
  cost: number;
}

/**
 * What the words beside the amounts are. `sides`: «بد» and «بس», which name no kind of transaction. `words`: «واریز» and
 * «برداشت» on most rows, which may still be the name of a kind. `kinds`: names of kinds, a few of which hold such a word.
 */
export type WordKind = 'sides' | 'words' | 'kinds';

/** how much dearer the other side has to be before a row is read */
export const MARGIN = 2;
/** a row on another side than the balance says, than its column says, or than its word, its sign or its being a return says */
export const AGAINST_WORD = 3;
const [AGAINST_BALANCE, AGAINST_COLUMN] = [3.5, 6];
/** a returned amount: one with a minus, one without it where the side usually has it, a side that has only returned ones, and a «بد» or «بس» of which more than a quarter are returned */
const [RETURNED, RETURNED_PLAIN, ONLY_RETURNED, MANY_RETURNED] = [1, 2, 1, 3];
/** deposits written with a minus; withdrawals written so are nothing special */
const MINUS_DEPOSITS = 2;
/** a word that names the kind of a transaction («واریز» for a transfer of any side) and not its side; dearer with each use of it in a file that has words for both sides; a whole column of kinds is as dear only when many of its words agree on one side of zero */
const [IDLE_WORD, IDLE_WORD_EACH, IDLE_KINDS] = [3, 0.5, 1.5];
/** a minus that means nothing beside a named side: dearer with each amount of that side */
const [IDLE_MINUS, IDLE_MINUS_EACH] = [2, 0.5];
/** a column of amounts whose sides are not its signs, dearer with the number and the share of its amounts that have a minus (up to a limit); the reverse where the words show that a minus is a return */
const [IDLE_SIGNS, IDLE_SIGNS_EACH, IDLE_SIGNS_SHARE, IDLE_SIGNS_MOST, SIGNS_AGAINST_WORDS] = [2, 1, 6, 5, 2];
/** an account that goes below zero without a sign, each time it does so from a balance of exactly zero, a step that only such an account explains when it is not one, and a signed balance written the other way round */
const [OVERDRAWN, OVER_ZERO, OVER_ZERO_UNSEEN, REVERSED] = [4, 1, 7, 8];
/** the balance stands before its row; the rows run against their days, dearer with each day (up to a limit, since one row may be entered late); a balance that does not follow from the one beside it */
const [BALANCE_BEFORE, AGAINST_DAY, AGAINST_DAYS_MOST, UNEXPLAINED] = [2, 2, 6, 2];
/** the balances say nothing about the rows */
const NO_BALANCE = 4;

/** what one way of writing says of each row: 1 a deposit, -1 a withdrawal, 0 nothing; and the price of not believing it, 0 for an idle word */
interface Notation { cost: number; says: Int8Array; weight: Float64Array }
/** a notation before the signs of the amounts without a word are read; `idle`: the rows whose word names a kind */
interface Way { notation: Notation; idle: number[]; minusIsPayment: boolean | null }
/** the lines of an unbroken chain of balances, each with the way it moves for an account above zero; one that follows a balance of exactly zero may go on at the other side of it */
interface Run { rows: number[]; moves: number[]; ways: (1 | -1)[]; afterZero: boolean }
interface Balances { cost: number; runs: Run[]; reversed: boolean; broken: number }

const signOf = (side: Side | null) => (side === 'receipt' ? 1 : side === 'payment' ? -1 : 0);
export const near = (a: number, b: number) => Math.abs(a - b) <= 0.005;

/** every way the words, columns and signs of the file may be meant */
function notationsOf(rows: SideRow[], words: WordKind): Notation[] {
  // a line without a date is the total under the table, whose sign shows nothing
  const filled = rows.map((_, i) => i).filter(i => rows[i].value !== 0 && !Number.isNaN(rows[i].value) && rows[i].day !== null);
  const minus = (list: number[]) => list.filter(i => rows[i].value < 0).length;
  const alone = filled.filter(i => !rows[i].inColumn);
  const [unnamed, named] = [alone.filter(i => rows[i].named === null), alone.filter(i => rows[i].named !== null)];
  const bothWords = new Set(named.map(i => rows[i].named)).size > 1;

  const idleWay = ({ notation, idle, minusIsPayment }: Way, group: number[], price: number): Way => {
    const says = notation.says.slice();
    for (const i of group) if (rows[i].value > 0) says[i] = signOf(rows[i].named);
    return { notation: { cost: notation.cost + price, says, weight: notation.weight }, idle: [...idle, ...group], minusIsPayment };
  };
  /** the ways with the amounts of one side read by their column or word */
  const readSide = (ways: Way[], inColumn: boolean, side: number): Way[] => {
    const group = filled.filter(i => rows[i].inColumn === inColumn && signOf(rows[i].named) === side);
    if (group.length === 0) return ways;
    const mixed = minus(group) > 0 && minus(group) < group.length;
    // the usual sign of the side, or 0 where the sign means nothing
    const usualSigns = minus(group) === 0 ? [1] : mixed ? [1, -1, 0] : [1, -1];
    return ways.flatMap(way => {
      const { notation, minusIsPayment } = way;
      const read = usualSigns.map((usual): Way => {
        const returned = usual === 0 ? [] : group.filter(i => Math.sign(rows[i].value) !== usual);
        const cost = notation.cost + (usual === 0 ? IDLE_MINUS + IDLE_MINUS_EACH * group.length : 0) + (usual < 0 && side > 0 ? MINUS_DEPOSITS : 0)
          + returned.length * (usual > 0 ? RETURNED : RETURNED_PLAIN) + (returned.length === group.length ? ONLY_RETURNED : 0)
          + (!inColumn && words === 'sides' && returned.length > 1 && returned.length * 4 > group.length ? MANY_RETURNED : 0);
        const next: Notation = { cost, says: notation.says.slice(), weight: notation.weight.slice() };
        for (const i of group) { next.says[i] = side; next.weight[i] = inColumn ? AGAINST_COLUMN : AGAINST_WORD; }
        for (const i of returned) { next.says[i] = -side; next.weight[i] = AGAINST_WORD; }
        return { ...way, notation: next, minusIsPayment: !inColumn && side < 0 && usual !== 0 ? usual < 0 : minusIsPayment };
      });
      return inColumn || words !== 'words' ? read : [...read, idleWay(way, group, IDLE_WORD + (bothWords ? IDLE_WORD_EACH * group.length : 0))];
    });
  };

  const start: Way = { notation: { cost: 0, says: new Int8Array(rows.length), weight: new Float64Array(rows.length) }, idle: [], minusIsPayment: null };
  const byColumn = readSide(readSide([start], true, 1), true, -1);
  const byWord = readSide(readSide(byColumn, false, 1), false, -1);
  // the balances show whether such words agree with each other, so there it is dearer to believe none of them
  const doubted = rows.some(r => r.balance !== undefined) ? IDLE_WORD_EACH * named.length : 0.5;
  const idleKinds = IDLE_KINDS + (bothWords ? doubted : Math.min(IDLE_KINDS, doubted));
  const ways = words === 'kinds' && named.length > 0 ? [...byWord, ...byColumn.map(way => idleWay(way, named, idleKinds))] : byWord;

  return ways.flatMap(({ notation, idle, minusIsPayment }) => {
    const open = [...unnamed, ...idle];
    const negative = minus(open);
    if (negative === 0) return [notation];
    const signs: Notation = { cost: notation.cost + (minusIsPayment === false ? SIGNS_AGAINST_WORDS : 0), says: notation.says.slice(), weight: notation.weight.slice() };
    for (const i of open) { signs.says[i] = Math.sign(rows[i].value); signs.weight[i] = AGAINST_WORD; }
    const idleSigns = Math.min(IDLE_SIGNS_MOST, Math.max(IDLE_SIGNS_EACH * negative, IDLE_SIGNS_SHARE * negative / open.length));
    return [signs, { ...notation, cost: notation.cost + idleSigns + (minusIsPayment ?? true ? IDLE_SIGNS : 0) }];
  });
}

/** every way the balances may stand beside the rows; the last one hears nothing from them */
function balancesOf(rows: SideRow[], signed: boolean): Balances[] {
  const pairs = rows.slice(1).map((_, i) => i).filter(i => rows[i].balance !== undefined && rows[i + 1].balance !== undefined);
  if (pairs.length === 0) return [{ cost: 0, runs: [], reversed: false, broken: 0 }];
  const days = rows.map(r => r.day).filter((d): d is string => d !== null);
  const later = days.slice(1).reduce((sum, day, i) => sum + Math.sign(day.localeCompare(days[i])), 0);
  const found: Balances[] = [];
  for (const [down, before] of [[true, false], [false, false], [true, true], [false, true]]) {
    // the change between two lines belongs to the lower one or to the upper one of them
    const lower = down !== before;
    for (const overdrawn of [false, true]) {
      let cost = (before ? BALANCE_BEFORE : 0) + Math.min(AGAINST_DAYS_MOST, AGAINST_DAY * Math.max(0, down ? -later : later));
      const runs: Run[] = [];
      let broken = 0;
      let [run, last, below]: [Run | null, number, number] = [null, -2, 1];
      for (const i of pairs) {
        const [at, from, to] = [lower ? i + 1 : i, rows[i].balance ?? 0, rows[i + 1].balance ?? 0];
        const amount = Math.abs(rows[at].value);
        const straight = near(Math.abs(to - from), amount);
        const throughZero = !straight && !signed && from > 0 && to > 0 && near(from + to, amount);
        const crosses = throughZero && overdrawn;
        if (!straight && !crosses) { if (!Number.isNaN(amount)) cost += throughZero ? OVER_ZERO_UNSEEN : UNEXPLAINED; broken++; run = null; continue; }
        const joined: boolean = run !== null && last === i - 1;
        const afterZero: boolean = joined && from === 0 && overdrawn && !signed;
        if (!run || !joined || afterZero) { run = { rows: [], moves: [], ways: !overdrawn ? [1] : signed ? [-1] : [1, -1], afterZero }; runs.push(run); below = 1; }
        last = i;
        const rises = (crosses ? -below : Math.sign(to - from) * below) * (down ? 1 : -1);
        if (crosses) below = -below;
        if (amount > 0) { run.rows.push(at); run.moves.push(rises); }
      }
      if (overdrawn) cost += signed ? REVERSED : OVERDRAWN;
      found.push({ cost, runs, reversed: overdrawn && signed, broken });
    }
  }
  return [...found, { cost: NO_BALANCE + UNEXPLAINED * pairs.length, runs: [], reversed: false, broken: pairs.length }];
}

/** the price of all the runs together for each way of each run, when the account may change its side of zero between two of them */
function chained(runs: Run[], costs: number[][]): number[][] {
  const [ahead, behind] = [costs.map(c => [...c]), costs.map(c => [...c])];
  const join = (sum: number[][], k: number, beside: number, over: number) => runs[k].ways.forEach((way, w) => {
    sum[k][w] += Math.min(...runs[beside].ways.map((other, v) => sum[beside][v] + (other === way ? 0 : over)));
  });
  for (let k = 1; k < runs.length; k++) join(ahead, k, k - 1, runs[k].afterZero ? OVER_ZERO : 0);
  for (let k = runs.length - 2; k >= 0; k--) join(behind, k, k + 1, runs[k + 1].afterZero ? OVER_ZERO : 0);
  return costs.map((c, k) => c.map((cost, w) => ahead[k][w] + behind[k][w] - cost));
}

/** The sides of the rows of a table. `signed`: the file writes on which side of zero each balance is. */
export function readSides(rows: SideRow[], signed: boolean, words: WordKind): SidesReading {
  const balances = balancesOf(rows, signed);
  // the price of the cheapest way in which a row is a withdrawal (0) or a deposit (1)
  const prices = [0, 1].map(() => new Float64Array(rows.length).fill(Infinity));
  let best = { cost: Infinity, conflicts: [] as number[], reversed: false, unbroken: false };

  for (const { cost: written, says, weight } of notationsOf(rows, words)) {
    const price = (i: number, side: number, moved: number) => (says[i] !== 0 && says[i] !== side ? weight[i] : 0) + (moved !== 0 && moved !== side ? AGAINST_BALANCE : 0);
    const least = (i: number, moved: number) => Math.min(price(i, -1, moved), price(i, 1, moved));
    for (const { cost: placed, runs, reversed, broken } of balances) {
      const costs = runs.map(run => run.ways.map(way => run.rows.reduce((sum, i, k) => sum + least(i, run.moves[k] * way), 0)));
      const whole = chained(runs, costs);
      const total = written + placed + (runs.length > 0 ? Math.min(...whole[0]) : 0);
      const inRun = new Uint8Array(rows.length);
      const note = (i: number, moved: number, rest: number) => [-1, 1].forEach((side, k) => { prices[k][i] = Math.min(prices[k][i], rest + price(i, side, moved)); });
      runs.forEach((run, n) => run.ways.forEach((way, w) => {
        run.rows.forEach((i, k) => { inRun[i] = 1; note(i, run.moves[k] * way, written + placed + whole[n][w] - least(i, run.moves[k] * way)); });
      }));
      rows.forEach((_, i) => { if (inRun[i] === 0) note(i, 0, total); });
      if (total >= best.cost) continue;
      const conflicts = runs.flatMap((run, n) => {
        const way = run.ways[whole[n].indexOf(Math.min(...whole[n]))];
        return run.rows.filter((i, k) => says[i] !== 0 && says[i] !== run.moves[k] * way);
      });
      best = { cost: total, conflicts, reversed, unbroken: runs.length > 0 && broken === 0 };
    }
  }
  const against = new Set(best.conflicts);
  const cheaper = (i: number): Side | null => (prices[0][i] + MARGIN <= prices[1][i] ? 'payment' : prices[1][i] + MARGIN <= prices[0][i] ? 'receipt' : null);
  return {
    // a word that the balance speaks against is left to the user, however clear the balance is; only a column stands above it
    sides: rows.map((row, i) => (against.has(i) && !row.inColumn ? null : cheaper(i))),
    conflicts: rows.map((_, i) => against.has(i)),
    moves: balances.some(b => b.runs.some(run => run.rows.length > 0)),
    againstBalance: best.reversed,
    unbroken: best.unbroken,
    cost: best.cost,
  };
}
