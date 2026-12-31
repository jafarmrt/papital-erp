import { sql } from 'drizzle-orm';
import { orm, pool } from '../../db/drizzle.js';
import { FiscalPeriodService } from '../../services/accounting/fiscalPeriod.service.js';
import { createTestCustomer } from '../fixtures/factories.js';
import { newWorker } from '../invariants/payrollScenarios.js';
import type { TestCaseResult } from '../types.js';
import { type ShouldRun, assertNoProblems, inFiscalSandbox, runCase, sandboxAdminClient, sandboxClientWith } from './fiscalClosingTests.js';
import { daysBefore } from './agingTestKit.js';
import { brief, codeOf, ok, world } from './receiptsOnInvoicesV11Tests.js';
import { secondUnitCase } from './salesCorrectionUnitCase.js';
import { rows, one, num, sheetOf, bodyOf, preview, send, correct, debtOf, stockPrint, salesReport, vatReport, voucherOf, expectIs, reportsAgree, balanced, returnOf, type Admin, type World } from './salesCorrectionTestKit.js';

/**
 * v12 request 9: «اصلاح قیمت فروش», the price of a final sales invoice corrected by a record of its own. Real Express routes on
 * PostgreSQL, each scenario in its own schema, so the figures of the reports are exact. Red before migration 0082: the route
 * `/documents/:id/sales-corrections` did not exist and the only way was to void the invoice and issue another.
 */
