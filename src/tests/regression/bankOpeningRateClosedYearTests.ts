import { and, eq, inArray, lte } from 'drizzle-orm';
import { orm } from '../../db/drizzle.js';
import { bankAccounts, journalVoucherItems, journalVouchers } from '../../db/schema.js';
import { businessTodayIsoDate } from '../../lib/businessClock.js';
import { fin } from '../../lib/financialDecimal.js';
import { money } from '../../lib/money.js';
import { FiscalYearService } from '../../services/accounting/fiscalYear.service.js';
import { BankAccountService } from '../../services/accounting/treasury/bankAccount.service.js';
import { VoucherService } from '../../services/accounting/voucher.service.js';
import { TestCaseResult } from '../types.js';
import { brief, foreignOf, makeOldStyle, openingRows, RATE, rateHealthItems, rateHealthVoucherIds, rialOf } from './bankOpeningRateTests.js';
import { accountIdsByCode, assertNoProblems, inFiscalSandbox, runCase, sandboxAdminClient, type ShouldRun } from './fiscalClosingTests.js';

/**
 * The opening rate of a foreign treasury account around a closed fiscal year, and what the health list says about its old
 * vouchers (`bankOpeningRateTests.ts` has the rest). Real Express routes and services on PostgreSQL, each case in its own schema.
 */
