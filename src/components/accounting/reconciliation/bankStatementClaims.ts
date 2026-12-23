import { isVagueSide, sideOf } from './bankStatementCells';
import { otherSide, sidesByBalance, signsAreSides, type BalanceSides, type BalanceStep, type BalanceWitness, type Side } from './bankStatementSides';

/**
 * v12 (full review fixes, package 7): what a bank's file itself says about the side of its rows, before and after its
 * balances are asked. Banks write a side as a column of its own, a word, a sign or a mix of them, so the whole file shows
 * first which of these it uses; a row whose side stays open is left for the user, never guessed.
 */
export interface ClaimedRow {
  /** the amount with the sign the file wrote, 0 for none and NaN for one not read */
  value: number;
  /** the text of the column that names the side, for a row that stands in no column of deposits or withdrawals */
  word: unknown;
  /** the column of deposits or withdrawals the amount stands in */
  column: Side | null;
  balance: number | undefined;
  day: string | null;
  read: boolean;
}

export interface Claim {
  side: Side | null;
  /** no balance is asked about it */
  sure: boolean;
  /** clear enough to say on which side of zero an unsigned balance stands */
  votes: boolean;
  /** a word that needs the balance beside it (`isVagueSide`) */
  vague: boolean;
  /** a side the file does not name may come from the balance */
  open: boolean;
}

const bySign = (row: ClaimedRow): Side => (row.value < 0 ? 'payment' : 'receipt');
const OPEN: Claim = { side: null, sure: false, votes: false, vague: false, open: true };

/**
 * The rows of one column of deposits or withdrawals. Among its amounts the rarer sign is a return: most banks write every
 * withdrawal with a minus, or none. Only a lone minus is asked about, since it may be either.
 */
function claimsOfColumn(rows: ClaimedRow[], column: Side): (row: ClaimedRow) => Claim {
  const own = rows.filter(r => r.column === column && r.day !== null);
  const minus = own.filter(r => r.value < 0).length;
  const [plus, minusIsSide] = [own.length - minus, minus * 2 > own.length];
  const sure = minus === 0 || (plus === 0 && minus > 1);
  return row => {
    const usual = (row.value < 0) === minusIsSide;
    return { ...OPEN, side: usual ? column : otherSide(column), sure, votes: sure || (usual && Math.max(plus, minus) >= 3 * Math.min(plus, minus) && own.length > 3) };
  };
}

/** how a single amount column writes its sides: by its signs (`backed`: words say the same), by words alone, or not clearly */
interface SingleStyle { kind: 'signs' | 'words' | 'mixed'; backed: boolean; often: boolean }

function styleOf(rows: ClaimedRow[]): SingleStyle {
  const own = rows.filter(r => r.column === null && r.day !== null);
  const minus = own.filter(r => r.value < 0);
  if (minus.length === 0) return { kind: 'words', backed: false, often: false };
  // a withdrawal by its word shows whether this bank writes withdrawals with a minus or keeps the minus for returns
  const withdrawals = own.filter(r => sideOf(r.word) === 'payment' && !isVagueSide(r.word));
  const signed = withdrawals.filter(r => r.value < 0).length;
  const plain = withdrawals.length - signed;
  return { kind: plain === 0 || signed > plain ? 'signs' : plain > signed ? 'words' : 'mixed', backed: signed > 0, often: signsAreSides(minus.length, own.length) };
}

function claimOfSingle(row: ClaimedRow, { kind, backed, often }: SingleStyle): Claim {
  if (kind === 'signs') return { ...OPEN, side: bySign(row), votes: backed || often };
  const word = sideOf(row.word);
  if (word === null || (kind === 'mixed' && word === 'payment')) return OPEN;
  const vague = isVagueSide(row.word);
  return { ...OPEN, side: row.value < 0 ? otherSide(word) : word, vague, votes: !vague && row.value > 0 };
}

/** what the file says of each of its rows, before its balances are asked */
function claimsOf(rows: ClaimedRow[]): { claims: Claim[]; style: SingleStyle } {
  const read = rows.filter(r => r.read);
  const inColumn = { receipt: claimsOfColumn(read, 'receipt'), payment: claimsOfColumn(read, 'payment') };
  const style = styleOf(read);
  return { claims: rows.map(row => (!row.read ? OPEN : row.column ? inColumn[row.column](row) : claimOfSingle(row, style))), style };
}

/**
 * What the balances say of the rows, and what is left of the claims beside them. The signs of a single amount column that no
 * word stands behind are held against the balances first. Plus amounts that make the balance rise and fall alike are written
 * without a side, so the balance alone names it; signs that the balances go against more often than not name nothing, and
 * neither do the balances.
 */
export function witnessesOf(rows: ClaimedRow[], signedBalance: boolean): BalanceSides & { claims: Claim[] } {
  const { claims, style } = claimsOf(rows);
  const balances = (voting: boolean) => sidesByBalance(rows.map((row, i): BalanceStep => ({
    amount: Math.abs(row.value), balance: row.balance, day: row.day, vote: voting && claims[i].votes ? claims[i].side : null, inColumn: row.column !== null,
  })), signedBalance);
  const voted = balances(true);
  if (style.kind !== 'signs' || style.backed) return { ...voted, claims };
  const singles = (open: boolean) => claims.map((claim, i) => (rows[i].read && rows[i].column === null ? { ...OPEN, open } : claim));
  const compare = ({ sides }: BalanceSides) => rows.map((row, i) => ({ row, says: sides[i] })).filter(({ row, says }) => row.read && row.column === null && says !== null && says !== 'torn');
  const plain = balances(false);
  const plus = compare(plain).filter(({ row }) => row.value > 0);
  const falls = plus.filter(({ says }) => says === 'payment').length;
  const rarer = Math.min(falls, plus.length - falls);
  if (rarer > 0 && rarer * 10 >= plus.length && (!style.often || plus.length > 5)) return { ...plain, claims: singles(true) };
  const compared = compare(voted);
  return { ...voted, claims: compared.filter(({ row, says }) => says === bySign(row)).length * 2 >= compared.length ? claims : singles(false) };
}

/** the side a row is read with, or why it is left aside */
export function settledSide({ side, sure, vague, open }: Claim, witness: BalanceWitness): Side | 'no_direction' | 'side_conflict' {
  if (side !== null && sure) return side;
  if (side === null) return open && witness !== null && witness !== 'torn' ? witness : 'no_direction';
  if (witness !== null) return witness === side ? side : 'side_conflict';
  return vague ? 'no_direction' : side;
}
