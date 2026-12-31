import { eq, sql } from 'drizzle-orm';
import { orm } from '../../db/drizzle.js';
import { bankAccounts } from '../../db/schema.js';
import { fin } from '../../lib/financialDecimal.js';
import type { StockImportResult, StockImportRow } from '../../lib/historyImport/stockHistoryImport.js';
import type { TreasuryImportResult, TreasuryImportRow } from '../../lib/historyImport/treasuryHistoryImport.js';
import { createTestCustomer, createTestItem } from '../fixtures/factories.js';
import { newWorker } from '../invariants/payrollScenarios.js';
import { money } from '../../lib/money.js';
import { FinancialHealthService } from '../../services/accounting/financialHealth.service.js';
import { inboxEntityFields } from '../../services/workflow/workflowInboxRows.js';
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
const RATE = 1_640_000;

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
    await runCase(results, invoiceId, 'v12 request 21: a past euro invoice of 37 lines of an ordinary customer is previewed and posted with the sum of its lines in euros, its rate stays on it, its voucher balances in rials and the debt stands in euros in 1201; a colleague\'s euro invoice stays refused; its return is recorded in the app', () => inFiscalSandbox(async () => {
      const problems: string[] = [];
      const w = await euroWorld();
      const customer = await createTestCustomer({ partyType: 'customer' });
      const colleague = await createTestCustomer({ partyType: 'customer' });
      await w.link(colleague, 'colleague');

      let sum = fin(0);
      const lines = Array.from({ length: 37 }, (_, i) => {
        const [quantity, price] = [1 + (i >> 1), (7.03 + i * 1.37).toFixed(2)];
        sum = sum.add(fin(price).multiply(quantity));
        return w.line(i + 2, '812', customer, quantity, price, i === 36 ? { itemCode: w.items[2].code } : {}); // the item of the return is sold once
      });
      const expected = { invoiceRef: '812', lines: 37, total: sum.toString(), exchangeRate: String(RATE), rialTotal: sum.multiply(RATE).round(0).toString() };
      const check = (step: string, result: StockImportResult) => {
        if (result.rows.some(r => r.sheet === SALES && r.rowNo < 100 && r.status !== 'ok')) problems.push(`${step}: ${JSON.stringify(result.rows.filter(r => r.status !== 'ok').slice(0, 2))}`);
        const [read] = result.euroInvoices;
        if (result.euroInvoices.length !== 1 || !fin(read.total).equals(sum) || JSON.stringify({ ...read, total: expected.total }) !== JSON.stringify(expected)) {
          problems.push(`${step} shows ${JSON.stringify(result.euroInvoices)}, expected ${JSON.stringify(expected)}`);
        }
      };
      const preview = await w.stock([...w.openings, ...lines, w.line(101, '813', colleague, 40, '12.5')], false);
      check('the preview', preview);
      const refused = preview.rows.find(r => r.rowNo === 101);
      if (refused?.status !== 'error' || !refused.message?.includes('حساب جاری همکار') || !refused.message.includes('۸۱۳')) problems.push(`a colleague's euro invoice read ${JSON.stringify(refused)}`);

      const posted = await w.stock([...w.openings, ...lines], true);
      check('the post', posted);
      const doc = await w.documentOf('812');
      if (!posted.committed || doc?.currency !== 'EUR' || Number(doc.rate) !== RATE || doc.stamp !== '') problems.push(`the invoice is ${JSON.stringify(doc)}, expected EUR at ${RATE} on no running account`);
      const state = await w.state(doc.id);
      if (!fin(state.remaining).equals(sum)) problems.push(`the invoice has ${state.remaining} left, expected ${sum.toString()}`);
      const owed = await w.balance(customer, '1201', 'EUR');
      if (!fin(owed.amount).equals(sum) || Math.abs(owed.rial - Number(expected.rialTotal)) > 3) problems.push(`the customer owes ${JSON.stringify(owed)}, expected ${sum.toString()} euros worth ${expected.rialTotal}`);

      // one unit of the last line comes back on the invoice in the app, at its price and rate
      const back = await w.document('return', customer, [{ itemId: w.items[2].id, quantity: 1, unit_price: Number(lines[36].unitPrice) }], { returnOfDocumentId: doc.id, currency: 'EUR', exchangeRate: RATE });
      if (back.status >= 300) problems.push(`the return in the app answered ${brief(back)}`);
      const afterReturn = await w.balance(customer, '1201', 'EUR');
      if (!fin(afterReturn.amount).equals(sum.subtract(String(lines[36].unitPrice)))) problems.push(`after the return the customer owes ${JSON.stringify(afterReturn)}`);
      // an invoice with a doubtful line has no total to compare yet: two lines alike wait as duplicates
      const partial = await w.stock([w.line(2, '816', customer, 31, '20'), w.line(4, '816', customer, 31, '20'), w.line(6, '816', customer, 33, '45')], false);
      if (partial.duplicateCount !== 1 || partial.euroInvoices.length > 0) problems.push(`an invoice with a doubtful line read ${JSON.stringify(partial)}`);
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
        ...w.openings, w.line(2, '812', customer, 2, '250.5'), w.line(3, '812', customer, 5, '99.9'), w.line(4, '815', partner, 1, '100'),
        // an older open rial invoice of the same customer
        w.line(5, '810', customer, 7, '1500000', { date: '1405-05-02', currency: undefined, exchangeRate: undefined }),
      ], true);
      if (!sales.committed) throw new Error(`setup: the invoices read ${JSON.stringify(sales.rows)}`);
      const [euroInvoice, rialInvoice] = [(await w.documentOf('812')).id, (await w.documentOf('810')).id]; // 1,000.5 euros
      const [euro, rial] = [await emptyBank('EUR'), await emptyBank()];

      const rowError = async (label: string, row: TreasuryImportRow, part: string) => {
        const result = await w.treasury([row], false);
        if (result.rows[0]?.status !== 'error' || !result.rows[0].message?.includes(part)) problems.push(`${label}: ${JSON.stringify(result.rows)}, expected an error naming «${part}»`);
      };
      for (const rate of [undefined, '0', '1', 'abc']) await rowError(`rials with the rate ${rate}`, w.receipt(2, '1405-05-15', rial, '1000000', customer, { invoiceRef: '812', rate }), 'نرخ تسعیر');
      await rowError('rials with a rate for an invoice that is not in the app', w.receipt(2, '1405-05-15', rial, '1000000', customer, { invoiceRef: '899', rate: '1640000' }), '«899»');
      await rowError('rials with a rate for the invoice of another customer', w.receipt(2, '1405-05-15', rial, '1000000', customer, { invoiceRef: '815', rate: '1640000' }), '«815»');
      await rowError('rials of a partner on the partner\'s invoice', w.receipt(2, '1405-05-15', rial, '1000000', partner, { invoiceRef: '815', rate: '1640000' }), 'حساب جاری شریک');
      await rowError('a fraction of a rial', w.receipt(2, '1405-05-15', rial, '1000000.5', customer, { invoiceRef: '812', rate: '1640000' }), 'اعشار');

      // 400 euros at 1,750,000; 360,000,000 rials at 1,800,000 (200 euros); the 400.5 euros left at 1,590,000
      const rows = [
        w.receipt(2, '1405-05-15', euro, '400', customer, { rate: '1750000' }),
        w.receipt(3, '1405-05-20', rial, '360000000', customer, { invoiceRef: 'فاکتور ۸۱۲', rate: '1800000' }),
        w.receipt(4, '1405-05-25', rial, '636795000', customer, { invoiceRef: '812', rate: '1590000' }),
      ];
      const preview = await w.treasury(rows, false);
      const read = preview.rows.map(r => [r.status, r.settled?.map(s => [s.amount, s.currency]), r.settlement ? [r.settlement.currency, Number(r.settlement.rate), Number(r.settlement.amount)] : null]);
      const wanted = [['ok', [[400, 'EUR']], null], ['ok', [[200, 'EUR']], ['EUR', 1_800_000, 200]], ['ok', [[400.5, 'EUR']], ['EUR', 1_590_000, 400.5]]];
      if (JSON.stringify(read) !== JSON.stringify(wanted)) problems.push(`the preview read ${JSON.stringify(preview.rows)}, expected ${JSON.stringify(wanted)}`);

      if (!(await w.treasury(rows.slice(0, 2), true)).committed) problems.push('the first two receipts were not posted');
      const midway = [await w.balance(customer, '1201', 'EUR'), (await w.state(euroInvoice)).remaining];
      const expectedMidway = [{ amount: 400.5, rial: 400.5 * RATE, exchange: 400 * 110_000 + 200 * 160_000 }, 400.5];
      if (JSON.stringify(midway) !== JSON.stringify(expectedMidway)) problems.push(`after two receipts: ${JSON.stringify(midway)}, expected ${JSON.stringify(expectedMidway)}`);
      if (!(await w.treasury(rows.slice(2), true)).committed) problems.push('the last receipt was not posted');
      const end = [await w.balance(customer, '1201', 'EUR'), (await w.state(euroInvoice)).remaining, (await w.state(rialInvoice)).parts.length];
      const expectedEnd = [{ amount: 0, rial: 0, exchange: 76_000_000 - 400.5 * 50_000 }, 0, 0];
      if (JSON.stringify(end) !== JSON.stringify(expectedEnd)) problems.push(`at the end: ${JSON.stringify(end)}, expected ${JSON.stringify(expectedEnd)}`);
      if (await w.bankBalance(euro) !== 400 || await w.bankBalance(rial) !== 360_000_000 + 636_795_000) problems.push(`the accounts hold ${await w.bankBalance(euro)} euros and ${await w.bankBalance(rial)} rials`);

      // a rial row that names a rial invoice is a rial receipt whatever its rate cell holds, and so is one with no number and a remark there
      const plain = await w.treasury([
        w.receipt(5, '1405-05-26', rial, '4000000', customer, { invoiceRef: '810', rate: '1640000' }), w.receipt(6, '1405-05-26', rial, '3000000', customer, { rate: '-' }),
      ], true);
      const settledRials = plain.rows.map(r => [r.settled?.[0]?.amount, r.settled?.[0]?.currency, r.settlement ?? null]);
      if (!plain.committed || JSON.stringify(settledRials) !== JSON.stringify([[4_000_000, 'IRR', null], [3_000_000, 'IRR', null]])) problems.push(`the rial receipts read ${JSON.stringify(plain.rows)}`);

      await rowError('a rate with no number, of a customer whose euro invoice is paid', w.receipt(7, '1405-05-27', rial, '1000000', customer, { rate: '1800000' }), 'شمارهٔ فاکتور ندارد');
      await rowError('euros of a partner on the partner\'s invoice', w.receipt(7, '1405-05-27', euro, '10', partner, { invoiceRef: '815', rate: '1800000' }), 'حساب جاری شریک');
      // a customer with an open euro invoice (300 euros) and one dated after the money
      const other = await createTestCustomer({ partyType: 'customer' });
      if (!(await w.stock([w.line(2, '820', other, 3, '100'), w.line(3, '821', other, 5, '100', { date: '1405-05-30' })], true)).committed) throw new Error('setup: the invoices of the second customer');
      const open = (await w.documentOf('820')).id;
      for (const invoiceRef of ['820/821', 'فاکتور 820 و 821', '820 - رسید', undefined]) {
        await rowError(`a rate beside «${invoiceRef}»`, w.receipt(7, '1405-05-27', rial, '1000000', other, { invoiceRef, rate: '1800000' }), 'نرخ ردیف را پاک کنید');
      }
      await rowError('a rate of too many decimals beside an unknown number', w.receipt(7, '1405-05-27', rial, '1000000', other, { invoiceRef: '899', rate: '1785714.28571428' }), '«899»');
      const noRate = (await w.treasury([w.receipt(7, '1405-05-27', rial, '1000000', other, { rate: '1' })], false)).rows[0];
      if (noRate.status !== 'ok' || noRate.settlement || noRate.notice) problems.push(`plain rials read ${JSON.stringify(noRate)}`);
      // 100 euros in rials and 50 in euros for the later invoice stay on account; 330 euros for the open one leave 30 there
      const later = await w.treasury([
        w.receipt(7, '1405-05-27', rial, '180000000', other, { invoiceRef: '821', rate: '1800000' }), w.receipt(8, '1405-05-27', euro, '50', other, { invoiceRef: '821', rate: '1800000' }),
        w.receipt(9, '1405-05-28', rial, '594000000', other, { invoiceRef: '820', rate: '1800000' }),
      ], true);
      const notices = later.rows.map(r => [r.settled?.map(s => s.amount) ?? [], r.notice?.includes('«821»') ?? null, ['۱۰۰ یورو', '۵۰ یورو', '۳۰ یورو'].find(x => r.notice?.includes(x))]);
      if (!later.committed || JSON.stringify(notices) !== JSON.stringify([[[], true, '۱۰۰ یورو'], [[], true, '۵۰ یورو'], [[300], false, '۳۰ یورو']])) problems.push(`money for a later invoice read ${JSON.stringify(later.rows)}`);
      if ((await w.state(open)).remaining !== 0) problems.push('the open euro invoice was not settled by the row that names it');
      // 40 of those euros are paid back in rials: the euro account moves, and a payment without a rate is refused
      const before = await w.balance(other, '1201', 'EUR');
      const back = w.receipt(10, '1405-05-29', rial, '72000000', other, { kind: 'payment', settleOldest: false, invoiceRef: '820', rate: '1800000' });
      await rowError('rials paid back without a rate', { ...back, rate: undefined }, 'نرخ تسعیر');
      await rowError('rials paid back with a rate and no number', { ...back, invoiceRef: undefined }, 'شمارهٔ فاکتور ندارد');
      const paid = await w.treasury([back], true);
      const after = await w.balance(other, '1201', 'EUR');
      if (!paid.committed || Number(paid.rows[0].settlement?.amount) !== 40 || paid.rows[0].notice || after.amount - before.amount !== 40) problems.push(`rials paid back read ${JSON.stringify(paid.rows)}, the balance ${JSON.stringify([before, after])}`);
      problems.push(...await outOfBalance());
      assertNoProblems(problems);
      return 'a euro receipt and two rial receipts closed the euro invoice; the rate differences are in 5201 and 7008';
    }));
  }

  const decimalsId = 'reg_foreign_price_three_decimals_v12';
  if (shouldRun(decimalsId, 'v12', 'history_import', 'sales', 'settlement', 'currency')) {
    await runCase(results, decimalsId, 'v12: a euro or dollar price of three decimals is kept as entered, by the history import and by the forms: on the line, in the sum of the invoice, in the customer\'s balance and in the receipt that settles it', () => inFiscalSandbox(async () => {
      const problems: string[] = [];
      const w = await euroWorld();
      const customer = await createTestCustomer({ partyType: 'customer' });
      const pricesOf = async (documentId: number) => ((await orm.execute(sql`SELECT unit_price::text AS price FROM document_items WHERE document_id = ${documentId} ORDER BY id`)).rows as Array<{ price: string }>).map(r => Number(r.price));
      const same = (step: string, read: unknown, wanted: unknown) => { if (JSON.stringify(read) !== JSON.stringify(wanted)) problems.push(`${step}: ${JSON.stringify(read)}, expected ${JSON.stringify(wanted)}`); };

      // 1 x 12.345 + 1 x 0.125 + 3 x 7.111 = 33.803 euros
      const lines = [w.line(2, '830', customer, 1, '12.345'), w.line(3, '830', customer, 1, '0.125'), w.line(4, '830', customer, 3, '7.111')];
      same('the preview', (await w.stock([...w.openings, ...lines], false)).euroInvoices.map(i => Number(i.total)), [33.803]);
      if (!(await w.stock([...w.openings, ...lines], true)).committed) throw new Error('the invoice was not posted');
      const imported = (await w.documentOf('830')).id;
      same('the prices of the imported lines', await pricesOf(imported), [12.345, 0.125, 7.111]);
      same('what the imported invoice has left', (await w.state(imported)).remaining, 33.803);
      same('the balance of the customer', (await w.balance(customer, '1201', 'EUR')).amount, 33.803);
      const euro = await emptyBank('EUR');
      const paid = await w.treasury([w.receipt(2, '1405-05-15', euro, '12.347', customer, { rate: '1650000' })], true);
      same('the receipt', paid.rows[0].settled?.map(s => s.amount), [12.347]);
      same('the account', await w.bankBalance(euro), 12.347);
      same('what is left after it', [(await w.state(imported)).remaining, (await w.balance(customer, '1201', 'EUR')).amount], [21.456, 21.456]);

      let proforma = 0;
      for (const currency of ['EUR', 'USD']) {
        for (const type of ['proforma', 'invoice'] as const) {
          const made = await w.document(type, await createTestCustomer({ partyType: 'customer' }), [{ itemId: w.items[0].id, quantity: 1, unit_price: 45.679 }], { currency, exchangeRate: RATE, inOut: 'out', status: type === 'proforma' ? 'proforma' : 'final' });
          const id = Number(made.body?.docId);
          if (made.status >= 300 || !id) problems.push(`the ${type} in ${currency} answered ${brief(made)}`);
          else same(`the price of the ${type} in ${currency}`, await pricesOf(id), [45.679]);
          if (type === 'proforma' && currency === 'EUR') proforma = id;
        }
      }

      // the approval inbox: the opening balance of a euro account in euros, and a voucher of two rates in rials
      const card = async (entityType: string, entityId: number) => {
        const { amount, currency } = await inboxEntityFields({ id: 0, entityType, entityId: String(entityId), currentStateId: 0, startedBy: null, startedByName: '', snapshotDsl: null } as never);
        return [amount, currency];
      };
      await orm.update(bankAccounts).set({ initialBalance: money('12.345') }).where(eq(bankAccounts.id, euro));
      same('the inbox card of the euro account', await card('bank_account', euro), [12.345, 'EUR']);
      const vouchers = (await orm.execute(sql`SELECT voucher_id AS id, COUNT(DISTINCT (currency, COALESCE(exchange_rate, 1)))::int AS kinds, MIN(currency) AS currency, SUM(debit)::float8 AS own,
        SUM(ROUND(debit * CASE WHEN currency = 'IRR' THEN 1 ELSE exchange_rate END))::float8 AS rial FROM journal_voucher_items WHERE is_deleted = 0 GROUP BY voucher_id`)).rows as Array<{ id: number; kinds: number; currency: string; own: number; rial: number }>;
      const mixed = vouchers.find(v => v.kinds > 1);
      if (!mixed) throw new Error('setup: no voucher of two rates');
      same('the inbox card of a voucher of two rates', await card('journal_voucher', mixed.id), [mixed.rial, 'IRR']);
      const one = vouchers.find(v => v.kinds === 1 && v.currency !== 'IRR');
      if (!one) throw new Error('setup: no voucher in one foreign currency');
      await orm.execute(sql`UPDATE journal_vouchers SET currency = 'IRR', voucher_type = 'closing', source_fiscal_year = NULL WHERE id = ${one.id}`);
      same('the inbox card of a voucher in one currency under a rial header', await card('journal_voucher', one.id), [one.own, one.currency]);

      // the financial health lists name the currency of the record, not rial
      await orm.execute(sql`UPDATE bank_accounts SET account_id = NULL WHERE id = ${euro}`);
      await orm.execute(sql`UPDATE documents SET date = '2026-01-10' WHERE id = ${proforma}`);
      const [cheque] = (await orm.execute(sql`INSERT INTO cheques (type, cheque_number, bank_name, issue_date, due_date, amount, currency, party_name, status)
        VALUES ('received', 'ERP-TEST-E1', 'ERP-TEST-MARKER', '2026-01-10', '2026-01-11', 12.345, 'EUR', 'ERP-TEST-MARKER', 'received') RETURNING id`)).rows as Array<{ id: number }>;
      const health = await FinancialHealthService.runHealthCheck();
      const listed = (test: string, id: number | string) => {
        const item = health.tests.find(t => t.id === test)?.items?.find(i => i.id === id);
        return [item?.amount, item?.currency];
      };
      same('an account without a ledger account', listed('bank_accounts_mapping', euro), [12.347, 'EUR']);
      same('an old proforma', listed('commercial_docs_unlinked', proforma), [45.679, 'EUR']);
      same('an overdue cheque', listed('overdue_cheques', cheque.id), [12.345, 'EUR']);
      same('a cheque without a voucher', listed('treasury_without_voucher', `cheque-${cheque.id}`), [12.345, 'EUR']);
      same('a voucher of the closing type', listed('manual_vouchers_closing_type', one.id), [one.own, one.currency]);

      problems.push(...await outOfBalance());
      assertNoProblems(problems);
      return 'three decimals stand on every line, sum, balance and receipt';
    }));
  }

  return results;
}