export async function runSalesCorrectionV12Tests(shouldRun: ShouldRun): Promise<TestCaseResult[]> {
  const results: TestCaseResult[] = [];
  const run = async (id: string, tags: string[], name: string, body: (admin: Admin, w: World, problems: string[]) => Promise<string>) => {
    if (!shouldRun(id, 'v12', 'sales_correction', ...tags)) return;
    await runCase(results, id, name, () => inFiscalSandbox(async () => {
      const problems: string[] = [];
      const admin = await sandboxAdminClient();
      const w = await world(admin);
      const done = await body(admin, w, problems);
      assertNoProblems(problems);
      return done;
    }));
  };

  await run('reg_sales_correction_discount_v12', ['documents', 'accounting', 'settlement', 'reports'],
    'v12 request 9: a fully paid invoice of 100 corrected with a discount of 10 stands at 90 with 10 on account, its number and day unchanged; one draft voucher of the difference; the Kardex and the average cost do not move; the reports agree with the ledger; a second correction to the first price brings the debt back',
    async (admin, w, problems) => {
      const invoice = await w.doc('invoice', w.customer, 100_000);
      const paid = await w.receipt(100_000, { documentId: invoice });
      if (!ok(paid)) throw new Error(`setup: the receipt answered ${brief(paid)}`);
      const before = await one(sql`SELECT ref_number, date::text, status, vat_amount::text FROM documents WHERE id = ${invoice}`);
      const stock = await stockPrint();
      const voucherBefore = await rows(sql`SELECT * FROM journal_voucher_items WHERE voucher_id IN (SELECT id FROM journal_vouchers WHERE source_document_id = ${invoice}) ORDER BY id`);
      expectIs(problems, 'debt of the paid invoice', await debtOf(admin, w.customer.id), 0);

      const seen = await preview(admin, w, invoice, [{ unitPrice: 100_000, discount: 10_000 }]);
      expectIs(problems, 'preview', [seen.invoiceBefore, seen.invoiceAfter, seen.debtBefore, seen.debtAfter, seen.onAccount, seen.keptOnInvoice, seen.runningAccount], [100_000, 90_000, 0, -10_000, 10_000, 0, null]);
      expectIs(problems, 'corrections after the preview', num((await one(sql`SELECT count(*) AS n FROM sales_corrections`)).n), 0);

      const done = await correct(admin, w, invoice, [{ unitPrice: 100_000, discount: 10_000 }]);
      expectIs(problems, 'answer', [done.amount, done.onAccount], [-10_000, 10_000]);
      const state = await w.state(invoice);
      expectIs(problems, 'settlement', [state.paid, state.remaining, state.status, state.parts.map(p => p.amount)], [90_000, 0, 'fully_paid', [90_000]]);
      const read = (await admin.get(`/api/documents/${invoice}`)).body;
      expectIs(problems, 'amounts of the page', [read.payableAmount, read.correctedAmount, read.items[0].unit_price, read.items[0].discount, read.items[0].corrected], [90_000, -10_000, 100_000, 0, { unitPrice: 100_000, discount: 10_000, returnUnitPrice: 90_000 }]);
      expectIs(problems, 'the invoice itself', await one(sql`SELECT ref_number, date::text, status, vat_amount::text FROM documents WHERE id = ${invoice}`), before);
      expectIs(problems, 'its own voucher', await rows(sql`SELECT * FROM journal_voucher_items WHERE voucher_id IN (SELECT id FROM journal_vouchers WHERE source_document_id = ${invoice}) ORDER BY id`), voucherBefore);
      expectIs(problems, 'debt', await debtOf(admin, w.customer.id), -10_000);
      const free = await admin.get(`/api/accounting/treasury/${Number(paid.body.id)}/allocations`);
      expectIs(problems, 'the receipt', [num(free.body?.unallocated), free.body?.allocations?.length], [10_000, 1]);
      const voucher = await one(sql`SELECT status, voucher_type, date, reference_module, source_document_id FROM journal_vouchers WHERE id = ${done.voucherId}`);
      expectIs(problems, 'voucher', voucher, { status: 'draft', voucher_type: 'sales', date: w.today, reference_module: 'sales_correction', source_document_id: null });
      const lines = await voucherOf(done.voucherId);
      expectIs(problems, 'voucher rows', [lines['1201'], Object.values(lines).sort((a, b) => a - b)], [-10_000, [-10_000, 10_000]]);
      expectIs(problems, 'Kardex and average cost', await stockPrint() === stock, true);
      const report = await reportsAgree(problems, admin, w, 'after the correction');
      expectIs(problems, 'sales report', [report.totals.invoiceCount, num(report.totals.gross), num(report.totals.discount), num(report.totals.netAfterReturns), num(report.rows[0]?.quantity ?? 1)], [1, 100_000, 10_000, 90_000, 1]);

      const aging = (await admin.get(`/api/reports/aging?kind=receivable&partyId=${w.customer.id}`)).body;
      const aged = (aging.rows as Array<{ balance: string; advance: string }> | undefined)?.[0];
      expectIs(problems, 'aging', [num(aged?.balance), num(aged?.advance)], [-10_000, 10_000]);

      // the page of vouchers says where it comes from and does not take it apart
      const refused = await admin.del(`/api/accounting/vouchers/${done.voucherId}`);
      if (refused.status !== 409 || codeOf(refused) !== 'VOUCHER_HAS_SOURCE') problems.push(`deleting the voucher answered ${brief(refused)}, expected 409 VOUCHER_HAS_SOURCE`);
      const voided = await admin.del(`/api/documents/${invoice}`);
      if (voided.status !== 409 || codeOf(voided) !== 'DOCUMENT_HAS_SALES_CORRECTION') problems.push(`voiding the corrected invoice answered ${brief(voided)}, expected 409 DOCUMENT_HAS_SALES_CORRECTION`);

      const back = await correct(admin, w, invoice, [{ unitPrice: 100_000, discount: 0 }]);
      expectIs(problems, 'back to the first price', [back.amount, back.onAccount, await debtOf(admin, w.customer.id), (await w.state(invoice)).remaining], [10_000, 0, 0, 10_000]);
      expectIs(problems, 'the report of the first price', num((await reportsAgree(problems, admin, w, 'after the second correction')).totals.netAfterReturns), 100_000);
      expectIs(problems, 'history', (await sheetOf(admin, invoice)).corrections.map(c => [c.amount, c.lines[0].oldDiscount, c.lines[0].newDiscount, c.voucherStatus]), [[10_000, 10_000, 0, 'draft'], [-10_000, 0, 10_000, 'draft']]);
      const same = await send(admin, w, invoice, [{ unitPrice: 100_000, discount: 0 }]);
      if (same.status !== 422 || codeOf(same) !== 'SALES_CORRECTION_NO_CHANGE') problems.push(`the same price again answered ${brief(same)}, expected 422 SALES_CORRECTION_NO_CHANGE`);
      await balanced(problems, w, 'at the end');
      return 'the invoice went to 90 and back, the receipt gave its excess to the account, and stock, cost, number and day stayed';
    });

  await run('reg_sales_correction_vat_returns_v12', ['documents', 'accounting', 'vat', 'return', 'reports'],
    'v12 request 9: of an invoice with VAT of which goods came back, the correction counts the goods the customer still has and moves the VAT with them; a later return takes the new price and VAT, one at the old price is refused; with everything back nothing is owed; the reports agree with the ledger',
    async (admin, w, problems) => {
      // the void of a return needs later stock to stand on
      await w.doc('receipt', w.supplier, 1000, 'final', { items: [{ itemId: w.item.id, quantity: 20, unit_price: 1000 }] });
      const invoice = await w.doc('invoice', w.customer, 1_000_000, 'final', { vatPercent: 10, items: [{ itemId: w.item.id, quantity: 10, unit_price: 100_000 }] });
      expectIs(problems, 'debt at first', await debtOf(admin, w.customer.id), 1_100_000);
      const first = await returnOf(admin, w, invoice, 2);
      if (!ok(first)) throw new Error(`setup: the return answered ${brief(first)}`);
      expectIs(problems, 'debt after the return', await debtOf(admin, w.customer.id), 880_000);

      // 8 of the 10 are still out: 20,000 less on each, and ten percent of it
      const seen = await preview(admin, w, invoice, [{ unitPrice: 80_000 }]);
      expectIs(problems, 'preview', [seen.vatChange, seen.debtBefore, seen.debtAfter], [-16_000, 880_000, 704_000]);
      const done = await correct(admin, w, invoice, [{ unitPrice: 80_000 }]);
      expectIs(problems, 'change', done.amount, -176_000);
      expectIs(problems, 'debt after the correction', await debtOf(admin, w.customer.id), 704_000);
      expectIs(problems, 'left on the invoice', (await w.state(invoice)).remaining, 704_000);
      await reportsAgree(problems, admin, w, 'after the correction');
      const vat = await vatReport(admin, w);
      expectIs(problems, 'VAT rows', vat.documents.map(d => [d.kind, num(d.net), num(d.vat), d.warning]), [['sale', 1_000_000, 100_000, null], ['correction', -160_000, -16_000, null], ['return', 200_000, 20_000, null]]);
      expectIs(problems, 'VAT totals', [vat.totals.invoiceCount, num(vat.totals.salesBase), num(vat.totals.salesVat), num(vat.totals.netVat)], [1, 840_000, 84_000, 64_000]);

      const old = await returnOf(admin, w, invoice, 3, 100_000);
      if (old.status !== 400 && old.status !== 422) problems.push(`a return at the old price answered ${brief(old)}, expected a refusal`);
      const second = await returnOf(admin, w, invoice, 3, 80_000);
      const secondId = Number(second.body?.docId);
      if (!ok(second)) problems.push(`a return at the new price answered ${brief(second)}`);
      expectIs(problems, 'debt after the second return', await debtOf(admin, w.customer.id), 440_000);
      const third = await returnOf(admin, w, invoice, 5);
      if (!ok(third)) problems.push(`the last return answered ${brief(third)}`);
      expectIs(problems, 'with everything back', [await debtOf(admin, w.customer.id), (await w.state(invoice)).remaining], [0, 0]);
      const none = await send(admin, w, invoice, [{ unitPrice: 50_000 }]);
      if (none.status !== 422 || codeOf(none) !== 'SALES_CORRECTION_NO_CHANGE') problems.push(`correcting goods that all came back answered ${brief(none)}, expected 422`);

      // a return from after the correction is voided: what is owed is what the customer has at its price
      const voidOne = await admin.del(`/api/documents/${secondId}`);
      if (!ok(voidOne)) problems.push(`voiding the second return answered ${brief(voidOne)}`);
      expectIs(problems, 'after the void of a return', [await debtOf(admin, w.customer.id), (await w.state(invoice)).remaining], [264_000, 264_000]);
      expectIs(problems, 'corrections so far', (await sheetOf(admin, invoice)).corrections.length, 1);

      // and one from before it, whose goods are out again: its void brings them to the price of the last correction
      const voidFirst = await admin.del(`/api/documents/${Number(first.body.docId)}`);
      if (!ok(voidFirst)) problems.push(`voiding the first return answered ${brief(voidFirst)}`);
      const [made] = (await sheetOf(admin, invoice)).corrections;
      expectIs(problems, 'the correction of the void', [made.amount, made.vatAmount, made.voucherStatus, made.date, made.lines.map(l => [l.oldUnitPrice, l.newUnitPrice])], [-44_000, -4_000, 'draft', w.today, [[80_000, 80_000]]]);
      expectIs(problems, 'after the void of the first return', [await debtOf(admin, w.customer.id), (await w.state(invoice)).remaining], [440_000, 440_000]);
      await reportsAgree(problems, admin, w, 'at the end');
      await balanced(problems, w, 'at the end');
      return 'the goods that had come back kept their price, the VAT moved with the rest, and later returns took the new price';
    });

  await run('reg_sales_correction_return_void_v12', ['documents', 'accounting', 'return', 'settlement'],
    'v12 request 9: the void of a return leaves the goods at the price of the last correction also where the return took another price; what that frees of the money goes on account, the invoice at its first price is voided again, and with VAT the last rial closes',
    async (admin, w, problems) => {
      await w.doc('receipt', w.supplier, 1000, 'final', { items: [{ itemId: w.item.id, quantity: 60, unit_price: 1000 }] });
      const sold = (price: number, extra: Record<string, unknown> = {}) => w.doc('invoice', w.customer, 0, 'final', { items: [{ itemId: w.item.id, quantity: 10, unit_price: price }], ...extra });
      const returned = async (invoice: number, quantity: number) => {
        const res = await returnOf(admin, w, invoice, quantity);
        if (!ok(res)) throw new Error(`setup: the return answered ${brief(res)}`);
        return Number(res.body.docId);
      };
      const voided = async (what: string, id: number) => {
        const res = await admin.del(`/api/documents/${id}`);
        if (!ok(res)) problems.push(`voiding ${what} answered ${brief(res)}`);
      };

      // back at 90,000, then the first price again
      const invoice = await sold(100_000);
      await correct(admin, w, invoice, [{ unitPrice: 90_000 }]);
      const back = await returned(invoice, 4);
      await correct(admin, w, invoice, [{ unitPrice: 100_000 }]);
      await voided('the return', back);
      expectIs(problems, 'all ten at the first price', [await debtOf(admin, w.customer.id), (await w.state(invoice)).remaining], [1_000_000, 1_000_000]);
      await voided('the invoice at its first price', invoice);
      expectIs(problems, 'after the void of the invoice', await debtOf(admin, w.customer.id), 0);

      // the same net in another price and discount, and one that does not divide: each line ends exact, or its void would be refused
      const split = await sold(100_000);
      await correct(admin, w, split, [{ unitPrice: 110_000, discount: 100_000 }]);
      const splitBack = await returned(split, 4);
      await correct(admin, w, split, [{ unitPrice: 100_000 }]);
      await voided('the return of the split price', splitBack);
      const seventh = await w.doc('invoice', w.customer, 0, 'final', { items: [{ itemId: w.item.id, quantity: 7, unit_price: 15_000, discount: 5000 }] });
      const five = await returned(seventh, 5);
      await correct(admin, w, seventh, [{ unitPrice: 15_000, discount: 10_000 }]);
      await correct(admin, w, seventh, [{ unitPrice: 15_000, discount: 5000 }]);
      await voided('the return that does not divide', five);
      expectIs(problems, 'both at their first price', await debtOf(admin, w.customer.id), 1_100_000);
      await voided('the invoice of the split price', split);
      await voided('the invoice that does not divide', seventh);
      expectIs(problems, 'after both voids', await debtOf(admin, w.customer.id), 0);

      // a quantity and a euro price that make five decimals: the way back leaves nothing, and a return at the price now asks no correction
      const euro = await w.doc('invoice', w.customer, 0, 'final', { currency: 'EUR', exchangeRate: 2_000_000, items: [{ itemId: w.item.id, quantity: 1.235, unit_price: 12.35 }] });
      const same = await send(admin, w, euro, [{ unitPrice: 12.35 }]);
      if (same.status !== 422 || codeOf(same) !== 'SALES_CORRECTION_NO_CHANGE') problems.push(`the same euro price answered ${brief(same)}, expected 422 SALES_CORRECTION_NO_CHANGE`);
      const amounts = [(await correct(admin, w, euro, [{ unitPrice: 12 }])).amount, (await correct(admin, w, euro, [{ unitPrice: 12.35 }])).amount];
      expectIs(problems, 'there and back', amounts[0] + amounts[1], 0);
      await voided('a return at the price now', await returned(euro, 1));
      expectIs(problems, 'corrections of the euro invoice', (await sheetOf(admin, euro)).corrections.length, 2);
      await voided('the euro invoice', euro);
      expectIs(problems, 'euros after the void', await debtOf(admin, w.customer.id, 'EUR'), 0);

      // paid in full, with a cheque: the money over the amount of the ten at the new price goes on account
      const paid = await sold(100_000);
      const cheque = await w.cheque('received', 1_000_000, { allocations: [{ documentId: paid, amount: 1_000_000 }] });
      if (!ok(cheque)) throw new Error(`setup: the cheque answered ${brief(cheque)}`);
      const four = await returned(paid, 4);
      await correct(admin, w, paid, [{ unitPrice: 80_000 }]);
      await voided('the return of the paid invoice', four);
      const state = await w.state(paid);
      expectIs(problems, 'the paid invoice', [state.paid, state.remaining, await debtOf(admin, w.customer.id)], [800_000, 0, -200_000]);

      // the VAT of the last return is what the earlier ones left
      const debt = await debtOf(admin, w.customer.id);
      const small = await sold(1005, { vatPercent: 10 });
      await returned(small, 1);
      await correct(admin, w, small, [{ unitPrice: 993 }]);
      await returned(small, 9);
      expectIs(problems, 'everything back', [await debtOf(admin, w.customer.id) - debt, (await w.state(small)).remaining], [0, 0]);
      await reportsAgree(problems, admin, w, 'at the end');
      await balanced(problems, w, 'at the end');
      return 'the goods that are out are always worth the price of the last correction';
    });

  await run('reg_sales_correction_races_v12', ['settlement', 'treasury', 'concurrency', 'customers', 'fiscal'],
    'v12 request 9: a receipt that leaves the invoice while it is corrected frees nothing twice; a receipt voided at the same time ends without a deadlock; money of a closed year stays on the invoice; the invoice of a deleted customer is not corrected',
    async (admin, w, problems) => {
      const old = await w.doc('invoice', w.customer, 500_000, 'final', { date: '2026-02-01' });
      const oldMoney = await w.receipt(500_000, { documentId: old, date: '2026-02-02' });
      if (!ok(oldMoney)) throw new Error(`setup: the old receipt answered ${brief(oldMoney)}`);
      const invoice = await w.doc('invoice', w.customer, 1_000_000);
      const first = await w.receipt(600_000, { allocations: [{ documentId: invoice, amount: 600_000 }] });
      const second = await w.receipt(400_000, { allocations: [{ documentId: invoice, amount: 400_000 }] });
      if (!ok(first) || !ok(second)) throw new Error(`setup: ${brief(first)} ${brief(second)}`);
      const holder = await pool.connect();
      try {
        await holder.query('BEGIN');
        await holder.query('SELECT 1 FROM treasury_transactions WHERE id = $1 FOR UPDATE', [Number(second.body.id)]);
        await holder.query('UPDATE settlement_allocations SET is_deleted = 1 WHERE treasury_transaction_id = $1', [Number(second.body.id)]);
        const running = correct(admin, w, invoice, [{ unitPrice: 300_000 }]);
        let waits = false;
        for (let i = 0; i < 100 && !waits; i++) {
          await new Promise(resolve => setTimeout(resolve, 50));
          waits = num((await one(sql`SELECT count(*) AS n FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND query ILIKE '%treasury_transactions%'`)).n) > 0;
        }
        if (!waits) problems.push('the correction did not wait for the receipt');
        await holder.query('COMMIT');
        const done = await running;
        const state = await w.state(invoice);
        expectIs(problems, 'with the receipt gone meanwhile', [done.onAccount, state.paid, state.remaining], [300_000, 300_000, 0]);
      } catch (err) {
        await holder.query('ROLLBACK');
        throw err;
      } finally {
        holder.release();
      }

      for (let i = 0; i < 3; i++) {
        const direct = await w.doc('invoice', w.customer, 100_000);
        const receipt = await w.receipt(100_000, { documentId: direct });
        const both = await Promise.all([admin.post(`/api/accounting/treasury/${Number(receipt.body?.id)}/void`, { reason: 'wrong customer' }), send(admin, w, direct, [{ unitPrice: 90_000 }])]);
        if (!both.every(ok)) problems.push(`a void of the receipt beside a correction answered ${both.map(brief).join(' and ')}`);
        const state = await w.state(direct);
        expectIs(problems, 'after both', [state.paid, state.remaining], [0, 90_000]);
      }

      await orm.execute(sql`INSERT INTO fiscal_periods (fiscal_year, status) VALUES (1404, 'closed') ON CONFLICT (fiscal_year) DO UPDATE SET status = 'closed'`);
      FiscalPeriodService.resetCache();
      const debt = await debtOf(admin, w.customer.id);
      const seen = await preview(admin, w, old, [{ unitPrice: 450_000 }]);
      expectIs(problems, 'preview of a closed year', [seen.onAccount, seen.keptOnInvoice], [0, 50_000]);
      const kept = await correct(admin, w, old, [{ unitPrice: 450_000 }]);
      expectIs(problems, 'money of a closed year', [kept.onAccount, (await w.state(old)).paid, await debtOf(admin, w.customer.id)], [0, 500_000, debt - 50_000]);
      const closedDay = await send(admin, w, old, [{ unitPrice: 400_000 }], { date: '2026-02-03' });
      if (ok(closedDay)) problems.push(`a correction on a day of the closed year answered ${brief(closedDay)}, expected a refusal`);

      const gone = await createTestCustomer();
      const theirs = await w.doc('invoice', gone, 100_000);
      const input = await bodyOf(admin, w, theirs, [{ unitPrice: 90_000 }]);
      await orm.execute(sql`UPDATE customers SET is_deleted = 1 WHERE id = ${gone.id}`);
      const url = `/api/documents/${theirs}/sales-corrections`;
      for (const res of [await admin.get(url), await admin.post(`${url}/preview`, input), await admin.post(url, input)]) {
        if (res.status !== 422 || codeOf(res) !== 'SALES_CORRECTION_PARTY_DELETED') problems.push(`the invoice of a deleted customer answered ${brief(res)}, expected 422 SALES_CORRECTION_PARTY_DELETED`);
      }
      await balanced(problems, w, 'at the end');
      return 'the money on the invoice was read under its locks, and the refusals held';
    });

  await run('reg_sales_correction_settlement_v12', ['accounting', 'settlement', 'cheques', 'treasury'],
    'v12 request 9: what is paid beyond the new amount leaves the invoice from the newest receipt first, a receipt on several invoices keeps its part on the others, a cheque frees its part the same way, and a part-paid invoice frees only what is over',
    async (admin, w, problems) => {
      const invoice = await w.doc('invoice', w.customer, 1_000_000);
      const other = await w.doc('invoice', w.customer, 300_000);
      const cheque = await w.cheque('received', 400_000, { allocations: [{ documentId: invoice, amount: 400_000 }] });
      const receipt = await w.receipt(800_000, { allocations: [{ documentId: invoice, amount: 500_000 }, { documentId: other, amount: 300_000 }] });
      if (!ok(cheque) || !ok(receipt)) throw new Error(`setup: ${brief(cheque)} ${brief(receipt)}`);
      const small = await correct(admin, w, invoice, [{ unitPrice: 950_000 }]);
      expectIs(problems, 'still owing', [small.onAccount, (await w.state(invoice)).paid, (await w.state(invoice)).remaining], [0, 900_000, 50_000]);
      const debt = await debtOf(admin, w.customer.id);
      const done = await correct(admin, w, invoice, [{ unitPrice: 300_000 }]);
      const state = await w.state(invoice);
      expectIs(problems, 'after the big correction', [done.onAccount, state.paid, state.remaining, (await w.state(other)).remaining], [600_000, 300_000, 0, 0]);
      expectIs(problems, 'debt', await debtOf(admin, w.customer.id), debt - 650_000);
      const parts = await rows(sql`SELECT document_id, SUM(amount)::text AS amount FROM settlement_allocations WHERE is_deleted = 0 GROUP BY document_id ORDER BY document_id`);
      expectIs(problems, 'parts', parts.map(p => [num(p.document_id), num(p.amount)]), [[invoice, 300_000], [other, 300_000]]);
      await balanced(problems, w, 'at the end');
      return 'the excess left the invoice and nothing else moved';
    });

  await run('reg_sales_correction_running_account_v12', ['colleague_sales', 'accounting', 'currency', 'reports'],
    'v12 request 9: a colleague\'s invoice is corrected on the running account and its running-account settlement follows the new amount; a partner\'s euro invoice keeps four decimals and the rate of the invoice',
    async (admin, w, problems) => {
      const [colleague, partner] = [await newWorker('همکار آزمون اصلاح'), await newWorker('شریک آزمون اصلاح')];
      const [colleagueParty, partnerParty] = [await createTestCustomer(), await createTestCustomer()];
      for (const [party, person, kind] of [[colleagueParty, colleague, 'colleague'], [partnerParty, partner, 'partner']] as const) {
        const { version } = await one(sql`SELECT version FROM customers WHERE id = ${party.id}`);
        const linked = await admin.put(`/api/customers/${party.id}`, { version, personnelId: person, runningAccount: kind });
        if (!ok(linked)) throw new Error(`setup: linking the party answered ${brief(linked)}`);
      }
      const balance = async (code: string, person: number) => num((await one(sql`SELECT COALESCE(SUM(i.debit - i.credit), 0)::text AS n FROM journal_voucher_items i JOIN accounts a ON a.id = i.account_id
        WHERE a.code = ${code} AND i.detailed_type = 'personnel' AND i.detailed_id = ${person} AND i.is_deleted = 0`)).n);
      const invoice = await w.doc('invoice', colleagueParty, 1_000_000);
      const seen = await preview(admin, w, invoice, [{ unitPrice: 1_000_000, discount: 100_000 }]);
      expectIs(problems, 'preview', [seen.debtBefore, seen.debtAfter, seen.onAccount, seen.runningAccount !== null], [1_000_000, 900_000, 0, true]);
      const done = await correct(admin, w, invoice, [{ unitPrice: 1_000_000, discount: 100_000 }]);
      expectIs(problems, 'voucher', (await voucherOf(done.voucherId))['3208'], -100_000);
      expectIs(problems, 'the running account', await balance('3208', colleague), 900_000);
      const state = await w.state(invoice);
      expectIs(problems, 'settlement', [state.paid, state.remaining, state.parts.map(p => p.source)], [900_000, 0, ['running_account']]);
      const up = await correct(admin, w, invoice, [{ unitPrice: 1_200_000 }]);
      expectIs(problems, 'a higher price', [up.amount, (await w.state(invoice)).paid, (await w.state(invoice)).remaining], [300_000, 1_200_000, 0]);

      const euro = await w.doc('invoice', partnerParty, 0, 'final', { currency: 'EUR', exchangeRate: 2_000_000, items: [{ itemId: w.item.id, quantity: 2, unit_price: 125.5 }] });
      const cents = await correct(admin, w, euro, [{ unitPrice: '125.4375' }]);
      expectIs(problems, 'the euro correction', [cents.amount, (await w.state(euro)).paid, (await w.state(euro)).remaining, await balance('4101', partner)], [-0.125, 250.875, 0, 250.875]);
      expectIs(problems, 'its rate', num((await one(sql`SELECT exchange_rate::text AS r FROM sales_corrections WHERE document_id = ${euro}`)).r), 2_000_000);
      await reportsAgree(problems, admin, w, 'with all of them');
      return 'the running accounts and their settlements follow the corrected amounts';
    });

  await run('reg_sales_correction_rules_v12', ['documents', 'permission', 'invoice_approval', 'concurrency'],
    'v12 request 9: only a holder of its own permission corrects, over the version they saw, a final sales invoice that is no site order, from the day of the invoice to today, with a reason; a waiting invoice holds the voucher of its correction; put back to its first price it is voided; two at once leave one',
    async (admin, w, problems) => {
      const refused = async (label: string, res: { status: number; body?: unknown }, status: number, code?: string) => {
        if (res.status !== status || (code !== undefined && codeOf(res as never) !== code)) problems.push(`${label} answered ${brief(res as never)}, expected ${status} ${code ?? ''}`);
      };
      const invoice = await w.doc('invoice', w.customer, 100_000);
      const body = await bodyOf(admin, w, invoice, [{ unitPrice: 90_000 }]);
      const url = `/api/documents/${invoice}/sales-corrections`;
      const accountant = await sandboxClientWith(['documents.view', 'documents.finalize', 'accounting.view', 'accounting.vouchers', 'accounting.vouchers_approve', 'accounting.purchase_correction', 'workflow.approve']);
      await refused('the sheet without the permission', await accountant.get(url), 403);
      await refused('the preview without the permission', await accountant.post(`${url}/preview`, body), 403);
      await refused('a correction without the permission', await accountant.post(url, body), 403);
      await refused('no reason', await admin.post(url, { ...body, reason: ' ' }), 400);
      await refused('no date', await admin.post(url, { ...body, date: '' }), 422, 'SALES_CORRECTION_DATE');
      await refused('no version', await admin.post(url, { ...body, version: undefined }), 400);
      await refused('an old version', await admin.post(url, { ...body, version: 99 }), 409, 'OCC_CONFLICT');
      await refused('a day before the invoice', await admin.post(url, { ...body, date: '2020-01-01' }), 422, 'SALES_CORRECTION_BACKDATED');
      await refused('a day to come', await admin.post(url, { ...body, date: '2099-01-01' }), 422, 'SALES_CORRECTION_FUTURE_DATE');
      await refused('a discount above the price', await admin.post(url, { ...body, lines: [{ ...body.lines[0], discount: 90_001 }] }), 422, 'SALES_CORRECTION_DISCOUNT_ABOVE_PRICE');
      await refused('a negative price', await admin.post(url, { ...body, lines: [{ ...body.lines[0], unitPrice: -1 }] }), 400);
      await refused('a line of no invoice', await admin.post(url, { ...body, lines: [{ ...body.lines[0], documentItemId: 999_999 }] }), 422, 'SALES_CORRECTION_LINE_UNKNOWN');
      const draft = await w.doc('invoice', w.customer, 100_000, 'draft');
      const receipt = await w.doc('receipt', w.supplier, 100_000);
      for (const id of [draft, receipt]) await refused('a document that is no final invoice', await admin.get(`/api/documents/${id}/sales-corrections`), 422, 'SALES_CORRECTION_NOT_FINAL_INVOICE');
      const site = await w.doc('invoice', w.customer, 100_000);
      await orm.execute(sql`INSERT INTO woocommerce_order_logs (wc_order_id, erp_document_id, status) VALUES (${`T${site}`}, ${site}, 'processed')`);
      await refused('the invoice of a site order', await admin.get(`/api/documents/${site}/sales-corrections`), 422, 'SALES_CORRECTION_SITE_ORDER');
      expectIs(problems, 'nothing recorded', num((await one(sql`SELECT count(*) AS n FROM sales_corrections`)).n), 0);

      const mark = await admin.put(`/api/documents/${invoice}/approval`, { awaiting: true, version: (await sheetOf(admin, invoice)).version });
      if (!ok(mark)) throw new Error(`setup: the mark answered ${brief(mark)}`);
      const done = await correct(admin, w, invoice, [{ unitPrice: 90_000 }]);
      const approve = () => admin.put(`/api/accounting/vouchers/${done.voucherId}/status`, { status: 'approved' });
      await refused('approving the voucher of a waiting invoice', await approve(), 409, 'INVOICE_AWAITING_APPROVAL');
      const approved = await admin.put(`/api/documents/${invoice}/approval`, { awaiting: false, version: (await sheetOf(admin, invoice)).version });
      if (!ok(approved)) problems.push(`the approval of the invoice answered ${brief(approved)}`);
      const after = await approve();
      if (!ok(after)) problems.push(`approving the voucher then answered ${brief(after)}`);
      await refused('marking the invoice with an approved correction', await admin.put(`/api/documents/${invoice}/approval`, { awaiting: true, version: (await sheetOf(admin, invoice)).version }), 409, 'INVOICE_VOUCHER_APPROVED');

      const twice = await bodyOf(admin, w, invoice, [{ unitPrice: 80_000 }]);
      const both = await Promise.all([admin.post(url, twice), admin.post(url, { ...twice, lines: [{ ...twice.lines[0], unitPrice: 70_000 }] })]);
      expectIs(problems, 'two at once', both.map(r => r.status).sort(), [201, 409]);
      const back = await correct(admin, w, invoice, [{ unitPrice: 100_000 }]);
      expectIs(problems, 'back to the first price', await debtOf(admin, w.customer.id), 200_000);
      const voided = await admin.del(`/api/documents/${invoice}`);
      if (!ok(voided)) problems.push(`voiding the invoice put back to its price answered ${brief(voided)} (last voucher ${back.voucherId})`);
      expectIs(problems, 'after the void', await debtOf(admin, w.customer.id), 100_000);
      await reportsAgree(problems, admin, w, 'after the void').catch(err => problems.push(String(err)));
      await balanced(problems, w, 'at the end');
      return 'every refusal kept the books as they were, and the way back lets the void through';
    });

  await run('reg_sales_correction_days_v12', ['documents', 'accounting', 'reports', 'accounting_lock'],
    'v12 request 9: a correction stands on its own day: the report of the day of the invoice stays as it was and the difference is on the day of the correction; a locked day takes no correction; one goes on no day before the last one',
    async (admin, w, problems) => {
      const [sold, inside, lockedTo, later] = [40, 25, 20, 10].map(n => daysBefore(w.today, n));
      const invoice = await w.doc('invoice', w.customer, 500_000, 'final', { date: sold });
      const drafts = (await rows(sql`SELECT id FROM journal_vouchers WHERE status = 'draft'`)).map(v => Number(v.id));
      const approved = await admin.post('/api/accounting/vouchers/batch-approve', { ids: drafts });
      const locked = await admin.put('/api/accounting/lock', { lockDate: lockedTo, version: 1 });
      if (!ok(approved) || !ok(locked)) throw new Error(`setup: ${brief(approved)} ${brief(locked)}`);
      const held = await send(admin, w, invoice, [{ unitPrice: 450_000 }], { date: inside });
      if (held.status !== 409 || codeOf(held) !== 'ACCOUNTS_LOCKED') problems.push(`a correction on a locked day answered ${brief(held)}, expected 409 ACCOUNTS_LOCKED`);
      expectIs(problems, 'nothing recorded', num((await one(sql`SELECT count(*) AS n FROM sales_corrections`)).n), 0);

      await correct(admin, w, invoice, [{ unitPrice: 450_000 }], { date: later });
      const early = await send(admin, w, invoice, [{ unitPrice: 400_000 }], { date: daysBefore(w.today, 11) });
      if (early.status !== 422 || codeOf(early) !== 'SALES_CORRECTION_BACKDATED') problems.push(`a day before the last correction answered ${brief(early)}, expected 422 SALES_CORRECTION_BACKDATED`);
      const days = [await salesReport(admin, w, sold), await salesReport(admin, w, later)];
      expectIs(problems, 'each day', days.map(r => [r.totals.invoiceCount, num(r.totals.netAfterReturns), num(r.ledger?.difference)]), [[1, 500_000, 0], [0, -50_000, 0]]);
      expectIs(problems, 'debt', await debtOf(admin, w.customer.id), 450_000);
      await balanced(problems, w, 'at the end');
      return 'the invoice kept its day, the difference stands on its own, and the locked days took nothing';
    });

  await run('reg_sales_correction_second_unit_v12', ['documents', 'inventory', 'item_second_unit'],
    'v12 request 9: a line sold by the carton is corrected in cartons: a discount alone, a price, the first price again and then the void; a price without its unit is refused; its price stays whole when another line of the same goods is corrected', secondUnitCase);

  return results;
}
