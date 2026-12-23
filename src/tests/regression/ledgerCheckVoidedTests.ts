import { eq, inArray } from 'drizzle-orm';
import { orm } from '../../db/drizzle.js';
import { documents, journalVoucherItems, journalVouchers } from '../../db/schema.js';
import { businessTodayIsoDate } from '../../lib/businessClock.js';
import type { ReportLedgerCheck } from '../../lib/reports/ledgerCheck.js';
import { AccountMappingService } from '../../services/accounting/accountMapping.service.js';
import { ChartOfAccountsService } from '../../services/accounting/chartOfAccounts.service.js';
import { DocumentService } from '../../services/document.service.js';
import { createTestItem, createTestWarehouse, testSupplier } from '../fixtures/factories.js';
import type { TestCaseResult } from '../types.js';
import { accountIdsByCode, assertNoProblems, inFiscalSandbox, postApproved, runCase, sandboxAdminClient, sandboxClientWith, type ShouldRun } from './fiscalClosingTests.js';

/**
 * v12: the ledger line of the sales and the purchase report names the voided documents behind a difference: the report leaves
 * a voided document out of its own day, the ledger keeps it there and reverses it on the day of the void.
 */

const shift = (iso: string, days: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
const differ = (label: string, got: unknown, expected: unknown): string[] =>
  JSON.stringify(got) === JSON.stringify(expected) ? [] : [`${label}: got ${JSON.stringify(got)}, expected ${JSON.stringify(expected)}`];

const summary = (ledger: ReportLedgerCheck | null) => ledger && ({
  report: Number(ledger.reportNet), ledger: Number(ledger.ledgerTotal), draft: Number(ledger.draft), difference: Number(ledger.difference),
  voided: Number(ledger.voided.difference), unexplained: Number(ledger.unexplained),
  rows: ledger.voided.rows.map(r => `${r.type}:${r.refNumber}:${Number(r.ledger)}`),
});

async function setup() {
  const today = await businessTodayIsoDate();
  const wh = await createTestWarehouse();
  const supplier = await testSupplier('V12 ledger supplier');
  const item = await createTestItem({ type: 'product', stocks: { [wh.code]: 100 }, weightedAverageCost: 100 });
  const admin = await sandboxAdminClient();
  const make = async (docType: string, date: string, quantity: number, unitPrice: number, more: Record<string, unknown> = {}): Promise<{ id: number; ref: string }> => {
    const inbound = docType !== 'invoice';
    const id = await DocumentService.createDocument({
      docType, status: 'final', inOut: inbound ? 'in' : 'out', date, user: 'v12', buyerName: inbound ? supplier : 'V12 ledger buyer', location: wh.code,
      items: [{ itemId: item.id, quantity, unitPrice, location: wh.code, donated: unitPrice === 0 || undefined }], ...more,
    } as Parameters<typeof DocumentService.createDocument>[0]);
    const res = await admin.get(`/api/documents/${id}`);
    return { id, ref: String((res.body as { refNumber?: unknown; ref_number?: unknown }).refNumber ?? (res.body as { ref_number?: unknown }).ref_number) };
  };
  const approve = (ids: number[], status: 'approved' | 'permanent' = 'approved') => orm.update(journalVouchers).set({ status }).where(inArray(journalVouchers.sourceDocumentId, ids));
  const check = async (report: 'sales' | 'purchases', from: string, to: string, more = '', client: { get: typeof admin.get } = admin) => {
    const res = await client.get(`/api/reports/${report}?from=${from}&to=${to}${more}`);
    if (res.status !== 200) throw new Error(`${report} ${from} answered ${res.status}: ${JSON.stringify(res.body).slice(0, 200)}`);
    return res.body as { ledger: ReportLedgerCheck | null; ledgerUnavailable: string | null };
  };
  return { today, then: shift(today, -40), item, make, approve, check };
}

export async function runLedgerCheckVoidedTests(shouldRun: ShouldRun): Promise<TestCaseResult[]> {
  const results: TestCaseResult[] = [];

  const salesId = 'reg_sales_ledger_check_voided_v12';
  if (shouldRun(salesId, 'v12', 'reports', 'sales', 'ledger', 'void')) {
    await runCase(results, salesId, 'v12: the sales report lists the voided invoices that make it differ from the ledger, in the month of the invoice and of the void', async () => inFiscalSandbox(async () => {
      const { today, then, make, approve, check } = await setup();
      const kept = await make('invoice', then, 1, 1_000);
      const voided = await make('invoice', then, 2, 1_500);
      const draft = await make('invoice', then, 1, 700);
      const sameDay = await make('invoice', today, 1, 90);
      await approve([kept.id], 'permanent');
      await approve([voided.id, sameDay.id]);
      const problems = differ('before the void', summary((await check('sales', then, then)).ledger), {
        report: 4_700, ledger: 4_700, draft: 700, difference: 0, voided: 0, unexplained: 0, rows: [],
      });
      for (const doc of [voided, draft, sameDay]) await DocumentService.deleteDocument(doc.id, 'v12');
      // voided half past midnight in Tehran, still the day before in UTC
      await orm.update(documents).set({ deletedAt: `${shift(today, -1)}T21:00:00Z` }).where(eq(documents.id, voided.id));

      const past = (await check('sales', then, then)).ledger;
      problems.push(
        // the voucher of the draft one is deleted with it, so only the approved one stays in the ledger of that day
        ...differ('month of the invoice', summary(past), {
          report: 1_000, ledger: 4_000, draft: 0, difference: -3_000, voided: -3_000, unexplained: 0, rows: [`invoice:${voided.ref}:3000`],
        }),
        ...differ('its row', past?.voided.rows.map(r => [r.party, r.date, r.voidedOn, r.vouchers.length, r.vouchers[0]?.date]), [['V12 ledger buyer', then, today, 1, then]]),
        // the day of the void holds the reversal; the invoice of the same day is reversed there and leaves nothing
        ...differ('month of the void', summary((await check('sales', today, today)).ledger), {
          report: 0, ledger: -3_000, draft: 0, difference: 3_000, voided: 3_000, unexplained: 0, rows: [`invoice:${voided.ref}:-3000`],
        }),
        ...differ('both months', summary((await check('sales', then, today)).ledger), {
          report: 1_000, ledger: 1_000, draft: 0, difference: 0, voided: 0, unexplained: 0, rows: [],
        }),
      );

      // a manual voucher on the sales account is the part the voided documents do not explain
      const acc = await accountIdsByCode('1001', '5001');
      await postApproved(then, acc['1001'], acc['5001'], 250, 'V12 manual sale');
      // the voucher that closes a fiscal year empties the sales account and is not counted
      const closing = await postApproved(then, acc['5001'], acc['1001'], 5_000, 'V12 closing');
      await orm.update(journalVouchers).set({ voucherType: 'closing', sourceFiscalYear: 1404 }).where(eq(journalVouchers.id, closing));
      problems.push(...differ('with a manual voucher', summary((await check('sales', then, then)).ledger), {
        report: 1_000, ledger: 4_250, draft: 0, difference: -3_250, voided: -3_000, unexplained: -250, rows: [`invoice:${voided.ref}:3000`],
      }));
      assertNoProblems(problems);
      return 'the voided invoice stands with +3,000 in its own month and with -3,000 in the month of the void';
    }));
  }

  const purchaseId = 'reg_purchase_ledger_check_v12';
  if (shouldRun(purchaseId, 'v12', 'reports', 'purchase', 'ledger', 'void')) {
    await runCase(results, purchaseId, 'v12: the purchase report is compared with the vouchers of the purchases and lists the voided ones', async () => inFiscalSandbox(async () => {
      const { today, then, item, make, approve, check } = await setup();
      const kept = await make('purchase', then, 10, 200);
      const euro = await make('receipt', then, 1, 10, { currency: 'EUR', exchangeRate: 500 });
      const voided = await make('receipt', then, 3, 100);
      // goods without a price are stock at their average cost, not a purchase; a sale moves the stock accounts too
      await make('receipt', then, 2, 0);
      await make('receipt', then, 2, 0, { currency: 'EUR', exchangeRate: 500 });
      const sale = await make('invoice', then, 1, 1_000);
      await approve([kept.id, euro.id, voided.id, sale.id]);
      // the exchange difference of a foreign purchase stands in its voucher and is no goods, on whichever income account
      const acc = await accountIdsByCode('3001', '5201', '5204');
      const [euroVoucher] = await orm.select({ id: journalVouchers.id }).from(journalVouchers).where(eq(journalVouchers.sourceDocumentId, euro.id));
      for (const incomeId of [acc['5201'], acc['5204']]) {
        await orm.insert(journalVoucherItems).values([
          { voucherId: euroVoucher.id, accountId: acc['3001'], debit: 40, credit: 0, currency: 'IRR', exchangeRate: 1 },
          { voucherId: euroVoucher.id, accountId: incomeId, debit: 0, credit: 40, currency: 'IRR', exchangeRate: 1 },
        ] as unknown as Array<typeof journalVoucherItems.$inferInsert>);
      }
      const problems = differ('before the void', summary((await check('purchases', then, then)).ledger), {
        report: 7_300, ledger: 7_300, draft: 0, difference: 0, voided: 0, unexplained: 0, rows: [],
      });
      await DocumentService.deleteDocument(voided.id, 'v12');
      const past = (await check('purchases', then, then)).ledger;
      problems.push(
        ...differ('month of the purchase', summary(past), {
          report: 7_000, ledger: 7_300, draft: 0, difference: -300, voided: -300, unexplained: 0, rows: [`receipt:${voided.ref}:300`],
        }),
        ...differ('its accounts', past?.accounts.map(a => a.code), ['1403', '5204']),
        ...differ('month of the void', summary((await check('purchases', today, today)).ledger), {
          report: 0, ledger: -300, draft: 0, difference: 300, voided: 300, unexplained: 0, rows: [`receipt:${voided.ref}:-300`],
        }),
        ...differ('in euros', summary((await check('purchases', then, then, '&currency=EUR')).ledger), {
          report: 10, ledger: 10, draft: 0, difference: 0, voided: 0, unexplained: 0, rows: [],
        }),
      );
      for (const filter of [`itemId=${item.id}`, 'partyId=1', 'category=x']) {
        problems.push(...differ(filter, (await check('purchases', then, then, `&${filter}`)).ledgerUnavailable, 'filtered'));
      }
      // an old voucher keeps the donated-goods account that was mapped then
      const { '52': parentId } = await accountIdsByCode('52');
      await ChartOfAccountsService.createAccount({ code: '5299', name: 'V12 donated goods', level: 'subsidiary', parentId, accountType: 'revenue', nature: 'credit' });
      await AccountMappingService.saveMappings({ donatedGoodsIncomeAccountCode: '5299' });
      problems.push(...differ('donated goods mapped elsewhere since', summary((await check('purchases', then, then)).ledger)?.ledger, 7_300));
      // one account for the donated goods and the exchange gain
      await AccountMappingService.saveMappings({ donatedGoodsIncomeAccountCode: '5201' });
      await make('receipt', then, 1, 0);
      problems.push(...differ('donated goods on the account of the exchange gain', summary((await check('purchases', then, then)).ledger)?.ledger, 7_300));
      // a voucher changed by hand is what the voided documents do not explain
      await orm.update(journalVouchers).set({ date: today }).where(eq(journalVouchers.sourceDocumentId, kept.id));
      problems.push(...differ('a voucher on another day', summary((await check('purchases', then, then)).ledger), {
        report: 7_000, ledger: 5_300, draft: 0, difference: 1_700, voided: -300, unexplained: 2_000, rows: [`receipt:${voided.ref}:300`],
      }));
      const buyer = await sandboxClientWith(['reports.purchases']);
      const plain = await check('purchases', then, then, '', buyer);
      problems.push(...differ('without a key of the ledger', [plain.ledger, plain.ledgerUnavailable], [null, 'no_access']));
      assertNoProblems(problems);
      return 'purchases of 7,300 equal their vouchers; the voided receipt stands with 300 in its month and -300 in the month of the void';
    }));
  }

  const limitId = 'reg_ledger_check_voided_page_and_rounding_v12';
  if (shouldRun(limitId, 'v12', 'reports', 'sales', 'purchase', 'ledger', 'void', 'currency')) {
    await runCase(results, limitId, 'v12: the ledger line shows 20 voided documents and the export all of them, and the rounding of foreign rows is no difference', async () => inFiscalSandbox(async () => {
      const { today, then, make, approve, check } = await setup();
      const problems: string[] = [];
      const ids: number[] = [];
      for (let n = 1; n <= 21; n += 1) ids.push((await make('receipt', then, 1, 100 + n)).id, (await make('invoice', then, 1, 200 + n)).id);
      await approve(ids);
      for (const id of [...ids].reverse()) await DocumentService.deleteDocument(id, 'v12');
      for (const [report, least, sum] of [['purchases', 101, 2_331], ['sales', 201, 4_431]] as const) {
        const page = (await check(report, then, then)).ledger?.voided;
        const all = (await check(report, then, then, '&export=true')).ledger?.voided;
        // the smallest one is the one left out of the page, never out of the sum
        problems.push(
          ...differ(`${report} page`, page && [page.rows.length, page.rowCount, Number(page.difference), Number(page.rows[0].ledger), page.rows.some(r => Number(r.ledger) === least)], [20, 21, -sum, least + 20, false]),
          ...differ(`${report} export`, all && [all.rows.length, all.rowCount], [21, 21]),
        );
      }
      await make('invoice', today, 1.335, 17.77, { currency: 'EUR', exchangeRate: 617_250 });
      const rounded = (await check('sales', today, today)).ledger;
      const past = Number(rounded?.voided.difference);
      const difference = Math.abs(Number(rounded?.unexplained));
      if (!rounded || past === 0 || difference <= 1 || difference > rounded.tolerance || rounded.tolerance > 40) {
        problems.push(`rounding of a foreign invoice: unexplained ${difference}, tolerance ${rounded?.tolerance}`);
      }
      problems.push(...differ('tolerance in euros', (await check('sales', today, today, '&currency=EUR')).ledger?.tolerance, 0.01));
      assertNoProblems(problems);
      return 'page 20 and export 21 voided documents of each report; the rounding of a foreign invoice is within the tolerance';
    }));
  }

  return results;
}
