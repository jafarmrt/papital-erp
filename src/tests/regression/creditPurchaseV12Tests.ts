import { and, eq, sql } from 'drizzle-orm';
import { orm } from '../../db/drizzle.js';
import { accounts, documents } from '../../db/schema.js';
import type { StockImportResult, StockImportRow } from '../../lib/historyImport/stockHistoryImport.js';
import type { TreasuryImportResult } from '../../lib/historyImport/treasuryHistoryImport.js';
import { emptyTreasuryMapping, resolveTreasuryRow, rowKey, type ParsedTreasuryRow, type TreasuryImportMapping } from '../../lib/historyImport/treasurySheet.js';
import type { ColleagueExpense } from '../../lib/treasury/colleagueExpense.js';
import type { CreditPurchase, CreditPurchaseList } from '../../lib/treasury/creditPurchase.js';
import type { OpenSettlementDocument } from '../../lib/treasury/settlementAllocation.js';
import { readDocumentPayableAndSettled } from '../../services/documents/documentRemainingAmount.js';
import { createTestCustomer, createTestItem } from '../fixtures/factories.js';
import { newWorker } from '../invariants/payrollScenarios.js';
import { TestCaseResult } from '../types.js';
import { type ShouldRun, inFiscalSandbox, runCase, sandboxAdminClient } from './fiscalClosingTests.js';
import { fundedBank, postTo } from './historyImportPurchaseRefsV11Tests.js';
import { brief, ok } from './receiptsOnInvoicesV11Tests.js';

/**
 * v12, request 20: a purchase on credit that no warehouse receipt records (its account debited, the supplier credited, payments of
 * its number put on it), and what a colleague buys with their own money: goods of a supplier, which settle the warehouse receipt of
 * their number, and equipment on a fixed asset account. Through the Excel rows as the window reads them, and through the forms.
 * Real Express routes and services on PostgreSQL, each case in its own schema.
 * Red before this change: the window refused such rows, and the tables, routes and row kinds did not exist.
 */

const IMPORT = '/api/accounting/treasury/history-import';
const CREDIT = '/api/accounting/treasury/credit-purchases';
const COLLEAGUE_PURCHASE = '/api/accounting/treasury/colleague-purchases';
const COLLEAGUE_EXPENSE = '/api/accounting/treasury/colleague-expenses';
/** the texts of an Excel file */
const EXPENSES = 'هزینه‌ها';
const MOVES = 'دریافت و پرداخت';
const BANK = 'بانک آزمون';
const SUPPLIER = 'فروشندهٔ آزمون';
const COLLEAGUE = 'همکار آزمون';
const FREIGHT = 'حمل';
const TOOLS = 'تجهیزات';
const MATERIAL = 'خرید مواد';
const CENTRE = 'پروژهٔ آزمون';
const RECEIVED = 'دریافت';
const CAPITAL = 'حساب دیگر';
const OTHER_NAME = 'نامی دیگر';
const PAY = 'پرداخت';
const STOCK_IN = 'ورود به انبار';
const SECOND_COLLEAGUE = 'همکار دوم آزمون';
const SECOND_BANK = 'بانک دوم آزمون';
/** the number 51 as the supplier wrote it, in Persian digits */
const PERSIAN_51 = '۵۱';

const count = async (query: ReturnType<typeof sql>) => Number(((await orm.execute(query)).rows[0] as { n: number | string }).n);
const accountId = async (code: string) => {
  const [row] = await orm.select({ id: accounts.id }).from(accounts).where(and(eq(accounts.code, code), eq(accounts.isDeleted, 0)));
  if (!row) throw new Error(`setup: account ${code} is missing from the standard chart`);
  return row.id;
};
/** debit less credit of an account over the live vouchers, on one detail when it is given */
const balance = (code: string, detail?: { type: string; id: number }) => count(sql`
  SELECT coalesce(sum(i.debit - i.credit), 0)::numeric AS n FROM journal_voucher_items i
    JOIN journal_vouchers v ON v.id = i.voucher_id JOIN accounts a ON a.id = i.account_id
   WHERE a.code = ${code} AND i.is_deleted = 0 AND v.is_deleted = 0 ${detail ? sql`AND i.detailed_type = ${detail.type} AND i.detailed_id = ${detail.id}` : sql``}`);

