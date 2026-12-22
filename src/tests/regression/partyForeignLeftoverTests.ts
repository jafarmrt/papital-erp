import { and, count, eq, inArray } from 'drizzle-orm';
import { orm } from '../../db/drizzle.js';
import { bankAccounts, customers, journalVoucherItems, journalVouchers } from '../../db/schema.js';
import { money } from '../../lib/money.js';
import { createTestCustomer } from '../fixtures/factories.js';
import { TestCaseResult } from '../types.js';
import { assertNoProblems, inFiscalSandbox, runCase, sandboxAdminClient, type ShouldRun } from './fiscalClosingTests.js';
import { brief } from './receiptsOnInvoicesV11Tests.js';
import { currencyWorld } from './settlementExchangeRoundingTests.js';

type Party = { id: number; name: string };
/** a listed row: the party, the currency and parts of its text */
type Wanted = [Party, string, string[]];
const MILLION = 1_000_000;

/**
 * v12: the health list of rials that settled foreign balances left on customers and suppliers (settlements before v12 and
 * receipts voided out of order), and the treasury totals beside it, one per currency.
 */
export async function runPartyForeignLeftoverTests(shouldRun: ShouldRun): Promise<TestCaseResult[]> {
  const results: TestCaseResult[] = [];

  const listId = 'reg_party_foreign_leftover_list_v12';
  if (shouldRun(listId, 'health', 'currency', 'settlement', 'treasury')) {
    await runCase(results, listId, 'v12: a customer or supplier whose foreign balance is settled but still holds rials (an old settlement, or a receipt voided after a later one) is listed in the health check with the manual voucher that corrects it; that voucher takes the party off the list and leaves its foreign and rial balances as they should be; settlements of today, open balances and differences paid in rials are not listed', async () => inFiscalSandbox(async () => {
      const problems: string[] = [];
      const admin = await sandboxAdminClient();
      const w = await currencyWorld(admin);
      const check = async () => {
        const res = await admin.get('/api/accounting/reports/health-check');
        if (res.status !== 200) throw new Error(`the health check returned ${brief(res)}`);
        const test = (res.body.tests as Array<{ id: string; status: string; count: number; message: string; items?: Array<{ title: string; subtitle?: string; details?: string }> }>).find(t => t.id === 'party_foreign_settled_leftover');
        if (!test) throw new Error('the health check has no party_foreign_settled_leftover check');
        if (test.count !== (test.items ?? []).length || test.status !== (test.count > 0 ? 'warning' : 'healthy')) problems.push(`count ${test.count}, status ${test.status}, ${(test.items ?? []).length} rows`);
        return test;
      };
      const expectListed = async (step: string, wanted: Wanted[], message: string[] = []) => {
        const test = await check();
        const left = [...(test.items ?? [])];
        for (const [party, currency, parts] of wanted) {
          const at = left.findIndex(i => i.title === party.name && String(i.subtitle).includes(currency));
          if (at < 0) { problems.push(`${step}: ${party.name} is not listed in ${currency}`); continue; }
          const text = String(left.splice(at, 1)[0].details);
          for (const x of parts.filter(part => !text.includes(part))) problems.push(`${step}: "${x}" is not in "${text}"`);
        }
        if (left.length > 0) problems.push(`${step}: also listed ${left.map(i => `${i.title} ${i.details}`).join(' / ')}`);
        for (const x of message.filter(part => !test.message.includes(part))) problems.push(`${step}: "${x}" is not in "${test.message}"`);
      };
      const foreign = (docType: 'invoice' | 'receipt', party: Party, price: number, exchangeRate: number, currency = 'USD') => w.doc(docType, party, price, 'final', { currency, exchangeRate });
      /** a settlement as v12.6.3 stored it: the party's row at the money's own rate and no exchange row */
      const old = async (type: 'receipt' | 'payment', party: Party, amount: number, rate: number, currency = 'USD') => {
        const { voucherId } = await w.money(type, party, amount, rate, currency);
        await orm.update(journalVoucherItems).set({ exchangeRate: money(rate) }).where(and(eq(journalVoucherItems.voucherId, voucherId), eq(journalVoucherItems.accountId, w.acc[type === 'receipt' ? '1201' : '3001'])));
        await orm.update(journalVoucherItems).set({ isDeleted: 1 }).where(and(eq(journalVoucherItems.voucherId, voucherId), inArray(journalVoucherItems.accountId, [w.acc['5201'], w.acc['7008']])));
        return voucherId;
      };

      // today's settlements, an open balance and an advance: nothing to list
      const settled = await createTestCustomer();
      await foreign('invoice', settled, 100, 500_000);
      await w.money('receipt', settled, 100, 600_000);
      const open = await createTestCustomer();
      await foreign('invoice', open, 100, 500_000);
      await w.money('receipt', open, 40, 600_000);
      await w.money('receipt', await createTestCustomer(), 70, 610_000);
      await expectListed('settlements of today', []);

      // old settlements: a gain of a customer who has a new open invoice, and a loss in euros of the same one
      const customer = await createTestCustomer();
      await foreign('invoice', customer, 100, 500_000);
      await old('receipt', customer, 100, 600_000);
      await foreign('invoice', customer, 30, 700_000);
      await foreign('invoice', customer, 10, 800_000, 'EUR');
      await old('receipt', customer, 10, 750_000, 'EUR');
      // a loss and a gain of two suppliers
      const dear = await createTestCustomer({ partyType: 'supplier' });
      await foreign('receipt', dear, 200, 500_000);
      await old('payment', dear, 200, 530_000);
      const cheap = await createTestCustomer({ partyType: 'supplier' });
      await foreign('receipt', cheap, 20, 600_000);
      await old('payment', cheap, 20, 550_000);
      // a receipt entered twice at two rates, the first one voided last: the second had gone on account at its own rate
      const twice = await createTestCustomer();
      await foreign('invoice', twice, 50, 500_000);
      const wrong = await w.money('receipt', twice, 50, 700_000);
      await w.money('receipt', twice, 50, 560_000);
      const voided = await admin.post(`/api/accounting/treasury/${wrong.id}/void`, { reason: 'wrong rate' });
      if (voided.status >= 300) throw new Error(`setup: the void returned ${brief(voided)}`);
      // the customer paid the difference in rials: nothing is left
      const paidUp = await createTestCustomer();
      await foreign('invoice', paidUp, 100, 600_000);
      await old('receipt', paidUp, 100, 500_000);
      const rials = await admin.post('/api/accounting/treasury', { type: 'receipt', method: 'bank_transfer', bankAccountId: w.bank, amount: 10 * MILLION, date: w.today, partyType: 'customer', partyId: paidUp.id, partyName: paidUp.name });
      if (rials.status !== 201) throw new Error(`setup: the rials of the difference returned ${brief(rials)}`);
      // the same with a rial invoice beside it: listed with the voucher that moves the difference to the rials already paid
      const mixed = await createTestCustomer();
      await foreign('invoice', mixed, 100, 600_000);
      await old('receipt', mixed, 100, 500_000);
      const mixedRials = await admin.post('/api/accounting/treasury', { type: 'receipt', method: 'bank_transfer', bankAccountId: w.bank, amount: 10 * MILLION, date: w.today, partyType: 'customer', partyId: mixed.id, partyName: mixed.name });
      if (mixedRials.status !== 201) throw new Error(`setup: the rials of the difference returned ${brief(mixedRials)}`);
      await w.doc('invoice', mixed, 50 * MILLION, 'final');
      // a gain in dollars and a loss of as many rials in euros are two leftovers, not none
      const evenly = await createTestCustomer();
      await foreign('invoice', evenly, 10, 500_000);
      await old('receipt', evenly, 10, 600_000);
      await foreign('invoice', evenly, 10, 800_000, 'EUR');
      await old('receipt', evenly, 10, 700_000, 'EUR');
      // a row without a rate says nothing about rials, and a deleted party takes no voucher: only counted
      const unrated = await createTestCustomer();
      await foreign('invoice', unrated, 10, 500_000);
      await old('receipt', unrated, 10, 1);
      const gone = await createTestCustomer();
      await foreign('invoice', gone, 10, 500_000);
      await old('receipt', gone, 10, 600_000);
      await orm.update(customers).set({ isDeleted: 1 }).where(eq(customers.id, gone.id));

      const before = await orm.select({ n: count() }).from(journalVouchers);
      const leftovers: Wanted[] = [
        [customer, 'USD', ['۱۰٬۰۰۰٬۰۰۰ ریال بستانکار مانده', '۱۲۰۱', '۱۰۰ دلار بدهکار با نرخ ۶۰۰٬۰۰۰؛', '۱۰۰ دلار بستانکار با نرخ ۵۰۰٬۰۰۰؛', '۵۲۰۱', '۱۰٬۰۰۰٬۰۰۰ ریال بستانکار.']],
        [customer, 'EUR', ['۵۰۰٬۰۰۰ ریال بدهکار مانده', '۱۰ یورو بدهکار با نرخ ۷۵۰٬۰۰۰؛', '۱۰ یورو بستانکار با نرخ ۸۰۰٬۰۰۰؛', '۷۰۰۸', '۵۰۰٬۰۰۰ ریال بدهکار.']],
        [dear, 'USD', ['۶٬۰۰۰٬۰۰۰ ریال بدهکار مانده', '۳۰۰۱', '۲۰۰ دلار بدهکار با نرخ ۵۰۰٬۰۰۰؛', '۲۰۰ دلار بستانکار با نرخ ۵۳۰٬۰۰۰؛', '۷۰۰۸']],
        [cheap, 'USD', ['۱٬۰۰۰٬۰۰۰ ریال بستانکار مانده', '۳۰۰۱', '۲۰ دلار بدهکار با نرخ ۶۰۰٬۰۰۰؛', '۲۰ دلار بستانکار با نرخ ۵۵۰٬۰۰۰؛', '۵۲۰۱']],
        [twice, 'USD', ['۳٬۰۰۰٬۰۰۰ ریال بستانکار مانده', '۵۰ دلار بدهکار با نرخ ۵۶۰٬۰۰۰؛', '۵۲۰۱']],
        [mixed, 'USD', ['۱۰٬۰۰۰٬۰۰۰ ریال بدهکار مانده', '۱۰۰ دلار بستانکار با نرخ ۶۰۰٬۰۰۰؛', 'ردیف سوم را به جای حساب تسعیر روی «۱۲۰۱']],
        [evenly, 'USD', ['۱٬۰۰۰٬۰۰۰ ریال بستانکار مانده']],
        [evenly, 'EUR', ['۱٬۰۰۰٬۰۰۰ ریال بدهکار مانده']],
      ];
      const counted = ['۱ حساب ارزی که ردیف بی نرخ دارد', '۱ حساب ارزی از طرف حساب‌های حذف‌شده'];
      await expectListed('leftovers', leftovers, counted);
      const after = await orm.select({ n: count() }).from(journalVouchers);
      if (after[0].n !== before[0].n) problems.push('the health check wrote a voucher');

      // the vouchers the list names, as a user with the permission enters them
      const correct = async (party: Party, account: '1201' | '3001', units: number, debitRate: number, creditRate: number, currency = 'USD', paidInRials = false) => {
        const rial = units * (debitRate - creditRate);
        const detail = { accountId: w.acc[account], detailedType: account === '1201' ? 'customer' : 'supplier', detailedId: party.id, detailedName: party.name, currency };
        const res = await admin.post('/api/accounting/vouchers', {
          date: w.today, description: `exchange difference of ${party.name}`, controlReason: 'exchange difference of an old settlement',
          items: [
            { ...detail, debit: units, credit: 0, exchangeRate: debitRate }, { ...detail, debit: 0, credit: units, exchangeRate: creditRate },
            { ...(paidInRials ? { ...detail, currency: 'IRR' } : { accountId: w.acc[rial > 0 ? '5201' : '7008'] }), debit: rial > 0 ? 0 : -rial, credit: rial > 0 ? rial : 0 },
          ],
        });
        if (res.status !== 201) problems.push(`the voucher of ${party.name} returned ${brief(res)}`);
      };
      await correct(customer, '1201', 100, 540_000, 500_000);
      await correct(customer, '1201', 10, 750_000, 800_000, 'EUR');
      await correct(dear, '3001', 200, 500_000, 530_000);
      await correct(cheap, '3001', 20, 600_000, 550_000);
      await correct(twice, '1201', 50, 560_000, 500_000);
      await correct(mixed, '1201', 100, 500_000, 600_000, 'USD', true);
      await correct(evenly, '1201', 10, 600_000, 500_000);
      await correct(evenly, '1201', 10, 700_000, 800_000, 'EUR');
      const rest: Wanted[] = [[customer, 'USD', ['۶٬۰۰۰٬۰۰۰ ریال بستانکار مانده', '۱۰۰ دلار بدهکار با نرخ ۵۶۰٬۰۰۰؛', '۱۰۰ دلار بستانکار با نرخ ۵۰۰٬۰۰۰؛']]];
      await expectListed('a part corrected', rest);
      await correct(customer, '1201', 100, 560_000, 500_000);
      await expectListed('after the vouchers', []);

      // the open invoice keeps its own rate, and nothing is left on the others in any currency
      const own = await w.balance(customer, '1201');
      if (own.amount !== 30 || own.rial !== 21 * MILLION) problems.push(`the customer with an open invoice has ${JSON.stringify(own)}`);
      await w.money('receipt', customer, 30, 720_000);
      const closed = await w.balance(customer, '1201');
      if (closed.amount !== 0 || closed.rial !== 0 || closed.exchange - own.exchange !== 600_000) problems.push(`its receipt leaves ${JSON.stringify(closed)} after ${JSON.stringify(own)}`);
      const owes = await w.balance(mixed, '1201', 'IRR');
      if (owes.amount !== 50 * MILLION || owes.exchange !== 0) problems.push(`the customer who paid the difference in rials has ${JSON.stringify(owes)}`);
      for (const [party, account] of [[dear, '3001'], [cheap, '3001'], [twice, '1201'], [evenly, '1201']] as const) {
        const b = await w.balance(party, account);
        const inRials = await w.balance(party, account, 'IRR');
        if (b.amount !== 0 || b.rial !== 0 || inRials.amount !== 0) problems.push(`${party.name} is left with ${JSON.stringify(b)} and ${inRials.amount} rials`);
      }
      assertNoProblems(problems);
      return 'Leftovers of customers and suppliers, gains and losses, are listed with their voucher and go with it; an open invoice keeps its rate.';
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
