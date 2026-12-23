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
  /** the price of the cheapest way to read the file; compares two readings of the same table */
  cost: number;
}

/** how much dearer the other side has to be before a row is read */
export const MARGIN = 2;
/** a row on another side than the balance says, than its column says, or than its word, its sign or its being a return says */
const [AGAINST_BALANCE, AGAINST_COLUMN, AGAINST_WORD] = [3, 6, 3];
/** a returned amount: one with a minus, one without it where the side usually has it, and a side that has only returned ones */
const [RETURNED, RETURNED_PLAIN, ONLY_RETURNED] = [1, 2, 1];
/** deposits written with a minus; withdrawals written so are nothing special */
const MINUS_DEPOSITS = 2;
/** a word that names the kind of a transaction («واریز» for a transfer of any side) and not its side; dearer with each use of it in a file that has words for both sides */
const [IDLE_WORD, IDLE_WORD_EACH] = [3, 0.5];
/** a minus that means nothing beside a named side: dearer with each amount of that side */
const [IDLE_MINUS, IDLE_MINUS_EACH] = [2, 0.5];
/** a column of amounts whose sides are not its signs, dearer with the number and the share of its amounts that have a minus (up to a limit); the reverse where the words show that a minus is a return */
const [IDLE_SIGNS, IDLE_SIGNS_EACH, IDLE_SIGNS_SHARE, IDLE_SIGNS_MOST, SIGNS_AGAINST_WORDS] = [2, 0.5, 5, 2, 2];
/** an account that goes below zero without a sign, and a signed balance written the other way round */
const [OVERDRAWN, REVERSED] = [2, 6];
/** the balance stands before its row; the rows run against their days, dearer with each day (up to a limit, since one row may be entered late); a balance that does not follow from the one beside it */
const [BALANCE_BEFORE, AGAINST_DAY, AGAINST_DAYS_MOST, UNEXPLAINED] = [2, 2, 6, 2];
/** the balances say nothing about the rows */
const NO_BALANCE = 4;

/** what one way of writing says of each row: 1 a deposit, -1 a withdrawal, 0 nothing; and the price of not believing it, 0 for an idle word */
interface Notation { cost: number; says: Int8Array; weight: Float64Array }
/** the lines of an unbroken chain of balances, each with the way it moves for an account above zero */
interface Run { rows: number[]; moves: number[]; ways: (1 | -1)[] }
interface Balances { cost: number; runs: Run[]; reversed: boolean }

const signOf = (side: Side | null) => (side === 'receipt' ? 1 : side === 'payment' ? -1 : 0);
export const near = (a: number, b: number) => Math.abs(a - b) <= 0.005;

/** every way the words, columns and signs of the file may be meant */
function notationsOf(rows: SideRow[], wordsNameSides: boolean): Notation[] {
  const filled = rows.map((_, i) => i).filter(i => rows[i].value !== 0 && !Number.isNaN(rows[i].value));
  const minus = (list: number[]) => list.filter(i => rows[i].value < 0).length;
  const blank = (): Notation => ({ cost: 0, says: new Int8Array(rows.length), weight: new Float64Array(rows.length) });
  const alone = filled.filter(i => !rows[i].inColumn);
  const unnamed = alone.filter(i => rows[i].named === null);
  const bothWords = new Set(alone.map(i => rows[i].named)).size > (unnamed.length > 0 ? 2 : 1);
  let ways: { notation: Notation; minusIsPayment: boolean | null }[] = [{ notation: blank(), minusIsPayment: null }];

  for (const inColumn of [true, false]) {
    for (const side of [1, -1]) {
      const group = filled.filter(i => rows[i].inColumn === inColumn && signOf(rows[i].named) === side);
      if (group.length === 0) continue;
      const mixed = minus(group) > 0 && minus(group) < group.length;
      // the usual sign of the side, or 0 where the sign means nothing
      const usualSigns = minus(group) === 0 ? [1] : mixed ? [1, -1, 0] : [1, -1];
      const strong = inColumn ? AGAINST_COLUMN : AGAINST_WORD;
      ways = ways.flatMap(({ notation, minusIsPayment }) => {
        const read = usualSigns.map(usual => {
          const returned = usual === 0 ? [] : group.filter(i => Math.sign(rows[i].value) !== usual);
          const cost = notation.cost + (usual === 0 ? IDLE_MINUS + IDLE_MINUS_EACH * group.length : 0) + (usual < 0 && side > 0 ? MINUS_DEPOSITS : 0)
            + returned.length * (usual > 0 ? RETURNED : RETURNED_PLAIN) + (returned.length === group.length ? ONLY_RETURNED : 0);
          const next: Notation = { cost, says: notation.says.slice(), weight: notation.weight.slice() };
          for (const i of group) { next.says[i] = side; next.weight[i] = strong; }
          for (const i of returned) { next.says[i] = -side; next.weight[i] = AGAINST_WORD; }
          return { notation: next, minusIsPayment: !inColumn && side < 0 && usual !== 0 ? usual < 0 : minusIsPayment };
        });
        if (inColumn || wordsNameSides) return read;
        // the rarer sign among its amounts is a returned one here too
        const idle: Notation = {
          cost: notation.cost + IDLE_WORD + (bothWords ? IDLE_WORD_EACH * group.length : 0) + RETURNED * Math.min(minus(group), group.length - minus(group)),
          says: notation.says.slice(), weight: notation.weight,
        };
        for (const i of group) if (rows[i].value > 0) idle.says[i] = side;
        return [...read, { notation: idle, minusIsPayment }];
      });
    }
  }
  if (unnamed.length === 0 || minus(alone) === 0) return ways.map(w => w.notation);
  const returned = minus(unnamed);
  const idleSigns = Math.min(IDLE_SIGNS_MOST, Math.max(IDLE_SIGNS_EACH * returned, IDLE_SIGNS_SHARE * returned / unnamed.length));
  return ways.flatMap(({ notation, minusIsPayment }) => {
    const signs: Notation = { cost: notation.cost + (minusIsPayment === false ? SIGNS_AGAINST_WORDS : 0), says: notation.says.slice(), weight: notation.weight.slice() };
    for (const i of unnamed) { signs.says[i] = Math.sign(rows[i].value); signs.weight[i] = AGAINST_WORD; }
    return [signs, { ...notation, cost: notation.cost + idleSigns + (minusIsPayment ?? returned > 0 ? IDLE_SIGNS : 0) }];
  });
}