async function setup() {
  const admin = await sandboxAdminClient();
  const item = await createTestItem({ type: 'raw_material', stocks: {}, weightedAverageCost: 0 });
  const supplier = await createTestCustomer({ partyType: 'supplier' });
  const colleague = await newWorker(COLLEAGUE);
  const bank = await fundedBank();
  const project = Number(((await orm.execute(sql`INSERT INTO production_projects (project_code, title) VALUES ('PRJ-T20', 'test') RETURNING id`)).rows[0] as { id: number }).id);
  const mapping: TreasuryImportMapping = {
    ...emptyTreasuryMapping(),
    banks: { [BANK]: { kind: 'bank', bankAccountId: bank }, [SUPPLIER]: { kind: 'supplier', partyId: supplier.id, name: supplier.name }, [COLLEAGUE]: { kind: 'personnel', personnelId: colleague, name: COLLEAGUE } },
    parties: { [CAPITAL]: { kind: 'account', accountId: await accountId('4001') }, [SUPPLIER]: { kind: 'supplier', partyId: supplier.id, name: supplier.name } },
    expenses: { [FREIGHT]: { kind: 'account', accountId: await accountId('7009') }, [TOOLS]: { kind: 'account', accountId: await accountId('2002') }, [MATERIAL]: { kind: 'supplier' } },
    costCentres: { [CENTRE]: { kind: 'project', projectId: project, name: CENTRE } },
  };
  let rowNo = 1;
  const parsed = (shape: 'moves' | 'expenses', date: string, typeText: string, bankName: string, amount: string, invoiceRef = '', costCenter = ''): ParsedTreasuryRow => ({
    sheet: shape === 'moves' ? MOVES : EXPENSES, rowNo: ++rowNo, shape, date, typeText, bankName, partyName: SUPPLIER, amount, invoiceRef, costCenter, description: '', contraCode: '', rate: '',
  });
  const expense = (date: string, typeText: string, bankName: string, amount: string, ref?: string, centre?: string) => parsed('expenses', date, typeText, bankName, amount, ref, centre);
  const move = (date: string, amount: string, ref?: string) => parsed('moves', date, PAY, BANK, amount, ref);
  const send = async (commit: boolean, rows: ParsedTreasuryRow[], awaited: Record<string, string> = {}) => postTo<TreasuryImportResult>(admin, IMPORT, rows.map(r => {
    const resolved = resolveTreasuryRow(r, mapping, { awaited });
    if (resolved.status !== 'ready') throw new Error(`row ${r.rowNo} is ${resolved.status}: ${resolved.reason}`);
    return resolved.row;
  }), commit);
  /** posts the rows and refuses a file that was not kept */
  const post = async (...rows: ParsedTreasuryRow[]) => {
    const result = await send(true, rows);
    if (!result.committed) throw new Error(`the import read ${JSON.stringify(result.rows)}, expected committed`);
    return result;
  };
  const receive = async (date: string, amount: number, slipRef: string) => {
    const row: StockImportRow = { rowNo: ++rowNo, sheet: STOCK_IN, date, kind: 'purchase', itemCode: item.code, quantity: '1', unitCost: String(amount), supplierId: supplier.id, slipRef };
    const result = await postTo<StockImportResult>(admin, '/api/inventory/history-import', [row], true);
    if (!result.committed) throw new Error(`the receipt read ${JSON.stringify(result.rows)}, expected committed`);
    const [doc] = await orm.select({ id: documents.id }).from(documents).where(eq(documents.refNumber, String(result.rows[0].created?.[0])));
    return doc.id;
  };
  const list = async () => {
    const res = await admin.get(CREDIT);
    if (!ok(res)) throw new Error(`the list of credit purchases returned ${brief(res)}`);
    return res.body.data as CreditPurchaseList;
  };
  const listText = async () => (await list()).rows.map(r => `${r.reference}:${r.settled}/${r.amount}${r.status === 'voided' ? ' voided' : ''}`).join(' ');
  const paid = async (id: number) => {
    const doc = await readDocumentPayableAndSettled(orm, id);
    return `${doc?.settled.toNumber()}/${doc?.payable.toNumber()}`;
  };
  const bankBalance = () => count(sql`SELECT current_balance::numeric AS n FROM bank_accounts WHERE id = ${bank}`);
  /** what we owe the supplier, and what we owe the colleague */
  const owedSupplier = async () => -(await balance('3001', { type: 'supplier', id: supplier.id }));
  const owedColleague = async () => -(await balance('3208', { type: 'personnel', id: colleague }));
  const options = async () => {
    const res = await admin.get(`/api/documents/settlement-options?direction=payment&partyType=supplier&partyId=${supplier.id}&currency=IRR`);
    if (!ok(res)) throw new Error(`the open documents returned ${brief(res)}`);
    return (Array.isArray(res.body) ? res.body : res.body.data) as OpenSettlementDocument[];
  };
  return { admin, supplier, colleague, bank, project, mapping, expense, move, send, post, receive, list, listText, paid, bankBalance, owedSupplier, owedColleague, options };
}

