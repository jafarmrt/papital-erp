import { eq } from 'drizzle-orm';
import { orm } from '../../db/drizzle.js';
import { customers, documents, treasuryTransactions } from '../../db/schema.js';
import type { StockImportResult, StockImportRow } from '../../lib/historyImport/stockHistoryImport.js';
import type { TreasuryImportResult, TreasuryImportRow } from '../../lib/historyImport/treasuryHistoryImport.js';
import { readDocumentPayableAndSettled } from '../../services/documents/documentRemainingAmount.js';
import { createTestCustomer, createTestItem } from '../fixtures/factories.js';
import { newWorker } from '../invariants/payrollScenarios.js';
import { TestCaseResult } from '../types.js';
import { type ShouldRun, assertNoProblems, inFiscalSandbox, runCase, sandboxAdminClient } from './fiscalClosingTests.js';
import { fundedBank, postTo } from './historyImportPurchaseRefsV11Tests.js';

/**
 * v12, request 15: a receipt of the history import that names a sales invoice settles it first, also when the invoice is
 * dated after the money. Red before this change: the money went to an older invoice or stayed on account unsaid.
 */

const TREASURY = '/api/accounting/treasury/history-import';
const STOCK = '/api/inventory/history-import';
/** words of the notices the cases look for */
const LATER = 'بعد از دریافت است';
const LATER_DAY = '۱۴۰۵/۰۵/۱۵';
const NOT_HERE = 'در برنامه نیست';
const OTHERS = 'مال مشتری دیگری است';
const PAID = 'مانده‌ای ندارد';
const RUNNING = 'حساب جاری همکار';

