import { toEnglishDigits } from '../../../utils';
import { fin } from '../../../lib/financialDecimal';
import type { BankMatchLine } from '../../../lib/treasury/reconcilableCheque';
import { normalizeDateToIso } from './bankStatementDays';
import { numbersInText, readLineKey, recordedLine, sameLine, type StatementLineKey } from './bankStatementKey';

export interface StatementRow {
  rowNo: number;
  date: string;
  amount: number;
  type: 'receipt' | 'payment'; // receipt = واریز / بستانکار, payment = برداشت / بدهکار
  description: string;
  tracking: string;
  /** v12: the bank's number of a cheque, when the file has a column for it */
  chequeNumber?: string;
  /** the balance after the row, negative for an overdraft */
  balance?: number;
  /** v12: the line of the row in the sheet */
  line?: number;
  /**
   * v12: what tells this line from every other one of the account (`bankStatementKey.ts`), recorded with its match; the
   * second of two lines that are alike to the last digit ends with its own number
   */
  key?: string;
}

/** `recorded`: the line is the one the match was recorded with */
export type MatchQuality = 'recorded' | 'tracking' | 'amount_date' | 'manual' | 'none';

export interface ReconcileMatchedRow extends StatementRow {
  /** v12: the rows of the program this line stands for; the fields below are those of the first */
  matched: TreasuryTxCandidate[];
  /** v12: a row of the same amount and days whose own number is another one; matched only by the user */
  suggestion?: TreasuryTxCandidate;
  matchedTxId: number | null;
  /** v10.0.254 (TD-971): ردیف تطبیق‌یافته تراکنش خزانه است یا چک وصول‌شده */
  matchedSource?: CandidateSource;
  matchedTxNumber?: string;
  matchedTxDate?: string;
  matchedTxParty?: string;
  matchQuality: MatchQuality;
  alreadyReconciled: boolean;
  dateDiffDays?: number;
  /** v12: the part of the line that its rows do not make up, when one of several rows was voided or taken off since; else 0 */
  rest: number;
}

export type CandidateSource = 'treasury' | 'cheque';

export interface TreasuryTxCandidate {
  id: number;
  /** v10.0.254 (TD-971): خالی یعنی تراکنش خزانه */
  source?: CandidateSource;
  transactionNumber: string;
  date: string;
  type: 'receipt' | 'payment';
  amount: number | string;
  partyName?: string;
  trackingNumber?: string | null;
  /** v12: the number of a cleared cheque, which stands for its tracking number */
  chequeNumber?: string | null;
  /** v12: set on the row that voids another one */
  reversalOfId?: number | null;
  reconciled?: number | boolean | null;
  /** v12: the statement line it was matched with (`StatementRow.key`), or the name of the group it was matched in before v12 */
  reconciledBatch?: string | null;
  status?: string | null;
  isDeleted?: number | null;
  /** v12: an old row of method «cheque» is not in the account's balance; its cheque is */
  method?: string | null;
}

/**
 * v11 phase 6.1ch (M13): the days of the account's treasury rows a statement is matched with: its first and last day,
 * widened by this margin on each side. A match on amount and date takes at most 2 days apart; a match on the tracking
 * number takes any date, so the margin keeps a row recorded up to a month away. Before, the window read every row of the
 * account when it opened (5 MB for 6,000 rows).
 */
export const BANK_STATEMENT_DATE_MARGIN_DAYS = 31;

const DAY_MS = 86_400_000;

/** a transfer between banks may show a day or two later in the statement */
const MATCH_MAX_DAYS = 2;

/**
 * The treasury days to read for a statement, or null when no row has a date that can be read. A row recorded with a line of
 * the statement's own days (`matchedFrom` to `matchedTo`) is read whatever its own day, so its line never looks new.
 */
export function statementCandidateRange(rows: Pick<StatementRow, 'date'>[]): { startDate: string; endDate: string; matchedFrom: string; matchedTo: string } | null {
  const times = rows
    .map(row => normalizeDateToIso(row.date))
    .map(iso => (iso ? Date.parse(`${iso}T00:00:00Z`) : Number.NaN))
    .filter(time => Number.isFinite(time));
  if (times.length === 0) return null;
  const day = (time: number) => new Date(time).toISOString().slice(0, 10);
  const first = times.reduce((a, b) => Math.min(a, b));
  const last = times.reduce((a, b) => Math.max(a, b));
  return {
    startDate: day(first - BANK_STATEMENT_DATE_MARGIN_DAYS * DAY_MS),
    endDate: day(last + BANK_STATEMENT_DATE_MARGIN_DAYS * DAY_MS),
    matchedFrom: day(first),
    matchedTo: day(last),
  };
}

