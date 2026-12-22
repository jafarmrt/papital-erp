import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { orm } from '../../db/drizzle.js';
import { journalVoucherItems, journalVouchers } from '../../db/schema.js';
import { fin } from '../../lib/financialDecimal.js';
import { AccountMappingService } from '../../services/accounting/accountMapping.service.js';
import { createTestCustomer } from '../fixtures/factories.js';
import { TestCaseResult } from '../types.js';
import { accountIdsByCode, assertNoProblems, inFiscalSandbox, runCase, sandboxAdminClient, type ShouldRun } from './fiscalClosingTests.js';
import { brief, world } from './receiptsOnInvoicesV11Tests.js';

/**
 * The exchange difference of a customer's or supplier's settled foreign balance: real Express routes and services on
 * PostgreSQL, each case in its own isolated schema and red on v12.6.3. There, 1,000 dollars sold at 500,000 and received at
 * 600,000 left the customer 100,000,000 rials in credit for ever, and no exchange gain was recorded.
 */

type Party = { id: number; name: string };
interface LedgerRow { voucherId: number; code: string; net: number; rate: number; rial: number; currency: string; partyId: number | null }

const MILLION = 1_000_000;

/** A dollar world: the sales world with a dollar account that holds money, and the party's rows in the ledger */
async function dollarWorld(admin: Awaited<ReturnType<typeof sandboxAdminClient>>) {
  const w = await world(admin);
  const acc = await accountIdsByCode('1004', '1201', '3001', '5201', '7008');
  const usd = await admin.post('/api/accounting/bank-accounts', { type: 'bank', currency: 'USD', accountId: acc['1004'], title: 'Dollar account', initialBalance: 100_000, openingExchangeRate: 400_000 });
  if (usd.status !== 201) throw new Error(`setup: a dollar account returned ${brief(usd)}`);
  const usdId = Number(usd.body.id);
  /** a final dollar invoice of a customer or purchase receipt of a supplier */
  const doc = (docType: 'invoice' | 'receipt', party: Party, amount: number, rate: number) => w.doc(docType, party, amount, 'final', { currency: 'USD', exchangeRate: rate });
  const move = (type: 'receipt' | 'payment', partyType: 'customer' | 'supplier', party: Party, amount: number, rate: number, extra: Record<string, unknown> = {}) =>
    admin.post('/api/accounting/treasury', {
      type, method: 'bank_transfer', bankAccountId: usdId, amount, currency: 'USD', exchangeRate: rate, date: w.today,
      partyType, partyId: party.id, partyName: party.name, ...extra,
    });
  const moved = async (...args: Parameters<typeof move>): Promise<{ id: number; voucherId: number }> => {
    const res = await move(...args);
    if (res.status !== 201) throw new Error(`setup: a ${args[0]} of ${args[3]} dollars returned ${brief(res)}`);
    return { id: Number(res.body?.id), voucherId: Number(res.body?.voucherId) };
  };
  const rows = async (party: Party): Promise<LedgerRow[]> => {
    const found = await orm.select({
      voucherId: journalVoucherItems.voucherId, accountId: journalVoucherItems.accountId, debit: journalVoucherItems.debit, credit: journalVoucherItems.credit,
      currency: journalVoucherItems.currency, rate: journalVoucherItems.exchangeRate, partyId: journalVoucherItems.detailedId,
    }).from(journalVoucherItems).innerJoin(journalVouchers, eq(journalVoucherItems.voucherId, journalVouchers.id))
      .where(and(
        eq(journalVouchers.isDeleted, 0), eq(journalVoucherItems.isDeleted, 0), eq(journalVoucherItems.detailedId, party.id),
        inArray(journalVoucherItems.detailedType, ['customer', 'supplier']),
      )).orderBy(asc(journalVouchers.id), asc(journalVoucherItems.rowOrder));
    const codeOf = new Map(Object.entries(acc).map(([code, id]) => [id, code]));
    return found.map(r => {
      const net = fin(r.debit).subtract(fin(r.credit));
      return {
        voucherId: Number(r.voucherId), code: codeOf.get(Number(r.accountId)) ?? String(r.accountId), net: net.toNumber(), rate: fin(r.rate ?? 0).toNumber(),
        rial: net.multiply(fin(r.rate ?? 1)).round(0).toNumber(), currency: String(r.currency), partyId: r.partyId,
      };
    });
  };
  /** the party's balance on an account: in dollars, in rials, and the exchange gain (above zero) or loss */
  const balance = async (party: Party, code: '1201' | '3001') => {
    const all = await rows(party);
    const own = all.filter(r => r.code === code);
    return {
      usd: fin(own.filter(r => r.currency === 'USD').reduce((s, r) => s + r.net, 0)).round(4).toNumber(),
      rial: own.reduce((s, r) => s + r.rial, 0),
      exchange: 0 - all.filter(r => r.code === '5201' || r.code === '7008').reduce((s, r) => s + r.rial, 0),
    };
  };
  return { ...w, acc, usdId, usdDoc: doc, move, moved, rows, balance };
}

