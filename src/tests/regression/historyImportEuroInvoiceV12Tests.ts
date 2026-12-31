import { eq, sql } from 'drizzle-orm';
import { orm } from '../../db/drizzle.js';
import { bankAccounts } from '../../db/schema.js';
import { fin } from '../../lib/financialDecimal.js';
import type { StockImportResult, StockImportRow } from '../../lib/historyImport/stockHistoryImport.js';
import type { TreasuryImportResult, TreasuryImportRow } from '../../lib/historyImport/treasuryHistoryImport.js';
import { createTestCustomer, createTestItem } from '../fixtures/factories.js';
import { newWorker } from '../invariants/payrollScenarios.js';
import { TestCaseResult } from '../types.js';
import { type ShouldRun, assertNoProblems, inFiscalSandbox, runCase, sandboxAdminClient } from './fiscalClosingTests.js';
import { emptyBank } from './historyImportTreasuryV11Tests.js';
import { brief, ok } from './receiptsOnInvoicesV11Tests.js';
import { currencyWorld, outOfBalance } from './settlementExchangeRoundingTests.js';

/**
 * Request 21 (owner's decision of 10 Dey 1405): the history import takes a euro invoice of an ordinary customer. The debt
 * stands in euros in trade receivables; a euro receipt at its own rate and a rial receipt that names the invoice and carries
 * «نرخ تسعیر» both settle it, and the difference of the rates goes to the exchange accounts. Red before this change: the
 * invoice was refused (`HISTORY_IMPORT_EURO_ONLY_PARTNER`), and so was the rial receipt (`HISTORY_IMPORT_INVOICE_CURRENCY`).
 */

const STOCK_URL = '/api/inventory/history-import';
const TREASURY_URL = '/api/accounting/treasury/history-import';
const IN = 'ورود به انبار';
const SALES = 'اقلام فاکتور';
const MONEY = 'دریافت و پرداخت';
const RATE = 1_700_000;

type Admin = Awaited<ReturnType<typeof sandboxAdminClient>>;
type Party = { id: number; name: string };

async function send<T extends { committed: boolean; rows: unknown[] }>(admin: Admin, url: string, rows: unknown[], commit: boolean): Promise<T> {
  const res = await admin.post(url, { commit, rows });
  if (commit && res.status === 409 && res.body?.code === 'HISTORY_IMPORT_NOT_POSTED') return res.body.details as T;
  if (!ok(res)) throw new Error(`the import (${commit ? 'post' : 'preview'}) returned ${brief(res)}`);
  return res.body as T;
}

async function euroWorld() {
  const admin = await sandboxAdminClient();
  const w = await currencyWorld(admin);
  const items: Array<Awaited<ReturnType<typeof createTestItem>>> = [];
  for (let i = 0; i < 3; i++) items.push(await createTestItem({ type: 'product', stocks: {}, weightedAverageCost: 0 }));
  const openings: StockImportRow[] = items.map((item, i) => ({ rowNo: i + 2, sheet: IN, date: '1405-01-01', kind: 'opening', itemCode: item.code, quantity: '900', unitCost: '50000' }));
  const line = (rowNo: number, invoiceRef: string, customer: Party, quantity: number, unitPrice: string, extra: Partial<StockImportRow> = {}): StockImportRow => ({
    rowNo, sheet: SALES, date: '1405-05-10', kind: 'sale', itemCode: items[rowNo % 2].code, quantity: String(quantity), invoiceRef, customerId: customer.id,
    unitPrice, currency: 'EUR', exchangeRate: String(RATE), ...extra,
  });
  const documentOf = async (excelRef: string) => {
    const [doc] = (await orm.execute(sql`SELECT d.id, d.currency, d.exchange_rate::text AS rate, d.running_account AS stamp FROM documents d
      JOIN history_import_refs r ON r.document_id = d.id WHERE r.excel_ref = ${excelRef} AND d.is_deleted = 0`)).rows as Array<{ id: number; currency: string; rate: string; stamp: string }>;
    return doc;
  };
  const receipt = (rowNo: number, date: string, bankAccountId: number, amount: string, customer: Party, extra: Partial<TreasuryImportRow> = {}): TreasuryImportRow => ({
    rowNo, sheet: MONEY, date, kind: 'receipt', bankAccountId, amount, partyType: 'customer', partyId: customer.id, partyName: customer.name, settleOldest: true, ...extra,
  });
  const bankBalance = async (id: number) => fin((await orm.select({ v: bankAccounts.currentBalance }).from(bankAccounts).where(eq(bankAccounts.id, id)))[0]?.v ?? 0).toNumber();
  const link = async (customer: Party, kind: 'partner' | 'colleague') => {
    const personnelId = await newWorker(`ERP-TEST-MARKER import ${kind}`);
    const [row] = (await orm.execute(sql`SELECT version FROM customers WHERE id = ${customer.id}`)).rows as Array<{ version: number }>;
    const linked = await admin.put(`/api/customers/${customer.id}`, { version: row.version, personnelId, runningAccount: kind });
    if (!ok(linked)) throw new Error(`setup: linking a ${kind} answered ${brief(linked)}`);
  };
  return {
    ...w, admin, items, openings, line, documentOf, receipt, bankBalance, link,
    stock: (rows: StockImportRow[], commit: boolean) => send<StockImportResult>(admin, STOCK_URL, rows, commit),
    treasury: (rows: TreasuryImportRow[], commit: boolean) => send<TreasuryImportResult>(admin, TREASURY_URL, rows, commit),
  };
}