export async function runCreditPurchaseV12Tests(shouldRun: ShouldRun): Promise<TestCaseResult[]> {
  const results: TestCaseResult[] = [];
  const scenario = async (id: string, name: string, done: string, body: (t: Awaited<ReturnType<typeof setup>>, expect: (what: string, got: unknown, want: unknown) => void) => Promise<void>) => {
    if (!shouldRun(id, 'v12', 'history_import', 'credit_purchase', 'treasury')) return;
    await runCase(results, id, name, () => inFiscalSandbox(async () => {
      const problems: string[] = [];
      await body(await setup(), (what, got, want) => { if (got !== want) problems.push(`${what} read ${String(got)}, expected ${String(want)}`); });
      if (problems.length > 0) throw new Error(problems.join(' | '));
      return done;
    }));
  };

  await scenario('reg_credit_purchase_import_v12', 'v12 request 20: a freight of 100 on credit and a payment of 80 with its number leave 20 owed, 100 on the project and 80 out of the bank; goods of 15 a colleague paid settle their receipt and the colleague is owed 15; equipment a colleague paid sits on the asset account; the same file again is a duplicate in all three', 'the three rows of the sheet are recorded and known again', async (t, expect) => {
    const receipt = await t.receive('1405-02-01', 150000, '77');
    const before = await t.bankBalance();
    const rows = [
      t.expense('1405-02-10', FREIGHT, SUPPLIER, '1000000', PERSIAN_51, CENTRE),
      t.move('1405-02-10', '800000', '51'),
      t.expense('1405-02-12', MATERIAL, COLLEAGUE, '150000', '77'),
      t.expense('1405-02-13', TOOLS, COLLEAGUE, '86625', '', CENTRE),
    ];
    const preview = await t.send(false, rows);
    expect('the preview', `${preview.okCount} ${preview.committed}`, '4 false');
    expect('what the preview keeps', await t.listText(), '');
    const posted = await t.post(...rows);
    expect('what the payment settled', posted.rows.filter(r => r.settled?.length).map(r => `${r.settled?.[0].amount} ${Boolean(r.settled?.[0].creditPurchase)}`).sort().join(' | '), '150000 false | 800000 true');
    expect('the credit purchase', await t.listText(), `${PERSIAN_51}:800000/1000000`);
    expect('what is left of all', (await t.list()).totalRemaining, 200000);
    expect('the supplier is owed', await t.owedSupplier(), 200000);
    expect('the project cost', await balance('7009', { type: 'project', id: t.project }), 1000000);
    expect('the bank after it', before - await t.bankBalance(), 800000);
    expect('the receipt the colleague paid', await t.paid(receipt), '150000/150000');
    expect('the colleague is owed', await t.owedColleague(), 236625);
    expect('the asset account', await balance('2002'), 86625);
    expect('vouchers that are not drafts', await count(sql`SELECT count(*)::int AS n FROM journal_vouchers WHERE reference_module IN ('credit_purchase', 'colleague_expense') AND status <> 'draft'`), 0);
    const again = await t.send(true, rows);
    expect('the same file again', `${again.committed} ${again.rows.map(r => r.status).join(' ')}`, 'false duplicate duplicate duplicate duplicate');
  });

  await scenario('reg_credit_purchase_import_order_v12', 'v12 request 20: a payment before the purchase on credit of its number is recorded settles it, from an earlier file or from this one, and never goes to another debt meanwhile; what a payment has beyond the purchase goes to the oldest debt; a payment of a number paid in full is refused; a payment with no number leaves a numbered purchase for last', 'payments and credit purchases meet by number in either order', async (t, expect) => {
    await t.post(t.move('1405-02-04', '200000', '52'));
    const old = await t.receive('1405-02-05', 400000, '');
    const file = await t.post(t.move('1405-02-06', '300000', '52'), t.expense('1405-02-10', FREIGHT, SUPPLIER, '600000', '52'));
    expect('the notices of the file', file.rows.map(r => Boolean(r.notice)).join(' '), 'true true');
    expect('the purchase after both', `${await t.listText()} ${await t.paid(old)}`, '52:500000/600000 0/400000');
    await t.post(t.move('1405-02-15', '150000', '52'));
    expect('the purchase after the third payment', await t.listText(), '52:600000/600000');
    expect('the rest of the third payment', await t.paid(old), '50000/400000');
    const paidRow = await t.send(true, [t.move('1405-02-16', '10000', '52')]);
    expect('a payment of a number paid in full', `${paidRow.committed} ${paidRow.rows[0].status}`, 'false error');
    await t.post(t.expense('1405-02-17', FREIGHT, SUPPLIER, '100000', '53'), t.move('1405-02-18', '360000'));
    expect('a payment with no number', `${await t.paid(old)} ${(await t.list()).rows.find(r => r.reference === '53')?.settled}`, '400000/400000 10000');
    expect('the supplier is owed', await t.owedSupplier(), 90000);
  });

  await scenario('reg_credit_purchase_shared_number_v12', 'v12 request 20: goods and their freight may share one number: a payment of goods and goods a colleague paid go to the receipt alone, and wait or are refused while it has not come in; money that waits for goods is not taken by a later freight; a payment of the other sheet goes to the freight first and then to the goods', 'the goods and the freight of one number keep apart', async (t, expect) => {
    const old = await t.receive('1405-02-01', 900000, '');
    await t.post(t.expense('1405-02-02', FREIGHT, SUPPLIER, '100000', '71'));
    const goods = t.expense('1405-02-03', MATERIAL, BANK, '500000', '71');
    const held = await t.send(true, [goods]);
    expect('goods that have not come in', `${held.committed} ${held.rows[0].status} ${held.rows[0].awaitsReceipt?.refs.join()}`, 'false error 71');
    const early = await t.send(true, [t.expense('1405-02-03', MATERIAL, COLLEAGUE, '50000', '71')]);
    expect('goods of a colleague that have not come in', `${early.committed} ${early.rows[0].status}`, 'false error');
    expect('the ticked payment', (await t.send(true, [goods], { [rowKey(goods)]: '71' })).committed, true);
    await t.post(t.expense('1405-02-04', FREIGHT, SUPPLIER, '30000', '71'));
    expect('both freights', await t.listText(), '71:0/30000 71:0/100000');
    const waiting = (await t.admin.get('/api/accounting/treasury/purchase-advances')).body as Array<{ missingRefs: string[]; left: number }>;
    expect('the payment that waits', waiting.map(a => `${a.missingRefs.join()} ${a.left}`).join('|'), '71 500000');
    const receipt = await t.receive('1405-02-06', 700000, '71');
    expect('the receipt after it came in', await t.paid(receipt), '500000/700000');
    await t.post(t.expense('1405-02-07', MATERIAL, COLLEAGUE, '150000', '71'));
    expect('goods a colleague paid', `${await t.paid(receipt)} ${await t.listText()}`, '650000/700000 71:0/30000 71:0/100000');
    await t.post(t.move('1405-02-08', '160000', '71'));
    expect('the payment of the other sheet', `${await t.listText()} ${await t.paid(receipt)} ${await t.paid(old)}`, '71:30000/30000 71:100000/100000 680000/700000 0/900000');
  });

  await scenario('reg_credit_purchase_later_v12', 'v12 request 20: a payment keeps on account only what a purchase on credit of its number later in the file needs, once; the rest goes to the goods of the number; a cell of two numbers and a number whose first purchase is paid read the same', 'money before its purchase goes where its number says', async (t, expect) => {
    const goods = await t.receive('1405-02-01', 500000, '71');
    const old = await t.receive('1405-02-02', 900000, '');
    await t.post(t.expense('1405-02-02', FREIGHT, SUPPLIER, '50000', '51'));
    const file = await t.post(
      t.move('1405-02-05', '80000', '71'), t.move('1405-02-05', '520000', '71'), t.move('1405-02-06', '50000', '51'), t.move('1405-02-07', '130000', '51+52'),
      t.expense('1405-02-08', FREIGHT, SUPPLIER, '100000', '71'), t.expense('1405-02-09', FREIGHT, SUPPLIER, '100000', '52'), t.expense('1405-02-08', FREIGHT, SUPPLIER, '30000', '51'),
    );
    expect('the goods of the number', await t.paid(goods), '500000/500000');
    expect('the purchases', (await t.list()).rows.map(r => `${r.reference}:${r.settled}/${r.amount}`).sort().join(' '), '51:30000/30000 51:50000/50000 52:100000/100000 71:100000/100000');
    expect('the old receipt', await t.paid(old), '0/900000');
    expect('the notices of the payments', file.rows.filter(r => r.sheet === MOVES).map(r => Boolean(r.notice)).join(' '), 'true true false true');
    // money of the number already on account goes to the purchase first, so less of the new payment is kept
    await t.post(t.move('1405-02-11', '895000'));
    expect('the old receipt after a payment without a number', await t.paid(old), '895000/900000');
    await t.post(t.move('1405-02-12', '25000', '53'));
    const newer = await t.receive('1405-02-13', 400000, '');
    await t.post(t.move('1405-02-14', '30000', '53'), t.expense('1405-02-15', FREIGHT, SUPPLIER, '30000', '53'));
    expect('the purchase and the newer receipt', `${(await t.list()).rows.find(r => r.reference === '53')?.settled} ${await t.paid(newer)}`, '30000 20000/400000');
    // a payment recorded from another bank with a later day comes after this one, as it does when the purchases are settled
    t.mapping.banks[SECOND_BANK] = { kind: 'bank', bankAccountId: await fundedBank() };
    await t.post(t.move('1405-02-16', '385000'));
    await t.post({ ...t.move('1405-02-20', '100000', '61+62'), bankName: SECOND_BANK });
    const last = await t.receive('1405-02-17', 900000, '');
    await t.post(t.move('1405-02-18', '100000', '61'), t.expense('1405-02-21', FREIGHT, SUPPLIER, '100000', '61'), t.expense('1405-02-22', FREIGHT, SUPPLIER, '100000', '62'));
    expect('the purchases of two banks and the last receipt', `${(await t.list()).rows.filter(r => /^6[12]$/.test(r.reference)).map(r => r.settled).join(' ')} ${await t.paid(last)}`, '100000 100000 0/900000');
  });

  await scenario('reg_credit_purchase_import_refused_v12', 'v12 request 20: goods a colleague paid are refused without a number, without their receipt and beyond what the receipt owes; an expense a company account pays with the number of an open purchase on credit is recorded with a remark; a purchase on credit whose number a warehouse receipt has is recorded with a remark', 'what the file can not mean is refused or remarked on', async (t, expect) => {
    const receipt = await t.receive('1405-02-01', 100000, '81');
    const refused = await t.send(true, [
      t.expense('1405-02-10', MATERIAL, COLLEAGUE, '50000'),
      t.expense('1405-02-11', MATERIAL, COLLEAGUE, '50000', '82'),
      t.expense('1405-02-12', MATERIAL, COLLEAGUE, '100001', '81'),
    ]);
    expect('the three rows', `${refused.committed} ${refused.rows.map(r => r.status).join(' ')}`, 'false error error error');
    expect('the receipt after them', await t.paid(receipt), '0/100000');
    const remarked = await t.post(
      t.expense('1405-02-13', FREIGHT, SUPPLIER, '70000', '81'),
      t.expense('1405-02-14', FREIGHT, BANK, '70000', '81'),
      t.expense('1405-02-15', FREIGHT, COLLEAGUE, '60000', '81'),
      t.expense('1405-02-16', FREIGHT, BANK, '5000', '90'),
    );
    expect('the remarks', remarked.rows.map(r => Boolean(r.notice)).join(' '), 'true true true false');
    expect('the purchase no row paid', await t.listText(), '81:0/70000');
    const unmapped = await t.post({ ...t.expense('1405-02-17', FREIGHT, BANK, '1000', '81'), partyName: OTHER_NAME });
    expect('an expense whose party is not mapped', Boolean(unmapped.rows[0].notice), true);
    await t.post(t.expense('1405-02-17', FREIGHT, COLLEAGUE, '4000', '92'));
    const received = await t.post({ ...t.move('1405-02-17', '7000', '81'), typeText: RECEIVED, partyName: CAPITAL });
    expect('money received', received.rows.map(r => Boolean(r.notice)).join(' '), 'false');
    const after = await t.post(t.expense('1405-02-18', FREIGHT, SUPPLIER, '4000', '92'), t.expense('1405-02-18', FREIGHT, SUPPLIER, '5000', '90'), { ...t.expense('1405-02-19', FREIGHT, SUPPLIER, '6000', '91'), description: 'x'.repeat(900) });
    expect('a purchase whose number is an expense already', after.rows.map(r => Boolean(r.notice)).join(' '), 'true true false');
  });

  await scenario('reg_credit_purchase_form_v12', 'v12 request 20: the form records a purchase on credit on an expense or asset account and refuses a control account, a project beside an asset and two numbers; its voucher changes only by its void; a payment of the treasury form is split between a receipt and the purchase, no more than each owes, and again put on account; the void gives the money back and a second void is refused', 'the form and its void keep the voucher, the debt and the payment together', async (t, expect) => {
    const base = { supplierId: t.supplier.id, date: '2026-05-01', accountId: await accountId('7009'), amount: '1000000.5', reference: '61' };
    const refuse = async (what: string, body: Record<string, unknown>, status = 422) => expect(what, (await t.admin.post(CREDIT, { ...base, ...body })).status, status);
    await refuse('a bank account', { accountId: await accountId('1003') });
    await refuse('the inventory account', { accountId: await accountId('1101') });
    await refuse('accumulated depreciation', { accountId: await accountId('2101') });
    await refuse('a project beside an asset', { accountId: await accountId('2002'), projectId: t.project });
    await refuse('two numbers', { reference: '61+62' });
    await refuse('a customer', { supplierId: (await createTestCustomer({ partyType: 'customer' })).id });
    await refuse('an amount of zero', { amount: '0' }, 400);
    expect('purchases after the refusals', await count(sql`SELECT count(*)::int AS n FROM credit_purchases`), 0);
    const offered = ((await t.admin.get('/api/accounting/treasury/purchase-accounts')).body.data as Array<{ code: string }>).map(a => a.code);
    expect('the accounts of the form', ['7009', '2002', '2101', '1003', '1101'].map(c => offered.includes(c)).join(' '), 'true true false false false');

    const res = await t.admin.post(CREDIT, { ...base, projectId: t.project });
    if (res.status !== 201) throw new Error(`the credit purchase returned ${brief(res)}`);
    const made = res.body as CreditPurchase;
    const direct = await t.admin.del(`/api/accounting/vouchers/${made.voucherId}`);
    expect('deleting its voucher', `${direct.status} ${direct.body?.code}`, '409 VOUCHER_HAS_SOURCE');
    const receipt = await t.receive('1405-02-01', 300000, '');
    expect('the open list', (await t.options()).map(o => `${o.type}:${o.remaining}`).join(' '), 'receipt:300000 credit_purchase:1000000.5');
    const pay = (allocations: unknown[], amount = 700000) => t.admin.post('/api/accounting/treasury', { type: 'payment', method: 'bank_transfer', amount, bankAccountId: t.bank, partyType: 'supplier', partyId: t.supplier.id, partyName: t.supplier.name, date: '2026-05-02', allocations });
    expect('a part above what is left', (await pay([{ creditPurchaseId: made.id, amount: 1000001 }], 1000001)).status, 422);
    expect('a part with two targets', (await pay([{ creditPurchaseId: made.id, documentId: receipt, amount: 5 }])).status, 400);
    const paid = await pay([{ documentId: receipt, amount: 300000 }, { creditPurchaseId: made.id, amount: 400000 }]);
    if (!ok(paid)) throw new Error(`the payment returned ${brief(paid)}`);
    expect('the receipt and the purchase', `${await t.paid(receipt)} ${await t.listText()}`, '300000/300000 61:400000/1000000.5');
    const window = await t.admin.put(`/api/accounting/treasury/${paid.body.id}/allocations`, { allocations: [{ creditPurchaseId: made.id, amount: 600000 }], openedWith: [{ documentId: receipt, amount: 300000 }, { creditPurchaseId: made.id, amount: 400000 }] });
    expect('the window of the payment', `${window.status} ${await t.paid(receipt)} ${await t.listText()}`, '200 0/300000 61:600000/1000000.5');

    const voided = await t.admin.post(`${CREDIT}/${made.id}/void`, { reason: 'test' });
    expect('the void', `${voided.status} ${voided.body?.voucherAction}`, '200 deleted');
    expect('the list after it', `${await t.listText()} ${(await t.list()).totalRemaining}`, '61:0/1000000.5 voided 0');
    expect('the payment after it', (await t.admin.get(`/api/accounting/treasury/${paid.body.id}/allocations`)).body?.unallocated, 700000);
    expect('the supplier and the project', `${await t.owedSupplier()} ${await balance('7009')}`, '-400000 0');
    expect('a second void', (await t.admin.post(`${CREDIT}/${made.id}/void`, { reason: 'test' })).status, 409);
  });

  await scenario('reg_colleague_purchase_form_v12', 'v12 request 20: the form of a colleague purchase puts the whole amount on receipts and purchases on credit of one supplier and refuses less; while it is live neither the receipt nor the purchase is voided; its void gives both debts back with the voucher; an equipment line is an asset, on a petty cash statement it is refused', 'the debt, the claim and the voucher of a colleague move together', async (t, expect) => {
    const receipt = await t.receive('1405-02-01', 300000, '71');
    const credit = (await t.admin.post(CREDIT, { supplierId: t.supplier.id, date: '2026-05-01', accountId: await accountId('7009'), amount: '200000', reference: '72' })).body as CreditPurchase;
    const buy = (allocations: unknown[], amount: string) => t.admin.post(COLLEAGUE_PURCHASE, { personnelId: t.colleague, supplierId: t.supplier.id, date: '2026-05-02', amount, allocations });
    const both = [{ documentId: receipt, amount: 300000 }, { creditPurchaseId: credit.id, amount: 50000 }];
    const short = await buy(both, '400000');
    expect('an amount beyond its parts', `${short.status} ${short.body?.code}`, '422 COLLEAGUE_PURCHASE_NOT_COVERED');
    const made = await buy(both, '350000');
    if (made.status !== 201) throw new Error(`the colleague purchase returned ${brief(made)}`);
    expect('after it', `${await t.paid(receipt)} ${await t.listText()} ${await t.owedSupplier()} ${await t.owedColleague()}`, '300000/300000 72:50000/200000 150000 350000');
    const shown = await t.admin.get(`/api/documents/${receipt}`);
    expect('the receipt on its page', JSON.stringify(shown.body).includes('colleague_expense'), true);
    const held = await t.admin.del(`/api/documents/${receipt}`);
    expect('the void of the receipt', `${held.status} ${held.body?.code}`, '409 DOCUMENT_PAID_BY_COLLEAGUE');
    const heldCredit = await t.admin.post(`${CREDIT}/${credit.id}/void`, { reason: 'test' });
    expect('the void of the purchase', `${heldCredit.status} ${heldCredit.body?.code}`, '409 CREDIT_PURCHASE_PAID_BY_COLLEAGUE');
    const voided = await t.admin.post(`${COLLEAGUE_EXPENSE}/${(made.body as ColleagueExpense).id}/void`, { reason: 'test' });
    expect('the void', voided.status, 200);
    expect('after the void', `${await t.paid(receipt)} ${await t.listText()} ${await t.owedSupplier()} ${await t.owedColleague()}`, '0/300000 72:0/200000 500000 0');

    const tools = await t.admin.post(COLLEAGUE_EXPENSE, { personnelId: t.colleague, date: '2026-05-03', lines: [{ accountId: await accountId('2002'), amount: '86625' }] });
    expect('equipment', `${tools.status} ${await balance('2002')} ${await t.owedColleague()}`, '201 86625 86625');
    expect('the inventory account', (await t.admin.post(COLLEAGUE_EXPENSE, { personnelId: t.colleague, date: '2026-05-03', lines: [{ accountId: await accountId('1101'), amount: '5' }] })).status, 422);
    const petty = ((await t.admin.get('/api/accounting/treasury/petty-cash/expense-accounts')).body.data as Array<{ code: string }>).some(a => a.code === '2002');
    expect('an asset on a petty cash statement', petty, false);
  });

  await scenario('reg_credit_purchase_race_v12', 'v12 request 20: two payments of the whole purchase at once leave it paid once, and a void beside a payment leaves no money on a voided purchase; a file and the form that pay the same two receipts at once, each in its own order, both go through', 'the purchase is locked while money goes on it', async (t, expect) => {
    const make = async (reference: string) => (await t.admin.post(CREDIT, { supplierId: t.supplier.id, date: '2026-05-01', accountId: await accountId('7009'), amount: '200000', reference })).body as CreditPurchase;
    const pay = (id: number) => t.admin.post('/api/accounting/treasury', { type: 'payment', method: 'bank_transfer', amount: 200000, bankAccountId: t.bank, partyType: 'supplier', partyId: t.supplier.id, partyName: t.supplier.name, date: '2026-05-02', allocations: [{ creditPurchaseId: id, amount: 200000 }] });
    const one = await make('91');
    const twice = await Promise.all([pay(one.id), pay(one.id)]);
    expect('two payments at once', twice.map(r => r.status).sort().join(' '), '201 422');
    const two = await make('92');
    await Promise.all([pay(two.id), t.admin.post(`${CREDIT}/${two.id}/void`, { reason: 'test' })]);
    expect('live parts of a voided purchase', await count(sql`SELECT count(*)::int AS n FROM settlement_allocations a JOIN credit_purchases p ON p.id = a.credit_purchase_id WHERE a.is_deleted = 0 AND p.status = 'voided'`), 0);
    const [first, second] = [await t.receive('1405-02-01', 100000, '73'), await t.receive('1405-02-02', 100000, '74')];
    const other = await newWorker(SECOND_COLLEAGUE);
    const answers = await Promise.all([1, 2, 3, 4].flatMap(n => [
      t.send(true, [t.expense('1405-02-16', MATERIAL, COLLEAGUE, String(1000 + n), '74'), t.expense('1405-02-17', MATERIAL, COLLEAGUE, String(1000 + n), '73')]).then(r => (r.committed ? 'ok' : JSON.stringify(r.rows))),
      t.admin.post(COLLEAGUE_PURCHASE, { personnelId: other, supplierId: t.supplier.id, date: '2026-05-10', amount: 2 * n, allocations: [{ documentId: first, amount: n }, { documentId: second, amount: n }] }).then(r => (ok(r) ? 'ok' : brief(r))),
    ]));
    expect('the files and forms at once', [...new Set(answers)].join(' | '), 'ok');
    expect('the two receipts', `${await t.paid(first)} ${await t.paid(second)}`, '4020/100000 4020/100000');
  });
  return results;
}