/** every live voucher balances in rials, each row at its own rate */
async function unbalancedVouchers(): Promise<string[]> {
  const res = await orm.execute(sql`
    SELECT v.voucher_number AS number, SUM(ROUND(i.debit * CASE WHEN i.currency = 'IRR' THEN 1 ELSE i.exchange_rate END, 0) - ROUND(i.credit * CASE WHEN i.currency = 'IRR' THEN 1 ELSE i.exchange_rate END, 0)) AS difference
    FROM journal_vouchers v JOIN journal_voucher_items i ON i.voucher_id = v.id AND i.is_deleted = 0
    WHERE v.is_deleted = 0 GROUP BY v.id, v.voucher_number
    HAVING ABS(SUM(ROUND(i.debit * CASE WHEN i.currency = 'IRR' THEN 1 ELSE i.exchange_rate END, 0) - ROUND(i.credit * CASE WHEN i.currency = 'IRR' THEN 1 ELSE i.exchange_rate END, 0))) > 1`);
  return (res.rows as Array<{ number: number; difference: string }>).map(r => `voucher ${r.number} is ${r.difference} rials out of balance`);
}

export async function runSettlementExchangeDifferenceTests(shouldRun: ShouldRun): Promise<TestCaseResult[]> {
  const results: TestCaseResult[] = [];

  const receiptId = 'reg_exchange_difference_customer_receipt_v12';
  if (shouldRun(receiptId, 'treasury', 'currency', 'settlement', 'customer')) {
    await runCase(results, receiptId, 'v12: a dollar invoice received at another rate leaves the customer at zero in dollars and in rials, with the difference on the exchange gain or loss; part receipts settle at the average rate and money beyond the balance stays on account at its own rate', async () => inFiscalSandbox(async () => {
      const problems: string[] = [];
      const admin = await sandboxAdminClient();
      const w = await dollarWorld(admin);
      const expectBalance = async (step: string, party: Party, expected: { usd: number; rial: number; exchange: number }) => {
        const got = await w.balance(party, '1201');
        if (JSON.stringify(got) !== JSON.stringify(expected)) problems.push(`${step}: ${JSON.stringify(got)}, expected ${JSON.stringify(expected)}`);
      };

      // 1) sold at 500,000 and received at 600,000: 100 million rials of gain, nothing left on the customer
      const invoice = await w.usdDoc('invoice', w.customer, 1000, 500_000);
      await w.moved('receipt', 'customer', w.customer, 1000, 600_000, { documentId: invoice });
      await expectBalance('a full receipt at a higher rate', w.customer, { usd: 0, rial: 0, exchange: 100 * MILLION });
      const gain = (await w.rows(w.customer)).filter(r => r.code === '5201');
      if (gain.length !== 1 || gain[0].currency !== 'IRR') problems.push(`the gain rows are ${JSON.stringify(gain)}, expected one rial row on 5201`);
      const state = await w.state(invoice);
      if (state.remaining !== 0 || state.status !== 'fully_paid') problems.push(`the invoice shows ${JSON.stringify(state)}, expected paid in full`);

      // 2) two invoices at two rates (average 550,000), received in two parts at a lower rate, the last one with 50 dollars too much
      const second = await createTestCustomer();
      await w.usdDoc('invoice', second, 100, 500_000);
      await w.usdDoc('invoice', second, 100, 600_000);
      await w.moved('receipt', 'customer', second, 80, 450_000);
      await expectBalance('a part receipt', second, { usd: 120, rial: 66 * MILLION, exchange: -8 * MILLION });
      const last = await w.moved('receipt', 'customer', second, 170, 450_000);
      await expectBalance('a receipt beyond the balance', second, { usd: -50, rial: -22_500_000, exchange: -20 * MILLION });
      const lastRows = (await w.rows(second)).filter(r => r.voucherId === last.voucherId && r.code === '1201');
      if (JSON.stringify(lastRows.map(r => [r.net, r.rate])) !== JSON.stringify([[-120, 550_000], [-50, 450_000]])) problems.push(`the last receipt's party rows are ${JSON.stringify(lastRows)}, expected 120 dollars at 550,000 and 50 at 450,000`);

      // 3) a refund of those 50 dollars at another rate settles the advance too
      await w.moved('payment', 'customer', second, 50, 500_000);
      await expectBalance('a refund of the advance', second, { usd: 0, rial: 0, exchange: -22_500_000 });

      // 4) the same rate leaves no exchange row, and a rial receipt is untouched
      const third = await createTestCustomer();
      await w.usdDoc('invoice', third, 10, 500_000);
      await w.moved('receipt', 'customer', third, 10, 500_000);
      const sameRate = (await w.rows(third)).filter(r => r.code !== '1201');
      if (sameRate.length > 0) problems.push(`a receipt at the invoice's rate wrote ${JSON.stringify(sameRate)}`);
      problems.push(...await unbalancedVouchers());
      assertNoProblems(problems);
      return 'gain and loss of a full, a part and an over-receipt, and of a refund; the customer ends at zero in both currencies';
    }));
  }

  const paymentId = 'reg_exchange_difference_supplier_payment_v12';
  if (shouldRun(paymentId, 'treasury', 'currency', 'settlement', 'supplier')) {
    await runCase(results, paymentId, 'v12: a dollar purchase paid at another rate leaves the supplier at zero in dollars and in rials: a dearer dollar is a loss, a cheaper one a gain', async () => inFiscalSandbox(async () => {
      const problems: string[] = [];
      const admin = await sandboxAdminClient();
      const w = await dollarWorld(admin);
      const purchase = await w.usdDoc('receipt', w.supplier, 1000, 600_000);
      await w.moved('payment', 'supplier', w.supplier, 1000, 700_000, { documentId: purchase });
      const loss = await w.balance(w.supplier, '3001');
      if (JSON.stringify(loss) !== JSON.stringify({ usd: 0, rial: 0, exchange: -100 * MILLION })) problems.push(`paid at a higher rate: ${JSON.stringify(loss)}`);

      const cheaper = await createTestCustomer({ partyType: 'supplier' });
      await w.usdDoc('receipt', cheaper, 200, 600_000);
      await w.moved('payment', 'supplier', cheaper, 150, 500_000);
      await w.moved('payment', 'supplier', cheaper, 50, 580_000);
      const gain = await w.balance(cheaper, '3001');
      if (JSON.stringify(gain) !== JSON.stringify({ usd: 0, rial: 0, exchange: 16 * MILLION })) problems.push(`paid in two parts at lower rates: ${JSON.stringify(gain)}`);
      problems.push(...await unbalancedVouchers());
      assertNoProblems(problems);
      return 'loss at a higher rate, gain at two lower ones; the supplier ends at zero in both currencies';
    }));
  }

  const advanceId = 'reg_exchange_difference_advance_then_document_v12';
  if (shouldRun(advanceId, 'treasury', 'documents', 'currency', 'settlement')) {
    await runCase(results, advanceId, 'v12: a dollar invoice or purchase that uses up an advance settles it at the advance\'s rate with the exchange difference in the document\'s own voucher, sales and stock keep the document\'s rate, and writing the draft voucher again gives the same rows', async () => inFiscalSandbox(async () => {
      const problems: string[] = [];
      const admin = await sandboxAdminClient();
      const w = await dollarWorld(admin);

      // 1) an advance of a customer at 500,000, then an invoice for more than it at 600,000
      await w.moved('receipt', 'customer', w.customer, 100, 500_000);
      const invoice = await w.usdDoc('invoice', w.customer, 130, 600_000);
      const sold = await w.balance(w.customer, '1201');
      if (JSON.stringify(sold) !== JSON.stringify({ usd: 30, rial: 18 * MILLION, exchange: -10 * MILLION })) problems.push(`an invoice beyond the advance: ${JSON.stringify(sold)}, expected 30 dollars at 600,000 and a loss of 10 million`);
      const voucherOf = async (documentId: number) => {
        const [v] = await orm.select({ id: journalVouchers.id }).from(journalVouchers).where(and(eq(journalVouchers.sourceDocumentId, documentId), eq(journalVouchers.isDeleted, 0)));
        const items = await orm.select().from(journalVoucherItems).where(and(eq(journalVoucherItems.voucherId, v.id), eq(journalVoucherItems.isDeleted, 0))).orderBy(asc(journalVoucherItems.rowOrder));
        return items.map(i => [i.accountId, fin(i.debit).toNumber(), fin(i.credit).toNumber(), i.currency, fin(i.exchangeRate ?? 0).toNumber()]);
      };
      const revenue = await AccountMappingService.getSalesRevenueAccount();
      const before = await voucherOf(invoice);
      const revenueRow = before.find(r => r[0] === revenue?.id);
      if (revenueRow?.[2] !== 130 || revenueRow?.[4] !== 600_000) problems.push(`the sales row is ${JSON.stringify(revenueRow)}, expected 130 dollars at 600,000`);

      // 2) later moves do not change what the invoice met when its draft voucher is written again
      await w.moved('receipt', 'customer', w.customer, 30, 700_000);
      const { VoucherSyncService } = await import('../../services/accounting/voucherSync.service.js');
      await VoucherSyncService.syncSalesInvoiceVoucher(invoice, { username: 'admin' });
      const after = await voucherOf(invoice);
      if (JSON.stringify(after) !== JSON.stringify(before)) problems.push(`the voucher written again is ${JSON.stringify(after)}, expected ${JSON.stringify(before)}`);
      const closed = await w.balance(w.customer, '1201');
      if (JSON.stringify(closed) !== JSON.stringify({ usd: 0, rial: 0, exchange: -7 * MILLION })) problems.push(`after the last receipt: ${JSON.stringify(closed)}`);

      // 3) an advance to a supplier at 500,000, then a purchase for the same dollars at 600,000: a gain
      await w.moved('payment', 'supplier', w.supplier, 100, 500_000);
      await w.usdDoc('receipt', w.supplier, 100, 600_000);
      const bought = await w.balance(w.supplier, '3001');
      if (JSON.stringify(bought) !== JSON.stringify({ usd: 0, rial: 0, exchange: 10 * MILLION })) problems.push(`a purchase on an advance: ${JSON.stringify(bought)}`);
      problems.push(...await unbalancedVouchers());
      assertNoProblems(problems);
      return 'an advance is settled by the document at its own rate, on both sides, and a rewritten draft keeps its rows';
    }));
  }

  const voidId = 'reg_exchange_difference_void_and_old_balance_v12';
  if (shouldRun(voidId, 'treasury', 'currency', 'settlement', 'void')) {
    await runCase(results, voidId, 'v12: a voided receipt, draft or approved, gives the customer the balance back at its old worth, a sales return that closes the balance leaves no rials, and rials left by a settlement before v12 stay out of the next balance\'s rate', async () => inFiscalSandbox(async () => {
      const problems: string[] = [];
      const admin = await sandboxAdminClient();
      const w = await dollarWorld(admin);
      const check = async (step: string, party: Party, expected: { usd: number; rial: number; exchange: number }) => {
        const got = await w.balance(party, '1201');
        if (JSON.stringify(got) !== JSON.stringify(expected)) problems.push(`${step}: ${JSON.stringify(got)}, expected ${JSON.stringify(expected)}`);
      };
      const voidRow = async (id: number) => {
        const res = await admin.post(`/api/accounting/treasury/${id}/void`, { reason: 'Recorded twice' });
        if (res.status !== 200) throw new Error(`setup: voiding a receipt returned ${brief(res)}`);
      };

      // 1) a draft receipt, then an approved one, voided; the next receipt meets the invoice's own rate again
      await w.usdDoc('invoice', w.customer, 100, 500_000);
      const draft = await w.moved('receipt', 'customer', w.customer, 100, 600_000);
      await voidRow(draft.id);
      await check('a voided draft receipt', w.customer, { usd: 100, rial: 50 * MILLION, exchange: 0 });
      const approved = await w.moved('receipt', 'customer', w.customer, 100, 600_000);
      await orm.update(journalVouchers).set({ status: 'approved' }).where(eq(journalVouchers.id, approved.voucherId));
      await voidRow(approved.id);
      await check('a voided approved receipt', w.customer, { usd: 100, rial: 50 * MILLION, exchange: 0 });
      await w.moved('receipt', 'customer', w.customer, 100, 550_000);
      await check('a receipt after the voids', w.customer, { usd: 0, rial: 0, exchange: 5 * MILLION });

      // 2) two invoices at two rates, the average received for one, the other returned: the last dollars leave with the last rials
      const second = await createTestCustomer();
      await w.usdDoc('invoice', second, 100, 500_000);
      const returned = await w.usdDoc('invoice', second, 100, 600_000);
      await w.moved('receipt', 'customer', second, 100, 550_000);
      const back = await admin.post('/api/documents', {
        docType: 'return', status: 'final', refNumber: 'auto', date: w.today, location: w.main, buyer_name: second.name, partyId: second.id, inOut: 'in',
        currency: 'USD', exchangeRate: 600_000, returnOfDocumentId: returned, items: [{ itemId: w.item.id, quantity: 1, unit_price: 100 }],
      });
      if (back.status >= 300) throw new Error(`setup: a dollar return returned ${brief(back)}`);
      await check('a return that closes the balance', second, { usd: 0, rial: 0, exchange: 5 * MILLION });

      // 3) an invoice and a receipt as v12.6.3 stored them (the receipt's row at its own rate), then a new invoice and receipt
      const old = await createTestCustomer();
      await w.usdDoc('invoice', old, 100, 500_000);
      const legacy = await w.moved('receipt', 'customer', old, 100, 600_000);
      await orm.update(journalVoucherItems).set({ exchangeRate: sql`600000` })
        .where(and(eq(journalVoucherItems.voucherId, legacy.voucherId), eq(journalVoucherItems.accountId, w.acc['1201'])));
      await orm.update(journalVoucherItems).set({ isDeleted: 1 })
        .where(and(eq(journalVoucherItems.voucherId, legacy.voucherId), eq(journalVoucherItems.accountId, w.acc['5201'])));
      await w.usdDoc('invoice', old, 100, 700_000);
      await w.moved('receipt', 'customer', old, 100, 720_000);
      await check('a new balance after an old leftover', old, { usd: 0, rial: -10 * MILLION, exchange: 2 * MILLION });
      problems.push(...await unbalancedVouchers());
      assertNoProblems(problems);
      return 'voids, a closing return and an old leftover keep the average rate right';
    }));
  }

  const guardId = 'reg_exchange_difference_parallel_and_mapping_v12';
  if (shouldRun(guardId, 'treasury', 'currency', 'settlement', 'concurrency', 'mapping')) {
    await runCase(results, guardId, 'v12: two receipts of one customer entered at once settle the balance once, a balance whose rows have no rate makes no exchange difference, and an exchange account that the mapping does not find refuses the receipt with nothing stored', async () => inFiscalSandbox(async () => {
      const problems: string[] = [];
      const admin = await sandboxAdminClient();
      const w = await dollarWorld(admin);
      const second = await admin.post('/api/accounting/bank-accounts', { type: 'bank', currency: 'USD', accountId: w.acc['1004'], title: 'Second dollar account', initialBalance: 1000, openingExchangeRate: 400_000 });
      if (second.status !== 201) throw new Error(`setup: a second dollar account returned ${brief(second)}`);

      // 1) two receipts of the whole balance from two accounts at once: one settles it, the other stays on account at its own rate
      await w.usdDoc('invoice', w.customer, 100, 500_000);
      const both = await Promise.all([
        w.move('receipt', 'customer', w.customer, 100, 600_000),
        w.move('receipt', 'customer', w.customer, 100, 600_000, { bankAccountId: Number(second.body.id) }),
      ]);
      if (both.some(r => r.status !== 201)) throw new Error(`two receipts at once returned ${both.map(brief).join(' and ')}`);
      const parallel = await w.balance(w.customer, '1201');
      if (JSON.stringify(parallel) !== JSON.stringify({ usd: -100, rial: -60 * MILLION, exchange: 10 * MILLION })) problems.push(`two receipts at once: ${JSON.stringify(parallel)}`);

      // 2) an invoice whose row was stored at rate 1 (before a rate was required) says nothing about a gain
      const unrated = await createTestCustomer();
      const invoice = await w.usdDoc('invoice', unrated, 100, 500_000);
      const [voucher] = await orm.select({ id: journalVouchers.id }).from(journalVouchers).where(eq(journalVouchers.sourceDocumentId, invoice));
      await orm.update(journalVoucherItems).set({ exchangeRate: sql`1` }).where(eq(journalVoucherItems.voucherId, voucher.id));
      await w.moved('receipt', 'customer', unrated, 100, 600_000);
      const noGain = await w.balance(unrated, '1201');
      if (noGain.exchange !== 0) problems.push(`a balance without a rate made an exchange difference of ${noGain.exchange}`);

      // 3) the mapping does not find the loss account
      const third = await createTestCustomer();
      await w.usdDoc('invoice', third, 100, 500_000);
      const vouchers = async () => (await orm.select({ id: journalVouchers.id }).from(journalVouchers).where(eq(journalVouchers.isDeleted, 0))).length;
      const count = await vouchers();
      await orm.execute(sql`UPDATE accounts SET is_deleted = 1 WHERE id = ${w.acc['7008']}`);
      const refused = await w.move('receipt', 'customer', third, 100, 400_000);
      if (refused.status !== 422 || refused.body?.code !== 'ACCOUNT_MAPPING_UNREADABLE') problems.push(`a loss without its account returned ${brief(refused)}, expected 422 ACCOUNT_MAPPING_UNREADABLE`);
      if (await vouchers() !== count) problems.push('a refused receipt left a voucher');
      assertNoProblems(problems);
      return 'one of two receipts settles the balance; no rate, no exchange difference; no account, no receipt';
    }));
  }

  return results;
}