/**
 * TD-151 (V6 Sub-phase 4.2):
 * محاسبه تفاضل دقیق روزهای تقویمی بین دو تاریخ با هر مبنایی (شمسی اکسل بانک یا میلادی دیتابیس)
 * هر دو تاریخ به تاریخ استاندارد میلادی ISO نرمال‌سازی شده و سپس اختلاف روز آن‌ها بر مبنای نیمه‌شب UTC محاسبه می‌شود.
 */
export function calculateDateDiffDays(dateStr1: string, dateStr2: string): number {
  const iso1 = normalizeDateToIso(dateStr1);
  const iso2 = normalizeDateToIso(dateStr2);

  if (!iso1 || !iso2) return 999;

  const t1 = Date.parse(iso1 + 'T00:00:00Z');
  const t2 = Date.parse(iso2 + 'T00:00:00Z');

  if (isNaN(t1) || isNaN(t2)) return 999;

  const diffMs = Math.abs(t1 - t2);
  return Math.round(diffMs / (1000 * 60 * 60 * 24));
}

const TRACKING_MIN_DIGITS = 4;

const isMatched = (t: TreasuryTxCandidate) => t.reconciled === 1 || t.reconciled === true;
export const candidateKey = (t: TreasuryTxCandidate) => `${t.source ?? 'treasury'}:${t.id}`;

/** v12: a voided row and the reversal that voided it moved no money in the bank, so neither stands for a line of the statement */
export const standsForMoney = (t: TreasuryTxCandidate) => t.status !== 'voided' && !t.isDeleted && !t.reversalOfId
  && (t.source === 'cheque' || t.method !== 'cheque');

/** two amounts closer than this are one: a rial for a rial account, less than a cent for a foreign one */
export const amountTolerance = (rialAccount: boolean) => (rialAccount ? 1 : 0.005);

/** v12: a line whose rows make up its whole amount */
export const isWholeMatch = (row: ReconcileMatchedRow) => row.matched.length > 0 && row.rest === 0;

/** the digits of a number without its leading zeros, or empty when it is too short to tell two payments apart */
function trackingDigits(value: string | null | undefined): string {
  const digits = toEnglishDigits(value || '').replace(/\D/g, '');
  const bare = digits.replace(/^0+/, '');
  return digits.length >= TRACKING_MIN_DIGITS && bare ? bare : '';
}

const dayNumber = (day: string): number => {
  const iso = normalizeDateToIso(day);
  return iso ? Math.round(Date.parse(`${iso}T00:00:00Z`) / DAY_MS) : Number.NaN;
};
const daysApart = (a: number, b: number) => (Number.isNaN(a) || Number.isNaN(b) ? 999 : Math.abs(a - b));

interface Line { row: StatementRow; day: number; key: string; tracking: string; cheque: string; inText: string[] }
interface Candidate { t: TreasuryTxCandidate; day: number; key: string; own: string; recorded: StatementLineKey | null }

/**
 * What the numbers of a line and of a row of the program say: the same payment, two different ones, or nothing. A cheque
 * is known by its own number, which banks write in the column of the cheque or of the tracking number.
 */
function numbersSay(line: Line, { t, own }: Candidate): 'same' | 'other' | 'nothing' {
  const isCheque = t.source === 'cheque';
  if (!own) return 'nothing';
  if (own === line.tracking || (isCheque && own === line.cheque) || line.inText.includes(own)) return 'same';
  return (isCheque ? line.cheque : line.tracking) ? 'other' : 'nothing';
}

function matchedRow(row: StatementRow, matched: TreasuryTxCandidate[], quality: MatchQuality, tolerance: number): ReconcileMatchedRow {
  const [first] = matched;
  const days = matched.length === 1 ? daysApart(dayNumber(row.date), dayNumber(first.date)) : 999;
  const rest = fin(row.amount).subtract(matched.reduce((sum, t) => sum.add(fin(t.amount)), fin(0))).toNumber();
  return {
    ...row,
    matched,
    matchedTxId: first.id,
    matchedSource: first.source ?? 'treasury',
    matchedTxNumber: first.transactionNumber,
    matchedTxDate: first.date,
    matchedTxParty: first.partyName || 'طرف‌حساب مشخص‌نشده',
    matchQuality: quality,
    alreadyReconciled: matched.every(isMatched),
    dateDiffDays: days < 999 ? days : undefined,
    rest: Math.abs(rest) < tolerance ? 0 : rest,
  };
}
const unmatchedRow = (row: StatementRow, suggestion?: TreasuryTxCandidate): ReconcileMatchedRow => (
  { ...row, matched: [], matchedTxId: null, matchQuality: 'none', alreadyReconciled: false, suggestion, rest: 0 });

