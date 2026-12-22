import { and, eq, inArray } from 'drizzle-orm';
import { orm } from '../../db/drizzle.js';
import { bankAccounts, journalVoucherItems, treasuryTransactions } from '../../db/schema.js';
import { fin } from '../../lib/financialDecimal.js';
import { createTestCustomer } from '../fixtures/factories.js';
import { TestCaseResult } from '../types.js';
import { assertNoProblems, inFiscalSandbox, runCase, sandboxAdminClient, type ShouldRun } from './fiscalClosingTests.js';
import { brief, codeOf } from './receiptsOnInvoicesV11Tests.js';
import { currencyWorld, outOfBalance } from './settlementExchangeRoundingTests.js';

/**
 * v12: rial money on a foreign balance. A customer who owes dollars and pays rials, and a foreign supplier paid in rials,
 * could be recorded only as a rial row beside an open dollar debt. Now the rial row carries the currency it settles and the
 * agreed rate: the bank moves in rials, the party in dollars, the document counts dollars, and the difference with the
 * document's rate is an exchange gain or loss.
 */

type Party = { id: number; name: string };

async function rialWorld(admin: Awaited<ReturnType<typeof sandboxAdminClient>>) {
  const w = await currencyWorld(admin);
  const foreignDoc = (docType: 'invoice' | 'receipt', party: Party, price: number, exchangeRate: number) =>
    w.doc(docType, party, price, 'final', { currency: 'USD', exchangeRate });
  const pay = (party: Party, amount: number, settlementRate: number | undefined, extra: Record<string, unknown> = {}, type: 'receipt' | 'payment' = 'receipt') =>
    admin.post('/api/accounting/treasury', {
      type, method: 'bank_transfer', bankAccountId: w.bank, amount, date: w.today, partyType: type === 'receipt' ? 'customer' : 'supplier',
      partyId: party.id, partyName: party.name, settlementCurrency: 'USD', settlementRate, ...extra,
    });
  const bankBalance = async () => fin((await orm.select({ balance: bankAccounts.currentBalance }).from(bankAccounts).where(eq(bankAccounts.id, w.bank)))[0].balance).toNumber();
  const rowsOf = async (voucherId: number) => (await orm.select().from(journalVoucherItems)
    .where(and(eq(journalVoucherItems.voucherId, voucherId), eq(journalVoucherItems.isDeleted, 0))).orderBy(journalVoucherItems.rowOrder))
    .map(r => ({ accountId: r.accountId, debit: fin(r.debit).toNumber(), credit: fin(r.credit).toNumber(), currency: r.currency, rate: fin(r.exchangeRate ?? 1).toNumber() }));
  return { ...w, foreignDoc, pay, bankBalance, rowsOf };
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export async function runRialSettlementTests(shouldRun: ShouldRun): Promise<TestCaseResult[]> {
  const results: TestCaseResult[] = [];

  const settleId = 'reg_rial_settlement_of_foreign_document_v12';
  if (shouldRun(settleId, 'treasury', 'documents', 'currency', 'settlement')) {
    await runCase(results, settleId, 'v12: rials received for a dollar invoice (or paid for a dollar purchase) at an agreed rate settle it in dollars, the bank moves in rials, the difference with the invoice\'s rate is an exchange gain or loss, its parts are changed in dollars, and a void takes all of it back', async () => inFiscalSandbox(async () => {
      const problems: string[] = [];
      const admin = await sandboxAdminClient();
      const w = await rialWorld(admin);
      const check = (step: string, actual: unknown, wanted: unknown) => {
        if (!same(actual, wanted)) problems.push(`${step}: ${JSON.stringify(actual)} instead of ${JSON.stringify(wanted)}`);
      };

      // 1,000 dollars invoiced at 600,000 and paid with 650,000,000 rials at 650,000
      const customer = await createTestCustomer();
      const invoice = await w.foreignDoc('invoice', customer, 1000, 600_000);
      const before = await w.bankBalance();
      const receipt = await w.pay(customer, 650_000_000, 650_000, { allocations: [{ documentId: invoice, amount: 1000 }] });
      if (receipt.status !== 201) throw new Error(`the rial receipt returned ${brief(receipt)}`);
      const receiptId = Number(receipt.body.id);
      check('the row', [receipt.body.currency, receipt.body.amount, receipt.body.settlementCurrency, receipt.body.settlementRate, receipt.body.settlementAmount, receipt.body.documentId], ['IRR', 650_000_000, 'USD', 650_000, 1000, null]);
      const bankLedger = (await orm.select({ accountId: bankAccounts.accountId }).from(bankAccounts).where(eq(bankAccounts.id, w.bank)))[0].accountId;
      check('its voucher', await w.rowsOf(Number(receipt.body.voucherId)), [
        { accountId: bankLedger, debit: 650_000_000, credit: 0, currency: 'IRR', rate: 1 },
        { accountId: w.acc['1201'], debit: 0, credit: 1000, currency: 'USD', rate: 600_000 },
        { accountId: w.acc['5201'], debit: 0, credit: 50_000_000, currency: 'IRR', rate: 1 },
      ]);
      check('the bank', (await w.bankBalance()) - before, 650_000_000);
      check('the customer', await w.balance(customer, '1201'), { amount: 0, rial: 0, exchange: 50_000_000 });
      const paid = await w.state(invoice);
      check('the invoice', [paid.paid, paid.remaining, paid.parts.map(p => p.amount)], [1000, 0, [1000]]);

      // the list shows the units in the invoice's currency, and the window changes them in it
      const listed = await admin.get(`/api/accounting/treasury?q=${receipt.body.transactionNumber}`);
      const row = (Array.isArray(listed.body) ? listed.body : listed.body?.data ?? []).find((t: { id: number }) => t.id === receiptId);
      check('the listed row', [row?.amount, row?.settlementCurrency, row?.settlementRate, row?.settlementAmount, row?.allocatedAmount], [650_000_000, 'USD', 650_000, 1000, 1000]);
      const second = await w.foreignDoc('invoice', customer, 400, 620_000);
      const options = await admin.get(`/api/documents/settlement-options?treasuryId=${receiptId}`);
      const offered = (Array.isArray(options.body) ? options.body : options.body?.data ?? []) as Array<{ id: number; currency: string; allocatedHere: number }>;
      check('the invoices offered to the row', offered.map(o => [o.id, o.currency, o.allocatedHere]), [[invoice, 'USD', 1000], [second, 'USD', 0]]);
      const over = await admin.put(`/api/accounting/treasury/${receiptId}/allocations`, { allocations: [{ documentId: invoice, amount: 700 }, { documentId: second, amount: 400 }] });
      if (over.status !== 422 || codeOf(over) !== 'SETTLEMENT_ALLOCATION_EXCEEDS_SOURCE') problems.push(`1,100 dollars of a receipt of 1,000 returned ${brief(over)}`);
      const moved = await admin.put(`/api/accounting/treasury/${receiptId}/allocations`, { allocations: [{ documentId: invoice, amount: 700 }, { documentId: second, amount: 300 }] });
      if (moved.status !== 200) problems.push(`the parts of 700 and 300 dollars returned ${brief(moved)}`);
      else check('the parts', [moved.body?.amount ?? moved.body?.data?.amount, moved.body?.unallocated ?? moved.body?.data?.unallocated], [1000, 0]);
      check('the two invoices', [(await w.state(invoice)).remaining, (await w.state(second)).remaining], [300, 100]);
      const relink = await admin.put(`/api/accounting/treasury/${receiptId}/document`, { documentId: second });
      if (relink.status !== 409) problems.push(`the whole rial row was linked to one invoice: ${brief(relink)}`);

      // the void gives the customer both debts back, and the invoices are open again
      const voided = await admin.post(`/api/accounting/treasury/${receiptId}/void`, { reason: 'wrong customer' });
      if (voided.status >= 300) problems.push(`the void returned ${brief(voided)}`);
      check('the bank after the void', (await w.bankBalance()) - before, 0);
      check('the customer after the void', await w.balance(customer, '1201'), { amount: 1400, rial: 848_000_000, exchange: 0 });
      check('the invoices after the void', [(await w.state(invoice)).remaining, (await w.state(second)).remaining], [1000, 400]);
      const [reversal] = await orm.select().from(treasuryTransactions).where(eq(treasuryTransactions.reversalOfId, receiptId));
      check('the reversal', [reversal?.settlementCurrency, reversal?.settlementAmount], [null, null]);

      // a purchase of 800 dollars at 500,000, half paid in rials at 540,000: a loss of 40,000 a dollar
      const supplier = await createTestCustomer({ partyType: 'supplier' });
      const purchase = await w.foreignDoc('receipt', supplier, 800, 500_000);
      await w.receipt(500_000_000);
      const payment = await w.pay(supplier, 216_000_000, 540_000, { allocations: [{ documentId: purchase, amount: 400 }] }, 'payment');
      if (payment.status !== 201) problems.push(`the rial payment returned ${brief(payment)}`);
      check('the supplier', await w.balance(supplier, '3001'), { amount: -400, rial: -200_000_000, exchange: -16_000_000 });
      check('the purchase', (await w.state(purchase)).remaining, 400);

      // rials taken on account in dollars, used by an invoice of a later rate
      const early = await createTestCustomer();
      const advance = await w.pay(early, 300_000_000, 600_000);
      if (advance.status !== 201) problems.push(`the advance returned ${brief(advance)}`);
      check('the advance', await w.balance(early, '1201'), { amount: -500, rial: -300_000_000, exchange: 0 });
      await w.foreignDoc('invoice', early, 500, 640_000);
      check('the customer who paid early', await w.balance(early, '1201'), { amount: 0, rial: 0, exchange: -20_000_000 });

      problems.push(...await outOfBalance());
      assertNoProblems(problems);
      return 'A dollar invoice and a dollar purchase settled with rials: dollars on the party and the document, rials in the bank, the difference in 5201/7008, and nothing left after the void.';
    }));
  }

  const refusedId = 'reg_rial_settlement_refusals_v12';
  if (shouldRun(refusedId, 'treasury', 'currency', 'settlement')) {
    await runCase(results, refusedId, 'v12: rial money on a foreign balance needs a currency, a rate above one rial, a known customer or supplier, a rial account and a voucher; anything else is refused with nothing saved', async () => inFiscalSandbox(async () => {
      const problems: string[] = [];
      const admin = await sandboxAdminClient();
      const w = await rialWorld(admin);
      const invoice = await w.foreignDoc('invoice', w.customer, 1000, 600_000);
      const usd = (await orm.select({ id: bankAccounts.id }).from(bankAccounts).where(eq(bankAccounts.currency, 'USD')))[0].id;
      const refused: Array<[string, string, number | undefined, Record<string, unknown>]> = [
        ['no rate', 'TREASURY_SETTLEMENT_RATE_REQUIRED', undefined, {}],
        ['a rate of one rial', 'TREASURY_SETTLEMENT_RATE_REQUIRED', 1, {}],
        ['an unknown currency', 'TREASURY_SETTLEMENT_CURRENCY_INVALID', 650_000, { settlementCurrency: 'JPY' }],
        ['a rate without a currency', 'TREASURY_SETTLEMENT_CURRENCY_INVALID', 650_000, { settlementCurrency: undefined }],
        ['no party id', 'TREASURY_SETTLEMENT_PARTY_REQUIRED', 650_000, { partyId: undefined }],
        ['a personnel', 'TREASURY_SETTLEMENT_PARTY_REQUIRED', 650_000, { partyType: 'personnel', partyId: 1, purpose: 'advance' }],
        ['a direct link', 'TREASURY_SETTLEMENT_WITH_DOCUMENT', 650_000, { documentId: invoice }],
        ['no voucher', 'TREASURY_SETTLEMENT_VOUCHER_REQUIRED', 650_000, { createVoucher: false }],
        ['a dollar account', 'TREASURY_SETTLEMENT_RIAL_ACCOUNT', 650_000, { bankAccountId: usd, currency: 'USD', exchangeRate: 650_000 }],
        ['a fraction of a rial', 'TREASURY_SETTLEMENT_RIAL_WHOLE', 650_000, { amount: 650_000_000.5 }],
        ['an amount worth no dollar', 'TREASURY_SETTLEMENT_ZERO', 650_000, { amount: 10 }],
        ['more dollars than the rials come to', 'SETTLEMENT_ALLOCATION_EXCEEDS_SOURCE', 650_000, { amount: 325_000_000, allocations: [{ documentId: invoice, amount: 500.01 }] }],
        ['more than the invoice has left', 'TREASURY_AMOUNT_EXCEEDS_DOCUMENT_REMAINING', 650_000, { amount: 1_300_000_000, allocations: [{ documentId: invoice, amount: 1000.01 }] }],
        ['an invoice of another currency', 'TREASURY_DOCUMENT_CURRENCY_MISMATCH', 700_000, { settlementCurrency: 'EUR', allocations: [{ documentId: invoice, amount: 100 }] }],
      ];
      const count = async () => (await orm.select({ id: treasuryTransactions.id }).from(treasuryTransactions)).length;
      const rowsBefore = await count();
      for (const [name, code, rate, extra] of refused) {
        const res = await w.pay(w.customer, 650_000_000, rate, extra);
        if (res.status !== 422 || codeOf(res) !== code) problems.push(`${name}: ${brief(res)} instead of 422 ${code}`);
      }
      if (await count() !== rowsBefore) problems.push('a refused request left a treasury row');
      // the row's own rials, said in words: an ordinary rial receipt
      const plain = await w.pay(w.customer, 1_000_000, undefined, { settlementCurrency: 'IRR' });
      if (plain.status !== 201 || plain.body?.settlementCurrency !== null) problems.push(`a receipt that settles rials returned ${brief(plain)}`);
      const [stored] = await orm.select({ voucherId: treasuryTransactions.voucherId }).from(treasuryTransactions).where(eq(treasuryTransactions.id, Number(plain.body?.id)));
      if ((await w.rowsOf(Number(stored?.voucherId))).some(r => r.currency !== 'IRR')) problems.push('an ordinary rial receipt has a foreign row');
      assertNoProblems(problems);
      return `${refused.length} incomplete or wrong requests are refused by name and save nothing; an ordinary rial receipt is as before.`;
    }));
  }

  const roundingId = 'reg_rial_settlement_rounding_v12';
  if (shouldRun(roundingId, 'treasury', 'currency', 'settlement')) {
    await runCase(results, roundingId, 'v12: whatever the rials and the rate come to, the voucher of a rial settlement balances to the rial, and paying what an invoice has left leaves nothing on the customer', async () => inFiscalSandbox(async () => {
      const problems: string[] = [];
      const admin = await sandboxAdminClient();
      const w = await rialWorld(admin);
      for (const [price, invoiceRate, rate] of [[1234.56, 612_345, 653_217.5], [10.33, 598_765.4321, 612_345.6789], [47.21, 701_234, 612_345], [98_765.43, 612_345, 640_001.25], [0.07, 612_345, 612_999]] as const) {
        const customer = await createTestCustomer();
        const invoice = await w.foreignDoc('invoice', customer, price, invoiceRate);
        const rials = fin(price).multiply(rate).round(0).toNumber();
        const res = await w.pay(customer, rials, rate, { allocations: [{ documentId: invoice, amount: price }] });
        if (res.status !== 201) { problems.push(`${rials} rials for ${price} dollars at ${rate} returned ${brief(res)}`); continue; }
        const left = await w.balance(customer, '1201');
        if (left.amount !== 0 || left.rial !== 0) problems.push(`${price} dollars paid at ${rate} leave ${JSON.stringify(left)}`);
        const wanted = fin(rials).subtract(fin(price).multiply(fin(invoiceRate)).round(0)).toNumber();
        if (Math.abs(left.exchange - wanted) > 3) problems.push(`${price} dollars paid at ${rate} have an exchange difference of ${left.exchange}, not ${wanted}`);
        if ((await w.state(invoice)).remaining !== 0) problems.push(`the invoice of ${price} dollars is still open`);
      }
      // rials that come to no round number of dollars, on account and beyond a balance; the last ones are above 10,000 units
      for (const rials of [123_456_789, 50_000_000, 77_777_777, 9_876_543_210, 90_000_000_007]) {
        const customer = await createTestCustomer();
        const first = await w.pay(customer, rials, 612_345);
        if (first.status !== 201) { problems.push(`${rials} rials on account returned ${brief(first)}`); continue; }
        const { amount, rial, exchange } = await w.balance(customer, '1201');
        if (amount !== -fin(rials).divide(612_345, 4).toNumber()) problems.push(`${rials} rials came to ${amount} dollars`);
        if (rial + exchange !== -rials && rial - exchange !== -rials) problems.push(`${rials} rials are ${rial} on the customer and ${exchange} of exchange`);
        if (Math.abs(exchange) > 20) problems.push(`${rials} rials on account have an exchange row of ${exchange}`);
        const named = await orm.select({ description: journalVoucherItems.description }).from(journalVoucherItems)
          .where(and(eq(journalVoucherItems.voucherId, Number(first.body.voucherId)), inArray(journalVoucherItems.accountId, [w.acc['5201'], w.acc['7008']])));
        if (named.some(r => !String(r.description).includes('گرد کردن ریالی'))) problems.push(`${rials} rials on account name a few rials of rounding as an exchange difference`);
        const owing = await createTestCustomer();
        await w.foreignDoc('invoice', owing, 5.55, 598_765);
        const beyond = await w.pay(owing, rials, 612_345);
        if (beyond.status !== 201) problems.push(`${rials} rials beyond a balance returned ${brief(beyond)}`);
      }
      const uneven = await orm.select({ id: treasuryTransactions.id }).from(treasuryTransactions).where(inArray(treasuryTransactions.settlementCurrency, ['IRR']));
      if (uneven.length > 0) problems.push('a row settles rials as a foreign currency');
      problems.push(...await outOfBalance());
      assertNoProblems(problems);
      return 'Ten rial amounts at uneven rates: every voucher balances to the rial, and an invoice paid in full leaves neither dollars nor rials.';
    }));
  }

  const movesId = 'reg_rial_settlement_other_moves_v12';
  if (shouldRun(movesId, 'treasury', 'currency', 'settlement', 'aging')) {
    await runCase(results, movesId, 'v12: rials given back to a customer or by a supplier lower the foreign advance, a party that both buys and sells keeps its two balances apart, the void of an approved voucher takes everything back, and the aging report shows the last settlement in the currency it settled', async () => inFiscalSandbox(async () => {
      const problems: string[] = [];
      const admin = await sandboxAdminClient();
      const w = await rialWorld(admin);
      const check = (step: string, actual: unknown, wanted: unknown) => {
        if (!same(actual, wanted)) problems.push(`${step}: ${JSON.stringify(actual)} instead of ${JSON.stringify(wanted)}`);
      };
      const paid = async (step: string, res: Awaited<ReturnType<typeof w.pay>>) => {
        if (res.status !== 201) throw new Error(`${step} returned ${brief(res)}`);
        return { id: Number(res.body.id), voucherId: Number(res.body.voucherId) };
      };
      await w.receipt(1_000_000_000);

      // 500 dollars of advance at 600,000, of which 200 are given back at 640,000: a loss of 40,000 a dollar
      const buyer = await createTestCustomer();
      await paid('the advance', await w.pay(buyer, 300_000_000, 600_000));
      await paid('the refund', await w.pay(buyer, 128_000_000, 640_000, { partyType: 'customer' }, 'payment'));
      check('the customer after a refund', await w.balance(buyer, '1201'), { amount: -300, rial: -180_000_000, exchange: -8_000_000 });

      // 300 dollars prepaid at 500,000, of which the supplier returns 200 at 550,000: a gain of 50,000 a dollar
      const seller = await createTestCustomer({ partyType: 'supplier' });
      await paid('the prepayment', await w.pay(seller, 150_000_000, 500_000, {}, 'payment'));
      await paid('the money back', await w.pay(seller, 110_000_000, 550_000, { partyType: 'supplier' }));
      check('the supplier after money back', await w.balance(seller, '3001'), { amount: 100, rial: 50_000_000, exchange: 10_000_000 });

      // one party on both sides: a receipt touches only what it owes, a payment only what it is owed
      const both = await createTestCustomer({ partyType: 'both' });
      await w.foreignDoc('invoice', both, 1000, 600_000);
      await w.foreignDoc('receipt', both, 1000, 500_000);
      const fromBoth = await paid('the receipt of a party on both sides', await w.pay(both, 65_000_000, 650_000));
      check('what it owes', await w.balance(both, '1201'), { amount: 900, rial: 540_000_000, exchange: 5_000_000 });
      check('what it is owed', await w.balance(both, '3001'), { amount: -1000, rial: -500_000_000, exchange: 5_000_000 });
      await paid('the payment to a party on both sides', await w.pay(both, 54_000_000, 540_000, {}, 'payment'));
      check('what it is owed after the payment', await w.balance(both, '3001'), { amount: -900, rial: -450_000_000, exchange: 1_000_000 });

      // the aging report: the dollars in the dollar view, the rials in the view of all currencies, nothing in the rial view
      const lastOf = async (currency: string) => {
        const res = await admin.get(`/api/reports/aging?kind=receivable&partyId=${both.id}&currency=${currency}`);
        if (res.status !== 200) throw new Error(`the aging report in ${currency} returned ${brief(res)}`);
        return (res.body?.rows?.[0]?.lastSettlement?.amount ?? null) as string | null;
      };
      await w.doc('invoice', both, 2_000_000, 'final');
      check('the last settlement in dollars, in rials and of all currencies', [await lastOf('USD'), await lastOf('IRR'), await lastOf('all')], ['100', null, '65000000']);

      // the voucher is approved and then voided: a reversal, and the debt is as it was
      const approved = await admin.put(`/api/accounting/vouchers/${fromBoth.voucherId}/status`, { status: 'approved' });
      if (approved.status !== 200) throw new Error(`the approval returned ${brief(approved)}`);
      const voided = await admin.post(`/api/accounting/treasury/${fromBoth.id}/void`, { reason: 'recorded twice' });
      if (voided.status >= 300) problems.push(`the void of an approved voucher returned ${brief(voided)}`);
      check('what it owes after the void', await w.balance(both, '1201'), { amount: 1000, rial: 600_000_000, exchange: -4_000_000 });
      check('no last settlement after the void', [await lastOf('USD'), await lastOf('all')], [null, null]);

      problems.push(...await outOfBalance());
      assertNoProblems(problems);
      return 'Refunds both ways, a party on both sides, the void of an approved voucher and the last settlement of the aging report follow the currency the rials settled.';
    }));
  }

  return results;
}