export async function runHistoryImportNamedInvoiceV12Tests(shouldRun: ShouldRun): Promise<TestCaseResult[]> {
  const results: TestCaseResult[] = [];
  const id = 'reg_history_import_named_invoice_v12';
  if (shouldRun(id, 'v12', 'history_import', 'sales', 'treasury', 'settlement')) {
    await runCase(results, id, 'v12 history import (request 15): a receipt that names an invoice dated after it settles that invoice and says so, no date changes; without a number it leaves the later invoice alone; a number of another customer, of no invoice here or of a voided one keeps the money on account and says why; what a named invoice leaves goes to the open invoices up to the day of the receipt', () => inFiscalSandbox(async () => {
      const problems: string[] = [];
      const expect = (what: string, got: unknown, want: unknown) => { if (got !== want) problems.push(`${what} read ${String(got)}, expected ${String(want)}`); };
      const admin = await sandboxAdminClient();
      const item = await createTestItem({ type: 'product', stocks: {}, weightedAverageCost: 0 });
      const [customer, other] = [await createTestCustomer({ partyType: 'customer' }), await createTestCustomer({ partyType: 'customer' })];
      const bank = await fundedBank();
      const sale = (rowNo: number, invoiceRef: string, date: string, price: string, customerId = customer.id): StockImportRow =>
        ({ rowNo, sheet: 'sales', date, kind: 'sale', itemCode: item.code, quantity: '1', unitPrice: price, invoiceRef, customerId });
      const stock = await postTo<StockImportResult>(admin, STOCK, [
        { rowNo: 2, sheet: 'stock', date: '1405-01-01', kind: 'opening', itemCode: item.code, quantity: '50', unitCost: '1000' },
        sale(3, '50', '1405-05-01', '300000'), sale(4, '61', '1405-05-15', '500000'), sale(5, '62', '1405-05-16', '400000'), sale(6, '70', '1405-05-02', '900000', other.id),
      ], true);
      if (!stock.committed) throw new Error(`setup: the invoices read ${JSON.stringify(stock.rows)}`);
      const idOf = async (rowNo: number) => (await orm.select({ id: documents.id, date: documents.date }).from(documents)
        .where(eq(documents.refNumber, String(stock.rows.find(r => r.rowNo === rowNo)?.created?.[0]))))[0];
      const [old, later, last, others] = [await idOf(3), await idOf(4), await idOf(5), await idOf(6)];
      const paid = async (doc: { id: number }) => (await readDocumentPayableAndSettled(orm, doc.id))?.settled.toNumber();
      const all = async () => (await Promise.all([old, later, last, others].map(paid))).join('/');
      const receipt = (rowNo: number, date: string, amount: string, invoiceRef?: string): TreasuryImportRow => ({
        rowNo, sheet: 'money', date, kind: 'receipt', bankAccountId: bank, amount, partyType: 'customer', partyId: customer.id, partyName: customer.name, settleOldest: true, ...(invoiceRef ? { invoiceRef } : {}),
      });
      const send = (rows: TreasuryImportRow[], commit = true) => postTo<TreasuryImportResult>(admin, TREASURY, rows, commit);

      const plain = (await send([receipt(2, '1405-05-10', '350000')], false)).rows[0];
      expect('a receipt with no number', `${plain.settled?.map(s => s.amount)} ${plain.notice}`, '300000 undefined');

      const day10 = await send([receipt(2, '1405-05-10', '450000', '61')]);
      expect('a receipt naming the later invoice', `${day10.committed} ${day10.rows[0].settled?.map(s => s.amount)} ${day10.rows[0].notice?.includes(LATER)} ${day10.rows[0].notice?.includes(LATER_DAY)}`, 'true 450000 true true');
      expect('the invoices after it', await all(), '0/450000/0/0');
      expect('the day of the invoice', String((await idOf(4)).date), String(later.date));

      // 50,000 closes the later invoice it names; the rest goes to the open invoice of before the day, not to the one of day 16
      const rest = await send([receipt(3, '1405-05-11', '100000', 'فاکتور ۶۱')]);
      expect('what a named invoice leaves', `${rest.rows[0].settled?.map(s => s.amount)} ${await all()}`, '50000,50000 50000/500000/0/0');

      const wrong = await send([receipt(4, '1405-05-12', '1000', '70'), receipt(5, '1405-05-12', '2000', '99'), receipt(6, '1405-05-12', '3000', 'TR-99'), receipt(7, '1405-05-12', '4000', '61')]);
      const read = wrong.rows.map(r => `${r.settled?.length ?? 0}${[OTHERS, NOT_HERE, PAID].map(w => (r.notice?.includes(w) ? 1 : 0)).join('')}`).join(' ');
      expect('another customer, no such invoice, a tracking number, a paid invoice', `${wrong.committed} ${read}`, 'true 0100 0010 1000 1001');
      expect('the invoices after them', await all(), '57000/500000/0/0');

      // the money first, then its invoice: put on it by hand
      const early = await send([receipt(9, '1405-05-13', '250000', '80')]);
      const came = await postTo<StockImportResult>(admin, STOCK, [sale(7, '80', '1405-05-20', '250000')], true);
      const [late] = await orm.select({ id: documents.id }).from(documents).where(eq(documents.refNumber, String(came.rows[0].created?.[0])));
      const [money] = await orm.select({ id: treasuryTransactions.id }).from(treasuryTransactions).where(eq(treasuryTransactions.transactionNumber, String(early.rows[0].created?.[0])));
      const put = await admin.put(`/api/accounting/treasury/${money?.id}/allocations`, { allocations: [{ documentId: late?.id, amount: 250000 }], openedWith: [] });
      expect('the invoice that came after its money', `${put.status} ${late && await paid(late)}`, '200 250000');

      // a colleague's invoice was settled from their running account: its number takes nothing and sends nothing elsewhere
      const colleague = await createTestCustomer({ partyType: 'customer' });
      await orm.update(customers).set({ personnelId: await newWorker('ERP-TEST-MARKER named invoice'), runningAccount: 'colleague' }).where(eq(customers.id, colleague.id));
      const own = await postTo<StockImportResult>(admin, STOCK, [sale(8, '90', '1405-05-21', '100000', colleague.id)], true);
      const read90 = (await send([{ ...receipt(10, '1405-05-22', '100000', '90'), partyId: colleague.id, partyName: colleague.name }], false)).rows[0];
      expect('a receipt naming a colleague’s invoice', `${own.committed} ${read90.status} ${read90.settled?.length ?? 0} ${read90.notice?.includes(RUNNING)}`, 'true ok 0 true');

      // the number of a voided invoice names nothing
      const gone = await admin.del(`/api/documents/${last.id}`);
      expect('voiding the last invoice', gone.status, 200);
      const voided = (await send([receipt(8, '1405-05-18', '400000', '62')], false)).rows[0];
      expect('a receipt naming the voided invoice', `${voided.status} ${voided.settled?.length ?? 0} ${voided.notice?.includes(NOT_HERE)}`, 'ok 0 true');
      assertNoProblems(problems);
      return 'the named invoice is settled whatever its day, and money never goes to another invoice than the one named';
    }));
  }
  return results;
}