const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Every line beside the rows of its side and amount that its number or its days (at most two apart) may be, the nearest
 * first; the place of a line in the file decides nothing.
 */
function pairsOf(lines: Line[], candidates: Candidate[], tolerance: number) {
  const bucket = (type: string, amount: number) => `${type}:${amount}`;
  const byAmount = new Map<string, Candidate[]>();
  for (const c of candidates) {
    const at = bucket(c.t.type, Math.floor(Number(c.t.amount)));
    const list = byAmount.get(at);
    if (list) list.push(c); else byAmount.set(at, [c]);
  }
  const pairs: { line: Line; c: Candidate; says: ReturnType<typeof numbersSay>; days: number }[] = [];
  for (const line of lines) {
    for (const step of [-1, 0, 1]) {
      for (const c of byAmount.get(bucket(line.row.type, Math.floor(line.row.amount) + step)) ?? []) {
        if (Math.abs(Number(c.t.amount) - line.row.amount) >= tolerance) continue;
        const says = numbersSay(line, c);
        const days = daysApart(line.day, c.day);
        if (says === 'same' || days <= MATCH_MAX_DAYS) pairs.push({ line, c, says, days });
      }
    }
  }
  // of two rows as near as each other the one already matched keeps its line, so the same file read twice records nothing new
  return pairs.sort((a, b) => a.days - b.days || Number(isMatched(b.c.t)) - Number(isMatched(a.c.t)) || a.line.day - b.line.day || a.c.day - b.c.day
    || byText(a.line.key, b.line.key) || a.line.row.rowNo - b.line.row.rowNo || a.c.t.id - b.c.t.id || byText(a.c.key, b.c.key));
}

/** the rows recorded with one line of a statement */
interface RecordedGroup { line: StatementLineKey; list: Candidate[] }

/** which line of this file is the recorded one: the same key, or the same line in a file with other columns (`sameLine`) */
function recordedLines(lines: Line[], candidates: Candidate[]): Map<Line, Candidate[]> {
  const groups = new Map<string, RecordedGroup>();
  for (const c of candidates) {
    if (!c.recorded) continue;
    const group = groups.get(c.recorded.key);
    if (group) group.list.push(c); else groups.set(c.recorded.key, { line: c.recorded, list: [c] });
  }
  const found = new Map<Line, Candidate[]>();
  for (const line of lines) {
    const group = groups.get(line.key);
    if (!group) continue;
    found.set(line, group.list);
    groups.delete(line.key);
  }
  const free = lines.filter(l => !found.has(l)).map(line => ({ line, parts: readLineKey(line.key) }));
  const own = { same: 1, nothing: 0, other: -1 };
  const fits = [...groups.values()].flatMap(group => free.flatMap(({ line, parts }) => {
    const alike = parts && sameLine(parts, group.line);
    return alike === null ? [] : [{ group, line, alike, own: Math.min(...group.list.map(c => own[numbersSay(line, c)])) }];
  })).sort((a, b) => b.alike - a.alike || b.own - a.own || byText(a.group.line.key, b.group.line.key) || byText(a.line.key, b.line.key));
  const given = new Set<RecordedGroup>();
  for (const { group, line } of fits) {
    if (given.has(group) || found.has(line)) continue;
    found.set(line, group.list);
    given.add(group);
  }
  return found;
}

/**
 * The automatic match of a statement (v12, full review fixes, package 7). The whole file is matched in rounds, never line by
 * line: first the lines that a match was recorded with, then every line whose tracking or cheque number and amount are those
 * of a row, then what is left by amount and nearest day (at most two days apart), never with a row whose own number says
 * that it is another payment; such a row is only suggested, and the user decides. A row recorded with one line is never
 * given to another line.
 */
