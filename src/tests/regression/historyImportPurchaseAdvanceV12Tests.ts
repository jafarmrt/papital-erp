import { eq, sql } from 'drizzle-orm';
import { orm } from '../../db/drizzle.js';
import { activityLogs, bankAccounts, crmLeads, documents, fiscalPeriods, treasuryTransactions } from '../../db/schema.js';
import type { StockImportResult, StockImportRow } from '../../lib/historyImport/stockHistoryImport.js';
import type { TreasuryImportResult, TreasuryImportRow } from '../../lib/historyImport/treasuryHistoryImport.js';
import type { PurchaseAdvance } from '../../lib/treasury/purchaseAdvance.js';
import { readDocumentPayableAndSettled } from '../../services/documents/documentRemainingAmount.js';
import { importStockHistory } from '../../services/historyImport/stockHistoryImport.service.js';
import { lockStockItems } from '../../services/inventory/stockItemLocks.js';
import { createTestCustomer, createTestItem } from '../fixtures/factories.js';
import { TestCaseResult } from '../types.js';
import { type ShouldRun, inFiscalSandbox, runCase, sandboxAdminClient } from './fiscalClosingTests.js';
import { fundedBank, postTo } from './historyImportPurchaseRefsV11Tests.js';
import { brief, ok } from './receiptsOnInvoicesV11Tests.js';

/**
 * v12, request 18: a supplier payment of the history import that was made before its goods came in. With the user's word on
 * its numbers it is recorded on account and keeps them; the purchase receipt imported later with one of them is settled from
 * it up to what it owes; a voided receipt gives the money back to wait for the same number. Real Express routes and services
 * on PostgreSQL, in its own schema.
 * Red before this change: the route refused the field `receiptAwaited` (400) and purchase_advance_refs did not exist.
 */

const TREASURY = '/api/accounting/treasury/history-import';
const STOCK = '/api/inventory/history-import';
/** words of the app's answers the cases look for */
const PREVIEW_AGAIN = 'دوباره پیش‌نمایش';
const SETTLED_LOG = 'نشاندن پیش‌پرداخت';

async function setup() {
  const admin = await sandboxAdminClient();
  const item = await createTestItem({ type: 'raw_material', stocks: {}, weightedAverageCost: 0 });
  const supplier = await createTestCustomer({ partyType: 'supplier' });
  const bank = await fundedBank();
  let rowNo = 1;
  const purchase = (date: string, units: number, slipRef?: string): StockImportRow => ({
    rowNo: ++rowNo, sheet: 'ورود به انبار', date, kind: 'purchase', itemCode: item.code, quantity: String(units), unitCost: '100000', supplierId: supplier.id, slipRef,
  });
  const payment = (date: string, amount: string, purchaseRef?: string, receiptAwaited?: string): TreasuryImportRow => ({
    rowNo: ++rowNo, sheet: 'هزینه‌ها', date, kind: 'payment', bankAccountId: bank, amount, partyType: 'supplier', partyId: supplier.id, partyName: supplier.name,
    settleOldest: true, ...(purchaseRef ? { purchaseRef, invoiceRef: purchaseRef } : {}), ...(receiptAwaited ? { receiptAwaited } : {}),
  });
  const receive = async (...rows: StockImportRow[]) => {
    const result = await postTo<StockImportResult>(admin, STOCK, rows, true);
    if (!result.committed) throw new Error(`the receipts read ${JSON.stringify(result.rows)}, expected committed`);
    const ids = await Promise.all(rows.map(async r => {
      const refNumber = String(result.rows.find(o => o.rowNo === r.rowNo)?.created?.[0]);
      const [doc] = await orm.select({ id: documents.id }).from(documents).where(eq(documents.refNumber, refNumber));
      return { id: doc.id, refNumber };
    }));
    return { result, docs: ids };
  };
  const pay = async (...rows: TreasuryImportRow[]) => postTo<TreasuryImportResult>(admin, TREASURY, rows, true);
  const waiting = async () => {
    const res = await admin.get('/api/accounting/treasury/purchase-advances');
    if (!ok(res)) throw new Error(`the list of advances returned ${brief(res)}`);
    return res.body as PurchaseAdvance[];
  };
  const waitingText = async () => (await waiting()).map(a => `${a.refs.join('+')}[${a.missingRefs.join('+')}]:${a.left}/${a.amount}`).join(' ');
  /** payable / settled of a document */
  const paid = async (id: number) => {
    const doc = await readDocumentPayableAndSettled(orm, id);
    return `${doc?.settled.toNumber()}/${doc?.payable.toNumber()}`;
  };
  return { admin, item, supplier, bank, purchase, payment, receive, pay, waiting, waitingText, paid };
}

