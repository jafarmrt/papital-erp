import { and, count, eq } from 'drizzle-orm';
import { orm } from '../../db/drizzle.js';
import { bankAccounts, journalVoucherItems, journalVouchers } from '../../db/schema.js';
import { createTestCustomer } from '../fixtures/factories.js';
import { TestCaseResult } from '../types.js';
import { assertNoProblems, inFiscalSandbox, runCase, sandboxAdminClient, type ShouldRun } from './fiscalClosingTests.js';
import { brief } from './receiptsOnInvoicesV11Tests.js';
import { currencyWorld } from './settlementExchangeRoundingTests.js';

type Party = { id: number; name: string };
const MILLION = 1_000_000;

/**
 * v12: the health list of rials that settled foreign balances left on customers and suppliers (settlements before v12 and
 * receipts voided out of order), and the treasury totals beside it, one per currency.
 */
export async function runPartyForeignLeftoverTests(shouldRun: ShouldRun): Promise<TestCaseResult[]> {
  const results: TestCaseResult[] = [];

  const listId = 'reg_party_foreign_leftover_list_v12';
  if (shouldRun(listId, 'health', 'currency', 'settlement', 'treasury')) {
    await runCase(results, listId, 'v12: a customer or supplier whose foreign balance is settled but still holds rials (an old settlement, or a receipt voided after a later one) is listed in the health check with the manual voucher that corrects it, changes nothing by itself, and leaves the list with that voucher; settled and open balances of today are not listed', async () => inFiscalSandbox(async () => {
      const problems: string[] = [];
      const admin = await sandboxAdminClient();
      const w = await currencyWorld(admin);
      const listed = async () => {
        const res = await admin.get('/api/accounting/reports/health-check');
        if (res.status !== 200) throw new Error(`the health check returned ${brief(res)}`);
        const test = (res.body.tests as Array<{ id: string; status: string; count: number; items?: Array<{ title: string; subtitle?: string; details?: string }> }>).find(t => t.id === 'party_foreign_settled_leftover');
        if (!test) throw new Error('the health check has no party_foreign_settled_leftover check');
        if (test.count !== (test.items ?? []).length || test.status !== (test.count > 0 ? 'warning' : 'healthy')) problems.push(`count ${test.count}, status ${test.status}, ${(test.items ?? []).length} rows`);
        return new Map((test.items ?? []).map(i => [i.title, `${i.subtitle} ${i.details}`]));
      };
      const expectListed = async (step: string, wanted: Array<[Party, string[]]>) => {
        const now = await listed();
        for (const [party, parts] of wanted) {
          const text = now.get(party.name);
          if (text === undefined) problems.push(`${step}: ${party.name} is not listed`);
          else for (const p of parts.filter(x => !text.includes(x))) problems.push(`${step}: «${p}» is not in «${text}»`);
        }
        const names = new Set(wanted.map(([p]) => p.name));
        for (const name of now.keys()) if (!names.has(name)) problems.push(`${step}: ${name} is listed`);
      };
      const usd = (docType: 'invoice' | 'receipt', party: Party, price: number, exchangeRate: number) => w.doc(docType, party, price, 'final', { currency: 'USD', exchangeRate });
      /** the settlement as v12.6.3 stored it: the party's row at the money's own rate and no exchange row */
      const asBefore = async (voucherId: number, account: '1201' | '3001', rate: number) => {
        await orm.update(journalVoucherItems).set({ exchangeRate: String(rate) }).where(and(eq(journalVoucherItems.voucherId, voucherId), eq(journalVoucherItems.accountId, w.acc[account])));
        for (const code of ['5201', '7008'] as const) {
          await orm.update(journalVoucherItems).set({ isDeleted: 1 }).where(and(eq(journalVoucherItems.voucherId, voucherId), eq(journalVoucherItems.accountId, w.acc[code])));
        }
      };

      // today's settlements, an open balance and an advance: nothing to list
      const settled = await createTestCustomer();
      await usd('invoice', settled, 100, 500_000);
      await w.money('receipt', settled, 100, 600_000);
      const open = await createTestCustomer();
      await usd('invoice', open, 100, 500_000);
      await w.money('receipt', open, 40, 600_000);
      await w.money('receipt', await createTestCustomer(), 70, 610_000);
      await expectListed('settlements of today', []);

      // old settlements: a customer with a gain nobody posted, then a new open invoice; a supplier with a loss
      const customer = await createTestCustomer();
      await usd('invoice', customer, 100, 500_000);
      await asBefore((await w.money('receipt', customer, 100, 600_000)).voucherId, '1201', 600_000);
      await usd('invoice', customer, 30, 700_000);
      const supplier = await createTestCustomer({ partyType: 'supplier' });
      await usd('receipt', supplier, 200, 500_000);
      await asBefore((await w.money('payment', supplier, 200, 530_000)).voucherId, '3001', 530_000);

      // a receipt entered twice at two rates, the first one voided last: the second had gone on account at its own rate
      const twice = await createTestCustomer();
      await usd('invoice', twice, 50, 500_000);
      const wrong = await w.money('receipt', twice, 50, 700_000);
      await w.money('receipt', twice, 50, 560_000);
      const voided = await admin.post(`/api/accounting/treasury/${wrong.id}/void`, { reason: 'wrong rate' });
      if (voided.status >= 300) throw new Error(`setup: the void returned ${brief(voided)}`);

      // a row without a rate says nothing about rials; its own list has it
      const unrated = await createTestCustomer();
      await usd('invoice', unrated, 10, 500_000);
      await asBefore((await w.money('receipt', unrated, 10, 600_000)).voucherId, '1201', 1);

      const before = await orm.select({ n: count() }).from(journalVouchers);
      await expectListed('leftovers', [
        [customer, ['USD', '۱۰٬۰۰۰٬۰۰۰ ریال بستانکار مانده', '۱۲۰۱', 'بدهکار و در', '۵۲۰۱']],
        [supplier, ['USD', '۶٬۰۰۰٬۰۰۰ ریال بدهکار مانده', '۳۰۰۱', 'بستانکار و در', '۷۰۰۸']],
        [twice, ['۳٬۰۰۰٬۰۰۰ ریال بستانکار مانده', '۵۲۰۱']],
      ]);
      const after = await orm.select({ n: count() }).from(journalVouchers);
      if (after[0].n !== before[0].n) problems.push('the health check wrote a voucher');

      // the voucher the list names, as a user with the permission enters it
      const correct = async (party: Party, account: '1201' | '3001', exchange: '5201' | '7008', amount: number) => {
        const debitParty = exchange === '5201';
        const row = (accountId: number, debit: boolean, extra: object = {}) => ({ accountId, debit: debit ? amount : 0, credit: debit ? 0 : amount, ...extra });
        const res = await admin.post('/api/accounting/vouchers', {
          date: w.today, description: `exchange difference of ${party.name}`, controlReason: 'exchange difference of an old settlement',
          items: [row(w.acc[account], debitParty, { detailedType: account === '1201' ? 'customer' : 'supplier', detailedId: party.id, detailedName: party.name }), row(w.acc[exchange], !debitParty)],
        });
        if (res.status !== 201) problems.push(`the voucher of ${party.name} returned ${brief(res)}`);
      };
      await correct(customer, '1201', '5201', 4 * MILLION);
      await expectListed('a part corrected', [[customer, ['۶٬۰۰۰٬۰۰۰ ریال بستانکار مانده']], [supplier, []], [twice, []]]);
      await correct(customer, '1201', '5201', 6 * MILLION);
      await correct(supplier, '3001', '7008', 6 * MILLION);
      await correct(twice, '1201', '5201', 3 * MILLION);
      await expectListed('after the vouchers', []);
      assertNoProblems(problems);
      return 'Two old settlements and a receipt voided out of order are listed with their voucher, and leave the list with it.';
    }));
  }

  const totalsId = 'reg_treasury_totals_per_currency_v12';
  if (shouldRun(totalsId, 'treasury', 'currency', 'reconciliation')) {
    await runCase(results, totalsId, 'v12: the reconciliation report of treasury accounts totals each currency by itself, so a difference of 500 dollars is never added to rials', async () => inFiscalSandbox(async () => {
      const problems: string[] = [];
      const admin = await sandboxAdminClient();
      const w = await currencyWorld(admin);
      const report = async () => {
        const res = await admin.get('/api/accounting/banks/reconciliation-report');
        if (res.status !== 200) throw new Error(`the reconciliation report returned ${brief(res)}`);
        return res.body.report as { totalDiscrepancy: number; totalCashAndBankTreasury: number; totalsByCurrency: Array<{ currency: string; ledger: number; treasury: number; discrepancy: number }>; accounts: Array<{ currency: string; treasuryBalance: number; discrepancy: number }> };
      };
      const start = await report();
      const [usd] = await orm.select({ id: bankAccounts.id }).from(bankAccounts).where(eq(bankAccounts.currency, 'USD'));
      for (const [bankAccountId, amount, currency] of [[usd.id, 500, 'USD'], [w.bank, 2 * MILLION, 'IRR']] as const) {
        const res = await admin.post('/api/accounting/treasury', {
          type: 'receipt', method: 'bank_transfer', amount, currency, exchangeRate: currency === 'USD' ? 600_000 : undefined, bankAccountId, date: w.today,
          partyType: 'customer', partyId: w.customer.id, partyName: w.customer.name, createVoucher: false,
        });
        if (res.status !== 201) throw new Error(`setup: a receipt without a voucher returned ${brief(res)}`);
      }
      const now = await report();
      const of = (r: typeof now, currency: string) => r.totalsByCurrency.find(t => t.currency === currency) ?? { ledger: 0, treasury: 0, discrepancy: 0 };
      for (const [currency, amount] of [['USD', 500], ['IRR', 2 * MILLION], ['EUR', 0]] as const) {
        const moved = of(now, currency).treasury - of(start, currency).treasury;
        const differs = of(now, currency).discrepancy - of(start, currency).discrepancy;
        if (moved !== amount || differs !== amount) problems.push(`the ${currency} total moved by ${moved} and its difference by ${differs}, not ${amount}`);
        const sum = now.accounts.filter(a => a.currency === currency).reduce((s, a) => s + a.treasuryBalance, 0);
        if (Math.abs(sum - of(now, currency).treasury) > 0.0001) problems.push(`the ${currency} total is ${of(now, currency).treasury}, its accounts have ${sum}`);
      }
      if (now.totalDiscrepancy !== of(now, 'IRR').discrepancy || now.totalCashAndBankTreasury !== of(now, 'IRR').treasury) problems.push(`the rial totals are ${now.totalDiscrepancy} and ${now.totalCashAndBankTreasury}`);
      if (now.totalsByCurrency[0]?.currency !== 'IRR') problems.push('the rial total is not the first');
      assertNoProblems(problems);
      return 'Dollars, euros and rials have their own totals; the old three fields are the rial accounts.';
    }));
  }

  return results;
}