export function matchStatementWithTransactions(
  statementRows: StatementRow[],
  transactions: TreasuryTxCandidate[],
  tolerance = amountTolerance(true),
): ReconcileMatchedRow[] {
  const lines = statementRows.map((row): Line => ({
    row, day: dayNumber(row.date), key: row.key ?? '', tracking: trackingDigits(row.tracking), cheque: trackingDigits(row.chequeNumber), inText: numbersInText(row.description).map(trackingDigits),
  }));
  const candidates = transactions.filter(standsForMoney).map((t): Candidate => ({
    t, day: dayNumber(t.date), key: candidateKey(t), own: trackingDigits(t.source === 'cheque' ? t.chequeNumber : t.trackingNumber), recorded: recordedLine(t),
  }));
  const chosen = new Map<Line, { matched: TreasuryTxCandidate[]; quality: MatchQuality }>();
  for (const [line, list] of recordedLines(lines, candidates)) chosen.set(line, { matched: list.map(c => c.t), quality: 'recorded' });

  const nearestFirst = pairsOf(lines.filter(l => !chosen.has(l)), candidates.filter(c => !c.recorded), tolerance);
  const used = new Set<string>();
  const take = (quality: MatchQuality, fits: (p: (typeof nearestFirst)[number]) => boolean) => {
    for (const p of nearestFirst) {
      if (chosen.has(p.line) || used.has(p.c.key) || !fits(p)) continue;
      chosen.set(p.line, { matched: [p.c.t], quality });
      used.add(p.c.key);
    }
  };
  take('tracking', p => p.says === 'same');
  take('amount_date', p => p.says === 'nothing' && p.days <= MATCH_MAX_DAYS);

  const left = new Map<Line, TreasuryTxCandidate>();
  for (const p of nearestFirst) {
    if (!left.has(p.line) && p.days <= MATCH_MAX_DAYS && !used.has(p.c.key) && !isMatched(p.c.t)) left.set(p.line, p.c.t);
  }

  return lines.map(line => {
    const match = chosen.get(line);
    return match ? matchedRow(line.row, match.matched, match.quality, tolerance) : unmatchedRow(line.row, left.get(line));
  });
}

/**
 * The match with the user's own choices: `choices` holds, for a line, the rows of the program it stands for (one, or several
 * whose sum it is, such as the day's settlement of a card reader), or none for a match that was taken off. The automatic
 * match runs on what the choices leave.
 */
export function reconcileStatement(
  statementRows: StatementRow[],
  transactions: TreasuryTxCandidate[],
  choices: ReadonlyMap<number, TreasuryTxCandidate[]>,
  tolerance = amountTolerance(true),
): ReconcileMatchedRow[] {
  const byHand = new Set([...choices.values()].flat().map(candidateKey));
  const automatic = matchStatementWithTransactions(
    statementRows.filter(r => !choices.has(r.rowNo)), transactions.filter(t => !byHand.has(candidateKey(t))), tolerance,
  );
  const byLine = new Map(automatic.map(r => [r.rowNo, r]));
  return statementRows.map(row => {
    const auto = byLine.get(row.rowNo);
    if (auto) return auto;
    const matched = choices.get(row.rowNo) ?? [];
    return matched.length > 0 ? matchedRow(row, matched, 'manual', tolerance) : unmatchedRow(row);
  });
}

const newMatches = (rows: ReconcileMatchedRow[]) => rows.filter(r => !r.alreadyReconciled).flatMap(r => r.matched.filter(t => !isMatched(t)).map(t => ({ t, line: r.key ?? '' })));

/** v10.0.254 (TD-971): شناسه‌های ردیف‌های تازه تطبیق‌یافته، جدا برای تراکنش خزانه و چک */
export const newMatchedIdsBySource = (rows: ReconcileMatchedRow[]): { txIds: number[]; chequeIds: number[] } => idsBySource(newMatches(rows).map(m => m.t));

/** v12: the statement line behind each new match, which is recorded with it */
export const newMatchedLines = (rows: ReconcileMatchedRow[]): BankMatchLine[] => newMatches(rows).filter(m => m.line).map(({ t, line }) => ({ kind: t.source ?? 'treasury', id: t.id, line }));

export function idsBySource(list: TreasuryTxCandidate[]): { txIds: number[]; chequeIds: number[] } {
  return {
    txIds: list.filter(t => (t.source ?? 'treasury') === 'treasury').map(t => t.id),
    chequeIds: list.filter(t => t.source === 'cheque').map(t => t.id),
  };
}
