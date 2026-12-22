import { and, asc, eq, inArray } from 'drizzle-orm';
import { orm } from '../../db/drizzle.js';
import { bankAccounts, documentItems, documents, items, journalVoucherItems, journalVouchers } from '../../db/schema.js';
import { businessTodayIsoDate } from '../../lib/businessClock.js';
import { fin } from '../../lib/financialDecimal.js';
import { money } from '../../lib/money.js';
import { FinancialHealthService } from '../../services/accounting/financialHealth.service.js';
import { FiscalYearService } from '../../services/accounting/fiscalYear.service.js';
import { BankAccountService } from '../../services/accounting/treasury/bankAccount.service.js';
import { VoucherService } from '../../services/accounting/voucher.service.js';
import { VoucherSyncService } from '../../services/accounting/voucherSync.service.js';
import { TestCaseResult } from '../types.js';
import { accountIdsByCode, assertNoProblems, inFiscalSandbox, runCase, sandboxAdminClient, type ShouldRun } from './fiscalClosingTests.js';

/**
 * The opening rate of a foreign treasury account: real Express routes and services on PostgreSQL, each case in its own
 * isolated schema and red on v12.6.3. The opening balance of a dollar account is entered with the rate of the account's
 * start date, its vouchers carry that rate, and no automatic voucher stores a foreign row without one. On v12.6.3 the
 * opening voucher stored the row at rate 1, so 1,000 dollars were 1,000 rials in every rial report.
 */

const RATE = 900_000;

interface BankRow { voucherId: number; status: string; type: string; net: number; rate: number; rial: number; currency: string; accountId: number }

/** the live ledger rows of the opening vouchers of a bank, oldest voucher first */
async function openingRows(bankId: number, detailedType: 'bank_account' | 'other' = 'bank_account'): Promise<BankRow[]> {
  const vouchers = await orm.select({ id: journalVouchers.id, status: journalVouchers.status, type: journalVouchers.voucherType }).from(journalVouchers)
    .where(and(eq(journalVouchers.referenceModule, 'treasury_opening'), eq(journalVouchers.referenceId, bankId), eq(journalVouchers.isDeleted, 0)));
  if (vouchers.length === 0) return [];
  const rows = await orm.select().from(journalVoucherItems)
    .where(and(inArray(journalVoucherItems.voucherId, vouchers.map(v => v.id)), eq(journalVoucherItems.isDeleted, 0), eq(journalVoucherItems.detailedType, detailedType)))
    .orderBy(asc(journalVoucherItems.voucherId), asc(journalVoucherItems.rowOrder));
  return rows.map(r => {
    const net = fin(r.debit).subtract(fin(r.credit));
    const voucher = vouchers.find(v => v.id === r.voucherId);
    return {
      voucherId: Number(r.voucherId), status: String(voucher?.status), type: String(voucher?.type), net: net.toNumber(), rate: fin(r.exchangeRate ?? 0).toNumber(),
      rial: net.multiply(fin(r.exchangeRate ?? 1)).round(0).toNumber(), currency: String(r.currency), accountId: Number(r.accountId),
    };
  });
}

const rialOf = (rows: BankRow[]) => rows.reduce((s, r) => s + r.rial, 0);
const foreignOf = (rows: BankRow[]) => rows.reduce((s, r) => s + r.net, 0);
const brief = (res: { status: number; body: unknown }) => `${res.status} ${JSON.stringify(res.body ?? null).slice(0, 220)}`;

async function rateHealthItems(): Promise<Array<{ voucherId: number; details: string }>> {
  const report = await FinancialHealthService.runHealthCheck();
  return (report.tests.find(t => t.id === 'voucher_foreign_rows_without_rate')?.items ?? []).map(i => ({ voucherId: Number(i.linkId), details: String(i.details ?? '') }));
}
const rateHealthVoucherIds = async (): Promise<number[]> => (await rateHealthItems()).map(i => i.voucherId);

/** An opening voucher as v12.6.3 stored it: the dollar rows at rate 1, no rate on the account */
async function makeOldStyle(bankId: number, status: 'draft' | 'approved' | 'permanent'): Promise<number> {
  const [voucher] = await orm.select({ id: journalVouchers.id }).from(journalVouchers)
    .where(and(eq(journalVouchers.referenceModule, 'treasury_opening'), eq(journalVouchers.referenceId, bankId), eq(journalVouchers.isDeleted, 0)));
  await orm.update(journalVoucherItems).set({ exchangeRate: money(1) }).where(eq(journalVoucherItems.voucherId, voucher.id));
  await orm.update(journalVouchers).set({ status }).where(eq(journalVouchers.id, voucher.id));
  await orm.update(bankAccounts).set({ openingExchangeRate: null }).where(eq(bankAccounts.id, bankId));
  return voucher.id;
}