export async function runHistoryImportEuroInvoiceV12Tests(shouldRun: ShouldRun): Promise<TestCaseResult[]> {
  const results: TestCaseResult[] = [];

  const invoiceId = 'reg_history_import_customer_euro_invoice_v12';
  if (shouldRun(invoiceId, 'v12', 'history_import', 'sales', 'currency')) {
    await runCase(results, invoiceId, 'v12 request 21: a past euro invoice of 58 lines of an ordinary customer is previewed and posted with the sum of its lines in euros, its rate stays on it, its voucher balances in rials and the debt stands in euros in 1201; a colleague\'s euro invoice stays refused; its return is recorded in the app', () => inFiscalSandbox(async () => {
      const problems: string[] = [];
      const w = await euroWorld();
      const customer = await createTestCustomer({ partyType: 'customer' });
      const colleague = await createTestCustomer({ partyType: 'customer' });
      await w.link(colleague, 'colleague');

      let sum = fin(0);
      const lines = Array.from({ length: 58 }, (_, i) => {
        const [quantity, price] = [1 + (i >> 1), (7.03 + i * 1.37).toFixed(2)];
        sum = sum.add(fin(price).multiply(quantity));
        return w.line(i + 2, '62', customer, quantity, price, i === 57 ? { itemCode: w.items[2].code } : {}); // the item of the return is sold once
      });
      const expected = { invoiceRef: '62', lines: 58, total: sum.toString(), exchangeRate: String(RATE), rialTotal: sum.multiply(RATE).round(0).toString() };
      const check = (step: string, result: StockImportResult) => {
        if (result.rows.some(r => r.sheet === SALES && r.rowNo < 100 && r.status !== 'ok')) problems.push(`${step}: ${JSON.stringify(result.rows.filter(r => r.status !== 'ok').slice(0, 2))}`);
        const [read] = result.euroInvoices;
        if (result.euroInvoices.length !== 1 || !fin(read.total).equals(sum) || JSON.stringify({ ...read, total: expected.total }) !== JSON.stringify(expected)) {
          problems.push(`${step} shows ${JSON.stringify(result.euroInvoices)}, expected ${JSON.stringify(expected)}`);
        }
      };
      const preview = await w.stock([...w.openings, ...lines, w.line(101, '63', colleague, 40, '12.5')], false);
      check('the preview', preview);
      const refused = preview.rows.find(r => r.rowNo === 101);
      if (refused?.status !== 'error' || !refused.message?.includes('حساب جاری همکار') || !refused.message.includes('۶۳')) problems.push(`a colleague's euro invoice read ${JSON.stringify(refused)}`);

      const posted = await w.stock([...w.openings, ...lines], true);
      check('the post', posted);
      const doc = await w.documentOf('62');
      if (!posted.committed || doc?.currency !== 'EUR' || Number(doc.rate) !== RATE || doc.stamp !== '') problems.push(`the invoice is ${JSON.stringify(doc)}, expected EUR at ${RATE} on no running account`);
      const state = await w.state(doc.id);
      if (!fin(state.remaining).equals(sum)) problems.push(`the invoice has ${state.remaining} left, expected ${sum.toString()}`);
      const owed = await w.balance(customer, '1201', 'EUR');
      if (!fin(owed.amount).equals(sum) || Math.abs(owed.rial - Number(expected.rialTotal)) > 3) problems.push(`the customer owes ${JSON.stringify(owed)}, expected ${sum.toString()} euros worth ${expected.rialTotal}`);

      // one unit of the last line comes back on the invoice in the app, at its price and rate
      const back = await w.document('return', customer, [{ itemId: w.items[2].id, quantity: 1, unit_price: Number(lines[57].unitPrice) }], { returnOfDocumentId: doc.id, currency: 'EUR', exchangeRate: RATE });
      if (back.status >= 300) problems.push(`the return in the app answered ${brief(back)}`);
      const afterReturn = await w.balance(customer, '1201', 'EUR');
      if (!fin(afterReturn.amount).equals(sum.subtract(String(lines[57].unitPrice)))) problems.push(`after the return the customer owes ${JSON.stringify(afterReturn)}`);
      problems.push(...await outOfBalance());
      assertNoProblems(problems);
      return 'an ordinary customer\'s euro invoice stands in euros in 1201 with the sum of its lines; a colleague\'s is refused';
    }));
  }

  const receiptsId = 'reg_history_import_receipts_of_euro_invoice_v12';
  if (shouldRun(receiptsId, 'v12', 'history_import', 'treasury', 'settlement', 'currency')) {
    await runCase(results, receiptsId, 'v12 request 21: a euro receipt and rial receipts that name a euro invoice settle it at the rate of their own row, the difference goes to 5201 or 7008 and nothing is left; without a rate, with a rate but no such invoice, or on a partner\'s invoice the rial row is refused, and a rial invoice is left alone', () => inFiscalSandbox(async () => {
      const problems: string[] = [];
      const w = await euroWorld();
      const customer = await createTestCustomer({ partyType: 'customer' });
      const partner = await createTestCustomer({ partyType: 'customer' });
      await w.link(partner, 'partner');
      const sales = await w.stock([
        ...w.openings, w.line(2, '62', customer, 2, '250.5'), w.line(3, '62', customer, 5, '99.9'), w.line(4, '64', partner, 1, '100'),
        // an older open rial invoice of the same customer
        w.line(5, '60', customer, 7, '1500000', { date: '1405-05-02', currency: undefined, exchangeRate: undefined }),
      ], true);
      if (!sales.committed) throw new Error(`setup: the invoices read ${JSON.stringify(sales.rows)}`);
      const [euroInvoice, rialInvoice] = [(await w.documentOf('62')).id, (await w.documentOf('60')).id]; // 1,000.5 euros
      const [euro, rial] = [await emptyBank('EUR'), await emptyBank()];

      const rowError = async (label: string, row: TreasuryImportRow, part: string) => {
        const result = await w.treasury([row], false);
        if (result.rows[0]?.status !== 'error' || !result.rows[0].message?.includes(part)) problems.push(`${label}: ${JSON.stringify(result.rows)}, expected an error naming «${part}»`);
      };
      for (const rate of [undefined, '0', '1', 'abc']) await rowError(`rials with the rate ${rate}`, w.receipt(2, '1405-05-15', rial, '1000000', customer, { invoiceRef: '62', rate }), 'نرخ تسعیر');
      await rowError('rials with a rate for an invoice that is not in the app', w.receipt(2, '1405-05-15', rial, '1000000', customer, { invoiceRef: '77', rate: '1700000' }), '«77»');
      await rowError('rials with a rate for the invoice of another customer', w.receipt(2, '1405-05-15', rial, '1000000', customer, { invoiceRef: '64', rate: '1700000' }), '«64»');
      await rowError('rials of a partner on the partner\'s invoice', w.receipt(2, '1405-05-15', rial, '1000000', partner, { invoiceRef: '64', rate: '1700000' }), 'حساب جاری شریک');
      await rowError('a fraction of a rial', w.receipt(2, '1405-05-15', rial, '1000000.5', customer, { invoiceRef: '62', rate: '1700000' }), 'اعشار');

      // 400 euros at 1,750,000; 360,000,000 rials at 1,800,000 (200 euros); the 400.5 euros left at 1,650,000
      const rows = [
        w.receipt(2, '1405-05-15', euro, '400', customer, { rate: '1750000' }),
        w.receipt(3, '1405-05-20', rial, '360000000', customer, { invoiceRef: 'فاکتور ۶۲', rate: '1800000' }),
        w.receipt(4, '1405-05-25', rial, '660825000', customer, { invoiceRef: '62', rate: '1650000' }),
      ];
      const preview = await w.treasury(rows, false);
      const read = preview.rows.map(r => [r.status, r.settled?.map(s => [s.amount, s.currency]), r.settlement ? [r.settlement.currency, Number(r.settlement.rate), Number(r.settlement.amount)] : null]);
      const wanted = [['ok', [[400, 'EUR']], null], ['ok', [[200, 'EUR']], ['EUR', 1_800_000, 200]], ['ok', [[400.5, 'EUR']], ['EUR', 1_650_000, 400.5]]];
      if (JSON.stringify(read) !== JSON.stringify(wanted)) problems.push(`the preview read ${JSON.stringify(preview.rows)}, expected ${JSON.stringify(wanted)}`);

      if (!(await w.treasury(rows.slice(0, 2), true)).committed) problems.push('the first two receipts were not posted');
      const midway = [await w.balance(customer, '1201', 'EUR'), (await w.state(euroInvoice)).remaining];
      const expectedMidway = [{ amount: 400.5, rial: 400.5 * RATE, exchange: 400 * 50_000 + 200 * 100_000 }, 400.5];
      if (JSON.stringify(midway) !== JSON.stringify(expectedMidway)) problems.push(`after two receipts: ${JSON.stringify(midway)}, expected ${JSON.stringify(expectedMidway)}`);
      if (!(await w.treasury(rows.slice(2), true)).committed) problems.push('the last receipt was not posted');
      const end = [await w.balance(customer, '1201', 'EUR'), (await w.state(euroInvoice)).remaining, (await w.state(rialInvoice)).parts.length];
      const expectedEnd = [{ amount: 0, rial: 0, exchange: 40_000_000 - 400.5 * 50_000 }, 0, 0];
      if (JSON.stringify(end) !== JSON.stringify(expectedEnd)) problems.push(`at the end: ${JSON.stringify(end)}, expected ${JSON.stringify(expectedEnd)}`);
      if (await w.bankBalance(euro) !== 400 || await w.bankBalance(rial) !== 360_000_000 + 660_825_000) problems.push(`the accounts hold ${await w.bankBalance(euro)} euros and ${await w.bankBalance(rial)} rials`);

      // a rial row that names a rial invoice, or none, is a rial receipt whatever its rate cell holds
      const plain = await w.treasury([
        w.receipt(5, '1405-05-26', rial, '4000000', customer, { invoiceRef: '60', rate: '1700000' }), w.receipt(6, '1405-05-26', rial, '3000000', customer, { rate: '1700000' }),
      ], true);
      const settledRials = plain.rows.map(r => [r.settled?.[0]?.amount, r.settled?.[0]?.currency, r.settlement ?? null]);
      if (!plain.committed || JSON.stringify(settledRials) !== JSON.stringify([[4_000_000, 'IRR', null], [3_000_000, 'IRR', null]])) problems.push(`the rial receipts read ${JSON.stringify(plain.rows)}`);
      problems.push(...await outOfBalance());
      assertNoProblems(problems);
      return 'a euro receipt and two rial receipts closed the euro invoice; the rate differences are in 5201 and 7008';
    }));
  }

  return results;
}
