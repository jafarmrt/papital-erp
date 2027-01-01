import { eq, sql } from 'drizzle-orm';
import { orm } from '../../db/drizzle.js';
import { pieceworkPayrolls } from '../../db/schema.js';
import { fin } from '../../lib/financialDecimal.js';
import type { TreasuryImportResult, TreasuryImportRow } from '../../lib/historyImport/treasuryHistoryImport.js';
import { PayrollPaymentService } from '../../services/accounting/payrollPayment.service.js';
import { PieceworkPayrollService } from '../../services/piecework/payroll.service.js';
import { addLog, fundedBank, issueApproved, newTask, newWorker, personNet } from '../invariants/payrollScenarios.js';
import { TestCaseResult } from '../types.js';
import { type ShouldRun, inFiscalSandbox, runCase, sandboxAdminClient } from './fiscalClosingTests.js';
import { emptyBank } from './historyImportTreasuryV11Tests.js';
import { brief, ok } from './receiptsOnInvoicesV11Tests.js';

/**
 * v12 history import, request 13: the money of a wages row of the treasury Excel that no approved payslip stands behind is
 * the colleague's advance, once the user accepts the amount the preview shows. Real Express routes and services on
 * PostgreSQL. Red before this change: such a row was refused whatever the user did (the route refused `advanceAccepted`).
 */

const URL = '/api/accounting/treasury/history-import';
const SHEET = 'دریافت و پرداخت';
const NAMED_WORKER = 'همکار فیش نام‌برده';
const STRANGER = 'همکار دیگر';
const MONTH = 'اردیبهشت';
const MONTH_1405 = 'اردیبهشت ۱۴۰۵';
const NOTHING_TO_PAY = 'مبلغی برای پرداخت ندارد';
const ISSUE_FIRST = 'صادر و تأیید';
const LATER_MONTH = 'تیر';
const LATER_MONTH_READ = 'تیر ۱۴۰۴';
const PERSIAN_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
type Admin = Awaited<ReturnType<typeof sandboxAdminClient>>;

async function post(client: Admin, rows: TreasuryImportRow[], commit: boolean): Promise<TreasuryImportResult> {
  const res = await client.post(URL, { commit, rows });
  if (commit && res.status === 409 && res.body?.code === 'HISTORY_IMPORT_NOT_POSTED') return res.body.details as TreasuryImportResult;
  if (!ok(res)) throw new Error(`the import (${commit ? 'post' : 'preview'}) returned ${brief(res)}`);
  return res.body as TreasuryImportResult;
}
const rowOf = (r: TreasuryImportResult, rowNo: number) => r.rows.find(x => x.rowNo === rowNo);

const paidRows = async (personnelId: number) => ((await orm.execute(sql`
  SELECT to_char(date::date, 'YYYY-MM-DD') AS day, bank_account_id AS bank, purpose, trim_scale(amount)::text AS amount, payroll_id IS NOT NULL AS slip
    FROM treasury_transactions WHERE party_type = 'personnel' AND party_id = ${personnelId} AND is_deleted = 0 AND status = 'completed' ORDER BY id`)).rows as Array<{ day: string; bank: number; purpose: string; amount: string; slip: boolean }>)
  .map(r => `${r.day} ${r.bank} ${r.purpose} ${r.amount} ${r.slip ? 'slip' : '-'}`).join(' | ');
const slipOf = async (id: number) => (await orm.select().from(pieceworkPayrolls).where(eq(pieceworkPayrolls.id, id)))[0];
const owes = async (personnelId: number) => (await PayrollPaymentService.getPersonnelAdvanceBalance(personnelId)).outstandingAdvance;

