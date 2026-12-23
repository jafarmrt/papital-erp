import { plainText } from './bankStatementCells';
import type { StatementRow, TreasuryTxCandidate } from './bankStatementMatcher';

/**
 * v12 (full review fixes, package 7): what tells a line of a bank statement from every other line of the account. The key is
 * recorded with a match (`reconciled_batch`), so the same line in any later file is known again, whatever its place there.
 */

export interface StatementLineKey {
  key: string;
  /** day, side and amount */
  base: string;
  day: string;
  /** the tracking or cheque number; «~» before one that was read from the text of the line */
  number: string;
  balance: string;
  /** a short digest of the text of the line */
  text: string;
}

const TEXT_NUMBER = '~';

/** the long numbers of a line's text: many banks write the cheque or the tracking number only there */
export const numbersInText = (text: string): string[] => plainText(text).match(/\d{5,}/g) ?? [];

/** FNV-1a of the letters and digits of the text */
function digest(text: string): string {
  let hash = 0x811c9dc5;
  for (const letter of plainText(text).toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')) hash = Math.imul(hash ^ (letter.codePointAt(0) ?? 0), 0x01000193) >>> 0;
  return hash.toString(36);
}

export const lineBase = (row: Pick<StatementRow, 'date' | 'type' | 'amount'>) => `${row.date} ${row.type === 'receipt' ? '+' : '-'}${row.amount}`;

export function statementLineKey(row: StatementRow): string {
  const inText = numbersInText(row.description).join('-');
  const number = row.tracking || row.chequeNumber || (inText ? `${TEXT_NUMBER}${inText}` : '');
  return `${lineBase(row)} ${number.slice(0, 60)}/${row.balance ?? ''}/${row.description ? digest(row.description) : ''}`;
}

export function readLineKey(key: string | null | undefined): StatementLineKey | null {
  const found = /^((\d{4}-\d{2}-\d{2}) [+-][\d.]+) ([^/]*)\/([^/]*)\/([^/#]*)(#\d+)?$/.exec(key ?? '');
  return found ? { key: found[0], base: found[1], day: found[2], number: found[3], balance: found[4], text: found[5] } : null;
}

/** the statement line a row was matched with, or null for a row that is not matched and for a match from before v12 */
export const recordedLine = (t: TreasuryTxCandidate): StatementLineKey | null => (t.reconciled ? readLineKey(t.reconciledBatch) : null);

/**
 * How well a line of a file with other columns is the recorded one: null when its day, side, amount, number or balance is
 * another one, else how many of the number, the balance and the text say the same.
 */
export function sameLine(a: StatementLineKey, b: StatementLineKey): number | null {
  if (a.base !== b.base) return null;
  const bare = (n: string) => n.replace(/^0+/, '');
  const sameKind = a.number.startsWith(TEXT_NUMBER) === b.number.startsWith(TEXT_NUMBER);
  if (a.number && b.number && sameKind && bare(a.number) !== bare(b.number)) return null;
  if (a.balance && b.balance && a.balance !== b.balance) return null;
  return [sameKind && a.number && bare(a.number) === bare(b.number), a.balance && a.balance === b.balance, a.text && a.text === b.text].filter(Boolean).length;
}