export async function runBankOpeningRateTests(shouldRun: ShouldRun): Promise<TestCaseResult[]> {
  const results: TestCaseResult[] = [];

  const createId = 'reg_bank_opening_rate_foreign_account_v12';
  if (shouldRun(createId, 'treasury', 'bank', 'opening', 'currency')) {
    await runCase(results, createId, 'v12: the opening balance of a foreign treasury account is entered with its rate, the opening voucher and a later balance change carry it, and a foreign balance without a rate is refused', async () => inFiscalSandbox(async () => {
      const problems: string[] = [];
      const acc = await accountIdsByCode('1003', '1004', '4001');
      const admin = await sandboxAdminClient();
      const create = (body: object) => admin.post('/api/accounting/bank-accounts', { type: 'bank', currency: 'USD', accountId: acc['1004'], ...body });
      const bankCount = async () => (await orm.select({ id: bankAccounts.id }).from(bankAccounts)).length;

      // 1) no rate, or a rate of 1 rial and less: refused and nothing is stored
      const before = await bankCount();
      for (const openingExchangeRate of [undefined, 0, 1]) {
        const res = await create({ title: 'Dollar account without a rate', initialBalance: 1000, openingExchangeRate });
        if (res.status !== 422 || res.body?.code !== 'BANK_OPENING_RATE_REQUIRED') problems.push(`rate ${String(openingExchangeRate)}: ${brief(res)}, expected 422 BANK_OPENING_RATE_REQUIRED`);
      }
      const negative = await create({ title: 'Dollar account with a negative rate', initialBalance: 1000, openingExchangeRate: -5 });
      if (negative.status < 400) problems.push(`a negative rate returned ${brief(negative)}`);
      if (await bankCount() !== before) problems.push('a refused account was stored');

      // 2) with the rate: both rows of the opening voucher carry it
      const usd = await create({ title: 'Dollar account', initialBalance: 1000, openingExchangeRate: RATE });
      if (usd.status !== 201) throw new Error(`a dollar account with a rate returned ${brief(usd)}`);
      const usdId = Number(usd.body.id);
      const rows = await openingRows(usdId);
      if (rows.length !== 1 || rows[0].rate !== RATE || rows[0].rial !== 1000 * RATE) problems.push(`bank row ${JSON.stringify(rows)}, expected 1,000 dollars at ${RATE}`);
      const capital = await openingRows(usdId, 'other');
      if (capital.length !== 1 || capital[0].rate !== RATE || capital[0].rial !== -1000 * RATE || capital[0].accountId !== acc['4001']) problems.push(`capital row ${JSON.stringify(capital)}`);
      const listed = (await admin.get('/api/accounting/bank-accounts')).body as Array<{ id: number; openingExchangeRate?: number | null; openingApproved?: { amount: number; rial: number; rates?: number[] } | null; syncStatus?: string }>;
      const row = listed.find(b => b.id === usdId);
      if (row?.openingExchangeRate !== RATE || (row?.openingApproved ?? null) !== null) problems.push(`the list shows rate ${String(row?.openingExchangeRate)} and approved ${JSON.stringify(row?.openingApproved)}`);

      // 3) a change of the opening balance is dated today and keeps the opening rate
      const raised = await admin.put(`/api/accounting/bank-accounts/${usdId}`, { initialBalance: 1500 });
      if (raised.status !== 200) problems.push(`raising the opening balance returned ${brief(raised)}`);
      const afterRaise = await openingRows(usdId);
      if (foreignOf(afterRaise) !== 1500 || rialOf(afterRaise) !== 1500 * RATE) problems.push(`after the raise ${JSON.stringify(afterRaise)}, expected 1,500 dollars worth ${1500 * RATE}`);

      // 4) an account without a balance needs no rate until its first balance; an edit that only renames asks for none
      const empty = await create({ title: 'Empty dollar account', initialBalance: 0 });
      if (empty.status !== 201) throw new Error(`a dollar account without a balance returned ${brief(empty)}`);
      const emptyId = Number(empty.body.id);
      const renamed = await admin.put(`/api/accounting/bank-accounts/${emptyId}`, { title: 'Empty dollar account renamed', initialBalance: 0 });
      if (renamed.status !== 200) problems.push(`renaming returned ${brief(renamed)}`);
      const noRate = await admin.put(`/api/accounting/bank-accounts/${emptyId}`, { initialBalance: 200 });
      if (noRate.status !== 422 || noRate.body?.code !== 'BANK_OPENING_RATE_REQUIRED') problems.push(`the first balance without a rate returned ${brief(noRate)}`);
      const first = await admin.put(`/api/accounting/bank-accounts/${emptyId}`, { initialBalance: 200, openingExchangeRate: RATE });
      if (first.status !== 200) problems.push(`the first balance with a rate returned ${brief(first)}`);
      if (rialOf(await openingRows(emptyId)) !== 200 * RATE) problems.push(`the first balance is worth ${rialOf(await openingRows(emptyId))}`);

      // 5) a rial account keeps no rate, and its voucher is unchanged
      const rial = await admin.post('/api/accounting/bank-accounts', { title: 'Rial account', type: 'bank', currency: 'IRR', accountId: acc['1003'], initialBalance: 5_000_000, openingExchangeRate: RATE });
      if (rial.status !== 201) problems.push(`a rial account returned ${brief(rial)}`);
      else {
        const [stored] = await orm.select({ rate: bankAccounts.openingExchangeRate }).from(bankAccounts).where(eq(bankAccounts.id, Number(rial.body.id)));
        if (stored.rate !== null) problems.push(`the rial account stored the rate ${String(stored.rate)}`);
        if (rialOf(await openingRows(Number(rial.body.id))) !== 5_000_000) problems.push('the rial opening voucher changed');
      }

      if ((await rateHealthVoucherIds()).length > 0) problems.push('the health check lists an opening voucher that has its rate');
      assertNoProblems(problems);
      return 'No rate, 0 and 1 refused; 1,000 dollars at 900,000 posted as 900,000,000 rials on both sides, a raise to 1,500 at the same rate, the first balance of an empty account asks for the rate, and a rial account keeps none.';
    }));
  }

  const repairId = 'reg_bank_opening_rate_set_later_v12';
  if (shouldRun(repairId, 'treasury', 'bank', 'opening', 'currency', 'health')) {
    await runCase(results, repairId, 'v12: setting the opening rate of an account saved without one re-rates its draft opening voucher, and gives an approved one a draft adjustment voucher that corrects the rial value only', async () => inFiscalSandbox(async () => {
      const problems: string[] = [];
      const acc = await accountIdsByCode('1004');
      const admin = await sandboxAdminClient();
      const today = await businessTodayIsoDate();
      const make = async (title: string) => {
        const res = await admin.post('/api/accounting/bank-accounts', { title, type: 'bank', currency: 'USD', accountId: acc['1004'], initialBalance: 1000, openingExchangeRate: RATE });
        if (res.status !== 201) throw new Error(`creating ${title} returned ${brief(res)}`);
        return Number(res.body.id);
      };

      // 1) a draft: the same voucher takes the rate
      const draftBank = await make('Dollar account, draft voucher');
      const draftVoucher = await makeOldStyle(draftBank, 'draft');
      if (!(await rateHealthVoucherIds()).includes(draftVoucher)) problems.push('the health check does not list a draft opening voucher at rate 1');
      const setDraft = await admin.put(`/api/accounting/bank-accounts/${draftBank}`, { initialBalance: 1000, openingExchangeRate: 800_000 });
      if (setDraft.status !== 200) problems.push(`setting the rate with a draft voucher returned ${brief(setDraft)}`);
      const draftRows = await openingRows(draftBank);
      if (draftRows.length !== 1 || draftRows[0].voucherId !== draftVoucher || draftRows[0].rial !== 800_000_000) problems.push(`the draft voucher became ${JSON.stringify(draftRows)}`);

      // 2) an approved voucher stays as it is; a draft adjustment moves its rial value, not its dollars
      const bank = await make('Dollar account, approved voucher');
      const approved = await makeOldStyle(bank, 'approved');
      if (!(await rateHealthVoucherIds()).includes(approved)) problems.push('the health check does not list an approved opening voucher at rate 1');
      const set = await admin.put(`/api/accounting/bank-accounts/${bank}`, { openingExchangeRate: 800_000 });
      if (set.status !== 200) throw new Error(`setting the rate returned ${brief(set)}`);
      const rows = await openingRows(bank);
      if (rows.filter(r => r.voucherId === approved).some(r => r.rate !== 1 || r.net !== 1000)) problems.push('the approved voucher was changed');
      const adjustment = rows.filter(r => r.voucherId !== approved);
      if (adjustment.length === 0 || adjustment.some(r => r.status !== 'draft' || r.type !== 'adjustment')) problems.push(`the adjustment is ${JSON.stringify(adjustment)}, expected a draft adjustment voucher`);
      if (foreignOf(rows) !== 1000 || rialOf(rows) !== 800_000_000) problems.push(`the account opens with ${foreignOf(rows)} dollars worth ${rialOf(rows)}, expected 1,000 worth 800,000,000`);
      if (rialOf(await openingRows(bank, 'other')) !== -800_000_000) problems.push(`the capital side is worth ${rialOf(await openingRows(bank, 'other'))}`);
      // the approved books are still wrong until the adjustment is approved, so the list keeps the voucher until then
      if (!(await rateHealthVoucherIds()).includes(approved)) problems.push('the health check dropped the voucher before its adjustment is approved');

      // 3) another rate before the approval replaces the waiting adjustment
      const again = await admin.put(`/api/accounting/bank-accounts/${bank}`, { openingExchangeRate: RATE });
      if (again.status !== 200) problems.push(`changing the rate again returned ${brief(again)}`);
      const replaced = await openingRows(bank);
      const waiting = new Set(replaced.filter(r => r.voucherId !== approved).map(r => r.voucherId));
      if (waiting.size !== 1 || rialOf(replaced) !== 1000 * RATE) problems.push(`after a second rate ${JSON.stringify(replaced)}, expected one adjustment and ${1000 * RATE} rials`);
      const [adjustmentId] = [...waiting];
      const approve = await admin.put(`/api/accounting/vouchers/${adjustmentId}/status`, { status: 'approved' });
      if (approve.status !== 200) problems.push(`approving the adjustment returned ${brief(approve)}`);
      const healthAfter = await rateHealthVoucherIds();
      if (healthAfter.length > 0) problems.push(`the health check still lists ${JSON.stringify(healthAfter)} after the approval`);

      // 4) the same rate again writes nothing; a wrong but approved rate is corrected the same way, also under a new account code
      const same = await admin.put(`/api/accounting/bank-accounts/${bank}`, { openingExchangeRate: RATE, title: 'Dollar account renamed', code: 'BANK-RENAMED' });
      if (same.status !== 200 || (await openingRows(bank)).length !== replaced.length) problems.push(`the same rate wrote rows: ${brief(same)}`);
      const fixed = await admin.put(`/api/accounting/bank-accounts/${bank}`, { openingExchangeRate: 950_000 });
      const fixedRows = await openingRows(bank);
      if (fixed.status !== 200 || foreignOf(fixedRows) !== 1000 || rialOf(fixedRows) !== 950_000_000) problems.push(`correcting an approved rate left ${foreignOf(fixedRows)} dollars worth ${rialOf(fixedRows)}: ${brief(fixed)}`);

      // 5) the bank card and the ledger still agree in dollars, and clearing the rate of an account with a balance is refused
      const listed = (await admin.get('/api/accounting/bank-accounts')).body as Array<{ id: number; ledgerBalance?: number; currentBalance?: number; syncStatus?: string; openingApproved?: { amount: number; rial: number; rates?: number[] } | null }>;
      const card = listed.find(b => b.id === bank);
      if (card?.ledgerBalance !== 1000 || card?.currentBalance !== 1000 || card?.syncStatus !== 'synced') problems.push(`the bank card shows ${JSON.stringify(card)}`);
      if (card?.openingApproved?.amount !== 1000 || card.openingApproved.rial !== 1000 * RATE || JSON.stringify(card.openingApproved.rates) !== JSON.stringify([RATE])) problems.push(`the approved part is ${JSON.stringify(card?.openingApproved)}, expected 1,000 dollars worth ${1000 * RATE}`);
      const cleared = await admin.put(`/api/accounting/bank-accounts/${bank}`, { openingExchangeRate: null });
      if (cleared.status !== 422 || cleared.body?.code !== 'BANK_OPENING_RATE_REQUIRED') problems.push(`clearing the rate returned ${brief(cleared)}`);

      // 6) the correction is dated the opening voucher's day, and the account's delete undoes every voucher of it
      const dates = await orm.select({ date: journalVouchers.date }).from(journalVouchers).where(and(eq(journalVouchers.referenceModule, 'treasury_opening'), eq(journalVouchers.referenceId, bank)));
      if (dates.some(d => d.date !== today)) problems.push(`voucher dates ${JSON.stringify(dates)}`);
      const removed = await admin.del(`/api/accounting/bank-accounts/${bank}`);
      if (removed.status !== 200) problems.push(`deleting the account returned ${brief(removed)}`);
      const [net] = [await orm.select({ debit: journalVoucherItems.debit, credit: journalVoucherItems.credit, rate: journalVoucherItems.exchangeRate }).from(journalVoucherItems)
        .innerJoin(journalVouchers, eq(journalVouchers.id, journalVoucherItems.voucherId))
        .where(and(eq(journalVouchers.isDeleted, 0), eq(journalVoucherItems.isDeleted, 0), eq(journalVoucherItems.detailedType, 'bank_account'), eq(journalVoucherItems.detailedId, bank)))];
      const left = net.reduce((s, r) => s.add(fin(r.debit).subtract(fin(r.credit)).multiply(fin(r.rate ?? 1))), fin(0));
      if (!left.isZero()) problems.push(`after the delete the ledger keeps ${left.toString()} rials of the account`);

      assertNoProblems(problems);
      return 'A draft took the rate in place; an approved voucher kept its rows and got one draft adjustment worth the difference, replaced on a second rate, cleared from the health list once approved; dollars never moved and the delete left nothing.';
    }));
  }

  const oldId = 'reg_bank_opening_rate_old_vouchers_v12';
  if (shouldRun(oldId, 'treasury', 'bank', 'opening', 'currency', 'health')) {
    await runCase(results, oldId, 'v12: a new opening rate finds the vouchers of older accounts as they are: a draft split into rows, a corrected voucher, a balance that moved on two days, a changed currency, a deleted account', async () => inFiscalSandbox(async () => {
      const problems: string[] = [];
      const acc = await accountIdsByCode('1003', '1004', '4001');
      const admin = await sandboxAdminClient();
      const today = await businessTodayIsoDate();
      const make = async (title: string, extra: object = {}) => {
        const res = await admin.post('/api/accounting/bank-accounts', { title, type: 'bank', currency: 'USD', accountId: acc['1004'], initialBalance: 1000, openingExchangeRate: RATE, ...extra });
        if (res.status !== 201) throw new Error(`creating ${title} returned ${brief(res)}`);
        return Number(res.body.id);
      };
      const put = (id: number, body: object) => admin.put(`/api/accounting/bank-accounts/${id}`, body);
      const approve = async (voucherId: number) => {
        const res = await admin.put(`/api/accounting/vouchers/${voucherId}/status`, { status: 'approved' });
        if (res.status !== 200) problems.push(`approving voucher ${voucherId} returned ${brief(res)}`);
      };
      const openingRow = (bankId: number, amount: number, rate: number) => ({ accountId: acc['1004'], detailedType: 'bank_account', detailedId: bankId, debit: Math.max(amount, 0), credit: Math.max(-amount, 0), currency: 'USD', exchangeRate: rate });
      const capitalRow = (amount: number, rate: number) => ({ accountId: acc['4001'], detailedType: 'other', debit: Math.max(-amount, 0), credit: Math.max(amount, 0), currency: 'USD', exchangeRate: rate });

      // 1) a draft opening voucher split into two rows of the account is the opening voucher, not an earlier correction
      const split = await make('Split draft');
      const splitVoucher = await makeOldStyle(split, 'draft');
      await VoucherService.updateJournalVoucher(splitVoucher, { items: [openingRow(split, 600, 1), openingRow(split, 400, 1), capitalRow(1000, 1)] });
      const setSplit = await put(split, { openingExchangeRate: RATE });
      const splitRows = await openingRows(split);
      if (setSplit.status !== 200 || splitRows.length !== 2 || splitRows.some(r => r.voucherId !== splitVoucher) || rialOf(splitRows) !== 1000 * RATE) problems.push(`the split draft became ${JSON.stringify(splitRows)}`);

      // an older draft whose capital side was typed in rials, for two partners: each keeps its account, name and share of the new value
      const mixed = await make('Mixed draft');
      const mixedVoucher = await makeOldStyle(mixed, 'draft');
      await VoucherService.updateJournalVoucher(mixedVoucher, { items: [openingRow(mixed, 1000, RATE), { ...capitalRow(600_000_000, 1), currency: 'IRR', detailedName: 'Partner A' }, { ...capitalRow(300_000_000, 1), accountId: acc['1003'], currency: 'IRR', detailedName: 'Partner B' }] });
      const setMixed = await put(mixed, { openingExchangeRate: 950_000 });
      const mixedRows = await orm.select().from(journalVoucherItems).where(and(eq(journalVoucherItems.voucherId, mixedVoucher), eq(journalVoucherItems.isDeleted, 0))).orderBy(asc(journalVoucherItems.rowOrder));
      const mixedView = mixedRows.map(r => [Number(r.accountId), r.detailedName, r.currency, fin(r.exchangeRate ?? 0).toNumber(), fin(r.debit).subtract(fin(r.credit)).toNumber()]);
      const expectedMixed = [[acc['1004'], '', 'USD', 950_000, 1000], [acc['4001'], 'Partner A', 'IRR', 1, -633_333_333], [acc['1003'], 'Partner B', 'IRR', 1, -316_666_667]];
      if (setMixed.status !== 200 || JSON.stringify(mixedView) !== JSON.stringify(expectedMixed)) problems.push(`the mixed draft became ${JSON.stringify(mixedView)}: ${brief(setMixed)}`);

      // 2) an opening voucher replaced by a correction voucher: the replacement holds the balance, in the preview and in the books
      const corrected = await make('Corrected voucher');
      const original = await makeOldStyle(corrected, 'approved');
      const [{ number }] = await orm.select({ number: journalVouchers.voucherNumber }).from(journalVouchers).where(eq(journalVouchers.id, original));
      for (const [prefix, amount, rate] of [['REV-V', -1000, 1], ['CORR-V', 1000, RATE]] as const) {
        await VoucherService.createJournalVoucher({
          date: today, voucherType: prefix === 'CORR-V' ? 'opening' : 'adjustment', status: 'approved', description: 'older correction', referenceModule: 'treasury_opening',
          referenceId: original, referenceNumber: `${prefix}${number}`, currency: 'USD', items: [openingRow(corrected, amount, rate), capitalRow(amount, rate)],
        });
      }
      const raised = await put(corrected, { openingExchangeRate: 950_000 });
      const bankRial = async (bankId: number) => {
        const rows = await orm.select({ debit: journalVoucherItems.debit, credit: journalVoucherItems.credit, rate: journalVoucherItems.exchangeRate, currency: journalVoucherItems.currency, status: journalVouchers.status, date: journalVouchers.date, id: journalVouchers.id }).from(journalVoucherItems)
          .innerJoin(journalVouchers, eq(journalVouchers.id, journalVoucherItems.voucherId))
          .where(and(eq(journalVouchers.isDeleted, 0), eq(journalVoucherItems.isDeleted, 0), eq(journalVoucherItems.detailedType, 'bank_account'), eq(journalVoucherItems.detailedId, bankId)));
        return rows.map(r => ({ ...r, net: fin(r.debit).subtract(fin(r.credit)), rial: fin(r.debit).subtract(fin(r.credit)).multiply(fin(r.rate ?? 1)).round(0) }));
      };
      const sum = (rows: Awaited<ReturnType<typeof bankRial>>, of: 'net' | 'rial') => rows.reduce((s, r) => s.add(r[of]), fin(0)).toNumber();
      const correctedRows = await bankRial(corrected);
      if (raised.status !== 200 || sum(correctedRows, 'net') !== 1000 || sum(correctedRows, 'rial') !== 950_000_000) problems.push(`the corrected account holds ${sum(correctedRows, 'net')} dollars worth ${sum(correctedRows, 'rial')}, expected 950,000,000`);
      const removed = await admin.del(`/api/accounting/bank-accounts/${corrected}`);
      if (removed.status !== 200 || sum(await bankRial(corrected), 'rial') !== 0) problems.push(`deleting the corrected account returned ${brief(removed)} and left ${sum(await bankRial(corrected), 'rial')} rials`);
      // its reversal points at the voucher's id, which may be the id of another account: that account still gets its own voucher
      await orm.insert(bankAccounts).values({ id: 9001, code: 'SAME-ID', title: 'Same id', type: 'bank', currency: 'USD', initialBalance: money(10), currentBalance: money(10), openingExchangeRate: money(RATE), accountId: acc['1004'], isActive: 1 });
      await orm.update(journalVouchers).set({ referenceId: 9001 }).where(eq(journalVouchers.referenceNumber, `CORR-V${number}`));
      await orm.transaction(tx => BankAccountService.issueTreasuryOpeningVoucher(9001, { tx }));
      if (sum(await bankRial(9001), 'rial') !== 10 * RATE) problems.push(`the account with the id of a reversed voucher opened with ${sum(await bankRial(9001), 'rial')} rials`);

      // 3) the balance moved on two days: each day is corrected on its own day, so a past balance sheet is right too
      const dated = await make('Two days', { openingDate: '2026-09-01' });
      await makeOldStyle(dated, 'approved');
      await VoucherService.createJournalVoucher({
        date: today, voucherType: 'adjustment', status: 'approved', description: 'raise as v12.6.3 posted it', referenceModule: 'treasury_opening', referenceId: dated, currency: 'USD',
        items: [openingRow(dated, 500, 1), capitalRow(500, 1)],
      });
      await orm.update(bankAccounts).set({ initialBalance: money(1500), currentBalance: money(1500) }).where(eq(bankAccounts.id, dated));
      const setDated = await put(dated, { openingExchangeRate: RATE });
      const upTo = (rows: Awaited<ReturnType<typeof bankRial>>, date: string) => sum(rows.filter(r => r.date <= date), 'rial');
      const datedRows = await bankRial(dated);
      if (setDated.status !== 200 || upTo(datedRows, '2026-10-01') !== 1000 * RATE || upTo(datedRows, today) !== 1500 * RATE) problems.push(`two days: ${upTo(datedRows, '2026-10-01')} rials on 2026-10-01 and ${upTo(datedRows, today)} today, expected ${1000 * RATE} and ${1500 * RATE}`);
      const corrections = [...new Set(datedRows.filter(r => r.status === 'draft').map(r => r.id))];
      await approve(corrections[0]);
      const partly = (await rateHealthVoucherIds()).map(id => datedRows.find(r => r.id === id)?.date);
      if (partly.length !== 1 || partly[0] !== today) problems.push(`with the first day corrected the health check lists vouchers of ${JSON.stringify(partly)}, expected the second day's only`);
      for (const id of corrections.slice(1)) await approve(id);
      if ((await rateHealthVoucherIds()).some(id => datedRows.some(r => r.id === id))) problems.push('the health check still lists a corrected account');
      const again = await put(dated, { openingExchangeRate: RATE });
      if (again.status !== 200 || (await bankRial(dated)).length !== datedRows.length) problems.push('the same rate after the approval wrote rows');

      // 4) a zeroed account that changes its currency keeps the old vouchers in the old currency
      const switched = await make('Dollar to euro');
      await approve((await bankRial(switched))[0].id);
      const zero = await put(switched, { initialBalance: 0 });
      const before = await bankRial(switched);
      const euro = await put(switched, { currency: 'EUR', openingExchangeRate: 1_000_000 });
      const after = await bankRial(switched);
      if (zero.status !== 200 || euro.status !== 200) problems.push(`the change of currency returned ${brief(zero)} and ${brief(euro)}`);
      if (after.length !== before.length || after.some(r => r.currency !== 'USD') || sum(after, 'rial') !== 0) problems.push(`the euro rate changed dollar rows: ${JSON.stringify(after)}`);
      const listed = (await admin.get('/api/accounting/bank-accounts')).body as Array<{ id: number; openingApproved?: unknown }>;
      if ((listed.find(b => b.id === switched)?.openingApproved ?? null) !== null) problems.push('the euro account shows dollars as its approved opening');

      // 5) the opening voucher of an account that is gone is still listed, without a pointer to a form that no longer opens
      const gone = await make('Deleted account');
      const goneVoucher = await makeOldStyle(gone, 'approved');
      await orm.update(bankAccounts).set({ isDeleted: 1 }).where(eq(bankAccounts.id, gone));
      const item = (await rateHealthItems()).find(i => i.voucherId === goneVoucher);
      if (!item || item.details.includes('Deleted account') || !item.details.includes('حذف شده')) problems.push(`the voucher of a deleted account is listed as ${JSON.stringify(item)}`);

      assertNoProblems(problems);
      return 'Split draft re-rated in place, a corrected voucher moved to the new rate and undone with the account, two days corrected each on its day, dollar vouchers untouched by a euro rate, and a deleted account named as deleted.';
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

      // 1) four rates at once on an approved voucher: every request answers, one correction stands and matches the stored rate
      const race = await make('Race');
      const raceVoucher = await makeOldStyle(race, 'approved');
      const answers = await Promise.all([800_000, 850_000, RATE, 950_000].map(openingExchangeRate => put(race, { openingExchangeRate })));
      const raceRows = await openingRows(race);
      const [{ rate: stored }] = await orm.select({ rate: bankAccounts.openingExchangeRate }).from(bankAccounts).where(eq(bankAccounts.id, race));
      if (answers.some(a => a.status !== 200)) problems.push(`parallel rates returned ${answers.map(brief).join(' | ')}`);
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

  const remittanceId = 'reg_remittance_voucher_in_rials_v12';
  if (shouldRun(remittanceId, 'voucher', 'currency', 'inventory')) {
    await runCase(results, remittanceId, 'v12: the voucher of a remittance or of waste is in rials like its cost, whatever the currency of the document, also when an older draft is written again', async () => inFiscalSandbox(async () => {
      const problems: string[] = [];
      for (const type of ['remittance', 'waste'] as const) {
        const [item] = await orm.insert(items).values({ type: 'raw_material', name: `${type} item`, code: `RIAL-${type}`, unit: 'kg', weightedAverageCost: money(1000), currentStock: 0 } as never).returning();
        const [doc] = await orm.insert(documents).values({ type, refNumber: `RIAL-${type}`, date: '2026-12-01 10:00:00', status: 'final', currency: 'USD', buyerName: 'x' } as never).returning();
        await orm.insert(documentItems).values({ documentId: doc.id, itemId: item.id, quantity: 5, unitPrice: money(0), discount: money(0) } as never);
        const check = async (when: string) => {
          await VoucherSyncService.syncWarehouseDocumentVoucher(doc.id, {});
          const [voucher] = await orm.select().from(journalVouchers).where(and(eq(journalVouchers.sourceDocumentId, doc.id), eq(journalVouchers.isDeleted, 0)));
          const rows = voucher ? await orm.select().from(journalVoucherItems).where(and(eq(journalVoucherItems.voucherId, voucher.id), eq(journalVoucherItems.isDeleted, 0))) : [];
          if (voucher?.currency !== 'IRR' || rows.length !== 2 || rows.some(r => r.currency !== 'IRR' || !fin(r.debit).add(fin(r.credit)).equals(5000))) problems.push(`${type}, ${when}: header ${String(voucher?.currency)}, rows ${JSON.stringify(rows.map(r => [r.debit, r.credit, r.currency, r.exchangeRate]))}`);
          return voucher?.id ?? 0;
        };
        const id = await check('first');
        await orm.update(journalVouchers).set({ currency: 'USD' }).where(eq(journalVouchers.id, id));
        await orm.update(journalVoucherItems).set({ currency: 'USD' }).where(eq(journalVoucherItems.voucherId, id));
        await check('an older dollar draft written again');
      }
      assertNoProblems(problems);
      return 'Both vouchers hold 5,000 rials in IRR rows under an IRR header, at first and after an older dollar draft was written again.';
    }));
  }

  const automaticId = 'reg_automatic_voucher_needs_foreign_rate_v12';
  if (shouldRun(automaticId, 'voucher', 'currency')) {
    await runCase(results, automaticId, 'v12: a voucher the app writes itself never stores a foreign row without a rate, at registration and when it is issued again', async () => inFiscalSandbox(async () => {
      const problems: string[] = [];
      const acc = await accountIdsByCode('1001', '4001');
      const today = await businessTodayIsoDate();
      const items = (exchangeRate?: number | string, currency = 'USD') => [
        { accountId: acc['1001'], debit: 10, credit: 0, currency, exchangeRate },
        { accountId: acc['4001'], debit: 0, credit: 10, currency, exchangeRate },
      ];
      const base = { date: today, description: 'automatic voucher', referenceModule: 'treasury', currency: 'USD' };
      const refusal = async (run: () => Promise<unknown>) => run().then(() => 'stored', (err: { code?: string; message: string }) => err.code ?? err.message);
      for (const rate of [undefined, 0, '-3']) {
        const code = await refusal(() => VoucherService.createJournalVoucher({ ...base, items: items(rate) }));
        if (code !== 'VOUCHER_ROW_RATE_REQUIRED') problems.push(`create with rate ${String(rate)}: ${code}`);
      }
      const good = await VoucherService.createJournalVoucher({ ...base, items: items(RATE) });
      const edit = await refusal(() => VoucherService.updateJournalVoucher(good.id, { items: items(undefined) }));
      if (edit !== 'VOUCHER_ROW_RATE_REQUIRED') problems.push(`re-issue without a rate: ${edit}`);
      const kept = await orm.select({ rate: journalVoucherItems.exchangeRate }).from(journalVoucherItems).where(and(eq(journalVoucherItems.voucherId, good.id), eq(journalVoucherItems.isDeleted, 0)));
      if (kept.length !== 2 || kept.some(r => fin(r.rate ?? 0).toNumber() !== RATE)) problems.push(`the refused re-issue left ${JSON.stringify(kept)}`);
      const rial = await VoucherService.createJournalVoucher({ ...base, currency: 'IRR', items: items(undefined, 'IRR') });
      if (!rial.id) problems.push('a rial voucher without a rate was refused');
      assertNoProblems(problems);
      return 'Missing, zero and negative rates refused with VOUCHER_ROW_RATE_REQUIRED at create and re-issue; rial rows need none.';
    }));
  }

  return results;
}