export async function runHistoryImportWagesV12Tests(shouldRun: ShouldRun): Promise<TestCaseResult[]> {
  const results: TestCaseResult[] = [];

  const split = 'reg_history_import_wages_advance_v12';
  if (shouldRun(split, 'history_import', 'treasury', 'payroll', 'advance')) {
    await runCase(results, split, 'v12 history import (request 13): a wages row above the approved payslips shows its two amounts and waits; accepted, the payslips are paid and the rest is the colleague\'s advance on the same day from the same account; a row with no payslip is one advance, which the next payslip deducts; the same file is found again by the whole amount of each row', () => inFiscalSandbox(async () => {
      const problems: string[] = [];
      const admin = await sandboxAdminClient();
      const bank = await fundedBank(); // 5,000,000 since 1405-01-12
      const task = await newTask();
      const [above, none, two] = [await newWorker('همکار مازاد'), await newWorker('همکار بی فیش'), await newWorker('همکار دو فیش')];
      await addLog(above, task, '2026-04-05', 100_000);
      const slip = await issueApproved({ personnelId: above, startDate: '2026-04-01', endDate: '2026-04-20', username: 'inv' });
      await addLog(two, task, '2026-04-05', 40_000);
      const first = await issueApproved({ personnelId: two, startDate: '2026-04-01', endDate: '2026-04-10', username: 'inv' });
      await addLog(two, task, '2026-04-15', 60_000);
      const second = await issueApproved({ personnelId: two, startDate: '2026-04-11', endDate: '2026-04-20', username: 'inv' });
      if (!slip.payroll || !first.payroll || !second.payroll) throw new Error('setup: a payslip was refused');
      if (fin((await slipOf(slip.payroll.id)).netPayable).toNumber() !== 100_000) throw new Error('setup: the payslip does not pay 100,000');

      const wages = (rowNo: number, personnelId: number, amount: string, extra: Partial<TreasuryImportRow> = {}): TreasuryImportRow =>
        ({ rowNo, sheet: SHEET, date: '1405-02-20', kind: 'payslip', bankAccountId: bank, amount, personnelId, description: 'حقوق فروردین', ...extra });
      const file = (ticks: Record<number, string> = {}) => [
        wages(2, above, '103000', { advanceAccepted: ticks[2] }),
        // a second payment on the same day: the payslip is used up by row 2, so all of it is an advance
        wages(3, above, '50000', { advanceAccepted: ticks[3] }),
        wages(4, none, '70000', { advanceAccepted: ticks[4] }),
        // two payslips in one row, nothing left over
        wages(5, two, '100000'),
      ];

      // without a tick nothing is posted, and every row already shows its own amounts
      const held = await post(admin, file(), true);
      if (held.committed || held.errorCount !== 3) problems.push(`the file without ticks reads ${JSON.stringify(held).slice(0, 700)}, expected three rows held`);
      const splitText = (r: TreasuryImportResult, rowNo: number) => { const w = rowOf(r, rowNo)?.wages; return w ? `${w.payslips.map(p => p.amount).join('+')}/${w.advance}` : 'none'; };
      const shown = [2, 3, 4, 5].map(n => splitText(held, n)).join(' ');
      if (shown !== '100000/3000 /50000 /70000 40000+60000/0') problems.push(`the preview shows ${shown}, expected 100000/3000 /50000 /70000 40000+60000/0`);
      if (await paidRows(above) || await paidRows(none) || await paidRows(two)) problems.push('a held file left treasury rows');

      // a tick for another amount than the one the server finds does not pass
      const other = await post(admin, file({ 2: '30000', 3: '50000', 4: '70000' }), true);
      if (other.committed || rowOf(other, 2)?.status !== 'error' || rowOf(other, 3)?.status !== 'ok') problems.push(`a tick of another amount reads ${JSON.stringify(other.rows)}, expected row 2 held alone`);

      const ticks = { 2: '3000', 3: '50000', 4: '70000' };
      const posted = await post(admin, file(ticks), true);
      if (!posted.committed) problems.push(`the ticked file reads ${JSON.stringify(posted.rows)}, expected committed`);
      const day = '2026-05-10';
      const madeAbove = await paidRows(above);
      if (madeAbove !== `${day} ${bank} settlement 100000 slip | ${day} ${bank} advance 3000 - | ${day} ${bank} advance 50000 -`) problems.push(`the row above the payslip made ${madeAbove}`);
      if (await paidRows(none) !== `${day} ${bank} advance 70000 -`) problems.push(`the row without a payslip made ${await paidRows(none)}`);
      if ((await slipOf(slip.payroll.id)).status !== 'paid') problems.push(`the payslip is ${(await slipOf(slip.payroll.id)).status}, expected paid`);
      if (await owes(above) !== 53_000 || await owes(none) !== 70_000 || await owes(two) !== 0) problems.push(`the advances owed are ${[await owes(above), await owes(none), await owes(two)]}, expected 53000, 70000, 0`);
      // the advance carries the colleague's name in the treasury list and on the voucher line, as a hand entry's does
      const names = (await orm.execute(sql`
        SELECT t.party_name AS party, i.detailed_name AS line FROM treasury_transactions t
          JOIN journal_voucher_items i ON i.voucher_id = t.voucher_id AND i.detailed_type = 'personnel'
         WHERE t.party_id = ${none} AND t.party_type = 'personnel' AND t.purpose = 'advance'`)).rows as Array<{ party: string; line: string }>;
      if (names.length !== 1 || !names[0].party.startsWith('همکار بی فیش') || names[0].line !== names[0].party) problems.push(`the advance names ${JSON.stringify(names)}, expected the colleague on the row and its voucher line`);
      if (rowOf(posted, 2)?.created?.length !== 2) problems.push(`row 2 names ${JSON.stringify(rowOf(posted, 2)?.created)}, expected its two rows`);

      // the same file again: every row is known by its whole amount, also the one that paid two payslips
      const again = await post(admin, file(ticks), false);
      if (again.duplicateCount !== 4) problems.push(`the same file again reads ${JSON.stringify(again.rows)}, expected four duplicates`);
      // and as advances written by hand in Excel
      const asAdvance = await post(admin, [{ rowNo: 9, sheet: SHEET, date: '1405-02-20', kind: 'payment', bankAccountId: bank, amount: '103000', partyType: 'personnel', partyId: above, partyName: '', purpose: 'advance' }], false);
      if (rowOf(asAdvance, 9)?.status !== 'duplicate') problems.push(`the row again as an advance reads ${JSON.stringify(asAdvance.rows)}, expected duplicate`);
      // and with the use the row's text suggested before the user changed it to wages
      const asCurrent = await post(admin, [{ rowNo: 9, sheet: SHEET, date: '1405-02-20', kind: 'payment', bankAccountId: bank, amount: '103000', partyType: 'personnel', partyId: above, partyName: '', purpose: 'colleague_account' }], false);
      if (rowOf(asCurrent, 9)?.status !== 'duplicate') problems.push(`the row again as a running account payment reads ${JSON.stringify(asCurrent.rows)}, expected duplicate`);
      // another colleague's payment of the same whole amount is not that row
      const stranger = await post(admin, [wages(10, none, '103000', { advanceAccepted: '103000' })], false);
      if (rowOf(stranger, 10)?.status !== 'ok') problems.push(`another colleague's row of the same amount reads ${JSON.stringify(stranger.rows)}, expected ok`);

      // the next payslip deducts the advance
      await addLog(none, task, '2026-05-15', 200_000);
      const next = await PieceworkPayrollService.generatePayroll({ personnelId: none, startDate: '2026-05-01', endDate: '2026-05-20', advanceDeduction: await owes(none), username: 'inv' });
      if (fin(next.payroll.netPayable).toNumber() !== 130_000 || await owes(none) !== 0) problems.push(`the next payslip pays ${next.payroll.netPayable} with ${await owes(none)} still owed, expected 130,000 and 0`);
      if (!fin(await personNet('1301', none)).isZero()) problems.push(`the advance account of the colleague ends at ${await personNet('1301', none)}`);
      if (problems.length > 0) throw new Error(problems.join(' | '));
      return 'payslips paid, the rest an advance after the tick, the file known again by its whole amounts';
    }));
  }

  const early = 'reg_history_import_wages_before_payslip_v12';
  if (shouldRun(early, 'history_import', 'treasury', 'payroll', 'advance')) {
    await runCase(results, early, 'v12 history import (request 13): wages given before the day of an approved payslip do not pay it, they are an advance and the preview names that payslip; a draft payslip is named too and never paid; an account with too little money and a foreign account refuse the whole row', () => inFiscalSandbox(async () => {
      const problems: string[] = [];
      const admin = await sandboxAdminClient();
      const bank = await fundedBank();
      const task = await newTask();
      const [approved, draft] = [await newWorker('همکار پیش از ماه'), await newWorker('همکار پیش‌نویس')];
      await addLog(approved, task, '2026-05-05', 90_000);
      const slip = await issueApproved({ personnelId: approved, startDate: '2026-04-21', endDate: '2026-05-21', username: 'inv' });
      await addLog(draft, task, '2026-04-05', 90_000);
      const waiting = await PieceworkPayrollService.generatePayroll({ personnelId: draft, startDate: '2026-04-01', endDate: '2026-04-20', username: 'inv' });
      if (!slip.payroll) throw new Error('setup: the payslip was refused');
      const wages = (rowNo: number, personnelId: number, extra: Partial<TreasuryImportRow> = {}): TreasuryImportRow =>
        ({ rowNo, sheet: SHEET, date: '1405-02-20', kind: 'payslip', bankAccountId: bank, amount: '90000', personnelId, ...extra });

      const held = await post(admin, [wages(2, approved), wages(3, draft)], false);
      const digits = (n: string) => n.replace(/\d/g, d => '۰۱۲۳۴۵۶۷۸۹'[Number(d)]);
      for (const [rowNo, number] of [[2, slip.payroll.payrollNumber], [3, waiting.payroll.payrollNumber]] as const) {
        const w = rowOf(held, rowNo)?.wages;
        if (w?.advance !== '90000' || w.payslips.length !== 0 || !w.notes.some(n => n.includes(digits(number)))) problems.push(`row ${rowNo} reads ${JSON.stringify(rowOf(held, rowNo))}, expected all of it an advance and payslip ${number} named`);
      }
      const posted = await post(admin, [wages(2, approved, { advanceAccepted: '90000' }), wages(3, draft, { advanceAccepted: '90000' })], true);
      if (!posted.committed) problems.push(`the ticked rows read ${JSON.stringify(posted.rows)}`);
      if (fin((await slipOf(slip.payroll.id)).paidAmount ?? 0).toNumber() !== 0 || await owes(approved) !== 90_000) problems.push('the payslip dated after the payment was paid by it');

      // a payslip another user pays while the file is posted: the money never counts twice, whichever comes first
      const raced = await newWorker('همکار هم‌زمان');
      await addLog(raced, task, '2026-04-05', 1_000);
      const contested = await issueApproved({ personnelId: raced, startDate: '2026-04-01', endDate: '2026-04-20', username: 'inv' });
      if (!contested.payroll) throw new Error('setup: the contested payslip was refused');
      const till = await fundedBank();
      const [hand, file] = await Promise.all([
        PayrollPaymentService.registerPayrollPayment({ payrollId: contested.payroll.id, bankAccountId: till, method: 'bank_transfer', amount: '400', paymentDate: '2026-05-11', username: 'inv' }).then(() => true, () => false),
        post(admin, [wages(6, raced, { date: '1405-02-21', amount: '1000' })], true),
      ]);
      const paid = fin((await slipOf(contested.payroll.id)).paidAmount ?? 0).toNumber();
      if (paid !== (hand ? 400 : 0) + (file.committed ? 1_000 : 0) || paid > 1_000 || await owes(raced) !== 0) problems.push(`a payment by hand beside the import left ${paid} paid and ${await owes(raced)} owed (hand ${hand}, file ${file.committed})`);

      const tooMuch = await post(admin, [wages(4, approved, { date: '1405-02-21', amount: '9000000', advanceAccepted: '9000000' })], false);
      if (rowOf(tooMuch, 4)?.status !== 'error' || !rowOf(tooMuch, 4)?.message?.includes('مانده') || rowOf(tooMuch, 4)?.wages) problems.push(`a payment above the bank's balance reads ${JSON.stringify(tooMuch.rows)}, expected refused for the balance`);
      const euro = await emptyBank('EUR');
      const foreign = await post(admin, [wages(5, approved, { bankAccountId: euro, amount: '10', rate: '1800000', advanceAccepted: '10' })], false);
      if (rowOf(foreign, 5)?.status !== 'error' || !rowOf(foreign, 5)?.message?.includes('ریالی')) problems.push(`a wages row of a euro account reads ${JSON.stringify(foreign.rows)}, expected refused`);
      if (problems.length > 0) throw new Error(problems.join(' | '));
      return 'money given before the payslip is an advance and the payslip is named';
    }));
  }

  const named = 'reg_history_import_wages_named_payslip_v12';
  if (shouldRun(named, 'history_import', 'treasury', 'payroll', 'advance')) {
    await runCase(results, named, 'v12 history import (request 27): a wages row that names a payslip by its number or its month pays only that one, what it can not take is an advance after the tick and never another payslip; an empty cell or another number starts from the oldest; an unknown, voided or another colleague\'s payslip refuses the row; the preview names each payslip and its month; the file is known again whatever the cell holds', () => inFiscalSandbox(async () => {
      const problems: string[] = [];
      const expect = (what: string, got: unknown, want: unknown) => { if (got !== want) problems.push(`${what} reads ${String(got)}, expected ${String(want)}`); };
      const admin = await sandboxAdminClient();
      const bank = await fundedBank();
      const task = await newTask();
      const [worker, stranger] = [await newWorker(NAMED_WORKER), await newWorker(STRANGER)];
      const slipFor = async (personnelId: number, startDate: string, endDate: string, amount: number) => {
        await addLog(personnelId, task, startDate, amount);
        const { payroll } = await issueApproved({ personnelId, startDate, endDate, username: 'inv' });
        if (!payroll) throw new Error('setup: a payslip was refused');
        return payroll;
      };
      const older = await slipFor(worker, '2026-04-01', '2026-04-20', 100_000);
      const newer = await slipFor(worker, '2026-04-21', '2026-05-21', 90_000);
      const other = await slipFor(stranger, '2026-04-21', '2026-05-21', 50_000);
      const voided = await slipFor(worker, '2026-03-21', '2026-03-31', 10_000);
      await PieceworkPayrollService.deletePayroll(voided.id, { username: 'inv' });

      let rowNo = 1;
      const row = (invoiceRef: string, amount = '90000', extra: Partial<TreasuryImportRow> = {}): TreasuryImportRow =>
        ({ rowNo: ++rowNo, sheet: SHEET, date: '1405-03-03', kind: 'payslip', bankAccountId: bank, amount, personnelId: worker, invoiceRef, ...extra });
      const read = async (r: TreasuryImportRow, commit = false) => (await post(admin, [r], commit)).rows[0];
      const text = (o: TreasuryImportResult['rows'][number]) => `${o.status} ${(o.wages?.payslips ?? []).map(p => `${p.payrollNumber}@${p.month}:${p.amount}`).join('+')}/${o.wages?.advance ?? '-'}`;

      const digits = (n: string) => n.replace(/\d/g, d => PERSIAN_DIGITS[Number(d)]);
      for (const cell of [newer.payrollNumber, digits(newer.payrollNumber).toLowerCase(), MONTH, MONTH_1405, '1405/02']) {
        expect(`the cell «${cell}»`, text(await read(row(cell))), `ok ${newer.payrollNumber}@1405/02:90000/0`);
      }
      for (const cell of ['', '123456', '2']) expect(`the cell «${cell}»`, text(await read(row(cell))), `ok ${older.payrollNumber}@1405/01:90000/0`);

      const both = await read(row(`${older.payrollNumber}+${newer.payrollNumber}`));
      expect('a cell that names two payslips', `${text(both)} ${both.wages?.notes.length}`, `ok ${older.payrollNumber}@1405/01:90000/0 1`);

      const above = await read(row(MONTH, '95000'));
      expect('more than the named payslip', `${text(above)} ${above.wages?.notes.length} ${above.message?.includes(ISSUE_FIRST)}`, `error ${newer.payrollNumber}@1405/02:90000/5000 1 false`);
      const refusal = async (cell: string) => { const o = await read(row(cell)); return `${o.status} ${Boolean(o.wages)} ${o.message?.includes(digits(cell))}`; };
      expect('a payslip that is not there', await refusal('PAY-99999999'), 'error false true');
      expect('the payslip of another colleague', await refusal(other.payrollNumber), 'error false true');
      expect('a voided payslip', await refusal(voided.payrollNumber), 'error false true');
      // a month without a year is the last one of its name up to the payment
      const none = await read(row(LATER_MONTH));
      expect('a month without a payslip', `${text(none)} ${none.wages?.notes.some(n => n.includes(LATER_MONTH_READ))}`, 'error /90000 true');
      const early = await read(row(MONTH, '90000', { date: '1405-02-20' }));
      expect('a payslip dated after the payment', `${text(early)} ${early.wages?.notes.some(n => n.includes(digits(newer.payrollNumber)))}`, 'error /90000 true');

      const first = row(MONTH, '40000');
      expect('the posted row', text(await read(first, true)), `ok ${newer.payrollNumber}@1405/02:40000/0`);
      expect('the older payslip after it', fin((await slipOf(older.id)).paidAmount ?? 0).toNumber(), 0);
      expect('the named payslip after it', fin((await slipOf(newer.id)).paidAmount ?? 0).toNumber(), 40_000);
      for (const cell of ['', MONTH, older.payrollNumber]) expect(`the row again with «${cell}»`, (await read({ ...first, invoiceRef: cell })).status, 'duplicate');

      expect('the rest and an advance', text(await read(row(newer.payrollNumber, '60000', { advanceAccepted: '10000' }), true)), `ok ${newer.payrollNumber}@1405/02:50000/10000`);
      expect('the advance owed', await owes(worker), 10_000);
      const full = await read(row(newer.payrollNumber, '7000'));
      expect('a paid payslip', `${text(full)} ${full.wages?.notes.length}`, 'error /7000 1');
      // a payslip whose whole net an advance took has nothing to pay, and was never paid
      await addLog(worker, task, '2026-05-22', 10_000);
      const { payroll: empty } = await issueApproved({ personnelId: worker, startDate: '2026-05-22', endDate: '2026-05-23', advanceDeduction: 10_000, username: 'inv' });
      const nothing = await read(row(String(empty?.payrollNumber), '7000'));
      expect('a payslip with nothing to pay', `${text(nothing)} ${nothing.wages?.notes.join('').includes(NOTHING_TO_PAY)}`, 'error /7000 true');
      expect('the older payslip at the end', fin((await slipOf(older.id)).paidAmount ?? 0).toNumber(), 0);
      if (problems.length > 0) throw new Error(problems.join(' | '));
      return 'the money goes to the payslip the cell names and to no other';
    }));
  }

  return results;
}
