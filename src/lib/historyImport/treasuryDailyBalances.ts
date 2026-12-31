import { fin, type DecimalValue } from '../financialDecimal.js';
import { NO_BANK_KINDS, type TreasuryImportAccountDays, type TreasuryImportRow } from './treasuryHistoryImport.js';

/**
 * v12 history import, request 19: how much each account holds at the end of every day of the file, as if every row went
 * through. The import refuses the row a balance cannot cover and reads the next ones as if it did not exist, so the refusals
 * alone do not say on which day the money first runs out, nor by how much. Display only: nothing is accepted or refused by it.
 */

export interface DailyBalanceRow {
  row: Pick<TreasuryImportRow, 'kind' | 'rowNo' | 'sheet' | 'bankAccountId' | 'toBankAccountId'>;
  isoDate: string;
  /** normalized decimal text */
  amount: string;
}

export interface DailyBalanceAccount {
  id: number;
  currency: string | null;
  /** what the account holds in the books before the file */
  currentBalance: DecimalValue | null;
}

/** What the row does to each account of ours it touches; a purchase on credit and what a colleague paid themselves touch none. */
function movesOf({ row }: DailyBalanceRow): Array<{ id: number; out: boolean }> {
  if (NO_BANK_KINDS.includes(row.kind)) return [];
  const own = { id: row.bankAccountId, out: row.kind !== 'receipt' };
  return row.kind === 'transfer' && row.toBankAccountId ? [own, { id: row.toBankAccountId, out: false }] : [own];
}

/**
 * A row the books can never hold, whatever the balance, has no amount to count: a transfer to no live account, to the same one
 * or to one of another currency, and wages from a foreign account.
 */
function neverPosted({ row }: DailyBalanceRow, currencyOf: ReadonlyMap<number, string>): boolean {
  const from = currencyOf.get(row.bankAccountId);
  if (row.kind === 'payslip') return from !== 'IRR'; // as `isPayrollBankCurrency` says; the payroll package is not imported here
  return row.kind === 'transfer' && (row.toBankAccountId === row.bankAccountId || !from || currencyOf.get(Number(row.toBankAccountId)) !== from);
}

/**
 * `ready` in the order the import posts them; `held` are the rows that cannot be counted (like one in the books or in
 * the file, dated before the account's last movement, or without a readable day or amount): only their number is told.
 */
export function treasuryDailyBalances(accounts: DailyBalanceAccount[], ready: DailyBalanceRow[], held: DailyBalanceRow[]): TreasuryImportAccountDays[] {
  const currencyOf = new Map(accounts.map(a => [a.id, (a.currency || 'IRR').trim().toUpperCase()]));
  const counted = ready.filter(r => !neverPosted(r, currencyOf));
  const leftOut = [...held, ...ready.filter(r => neverPosted(r, currencyOf))];
  return accounts.flatMap(account => {
    const left = leftOut.filter(r => movesOf(r).some(m => m.id === account.id)).length;
    const opening = fin(account.currentBalance ?? 0).round(4);
    let balance = opening;
    const days: TreasuryImportAccountDays['days'] = [];
    let shortfall: TreasuryImportAccountDays['shortfall'];
    for (const r of counted) {
      for (const move of movesOf(r)) {
        if (move.id !== account.id) continue;
        balance = (move.out ? balance.subtract(fin(r.amount)) : balance.add(fin(r.amount))).round(4);
        const today = days[days.length - 1];
        if (today?.date === r.isoDate) today.balance = balance.toString();
        else days.push({ date: r.isoDate, balance: balance.toString() });
        if (!balance.isNegative()) continue;
        const missing = balance.abs();
        // the row that first takes the account below zero, and the most that is missing on that day
        if (!shortfall) shortfall = { date: r.isoDate, amount: missing.toString(), sheet: r.row.sheet, rowNo: r.row.rowNo };
        else if (shortfall.date === r.isoDate && missing.greaterThan(fin(shortfall.amount))) shortfall.amount = missing.toString();
      }
    }
    if (days.length === 0 && left === 0) return [];
    const lowest = days.reduce<{ date: string; balance: string } | null>((low, d) => (!low || fin(d.balance).lessThan(fin(low.balance)) ? d : low), null);
    return [{
      bankAccountId: account.id,
      currency: currencyOf.get(account.id) ?? 'IRR',
      opening: opening.toString(),
      days,
      ...(lowest ? { lowest: { ...lowest } } : {}),
      ...(shortfall ? { shortfall } : {}),
      leftOut: left,
    }];
  });
}
