import { and, asc, eq, inArray } from 'drizzle-orm';
import { orm } from '../../db/drizzle.js';
import { bankAccounts, journalVoucherItems, journalVouchers } from '../../db/schema.js';
import { businessTodayIsoDate } from '../../lib/businessClock.js';
import { fin } from '../../lib/financialDecimal.js';
import { money } from '../../lib/money.js';
import { FinancialHealthService } from '../../services/accounting/financialHealth.service.js';
import { VoucherService } from '../../services/accounting/voucher.service.js';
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

async function rateHealthVoucherIds(): Promise<number[]> {
  const report = await FinancialHealthService.runHealthCheck();
  return (report.tests.find(t => t.id === 'voucher_foreign_rows_without_rate')?.items ?? []).map(i => Number(i.linkId));
}

/** An opening voucher as v12.6.3 stored it: the dollar rows at rate 1, no rate on the account */
async function makeOldStyle(bankId: number, status: 'draft' | 'approved'): Promise<number> {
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
      const listed = (await admin.get('/api/accounting/bank-accounts')).body as Array<{ id: number; openingExchangeRate?: number | null; openingApproved?: { amount: number; rial: number } | null; syncStatus?: string }>;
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
      const listed = (await admin.get('/api/accounting/bank-accounts')).body as Array<{ id: number; ledgerBalance?: number; currentBalance?: number; syncStatus?: string; openingApproved?: { amount: number; rial: number } | null }>;
      const card = listed.find(b => b.id === bank);
      if (card?.ledgerBalance !== 1000 || card?.currentBalance !== 1000 || card?.syncStatus !== 'synced') problems.push(`the bank card shows ${JSON.stringify(card)}`);
      if (card?.openingApproved?.amount !== 1000 || card.openingApproved.rial !== 1000 * RATE) problems.push(`the approved part is ${JSON.stringify(card?.openingApproved)}, expected 1,000 dollars worth ${1000 * RATE}`);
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
