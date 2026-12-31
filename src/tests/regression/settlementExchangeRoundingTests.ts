import { and, asc, eq, inArray } from 'drizzle-orm';
import { orm } from '../../db/drizzle.js';
import { journalVoucherItems, journalVouchers } from '../../db/schema.js';
import { fin } from '../../lib/financialDecimal.js';
import { createTestCustomer, createTestItem } from '../fixtures/factories.js';
import { TestCaseResult } from '../types.js';
import { accountIdsByCode, assertNoProblems, inFiscalSandbox, runCase, sandboxAdminClient, type ShouldRun } from './fiscalClosingTests.js';
import { brief, world } from './receiptsOnInvoicesV11Tests.js';

/**
 * The exchange difference with amounts that do not round: documents with VAT, a discount or two kinds of stock after an
 * advance, a return that closes the balance, large amounts and two currencies of one customer. Every row of a voucher is
 * rounded to the rial by itself, so the exchange row has to be read from the voucher's own rows; each voucher here balances
 * to the rial, also one that settles nothing (a rial off, its fiscal year could not be closed).
 */

type Party = { id: number; name: string };
const RATE = 612_345;
const PRICES = [10.33, 12.47, 15.89, 21.13, 33.33, 47.21, 58.99, 64.07];

export async function currencyWorld(admin: Awaited<ReturnType<typeof sandboxAdminClient>>) {
  const w = await world(admin);
  const acc = await accountIdsByCode('1004', '1201', '3001', '5201', '7008');
  const bankOf = new Map<string, number>();
  for (const currency of ['USD', 'EUR']) {
    const res = await admin.post('/api/accounting/bank-accounts', { type: 'bank', currency, accountId: acc['1004'], title: `${currency} account`, initialBalance: 1_000_000, openingExchangeRate: 400_000 });
    if (res.status !== 201) throw new Error(`setup: a ${currency} account returned ${brief(res)}`);
    bankOf.set(currency, Number(res.body.id));
  }
  const money = async (type: 'receipt' | 'payment', party: Party, amount: number, exchangeRate: number, currency = 'USD') => {
    const res = await admin.post('/api/accounting/treasury', {
      type, method: 'bank_transfer', bankAccountId: bankOf.get(currency), amount, currency, exchangeRate, date: w.today,
      partyType: type === 'receipt' ? 'customer' : 'supplier', partyId: party.id, partyName: party.name,
    });
    if (res.status !== 201) throw new Error(`setup: a ${type} of ${amount} ${currency} returned ${brief(res)}`);
    return { id: Number(res.body?.id), voucherId: Number(res.body?.voucherId) };
  };
  const document = (docType: 'proforma' | 'invoice' | 'receipt' | 'return', party: Party, items: object[], extra: object = {}) => admin.post('/api/documents', {
    docType, status: 'final', refNumber: 'auto', date: w.today, location: w.main, buyer_name: party.name, partyId: party.id,
    inOut: docType === 'invoice' ? 'out' : 'in', currency: 'USD', exchangeRate: RATE, items, ...extra,
  });
  /** the party's rows on an account: the currency amount, its rials, and the exchange rows of the party */
  const balance = async (party: Party, code: '1201' | '3001', currency = 'USD') => {
    const rows = await orm.select({ accountId: journalVoucherItems.accountId, debit: journalVoucherItems.debit, credit: journalVoucherItems.credit, currency: journalVoucherItems.currency, rate: journalVoucherItems.exchangeRate })
      .from(journalVoucherItems).innerJoin(journalVouchers, eq(journalVouchers.id, journalVoucherItems.voucherId))
      .where(and(eq(journalVouchers.isDeleted, 0), eq(journalVoucherItems.isDeleted, 0), eq(journalVoucherItems.detailedId, party.id), inArray(journalVoucherItems.detailedType, ['customer', 'supplier'])));
    const own = rows.filter(r => r.accountId === acc[code] && r.currency === currency);
    const net = (r: typeof rows[number]) => fin(r.debit).subtract(fin(r.credit));
    return {
      amount: own.reduce((s, r) => s.add(net(r)), fin(0)).round(4).toNumber(),
      rial: own.reduce((s, r) => s.add(net(r).multiply(fin(r.rate ?? 1)).round(0)), fin(0)).toNumber(),
      exchange: 0 - rows.filter(r => r.accountId === acc['5201'] || r.accountId === acc['7008']).reduce((s, r) => s.add(net(r)), fin(0)).toNumber(),
    };
  };
  return { ...w, acc, money, document, balance };
}

