import { eq } from 'drizzle-orm';
import { orm } from '../../db/drizzle.js';
import { bankAccounts } from '../../db/schema.js';
import { fin } from '../../lib/financialDecimal.js';
import type { TreasuryImportResult, TreasuryImportRow } from '../../lib/historyImport/treasuryHistoryImport.js';
import { miscContraAccountId } from '../fixtures/treasuryParty.js';
import { fundedBank, newWorker } from '../invariants/payrollScenarios.js';
import { TestCaseResult } from '../types.js';
import { type ShouldRun, inFiscalSandbox, runCase, sandboxAdminClient } from './fiscalClosingTests.js';
import { emptyBank } from './historyImportTreasuryV11Tests.js';
import { brief, ok } from './receiptsOnInvoicesV11Tests.js';

/**
 * v12 history import, request 19: the preview tells the balance of each account at the end of every day of the file and the
 * day the money first runs out. Real Express routes and services on PostgreSQL. Red before this change: the answer had no
 * `accounts`.
 */

const URL = '/api/accounting/treasury/history-import';
const SHEET = 'هزینه‌ها';
const heldBy = async (id: number) => fin((await orm.select({ v: bankAccounts.currentBalance }).from(bankAccounts).where(eq(bankAccounts.id, id)))[0]?.v ?? 0).toString();