export async function runBankOpeningRateClosedYearTests(shouldRun: ShouldRun): Promise<TestCaseResult[]> {
  const results: TestCaseResult[] = [];

  const listId = 'reg_bank_opening_rate_closed_year_list_v12';
  if (shouldRun(listId, 'treasury', 'bank', 'opening', 'currency', 'health')) {
    await runCase(results, listId, 'v12: a closed year\'s opening voucher leaves the health list once its correction is approved, also when a change of the balance waited meanwhile; after the year is reopened the stored rate saved again corrects it on its own day; the old vouchers of a former currency stay on the list', async () => inFiscalSandbox(async () => {
      const problems: string[] = [];
      const acc = await accountIdsByCode('1004', '4001');
      const admin = await sandboxAdminClient();
      const put = async (id: number, body: object) => {
        const res = await admin.put(`/api/accounting/bank-accounts/${id}`, body);
        if (res.status !== 200) throw new Error(`editing an account returned ${brief(res)}`);
      };
      const make = async (title: string, openingDate: string) => {
        const res = await admin.post('/api/accounting/bank-accounts', { title, type: 'bank', currency: 'USD', accountId: acc['1004'], initialBalance: 1000, openingExchangeRate: RATE, openingDate });
        if (res.status !== 201) throw new Error(`creating ${title} returned ${brief(res)}`);
        return Number(res.body.id);
      };
      const drafts = async (id: number) => [...new Set((await openingRows(id)).filter(r => r.status === 'draft').map(r => r.voucherId))];
      const change = (ids: number[], set: { status?: 'approved'; date?: string }) => orm.update(journalVouchers).set(set).where(inArray(journalVouchers.id, ids));
      const daysOf = async (ids: number[]) => (await orm.select({ date: journalVouchers.date }).from(journalVouchers).where(inArray(journalVouchers.id, ids))).map(v => v.date).sort();

      const closed = await make('Closed year', '2026-01-10');
      const opening = await makeOldStyle(closed, 'approved');
      await FiscalYearService.executeFiscalYearClosing({ year: 1404, createOpeningVoucher: true, username: 'reg' });

      // 1) a wrong rate, then 50 dollars more (still a draft, on an earlier day), then the right rate: its correction joins that day
      await put(closed, { openingExchangeRate: 90_000 });
      await put(closed, { initialBalance: 1050 });
      const raise = (await drafts(closed)).at(-1) ?? 0;
      await change([raise], { date: '2026-12-08' });
      await put(closed, { openingExchangeRate: RATE });
      const waiting = await drafts(closed);
      if (JSON.stringify(await daysOf(waiting)) !== JSON.stringify(['2026-12-08', '2026-12-08'])) problems.push(`the raise and the correction are dated ${JSON.stringify(await daysOf(waiting))}`);
      if (!(await rateHealthItems()).some(i => i.voucherId === opening && i.details.includes('پیش‌نویس است'))) problems.push('the list does not say that the correction waits');

      // the same rate again keeps the waiting vouchers as they are
      await put(closed, { openingExchangeRate: RATE });
      if (JSON.stringify(await drafts(closed)) !== JSON.stringify(waiting)) problems.push(`the same rate again left ${JSON.stringify(await drafts(closed))}, expected ${JSON.stringify(waiting)}`);
      await change(waiting, { status: 'approved' });
      const listed = await rateHealthVoucherIds();
      if (listed.length > 0) problems.push(`after the approvals the list still has ${JSON.stringify(listed)}`);
      const rows = await openingRows(closed);
      if (foreignOf(rows) !== 1050 || rialOf(rows) !== 1050 * RATE) problems.push(`the account holds ${foreignOf(rows)} dollars worth ${rialOf(rows)}`);

      // 2) the year is reopened: its own day is at rate 1 again, and the stored rate saved again corrects both days
      const reopened = await admin.post('/api/accounting/fiscal-closing/reopen', { year: 1404, reason: 'Late bank statement' });
      if (reopened.status !== 200) throw new Error(`reopening 1404 returned ${brief(reopened)}`);
      if (!(await rateHealthVoucherIds()).includes(opening)) problems.push('the opening voucher of a reopened year is not listed');
      const shown = ((await admin.get('/api/accounting/bank-accounts')).body as Array<{ id: number; openingApproved?: { atStoredRate: boolean } | null }>).find(b => b.id === closed);
      if (shown?.openingApproved?.atStoredRate !== false) problems.push(`the form is told ${JSON.stringify(shown?.openingApproved)} for a reopened year`);
      await put(closed, { openingExchangeRate: RATE });
      const again = await drafts(closed);
      if (JSON.stringify(await daysOf(again)) !== JSON.stringify(['2026-01-10', '2026-12-08'])) problems.push(`after the reopening the corrections are dated ${JSON.stringify(await daysOf(again))}`);
      await change(again, { status: 'approved' });
      const own = (await openingRows(closed)).filter(r => r.voucherId === opening || r.voucherId === again[0]);
      if (rialOf(own) !== 1000 * RATE || rialOf(await openingRows(closed)) !== 1050 * RATE) problems.push(`the reopened day holds ${rialOf(own)} rials, the account ${rialOf(await openingRows(closed))}`);
      if ((await rateHealthVoucherIds()).length > 0) problems.push('the list is not empty after the reopened year is corrected');

      // 3) the correction waits since yesterday: the stored rate saved again keeps it, and the form announces no other one
      const waits = await make('Waits since yesterday', '2026-01-12');
      await makeOldStyle(waits, 'approved');
      const partial = await make('Partly approved', '2026-01-12');
      const partialOpening = await makeOldStyle(partial, 'approved');
      await FiscalYearService.executeFiscalYearClosing({ year: 1404, createOpeningVoucher: true, username: 'reg' });
      await put(waits, { openingExchangeRate: RATE });
      const written = await drafts(waits);
      await change(written, { date: '2026-12-07' });
      const told = ((await admin.get('/api/accounting/bank-accounts')).body as Array<{ id: number; openingApproved?: { atStoredRate: boolean } | null }>).find(b => b.id === waits);
      await put(waits, { openingExchangeRate: RATE });
      if (told?.openingApproved?.atStoredRate !== true || JSON.stringify(await drafts(waits)) !== JSON.stringify(written)) problems.push(`a day later the form is told ${JSON.stringify(told?.openingApproved)} and ${JSON.stringify(written)} became ${JSON.stringify(await drafts(waits))}`);
      await change(written, { status: 'approved' });

      // 4) two old raises after a closed year; only the later one's correction is approved before the rate changes again
      const raised: number[] = [];
      for (const [amount, date] of [[50, '2026-08-01'], [30, '2026-10-01']] as const) {
        raised.push((await VoucherService.createJournalVoucher({
          date, voucherType: 'adjustment', status: 'approved', description: 'raise at rate 1', referenceModule: 'treasury_opening', referenceId: partial, currency: 'USD',
          items: [
            { accountId: acc['1004'], detailedType: 'bank_account', detailedId: partial, debit: amount, credit: 0, currency: 'USD', exchangeRate: 1 },
            { accountId: acc['4001'], detailedType: 'other', debit: 0, credit: amount, currency: 'USD', exchangeRate: 1 },
          ],
        })).id);
      }
      await put(partial, { openingExchangeRate: 90_000 });
      const dated = await orm.select({ id: journalVouchers.id, date: journalVouchers.date }).from(journalVouchers).where(inArray(journalVouchers.id, await drafts(partial)));
      await change(dated.filter(v => v.date === '2026-10-01').map(v => v.id), { status: 'approved' });
      await put(partial, { openingExchangeRate: RATE });
      await change(await drafts(partial), { status: 'approved' });
      const early = await orm.select({ id: journalVouchers.id }).from(journalVouchers).where(and(eq(journalVouchers.referenceModule, 'treasury_opening'), eq(journalVouchers.referenceId, partial), lte(journalVouchers.date, '2026-09-01')));
      const onFirst = (await openingRows(partial)).filter(r => early.some(v => v.id === r.voucherId));
      if (rialOf(onFirst) !== 1050 * RATE || rialOf(await openingRows(partial)) !== 1080 * RATE) problems.push(`the partly approved account is worth ${rialOf(onFirst)} rials on 2026-09-01 and ${rialOf(await openingRows(partial))} today`);
      if ((await rateHealthVoucherIds()).some(id => id === partialOpening || raised.includes(id))) problems.push('the partly approved account is still listed after every approval');

      // 5) an old dollar account zeroed on a later day (rate 1 between) and made a euro account; one zeroed on its first day is not listed
      const former = await make('Former dollars', '2026-11-01');
      const same = await make('Zeroed at once', '2026-11-01');
      const formerIds: number[] = [];
      for (const [id, zeroDay] of [[former, '2026-11-05'], [same, '2026-11-01']] as const) {
        await put(id, { initialBalance: 0 });
        const ids = [...new Set((await openingRows(id)).map(r => r.voucherId))];
        await orm.update(journalVoucherItems).set({ exchangeRate: money(1) }).where(inArray(journalVoucherItems.voucherId, ids));
        await change(ids, { status: 'approved' });
        await change(ids.slice(1), { date: zeroDay });
        await put(id, { currency: 'EUR', openingExchangeRate: 1_000_000 });
        if (id === former) formerIds.push(...ids);
      }
      const last = await rateHealthItems();
      if (JSON.stringify(last.map(i => i.voucherId).sort((a, b) => a - b)) !== JSON.stringify(formerIds)) problems.push(`the list has ${JSON.stringify(last)}, expected the vouchers ${JSON.stringify(formerIds)} of the former currency`);
      if (last.some(i => i.details.includes('نرخ روز آغاز'))) problems.push(`a voucher of a former currency is sent to the account's rate: ${JSON.stringify(last)}`);
      assertNoProblems(problems);
      return 'The list empties with the approvals, a reopened year is corrected on its own day, and vouchers of a former currency stay listed.';
    }));
  }

  const closedId = 'reg_bank_opening_rate_closed_year_and_race_v12';
  if (shouldRun(closedId, 'treasury', 'bank', 'opening', 'currency', 'concurrency')) {
    await runCase(results, closedId, 'v12: the correction of an opening voucher in a closed year is dated today, a permanent voucher keeps its rows, parallel rates leave one correction, and an account that waited for its approval asks for its rate', async () => inFiscalSandbox(async () => {
      const problems: string[] = [];
      const acc = await accountIdsByCode('1004', '4001');
      const admin = await sandboxAdminClient();
      const today = await businessTodayIsoDate();
      const make = async (title: string, extra: object = {}) => {
        const res = await admin.post('/api/accounting/bank-accounts', { title, type: 'bank', currency: 'USD', accountId: acc['1004'], initialBalance: 1000, openingExchangeRate: RATE, ...extra });
        if (res.status !== 201) throw new Error(`creating ${title} returned ${brief(res)}`);
        return Number(res.body.id);
      };
      const put = (id: number, body: object) => admin.put(`/api/accounting/bank-accounts/${id}`, body);
      const datesOf = async (ids: number[]) => (await orm.select({ date: journalVouchers.date }).from(journalVouchers).where(inArray(journalVouchers.id, ids))).map(v => v.date);

      // 1) four forms opened together save four rates at once on an approved voucher: one is stored, the others are told the record
      //    changed, and one correction stands and matches the stored rate
      const race = await make('Race');
      const raceVoucher = await makeOldStyle(race, 'approved');
      const [{ version }] = await orm.select({ version: bankAccounts.version }).from(bankAccounts).where(eq(bankAccounts.id, race));
      const answers = await Promise.all([800_000, 850_000, 900_000, 950_000].map(openingExchangeRate => put(race, { openingExchangeRate, version })));
      const raceRows = await openingRows(race);
      const [{ rate: stored }] = await orm.select({ rate: bankAccounts.openingExchangeRate }).from(bankAccounts).where(eq(bankAccounts.id, race));
      const saved = answers.filter(a => a.status === 200).length;
      if (saved !== 1 || answers.some(a => a.status !== 200 && a.body?.code !== 'OCC_CONFLICT')) problems.push(`parallel rates returned ${answers.map(brief).join(' | ')}`);
      if (new Set(raceRows.filter(r => r.voucherId !== raceVoucher).map(r => r.voucherId)).size !== 1 || foreignOf(raceRows) !== 1000 || rialOf(raceRows) !== fin(stored ?? 0).multiply(1000).toNumber()) problems.push(`after parallel rates ${JSON.stringify(raceRows)}, stored ${String(stored)}`);

      // 2) a permanent voucher and a new balance in one request
      const permanent = await make('Permanent');
      const permanentVoucher = await makeOldStyle(permanent, 'permanent');
      const lowered = await put(permanent, { initialBalance: 700, openingExchangeRate: RATE });
      const permanentRows = await openingRows(permanent);
      if (lowered.status !== 200 || foreignOf(permanentRows) !== 700 || rialOf(permanentRows) !== 700 * RATE) problems.push(`the permanent account holds ${foreignOf(permanentRows)} dollars worth ${rialOf(permanentRows)}: ${brief(lowered)}`);
      if (permanentRows.filter(r => r.voucherId === permanentVoucher).some(r => r.rate !== 1 || r.net !== 1000)) problems.push('the permanent voucher was changed');

      // 3) an account that waited for its approval since before the rate field: the approval asks for the rate, then goes on
      const [waiting] = await orm.insert(bankAccounts).values({ code: 'WAIT-1', title: 'Waiting', type: 'bank', currency: 'USD', initialBalance: money(50), currentBalance: money(50), accountId: acc['1004'], isActive: 1 }).returning();
      const issue = () => orm.transaction(tx => BankAccountService.issueTreasuryOpeningVoucher(waiting.id, { tx })).then(() => 'issued', (err: { code?: string; message: string }) => err.code ?? err.message);
      const refused = await issue();
      if (refused !== 'BANK_OPENING_RATE_REQUIRED') problems.push(`issuing without a rate: ${refused}`);
      if ((await put(waiting.id, { openingExchangeRate: RATE })).status !== 200) problems.push('the rate of a waiting account was refused');
      const issued = await issue();
      if (issued !== 'issued' || rialOf(await openingRows(waiting.id)) !== 50 * RATE) problems.push(`issuing with the rate: ${issued}, ${rialOf(await openingRows(waiting.id))} rials`);

      // 4) an opening voucher of a closed year: the correction is dated today, and a further rate still finds one balance
      await orm.update(journalVouchers).set({ status: 'approved' }).where(and(eq(journalVouchers.status, 'draft'), eq(journalVouchers.isDeleted, 0)));
      const closed = await make('Closed year', { openingDate: '2025-06-01' });
      const closedVoucher = await makeOldStyle(closed, 'approved');
      const later = await make('Closed year, corrected earlier', { openingDate: '2026-01-10' });
      await makeOldStyle(later, 'approved');
      await FiscalYearService.executeFiscalYearClosing({ year: 1404, createOpeningVoucher: true, username: 'reg' });
      for (const rate of [RATE, 950_000]) {
        const set = await put(closed, { openingExchangeRate: rate });
        const rows = await openingRows(closed);
        const corrections = [...new Set(rows.filter(r => r.voucherId !== closedVoucher).map(r => r.voucherId))];
        if (set.status !== 200 || foreignOf(rows) !== 1000 || rialOf(rows) !== 1000 * rate) problems.push(`closed year at ${rate}: ${foreignOf(rows)} dollars worth ${rialOf(rows)}: ${brief(set)}`);
        if ((await datesOf(corrections)).some(d => d !== today)) problems.push(`the correction of a closed year is dated ${JSON.stringify(await datesOf(corrections))}`);
        await orm.update(journalVouchers).set({ status: 'approved' }).where(inArray(journalVouchers.id, corrections));
      }

      // 5) the first correction of a closed year sits on an earlier day: a further rate corrects it there, so that day keeps its value
      const firstDay = '2026-12-01';
      const rialOn = async (date: string) => {
        const rows = await openingRows(later);
        const dates = await orm.select({ id: journalVouchers.id, date: journalVouchers.date }).from(journalVouchers).where(inArray(journalVouchers.id, rows.map(r => r.voucherId)));
        return rialOf(rows.filter(r => (dates.find(v => v.id === r.voucherId)?.date ?? '') <= date));
      };
      const waitingOf = async () => [...new Set((await openingRows(later)).filter(r => r.status === 'draft').map(r => r.voucherId))];
      await put(later, { openingExchangeRate: RATE });
      const laterVouchers = new Set((await openingRows(later)).map(r => r.voucherId));
      // a raise at rate 1 on a later open day keeps its own voucher on the list, not the corrected closed year or its correction
      await orm.update(journalVouchers).set({ status: 'approved', date: firstDay }).where(inArray(journalVouchers.id, await waitingOf()));
      const raise = await VoucherService.createJournalVoucher({
        date: '2026-12-10', voucherType: 'adjustment', status: 'approved', description: 'raise at rate 1', referenceModule: 'treasury_opening', referenceId: later, currency: 'USD',
        items: [
          { accountId: acc['1004'], detailedType: 'bank_account', detailedId: later, debit: 5, credit: 0, currency: 'USD', exchangeRate: 1 },
          { accountId: acc['4001'], detailedType: 'other', debit: 0, credit: 5, currency: 'USD', exchangeRate: 1 },
        ],
      });
      if (!(await rateHealthVoucherIds()).includes(raise.id)) problems.push('the health check does not list a later raise at rate 1');
      if ((await rateHealthVoucherIds()).some(id => laterVouchers.has(id))) problems.push('the health check lists a closed-year voucher, or its correction, after that correction is approved');
      const second = await put(later, { openingExchangeRate: 950_000 });
      const waitingNow = await waitingOf();
      if (second.status !== 200 || waitingNow.length !== 2 || await rialOn(firstDay) !== 950_000_000 || await rialOn(today) !== 1005 * 950_000) problems.push(`a second rate after a closed year wrote ${waitingNow.length} corrections: ${await rialOn(firstDay)} rials on ${firstDay}, ${await rialOn(today)} today`);

      assertNoProblems(problems);
      return 'Parallel rates left one correction at the stored rate; a permanent voucher kept its rows; the approval asked for the rate; the closed year was corrected today, twice, and an earlier correction on its own day.';
    }));
  }

  return results;
}