/** the live vouchers that are out of balance in rials, each row at its own rate, rounded by itself */
export async function outOfBalance(): Promise<string[]> {
  const all = await orm.select({ number: journalVouchers.voucherNumber, debit: journalVoucherItems.debit, credit: journalVoucherItems.credit, currency: journalVoucherItems.currency, rate: journalVoucherItems.exchangeRate })
    .from(journalVoucherItems).innerJoin(journalVouchers, eq(journalVouchers.id, journalVoucherItems.voucherId))
    .where(and(eq(journalVouchers.isDeleted, 0), eq(journalVoucherItems.isDeleted, 0))).orderBy(asc(journalVouchers.id));
  const off = new Map<number, number>();
  for (const r of all) off.set(r.number, (off.get(r.number) ?? 0) + fin(r.debit).subtract(fin(r.credit)).multiply(r.currency === 'IRR' ? 1 : fin(r.rate ?? 1)).round(0).toNumber());
  return [...off].filter(([, rials]) => rials !== 0).map(([number, rials]) => `voucher ${number} is ${rials} rials out of balance`);
}

export async function runSettlementExchangeRoundingTests(shouldRun: ShouldRun): Promise<TestCaseResult[]> {
  const results: TestCaseResult[] = [];

  const documentsId = 'reg_exchange_difference_document_rounding_v12';
  if (shouldRun(documentsId, 'documents', 'currency', 'settlement', 'vat')) {
    await runCase(results, documentsId, 'v12: an invoice with VAT or a discount, a purchase of two kinds of stock and a return with VAT that settle a foreign balance are stored whatever their amounts round to, and their vouchers balance to the rial', async () => inFiscalSandbox(async () => {
      const problems: string[] = [];
      const admin = await sandboxAdminClient();
      const w = await currencyWorld(admin);
      const product = await createTestItem({ type: 'product', stocks: { [w.main]: 50 }, weightedAverageCost: 1000 });
      const stored = (step: string, res: Awaited<ReturnType<typeof w.document>>) => {
        if (res.status >= 300) problems.push(`${step}: ${brief(res)}`);
        return Number(res.body?.docId ?? res.body?.id);
      };
      for (const price of PRICES) {
        for (const [name, line, extra] of [['a discount', { discount: 1.27 }, {}], ['VAT', {}, { vatPercent: 10 }]] as const) {
          const customer = await createTestCustomer();
          await w.money('receipt', customer, 5, 500_000);
          stored(`an invoice of ${price} with ${name}`, await w.document('invoice', customer, [{ itemId: w.item.id, quantity: 1, unit_price: price, ...line }], extra));
          const { exchange } = await w.balance(customer, '1201');
          // the advance of 5 dollars was received 112,345 rials below the invoice's rate; the rest is rounding
          if (Math.abs(exchange + 5 * 112_345) > 3) problems.push(`an invoice of ${price} with ${name} has an exchange difference of ${exchange}`);
        }
        const supplier = await createTestCustomer({ partyType: 'supplier' });
        await w.money('payment', supplier, 5, 500_000);
        stored(`a purchase of ${price} and 7.11`, await w.document('receipt', supplier, [{ itemId: w.item.id, quantity: 1, unit_price: price }, { itemId: product.id, quantity: 1, unit_price: 7.11 }]));

        // two invoices, the average received for the first, and the second one with VAT returned: nothing is left
        const back = await createTestCustomer();
        await w.document('invoice', back, [{ itemId: w.item.id, quantity: 1, unit_price: 40 }], { exchangeRate: 500_000 });
        const sold = stored(`an invoice of ${price} with VAT to return`, await w.document('invoice', back, [{ itemId: w.item.id, quantity: 1, unit_price: price }], { vatPercent: 10 }));
        await w.money('receipt', back, 40, 560_000);
        stored(`a return of ${price} with VAT`, await w.document('return', back, [{ itemId: w.item.id, quantity: 1, unit_price: price }], { returnOfDocumentId: sold }));
        const left = await w.balance(back, '1201');
        if (left.amount !== 0 || left.rial !== 0) problems.push(`after a return of ${price} with VAT the customer has ${JSON.stringify(left)}`);
      }

      // an advance at the invoice's own rate: no exchange row, whatever the VAT rounds to
      for (const price of PRICES) {
        const customer = await createTestCustomer();
        await w.money('receipt', customer, 5, RATE);
        stored(`an invoice of ${price} at the advance's rate`, await w.document('invoice', customer, [{ itemId: w.item.id, quantity: 1, unit_price: price }], { vatPercent: 10 }));
        const same = await w.balance(customer, '1201');
        if (same.exchange !== 0) problems.push(`an invoice of ${price} at the advance's own rate has an exchange difference of ${same.exchange}`);
      }

      // nothing to settle: a customer without an advance, a buyer the app does not know, and an amount above 10,000 units
      const discounted = (price: number) => [{ itemId: w.item.id, quantity: 1, unit_price: price, discount: 1.27 }];
      for (const price of [...PRICES, 45_678.91, 98_765.43]) {
        const customer = await createTestCustomer();
        const sold = stored(`an invoice of ${price} without an advance`, await w.document('invoice', customer, discounted(price), { vatPercent: 10 }));
        const { exchange } = await w.balance(customer, '1201');
        if (Math.abs(exchange) > 3 || (price < 10_000 && exchange !== 0)) problems.push(`an invoice of ${price} without an advance has an exchange row of ${exchange}`);
        stored('its return', await w.document('return', customer, [{ itemId: w.item.id, quantity: 1, unit_price: fin(price).subtract(1.27).toNumber() }], { returnOfDocumentId: sold }));
        stored(`an invoice of ${price} to an unknown buyer`, await w.document('invoice', customer, discounted(price), { vatPercent: 10, partyId: undefined, buyer_name: `Walk-in ${price}` }));
      }
      problems.push(...await outOfBalance());
      assertNoProblems(problems);
      return `${PRICES.length} amounts, each with a discount, VAT, two kinds of stock and a return: every voucher is stored and balances to the rial.`;
    }));
  }

  const edgesId = 'reg_exchange_difference_large_partial_two_currencies_v12';
  if (shouldRun(edgesId, 'treasury', 'documents', 'currency', 'settlement')) {
    await runCase(results, edgesId, 'v12: amounts above 10,000 units settle within a few rials and balance, a part return keeps the sale\'s rate, and the dollars and euros of one customer are two balances', async () => inFiscalSandbox(async () => {
      const problems: string[] = [];
      const admin = await sandboxAdminClient();
      const w = await currencyWorld(admin);
      const sell = async (party: Party, price: number, exchangeRate: number, extra: object = {}) => {
        const res = await w.document('invoice', party, [{ itemId: w.item.id, quantity: 1, unit_price: price }], { exchangeRate, ...extra });
        if (res.status >= 300) throw new Error(`setup: an invoice of ${price} returned ${brief(res)}`);
        return Number(res.body?.docId ?? res.body?.id);
      };

      // 1) 123,456.78 dollars in three receipts: a rate of four decimals cannot hit every rial, the voucher still balances
      const large = await createTestCustomer();
      await sell(large, 100_000.55, 500_123);
      await sell(large, 23_456.23, 611_777);
      for (const [amount, rate] of [[40_000.01, 600_001], [50_000.99, 590_009], [33_455.78, 577_777]]) await w.money('receipt', large, amount, rate);
      const rest = await w.balance(large, '1201');
      if (rest.amount !== 0 || Math.abs(rest.rial) > 10) problems.push(`the large balance ends at ${JSON.stringify(rest)}`);

      // 2) two sales of two units each at two rates; one unit of the second comes back at its own rate and the rest keeps its worth
      const part = await createTestCustomer();
      await sell(part, 100, 500_000);
      const second = await w.document('invoice', part, [{ itemId: w.item.id, quantity: 2, unit_price: 50 }], { exchangeRate: 600_000 });
      const returned = await w.document('return', part, [{ itemId: w.item.id, quantity: 1, unit_price: 50 }], { exchangeRate: 600_000, returnOfDocumentId: Number(second.body?.docId ?? second.body?.id) });
      if (returned.status >= 300) throw new Error(`setup: a part return returned ${brief(returned)}`);
      const kept = await w.balance(part, '1201');
      if (JSON.stringify(kept) !== JSON.stringify({ amount: 150, rial: 80_000_000, exchange: 0 })) problems.push(`after a part return: ${JSON.stringify(kept)}`);

      // 3) a dollar and a euro invoice: a dollar receipt does not touch the euros
      const both = await createTestCustomer();
      await sell(both, 100, 500_000);
      await sell(both, 80, 700_000, { currency: 'EUR' });
      await w.money('receipt', both, 100, 550_000);
      const [usd, eur] = [await w.balance(both, '1201'), await w.balance(both, '1201', 'EUR')];
      if (usd.amount !== 0 || usd.rial !== 0 || usd.exchange !== 5_000_000 || eur.amount !== 80 || eur.rial !== 56_000_000) problems.push(`dollars ${JSON.stringify(usd)}, euros ${JSON.stringify(eur)}`);
      await w.money('receipt', both, 80, 650_000, 'EUR');
      const closed = await w.balance(both, '1201', 'EUR');
      if (JSON.stringify(closed) !== JSON.stringify({ amount: 0, rial: 0, exchange: 1_000_000 })) problems.push(`the euros end at ${JSON.stringify(closed)}`);

      problems.push(...await outOfBalance());
      assertNoProblems(problems);
      return `A large balance ends ${rest.rial} rials from zero, a part return keeps the sale's rate, and two currencies stay apart.`;
    }));
  }

  return results;
}