export async function runHistoryImportDailyBalancesV12Tests(shouldRun: ShouldRun): Promise<TestCaseResult[]> {
  const results: TestCaseResult[] = [];
  const daily = 'reg_history_import_daily_balances_v12';
  if (!shouldRun(daily, 'history_import', 'treasury', 'balance')) return results;
  await runCase(results, daily, 'v12 history import (request 19): the preview counts every row of the file, a refused one too, and tells each account\'s balance day by day, the first day it runs out, by how much and by which row; a transfer is in both accounts; a row already recorded is not counted twice; no account goes below zero', () => inFiscalSandbox(async () => {
    const problems: string[] = [];
    const admin = await sandboxAdminClient();
    const send = async (rows: TreasuryImportRow[], commit = false) => {
      const res = await admin.post(URL, { commit, rows });
      if (commit && res.body?.code === 'HISTORY_IMPORT_NOT_POSTED') return res.body.details as TreasuryImportResult;
      if (!ok(res)) throw new Error(`the import returned ${brief(res)}`);
      return res.body as TreasuryImportResult;
    };
    const [main, second, misc, worker] = [await fundedBank(), await emptyBank(), await miscContraAccountId(), await newWorker('همکار ماندهٔ روزانه')];
    const move = (rowNo: number, day: string, kind: TreasuryImportRow['kind'], bankAccountId: number, amount: string, extra: Partial<TreasuryImportRow> = {}): TreasuryImportRow =>
      ({ rowNo, sheet: SHEET, date: `1405-05-${day}`, kind, bankAccountId, amount, ...(kind === 'transfer' ? {} : { partyType: 'other', partyName: `طرف ${rowNo}`, contraAccountId: misc }), ...extra });
    const account = (r: TreasuryImportResult, id: number) => r.accounts.find(a => a.bankAccountId === id);
    const days = (r: TreasuryImportResult, id: number) => account(r, id)?.days.map(d => `${d.date.slice(5)}:${d.balance}`).join(' ');
    const statuses = (r: TreasuryImportResult) => r.rows.map(x => `${x.rowNo}${x.status[0]}`).join(' ');

    // the main account holds 5,000,000; 1405-05-01 is 2026-07-23
    const file = [
      move(2, '01', 'transfer', main, '1000000', { toBankAccountId: second }),
      move(3, '02', 'payment', main, '4500000'), // 500,000 is missing
      move(4, '02', 'payment', main, '300000'), // goes through by itself, since row 3 is refused
      move(5, '03', 'receipt', main, '2000000'),
      // wages with no payslip wait for a tick, and are money out all the same
      { rowNo: 6, sheet: SHEET, date: '1405-05-03', kind: 'payslip', bankAccountId: second, amount: '400000', personnelId: worker },
    ] satisfies TreasuryImportRow[];
    const seen = await send(file);
    if (statuses(seen) !== '2o 3e 4o 5o 6e') problems.push(`the rows read ${statuses(seen)}, expected only rows 3 and 6 held`);
    if (days(seen, main) !== '07-23:4000000 07-24:-800000 07-25:1200000') problems.push(`the main account reads ${days(seen, main)}`);
    if (days(seen, second) !== '07-23:1000000 07-25:600000') problems.push(`the second account reads ${days(seen, second)}`);
    const short = account(seen, main);
    if (JSON.stringify(short?.shortfall) !== JSON.stringify({ date: '2026-07-24', amount: '800000', sheet: SHEET, rowNo: 3 })) problems.push(`the shortage reads ${JSON.stringify(short?.shortfall)}`);
    if (short?.opening !== '5000000' || short.lowest?.balance !== '-800000' || short.lowest.date !== '2026-07-24' || short.leftOut !== 0) problems.push(`the main account's figures read ${JSON.stringify(short)}`);
    if (account(seen, second)?.shortfall || account(seen, second)?.opening !== '0') problems.push('the second account is shown short');

    // display only: a post is refused as before, with the same figures, and keeps nothing
    const refused = await send(file, true);
    if (refused.committed || JSON.stringify(refused.accounts) !== JSON.stringify(seen.accounts)) problems.push('a refused post does not carry the figures of the preview');
    if (await heldBy(main) !== '5000000' || await heldBy(second) !== '0') problems.push('a refused file moved a balance');

    // what goes through is what the books hold afterwards
    const good = [file[0], file[2], file[3]];
    const posted = await send(good, true);
    if (!posted.committed || account(posted, main)?.days.at(-1)?.balance !== await heldBy(main) || account(posted, second)?.days.at(-1)?.balance !== await heldBy(second)) problems.push(`the last day reads ${days(posted, main)} and ${days(posted, second)}, the books ${await heldBy(main)} and ${await heldBy(second)}`);

    // the same file again: its rows are in the opening balance already, so they are not counted, only told
    const again = await send([...good, move(9, '03', 'payment', main, '100000')]);
    const known = account(again, main);
    if (known?.leftOut !== 3 || days(again, main) !== '07-25:5600000' || account(again, second)?.leftOut !== 1) problems.push(`the file again reads ${JSON.stringify(again.accounts)}`);

    // two equal payments of the file: the second waits for a tick and is told, once accepted it is counted
    const twin = (rowNo: number, extra: Partial<TreasuryImportRow> = {}) => move(rowNo, '04', 'payment', second, '600000', { partyName: 'طرف یکسان', ...extra });
    const twins = account(await send([twin(10), twin(11)]), second);
    const taken = account(await send([twin(10), twin(11, { duplicateAccepted: true })]), second);
    if (twins?.leftOut !== 1 || twins.shortfall || taken?.leftOut !== 0 || taken.shortfall?.rowNo !== 11 || taken.shortfall.amount !== '200000') problems.push(`two equal payments read ${JSON.stringify([twins, taken])}`);

    // a foreign account in its own currency, four decimals; an account whose only row cannot be read is there too
    const euro = await emptyBank('EUR');
    const foreign = await send([move(12, '05', 'receipt', euro, '10.5', { rate: '1800000' }), move(13, '06', 'payment', euro, '4.1234', { rate: '1800000' }), move(14, '06', 'payment', second, 'abc')]);
    if (days(foreign, euro) !== '07-27:10.5 07-28:6.3766' || account(foreign, euro)?.currency !== 'EUR') problems.push(`the euro account reads ${JSON.stringify(account(foreign, euro))}`);
    if (account(foreign, second)?.leftOut !== 1 || account(foreign, second)?.days.length !== 0) problems.push(`the account of the unreadable row reads ${JSON.stringify(account(foreign, second))}`);
    if (problems.length > 0) throw new Error(problems.join(' | '));
    return 'day by day balances with every row counted, the first shortage named, nothing below zero';
  }));
  return results;
}