/** every way the balances may stand beside the rows; the last one hears nothing from them */
function balancesOf(rows: SideRow[], signed: boolean): Balances[] {
  const pairs = rows.slice(1).map((_, i) => i).filter(i => rows[i].balance !== undefined && rows[i + 1].balance !== undefined);
  if (pairs.length === 0) return [{ cost: 0, runs: [], reversed: false }];
  const days = rows.map(r => r.day).filter((d): d is string => d !== null);
  const later = days.slice(1).reduce((sum, day, i) => sum + Math.sign(day.localeCompare(days[i])), 0);
  const found: Balances[] = [];
  for (const [down, before] of [[true, false], [false, false], [true, true], [false, true]]) {
    // the change between two lines belongs to the lower one or to the upper one of them
    const lower = down !== before;
    for (const overdrawn of [false, true]) {
      let cost = (before ? BALANCE_BEFORE : 0) + Math.min(AGAINST_DAYS_MOST, AGAINST_DAY * Math.max(0, down ? -later : later));
      const runs: Run[] = [];
      let [run, last, below]: [Run | null, number, number] = [null, -2, 1];
      for (const i of pairs) {
        const [at, from, to] = [lower ? i + 1 : i, rows[i].balance ?? 0, rows[i + 1].balance ?? 0];
        const amount = Math.abs(rows[at].value);
        const straight = near(Math.abs(to - from), amount);
        const crosses = !straight && overdrawn && !signed && from > 0 && to > 0 && near(from + to, amount);
        if (!straight && !crosses) { if (!Number.isNaN(amount)) cost += UNEXPLAINED; run = null; continue; }
        // after a balance of exactly zero an account without signs may go on at either side of it
        if (!run || last !== i - 1 || (from === 0 && overdrawn && !signed)) { run = { rows: [], moves: [], ways: !overdrawn ? [1] : signed ? [-1] : [1, -1] }; runs.push(run); below = 1; }
        last = i;
        const rises = (crosses ? -below : Math.sign(to - from) * below) * (down ? 1 : -1);
        if (crosses) below = -below;
        if (amount > 0) { run.rows.push(at); run.moves.push(rises); }
      }
      if (overdrawn) cost += signed ? REVERSED : OVERDRAWN;
      found.push({ cost, runs, reversed: overdrawn && signed });
    }
  }
  return [...found, { cost: NO_BALANCE + UNEXPLAINED * pairs.length, runs: [], reversed: false }];
}

/**
 * The sides of the rows of a table. `signed`: the file writes on which side of zero each balance is. `wordsNameSides`: the
 * words are those of an account's sides («بد», «بس», «+»), which name no kind of transaction, so they are never idle.
 */
export function readSides(rows: SideRow[], signed: boolean, wordsNameSides: boolean): SidesReading {
  const balances = balancesOf(rows, signed);
  // the price of the cheapest way in which a row is a withdrawal (0) or a deposit (1)
  const prices = [0, 1].map(() => new Float64Array(rows.length).fill(Infinity));
  let best = { cost: Infinity, conflicts: [] as number[], reversed: false };

  for (const { cost: written, says, weight } of notationsOf(rows, wordsNameSides)) {
    const price = (i: number, side: number, moved: number) => (says[i] !== 0 && says[i] !== side ? weight[i] : 0) + (moved !== 0 && moved !== side ? AGAINST_BALANCE : 0);
    const least = (i: number, moved: number) => Math.min(price(i, -1, moved), price(i, 1, moved));
    for (const { cost: placed, runs, reversed } of balances) {
      const read = runs.map(run => {
        const ways = run.ways.map(way => ({ way, cost: run.rows.reduce((sum, i, k) => sum + least(i, run.moves[k] * way), 0) }));
        return { run, ways, least: Math.min(...ways.map(w => w.cost)) };
      });
      const total = written + placed + read.reduce((sum, r) => sum + r.least, 0);
      const inRun = new Uint8Array(rows.length);
      const note = (i: number, moved: number, rest: number) => [-1, 1].forEach((side, k) => { prices[k][i] = Math.min(prices[k][i], rest + price(i, side, moved)); });
      for (const { run, ways, least: cheapest } of read) {
        for (const { way, cost } of ways) run.rows.forEach((i, k) => { inRun[i] = 1; note(i, run.moves[k] * way, total - cheapest + cost - least(i, run.moves[k] * way)); });
      }
      rows.forEach((_, i) => { if (inRun[i] === 0) note(i, 0, total); });
      if (total >= best.cost) continue;
      const conflicts = read.flatMap(({ run, ways, least: cheapest }) => {
        const way = ways.find(w => w.cost === cheapest)?.way ?? 1;
        return run.rows.filter((i, k) => says[i] !== 0 && says[i] !== run.moves[k] * way);
      });
      best = { cost: total, conflicts, reversed };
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
    cost: best.cost,
  };
}