const count = async (query: ReturnType<typeof sql>) => Number(((await orm.execute(query)).rows[0] as { n: number | string }).n);

export async function runHistoryImportPurchaseAdvanceV12Tests(shouldRun: ShouldRun): Promise<TestCaseResult[]> {
  const results: TestCaseResult[] = [];

  const id = 'reg_history_import_purchase_advance_v12';
  if (shouldRun(id, 'v12', 'history_import', 'purchase', 'treasury')) {
    await runCase(results, id, 'v12 history import (request 18): a payment whose number has no receipt waits for the user and is recorded on account, not on another debt, once they say the goods have not come in; the receipt imported later with that number is settled from it, a smaller one leaves the rest waiting on account and a second one takes it; the stock preview says so and keeps nothing', () => inFiscalSandbox(async () => {
      const problems: string[] = [];
      const t = await setup();
      const expect = (what: string, got: unknown, want: unknown) => { if (got !== want) problems.push(`${what} read ${String(got)}, expected ${String(want)}`); };
      const { docs: [oldDebt] } = await t.receive(t.purchase('1405-05-01', 3));

      const held = await t.pay(t.payment('1405-06-22', '500000', '15'));
      expect('a payment with an unknown number', `${held.committed} ${held.rows[0].status} ${JSON.stringify(held.rows[0].awaitsReceipt)}`, 'false error {"refs":["15"],"amount":"500000"}');
      const otherWord = await t.pay(t.payment('1405-06-22', '500000', '15', '16'));
      expect('the word given on another number', otherWord.rows[0].status, 'error');
      expect('payments kept by the refused imports', await count(sql`SELECT count(*)::int AS n FROM purchase_advance_refs`), 0);

      const posted = await t.pay(t.payment('1405-06-22', '500000', '۱۵', '15'));
      expect('the accepted payment', `${posted.committed} ${posted.rows[0].settled?.length ?? 0}`, 'true 0');
      expect('the old debt after it', await t.paid(oldDebt.id), '0/300000');
      const [listed] = await t.waiting();
      expect('the list', listed && `${listed.date} ${listed.supplierName} ${listed.refs} ${listed.missingRefs} ${listed.left}`, `2026-09-13 ${t.supplier.name} 15 15 500000`);

      // the preview of the stock month says what the payment settles and keeps nothing
      const first = t.purchase('1405-07-04', 2, '15');
      const preview = await postTo<StockImportResult>(t.admin, STOCK, [first], false);
      expect('the stock preview', JSON.stringify(preview.advances.map(a => [a.slipRef, a.paymentDate, a.amount, a.left])), '[["15","2026-09-13","200000","300000"]]');
      expect('the list after the preview', await t.waitingText(), '15[15]:500000/500000');
      const hidden = await importStockHistory([{ ...first }], { commit: false, allowedKinds: new Set(['purchase']) });
      expect('payments named to a user who may not read the treasury', `${hidden.okCount} ${hidden.advances.length}`, '1 0');

      const { docs: [small] } = await t.receive(first);
      expect('the smaller receipt', await t.paid(small.id), '200000/200000');
      expect('the list after the smaller receipt', await t.waitingText(), '15[]:300000/500000');
      // the rest of the purchase comes later, bigger than what is left
      const { docs: [rest] } = await t.receive(t.purchase('1405-07-10', 4, '15'));
      expect('the second receipt of the number', await t.paid(rest.id), '300000/400000');
      expect('the list after it', await t.waitingText(), '');
      expect('the old debt at the end', await t.paid(oldDebt.id), '0/300000');
      if (problems.length > 0) throw new Error(problems.join(' | '));
      return 'the payment waits on account for its number and settles its receipts when they come in';
    }));
  }

  const voidId = 'reg_history_import_purchase_advance_void_v12';
  if (shouldRun(voidId, 'v12', 'history_import', 'purchase', 'treasury')) {
    await runCase(results, voidId, 'v12 history import (request 18): voiding the receipt puts the money back on account, waiting for the same number, and the receipt imported again takes it; another payment on the receipt still holds the void and then nothing moves; two payments of one number settle oldest first and a voided one settles nothing', () => inFiscalSandbox(async () => {
      const problems: string[] = [];
      const t = await setup();
      const expect = (what: string, got: unknown, want: unknown) => { if (got !== want) problems.push(`${what} read ${String(got)}, expected ${String(want)}`); };
      const late = t.payment('1405-06-25', '100000', 'A-7', 'a-7');
      const early = t.payment('1405-06-20', '250000', 'a-7', 'a-7');
      const both = await t.pay(late, early, t.payment('1405-06-26', '90000', 'A-7', 'a-7'));
      expect('the three payments', both.committed, true);
      const cancelled = String(both.rows.find(r => r.rowNo === late.rowNo + 2)?.created?.[0]);
      const [cancelledRow] = await orm.select({ id: treasuryTransactions.id }).from(treasuryTransactions).where(eq(treasuryTransactions.transactionNumber, cancelled));
      const voided = await t.admin.post(`/api/accounting/treasury/${cancelledRow.id}/void`, { reason: 'آزمون' });
      if (!ok(voided)) throw new Error(`voiding the third payment returned ${brief(voided)}`);
      expect('the list without the voided payment', await t.waitingText(), 'a-7[a-7]:250000/250000 a-7[a-7]:100000/100000');

      const { docs: [receipt] } = await t.receive(t.purchase('1405-07-04', 3, 'A-7'));
      expect('the receipt', await t.paid(receipt.id), '300000/300000');
      expect('the list after the receipt', await t.waitingText(), 'a-7[]:50000/100000');
      const vouchers = sql`SELECT count(*)::int AS n FROM journal_vouchers WHERE is_deleted = 0 AND reference_module = 'treasury'`;
      const before = await count(vouchers);
      const gone = await t.admin.del(`/api/documents/${receipt.id}`);
      if (!ok(gone)) throw new Error(`voiding the receipt returned ${brief(gone)}`);
      expect('the list after the void', await t.waitingText(), 'a-7[a-7]:250000/250000 a-7[a-7]:100000/100000');
      expect('the treasury vouchers after the void', await count(vouchers), before);

      // recorded again, now 4 units: both payments and 50,000 left to pay, which a later payment naming it settles
      const { docs: [again] } = await t.receive({ ...t.purchase('1405-07-04', 4, 'A-7'), duplicateAccepted: true });
      expect('the receipt recorded again', await t.paid(again.id), '350000/400000');
      const last = await t.pay(t.payment('1405-07-20', '50000', 'A-7'));
      expect('a later payment naming the receipt', `${last.committed} ${last.rows[0].settled?.[0]?.amount}`, 'true 50000');
      const refused = await t.admin.del(`/api/documents/${again.id}`);
      expect('voiding a receipt an ordinary payment settles', `${refused.status} ${refused.body?.code}`, '409 DOCUMENT_HAS_TREASURY_ROWS');
      expect('the receipt after the refused void', await t.paid(again.id), '400000/400000');
      if (problems.length > 0) throw new Error(problems.join(' | '));
      return 'a voided receipt gives the money back to wait for its number';
    }));
  }

  const mixedId = 'reg_history_import_purchase_advance_mixed_v12';
  if (shouldRun(mixedId, 'v12', 'history_import', 'purchase', 'treasury')) {
    await runCase(results, mixedId, 'v12 history import (request 18): a payment naming a receipt and goods not yet in settles the receipt and waits with the rest; another supplier’s receipt with the same number, a payment moved by hand and one dated in a closed year are left alone; a foreign account is refused as before', () => inFiscalSandbox(async () => {
      const problems: string[] = [];
      const t = await setup();
      const expect = (what: string, got: unknown, want: unknown) => { if (got !== want) problems.push(`${what} read ${String(got)}, expected ${String(want)}`); };
      const { docs: [known, open] } = await t.receive(t.purchase('1405-05-01', 2, '71'), t.purchase('1405-05-02', 1));
      const mixed = await t.pay(t.payment('1405-06-01', '500000', '71+72', '72'));
      expect('the payment of 71 and 72', `${mixed.committed} ${mixed.rows[0].settled?.map(s => `${s.refNumber}:${s.amount}`)} ${JSON.stringify(mixed.rows[0].awaitsReceipt)}`, `true ${known.refNumber}:200000 {"refs":["72"],"amount":"300000"}`);
      expect('the open receipt without a number', await t.paid(open.id), '0/100000');
      expect('the list', await t.waitingText(), '71+72[72]:300000/500000');

      const other = await createTestCustomer({ partyType: 'supplier' });
      const { docs: [foreign] } = await t.receive({ ...t.purchase('1405-07-01', 1, '72'), supplierId: other.id });
      expect('another supplier’s receipt 72', await t.paid(foreign.id), '0/100000');

      // the user puts 100,000 of it on the open receipt by hand: only the rest is for 72
      const [advance] = await t.waiting();
      const moved = await t.admin.put(`/api/accounting/treasury/${advance.treasuryId}/allocations`, { allocations: [{ documentId: known.id, amount: 200000 }, { documentId: open.id, amount: 100000 }] });
      if (!ok(moved)) throw new Error(`moving the money by hand returned ${brief(moved)}`);
      const { docs: [second] } = await t.receive(t.purchase('1405-07-02', 5, '72'));
      expect('receipt 72', await t.paid(second.id), '200000/500000');

      // a payment dated in a year closed by now settles nothing by itself
      const old = await t.pay({ ...t.payment('1404-03-11', '100000', '80', '80'), bankAccountId: await fundedBank('2025-03-21') });
      expect('the payment for 80', `${old.committed} ${old.rows[0].message ?? ''}`, 'true ');
      await orm.insert(fiscalPeriods).values({ fiscalYear: 1404, status: 'closed' }).onConflictDoUpdate({ target: fiscalPeriods.fiscalYear, set: { status: 'closed' } });
      const { docs: [late] } = await t.receive(t.purchase('1405-07-04', 1, '80'));
      expect('the receipt of a payment from a closed year', await t.paid(late.id), '0/100000');

      await orm.update(bankAccounts).set({ currency: 'EUR' }).where(eq(bankAccounts.id, t.bank));
      const euro = await t.pay({ ...t.payment('1405-07-05', '10', '90', '90'), rate: '1000000' });
      expect('a payment of a foreign account', `${euro.rows[0].status} ${euro.rows[0].awaitsReceipt}`, 'error undefined');
      if (problems.length > 0) throw new Error(problems.join(' | '));
      return 'only the supplier’s own waiting rial money goes to the receipt';
    }));
  }

  const raceId = 'reg_history_import_purchase_advance_race_v12';
  if (shouldRun(raceId, 'v12', 'history_import', 'purchase', 'treasury')) {
    await runCase(results, raceId, 'v12 history import (request 18, review): the stock import waits for the items before it takes the payments, as the void of a receipt does; a tick whose receipt came in before the post holds the row, so the rest never goes to another debt unseen; a window opened before the import does not take the settlement away; the settlement is logged under the login name', () => inFiscalSandbox(async () => {
      const problems: string[] = [];
      const t = await setup();
      const expect = (what: string, got: unknown, want: unknown) => { if (got !== want) problems.push(`${what} read ${String(got)}, expected ${String(want)}`); };
      const { docs: [oldDebt] } = await t.receive(t.purchase('1405-05-01', 9));

      // the tick was given while 15 had no receipt; a small receipt 15 comes in before the post
      const ticked = t.payment('1405-06-22', '900000', '15', '15');
      expect('the preview', (await postTo<TreasuryImportResult>(t.admin, TREASURY, [ticked], false)).rows[0].awaitsReceipt?.amount, '900000');
      const { docs: [early] } = await t.receive(t.purchase('1405-06-25', 2, '15'));
      const late = await t.pay(ticked);
      expect('the post after the receipt came in', `${late.committed} ${late.rows[0].status} ${late.rows[0].awaitsReceipt?.refs.length} ${String(late.rows[0].message).includes(PREVIEW_AGAIN)}`, 'false error 0 true');
      expect('the two debts after it', `${await t.paid(early.id)} ${await t.paid(oldDebt.id)}`, '0/200000 0/900000');

      const posted = await t.pay(t.payment('1405-06-23', '900000', '16', '16'));
      expect('the payment for 16', posted.committed, true);
      const [advance] = await t.waiting();
      // a void holds the item, the import waits for it without holding the payment, and the void then takes the payment
      const untilItWaitsFor = async (lock: string) => {
        for (let i = 0; i < 100; i++) {
          if (await count(sql`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND query ILIKE ${`%${lock}%`}`) > 0) return;
          await new Promise(resolve => setTimeout(resolve, 50));
        }
        problems.push(`the import never waited for ${lock}`);
      };
      const { importing } = await orm.transaction(async tx => {
        await lockStockItems(tx, [t.item.id]);
        const started = t.receive(t.purchase('1405-07-04', 2, '16')).then(r => ({ paid: r.docs[0].id }), (err: unknown) => ({ error: String(err) }));
        await untilItWaitsFor('no key update');
        const free = await tx.execute(sql`SELECT id FROM treasury_transactions WHERE id = ${advance.treasuryId} FOR UPDATE SKIP LOCKED`);
        expect('payments the waiting import left free', free.rows.length, 1);
        return { importing: started };
      });
      const came = await importing;
      expect('the import after the void', 'paid' in came ? await t.paid(came.paid) : came.error, '200000/200000');

      // with a sale that closes a sales file in the same import: the file comes before the items, as in the void of its proforma
      const customer = await createTestCustomer({ partyType: 'customer' });
      const [lead] = await orm.insert(crmLeads).values({ title: 'race', customerId: customer.id, stage: 'lead', status: 'active' }).returning({ id: crmLeads.id });
      const sale: StockImportRow = { rowNo: 90, sheet: 'sales', date: '1405-07-06', kind: 'sale', itemCode: t.item.code, quantity: '1', unitPrice: '150000', customerId: customer.id, invoiceRef: '901', leadId: lead.id };
      const { previewing } = await orm.transaction(async tx => {
        await tx.execute(sql`SELECT id FROM crm_leads WHERE id = ${lead.id} FOR UPDATE`);
        const started = postTo<StockImportResult>(t.admin, STOCK, [t.purchase('1405-07-05', 1, '16'), sale], false).then(r => `${r.okCount}/${r.rows.length} ${r.rows.map(o => o.message ?? '').join('')}`, (err: unknown) => String(err));
        await untilItWaitsFor('crm_leads');
        const free = await tx.execute(sql`SELECT id FROM items WHERE id = ${t.item.id} FOR NO KEY UPDATE SKIP LOCKED`);
        expect('items the waiting import left free', free.rows.length, 1);
        return { previewing: started };
      });
      expect('the preview with a sales file', await previewing, '2/2 ');

      const log = await orm.select({ username: activityLogs.username, description: activityLogs.description }).from(activityLogs)
        .where(sql`${activityLogs.entity} = 'treasury_transaction' AND ${activityLogs.entityId} = ${String(advance.treasuryId)}`);
      const names = new Set(log.map(l => l.username));
      expect('login names on the rows of the payment', `${log.some(l => l.description?.includes(SETTLED_LOG))} ${names.size}`, 'true 1');

      // «نشاندن روی فاکتورها» opened when nothing was on a document: saving it now would take the settlement away
      const url = `/api/accounting/treasury/${advance.treasuryId}/allocations`;
      const stale = await t.admin.put(url, { allocations: [{ documentId: oldDebt.id, amount: 100000 }], openedWith: [] });
      expect('a window opened before the import', `${stale.status} ${stale.body?.code}`, '409 SETTLEMENT_PARTS_CHANGED');
      if ('paid' in came) {
        expect('the receipt after it', await t.paid(came.paid), '200000/200000');
        const kept = { documentId: came.paid, amount: 200000 };
        const fresh = await t.admin.put(url, { allocations: [kept, { documentId: oldDebt.id, amount: 100000 }], openedWith: [kept] });
        expect('a window opened after it', `${fresh.status} ${await t.paid(oldDebt.id)}`, '200 100000/900000');
        // a document of before the party ids, whose party goes by another name now, still shows its part in the window
        await orm.update(documents).set({ partyId: null, buyerName: 'former name' }).where(eq(documents.id, came.paid));
        const listed = await t.admin.get(`/api/documents/settlement-options?treasuryId=${advance.treasuryId}`);
        expect('the part of a renamed party in the window', (listed.body.data as Array<{ id: number; allocatedHere: number }>).find(d => d.id === (came as { paid: number }).paid)?.allocatedHere, 200000);
      }
      if (problems.length > 0) throw new Error(problems.join(' | '));
      return 'no circle of locks, no money moved unseen';
    }));
  }

  return results;
}
