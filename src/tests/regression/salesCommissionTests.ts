import { eq } from 'drizzle-orm';
import { orm } from '../../db/drizzle.js';
import { personnel } from '../../db/schema.js';
import type { PayrollMonthPreview } from '../../lib/payroll/payrollMonthIssue.js';
import type { CommissionMonth, SellerMonthDetail } from '../../lib/salesCommission/commissionReport.js';
import type { CommissionTermsView } from '../../lib/salesCommission/commissionTerms.js';
import type { PayslipCommissionPreview } from '../../lib/salesCommission/payslipCommission.js';
import { payrollVersion } from '../fixtures/payrollVersion.js';
import type { Harness, ShouldRun } from '../security/workflowTestHarness.js';
import type { TestCaseResult } from '../types.js';
import { expectEqual } from './agingTestKit.js';
import { salesWorld } from './documentDueDateTests.js';
import { brief, docVersion } from './documentEntryTests.js';
import { created } from './documentProjectLinkTests.js';
import { runReservationCases } from './stockReservationTests.js';

/**
 * v12 evaluation: the monthly target and the commission of a seller, from the money received on their invoices to the row
 * «پورسانت فروش» of the payslip and its voucher. Through the real Express routes on PostgreSQL. Mehr 1405 is 2026-09-23 to
 * 2026-10-22, Aban to 2026-11-21, Azar to 2026-12-21. Red before migration `sales_commission`: there was no commission.
 */
export async function runSalesCommissionTests(shouldRun: ShouldRun): Promise<TestCaseResult[]> {
  return runReservationCases(shouldRun, [
    ['reg_sales_commission_month',
      'v12: percent on the money received for the goods, less returns, and the bonus of a reached target come to the payslip, its voucher (7017) and the page; money that comes later is in its own month',
      ['payroll', 'sales', 'reports', 'v12'], monthCase],
    ['reg_sales_commission_money',
      'v12: a cheque counts once it clears, a receipt once it is put on an invoice; VAT and shipping, an invoice without a seller and the purchase of a colleague give no commission',
      ['payroll', 'sales', 'treasury', 'v12'], moneyCase],
    ['reg_sales_commission_payslip',
      'v12: a return after the payslip comes off the next commission and never off the salary; another amount needs a reason; a deleted payslip gives its commission back; no order of issue pays twice',
      ['payroll', 'sales', 'v12'], payslipCase],
    ['reg_sales_commission_statutory',
      'v12: the commission is in the insurance and tax base as a setting of the year says, and the month\'s payslips take it as the single one does',
      ['payroll', 'v12'], statutoryCase],
    ['reg_sales_commission_access',
      'v12: the numbers of a seller are kept by start day over their version and logged; only the two permissions read and write them, and a seller reads their own month',
      ['payroll', 'permission', 'v12'], accessCase],
  ]);
}

const MEHR = { startDate: '2026-09-23', endDate: '2026-10-22' };
const ABAN = { startDate: '2026-10-23', endDate: '2026-11-21' };
const AZAR = { startDate: '2026-11-22', endDate: '2026-12-21' };
const M = 1_000_000;
type Res = { status: number; body?: unknown };
type Term = { effectiveFrom: string; percent: number; monthlyTarget?: number; targetBonus?: number };
const codeOf = (res: Res) => String((res.body as { code?: unknown } | undefined)?.code ?? '');

async function commissionWorld(h: Harness) {
  const world = await salesWorld(h);
  const { f, item, bank, customer } = world;
  const buyer = await customer('commission');
  const seller = async (name: string, terms: Term[] = [], values: Record<string, unknown> = {}) => {
    const [row] = await orm.insert(personnel).values({ fullName: `${name} ${h.tag}`, personnelCode: `C-${h.tag}-${name}`.slice(0, 40), ...values } as never).returning({ id: personnel.id, name: personnel.fullName });
    if (terms.length > 0) await setTerms(h, row.id, terms);
    return row;
  };
  const sale = (sellerId: number | null, date: string, price: number, extra: Record<string, unknown> = {}, line: Record<string, unknown> = {}) =>
    created(h, f.doc('invoice', 'final', [{ itemId: item, quantity: 1, unit_price: price, location: f.wh, ...line }], { partyId: buyer.id, buyer_name: buyer.name, date, sellerPersonnelId: sellerId, ...extra }));
  const money = async (amount: number, date: string, extra: Record<string, unknown> = {}) => {
    const res = await h.post('/api/accounting/treasury', { type: 'receipt', method: 'bank_transfer', amount, bankAccountId: bank.id, date, partyType: 'customer', partyId: buyer.id, partyName: buyer.name, ...extra });
    if (res.status !== 201) throw new Error(`setup: a receipt answered ${brief(res)}`);
    const body = res.body as { id?: number; transaction?: { id: number } };
    return Number(body.id ?? body.transaction?.id);
  };
  const giveBack = (invoiceId: number, date: string, price: number, quantity = 1) =>
    created(h, f.doc('return', 'final', [{ itemId: item, quantity, unit_price: price, location: f.wh }], { partyId: buyer.id, buyer_name: buyer.name, date, returnOfDocumentId: invoiceId }));
  return { ...world, buyer, seller, sale, money, giveBack };
}

const termsUrl = (id: number) => `/api/sales-commission/sellers/${id}/terms`;
async function setTerms(h: Harness, id: number, terms: Term[]): Promise<void> {
  const { version } = (await h.get(termsUrl(id))).body as CommissionTermsView;
  const res = await h.put(termsUrl(id), { version, terms: terms.map(t => ({ monthlyTarget: 0, targetBonus: 0, ...t })) });
  if (res.status !== 200) throw new Error(`setup: the numbers of a seller answered ${brief(res)}`);
}

const issue = (h: Harness, personnelId: number, period: typeof MEHR, extra: Record<string, unknown> = {}) => h.post('/api/piecework/payrolls', { personnelId, ...period, ...extra });
async function issued(h: Harness, personnelId: number, period: typeof MEHR, extra: Record<string, unknown> = {}): Promise<number> {
  const res = await issue(h, personnelId, period, extra);
  if (res.status !== 201) throw new Error(`a payslip answered ${brief(res)}`);
  return Number((res.body as { id: number }).id);
}
/** «paid/calculated/net» of a payslip */
const slip = async (h: Harness, id: number) => {
  const [row] = await h.q('SELECT sales_commission::float8 AS paid, sales_commission_calculated::float8 AS calculated, net_payable::float8 AS net FROM piecework_payrolls WHERE id = $1', [id]);
  return `${row.paid}/${row.calculated ?? 'none'}/${row.net}`;
};
const preview = async (h: Harness, personnelId: number, period: typeof MEHR, payrollId?: number) => {
  const res = await h.get(`/api/piecework/commission-preview?personnelId=${personnelId}&startDate=${period.startDate}&endDate=${period.endDate}${payrollId ? `&payrollId=${payrollId}` : ''}`);
  if (res.status !== 200) throw new Error(`the commission of a payslip answered ${brief(res)}`);
  const p = res.body as PayslipCommissionPreview;
  return [p.calculated ?? 'none', p.ofPeriod, p.earlier, p.carried].join(' ');
};
const detail = async (h: Harness, personnelId: number, month: number) => {
  const res = await h.get(`/api/sales-commission/sellers/${personnelId}?year=1405&month=${month}`);
  if (res.status !== 200) throw new Error(`the month of a seller answered ${brief(res)}`);
  return res.body as SellerMonthDetail;
};
const figures = (d: SellerMonthDetail) => d.seller && [d.seller.sales, d.seller.base, d.seller.commission, d.seller.bonus, d.seller.total, d.seller.left].map(v => Number(v) / M).join(' ');

async function monthCase(h: Harness, wrong: string[]): Promise<string> {
  const { seller, sale, money, giveBack } = await commissionWorld(h);
  const one = await seller('one', [{ effectiveFrom: '2026-09-23', percent: 3, monthlyTarget: 2_000 * M, targetBonus: 20 * M }]);
  // A: 1,000 less 200 of discount and 10 of shipping, half of it paid. B: 1,300, all paid, 100 of it back.
  const a = await sale(one.id, '2026-09-25', 1_000 * M, { serviceChargeAmount: 10 * M }, { discount: 200 * M });
  const b = await sale(one.id, '2026-10-02', 100 * M, {}, { quantity: 13 });
  await money(405 * M, '2026-09-28', { documentId: a });
  await money(1_300 * M, '2026-10-05', { documentId: b });
  await giveBack(b, '2026-10-12', 100 * M);

  expectEqual(wrong, 'the commission of Mehr', await preview(h, one.id, MEHR), `${68 * M} ${68 * M} 0 0`);
  const mehr = await detail(h, one.id, 7);
  expectEqual(wrong, 'the month on the page (sales, base, commission, bonus, total, left)', figures(mehr), '2000 1600 48 20 68 68');
  expectEqual(wrong, 'the invoices behind it', mehr.invoices.map(i => `${i.invoiceId === a ? 'A' : 'B'} ${Number(i.sales) / M} ${i.returned} ${Number(i.base) / M} ${Number(i.commission) / M}`).join(' | '), 'A 800 false 400 12 | B 1200 true 1200 36');

  const first = await issued(h, one.id, MEHR);
  expectEqual(wrong, 'a payslip with the commission alone', await slip(h, first), `${68 * M}/${68 * M}/${68 * M}`);
  const rows = await h.q(`SELECT a.code, i.debit::float8 AS debit, i.credit::float8 AS credit, i.detailed_type AS kind, i.detailed_id AS person FROM journal_voucher_items i
    JOIN journal_vouchers v ON v.id = i.voucher_id JOIN accounts a ON a.id = i.account_id WHERE v.source_payroll_id = $1 AND v.is_deleted = 0 AND i.is_deleted = 0 ORDER BY i.debit DESC`, [first]);
  expectEqual(wrong, 'the voucher', rows.map(r => `${r.code} ${r.debit}/${r.credit}`).join(' | '), `7017 ${68 * M}/0 | ${rows[1]?.code} 0/${68 * M}`);
  expectEqual(wrong, 'the seller on the expense row', `${rows[0]?.kind} ${rows[0]?.person}`, `personnel ${one.id}`);
  expectEqual(wrong, 'left after the payslip', figures(await detail(h, one.id, 7)), '2000 1600 48 20 68 0');

  // the other half in Aban, with another percent from Aban on: the days before keep theirs
  await setTerms(h, one.id, [{ effectiveFrom: '2026-09-23', percent: 3, monthlyTarget: 2_000 * M, targetBonus: 20 * M }, { effectiveFrom: '2026-10-23', percent: 5, monthlyTarget: 3_000 * M, targetBonus: 20 * M }]);
  await money(405 * M, '2026-11-01', { documentId: a });
  expectEqual(wrong, 'the commission of Aban', await preview(h, one.id, ABAN), `${20 * M} ${20 * M} 0 0`);
  expectEqual(wrong, 'Mehr stays', figures(await detail(h, one.id, 7)), '2000 1600 48 20 68 0');
  const second = await issued(h, one.id, ABAN);
  expectEqual(wrong, 'the payslip of Aban', await slip(h, second), `${20 * M}/${20 * M}/${20 * M}`);

  const list = (await h.get('/api/sales-commission?year=1405&month=7')).body as CommissionMonth;
  const row = list.sellers.find(s => s.personnelId === one.id);
  expectEqual(wrong, 'the list of the month', row && `${row.fullName} ${Number(row.percent)} ${row.targetReached} ${Number(row.total) / M} ${list.monthOver}`, `${one.name} 3 true 68 true`);
  const future = await h.get('/api/sales-commission?year=1410&month=1');
  if (future.status !== 400) wrong.push(`a month to come answered ${brief(future)}, expected 400`);
  return 'the example of the approved plan gives the same numbers on the page, in the payslip and in its voucher';
}

async function moneyCase(h: Harness, wrong: string[]): Promise<string> {
  const { f, item, bank, buyer, customer, seller, sale, money } = await commissionWorld(h);
  const one = await seller('money', [{ effectiveFrom: '2026-09-23', percent: 10 }]);
  const mine = async (month: number) => figures(await detail(h, one.id, month));

  // VAT of 10 percent: 110 received is 100 for the goods
  const vat = await sale(one.id, '2026-09-25', 100 * M, { vatPercent: 10 });
  await money(55 * M, '2026-09-26', { documentId: vat });
  expectEqual(wrong, 'half of an invoice with VAT', await mine(7), '100 50 5 0 5 5');
  // more than is owed is not for this invoice
  await money(60 * M, '2026-09-27', { documentId: vat }).then(() => null, () => null);
  const over = await mine(7);
  if (!['100 50 5 0 5 5', '100 100 10 0 10 10'].includes(String(over))) wrong.push(`money above the invoice gives ${over}`);
  const base = Number(String(over).split(' ')[1]);

  const onCheque = await sale(one.id, '2026-10-01', 200 * M);
  const cheque = await h.post('/api/accounting/cheques', {
    type: 'received', chequeNumber: `C${h.tag}`, bankName: 'ملی', issueDate: '2026-10-01', dueDate: '2026-11-05', amount: 200 * M, partyType: 'customer', partyId: buyer.id, partyName: buyer.name,
    allocations: [{ documentId: onCheque, amount: 200 * M }],
  });
  if (cheque.status !== 201) throw new Error(`setup: a cheque answered ${brief(cheque)}`);
  const chequeId = Number((cheque.body as { id: number }).id);
  expectEqual(wrong, 'a cheque in hand', await mine(7), `300 ${base} ${base / 10} 0 ${base / 10} ${base / 10}`);
  const clear = await h.put(`/api/accounting/cheques/${chequeId}/status`, { status: 'passed', actionDate: '2026-11-07', bankAccountId: bank.id });
  if (clear.status !== 200) throw new Error(`setup: clearing answered ${brief(clear)}`);
  expectEqual(wrong, 'the month of its receipt', (await mine(7))?.split(' ').slice(0, 5).join(' '), `300 ${base} ${base / 10} 0 ${base / 10}`);
  expectEqual(wrong, 'the month it cleared', (await mine(8))?.split(' ').slice(0, 5).join(' '), '0 200 20 0 20');
  const [{ version }] = await h.q('SELECT version FROM cheques WHERE id = $1', [chequeId]);
  const undone = await h.post(`/api/accounting/cheques/${chequeId}/undo-clearing`, { version, reason: 'it was another cheque' });
  if (undone.status !== 200) wrong.push(`undoing the clearing answered ${brief(undone)}`);
  expectEqual(wrong, 'after the clearing was undone', (await mine(8))?.split(' ').slice(0, 5).join(' '), '0 0 0 0 0');

  // a receipt on account gives nothing and is listed, until it is put on an invoice: then it counts on its own day
  const open = await sale(one.id, '2026-10-03', 300 * M);
  const loose = await money(70 * M, '2026-10-20');
  const unplaced = async () => ((await h.get('/api/sales-commission?year=1405&month=7')).body as CommissionMonth).unplaced.filter(u => u.party === buyer.name).map(u => `${u.kind}:${u.id === loose}:${Number(u.left) / M}`).join();
  const before = await mine(7);
  expectEqual(wrong, 'the money on no invoice', await unplaced(), 'treasury:true:70');
  const placed = await h.put(`/api/accounting/treasury/${loose}/allocations`, { allocations: [{ documentId: open, amount: 30 * M }] });
  if (placed.status !== 200) throw new Error(`setup: placing a receipt answered ${brief(placed)}`);
  expectEqual(wrong, 'the rest of it', await unplaced(), 'treasury:true:40');
  expectEqual(wrong, 'the placed part counts', Number((await mine(7))?.split(' ')[1]) - Number(before?.split(' ')[1]), 30);

  // a voided receipt takes its commission back
  const wrongReceipt = await money(100 * M, '2026-10-21', { documentId: open });
  const withIt = await mine(7);
  const voided = await h.post(`/api/accounting/treasury/${wrongReceipt}/void`, { reason: 'written twice' });
  if (voided.status !== 200) wrong.push(`voiding a receipt answered ${brief(voided)}`);
  expectEqual(wrong, 'a voided receipt', Number(withIt?.split(' ')[1]) - Number((await mine(7))?.split(' ')[1]), 100);

  const nobody = await sale(null, '2026-10-06', 500 * M);
  await money(500 * M, '2026-10-06', { documentId: nobody });
  const colleague = await seller('colleague');
  const party = await customer('colleague buyer');
  const [{ version: partyVersion }] = await h.q('SELECT version FROM customers WHERE id = $1', [party.id]);
  const linked = await h.put(`/api/customers/${party.id}`, { version: partyVersion, personnelId: colleague.id, runningAccount: 'colleague' });
  if (linked.status !== 200) throw new Error(`setup: a colleague's party answered ${brief(linked)}`);
  const own = await mine(7);
  await created(h, f.doc('invoice', 'final', [{ itemId: item, quantity: 1, unit_price: 400 * M, location: f.wh }], { partyId: party.id, buyer_name: party.name, date: '2026-10-07', sellerPersonnelId: one.id }));
  expectEqual(wrong, 'the purchase of a colleague', await mine(7), own);

  // a euro invoice counts at its own rate; its seller is changed later, and the sale with its money goes along
  const euro = await sale(one.id, '2026-11-25', 100, { currency: 'EUR', exchangeRate: 900_000 });
  expectEqual(wrong, 'a euro sale', (await mine(9))?.split(' ')[0], '90');
  const two = await seller('other', [{ effectiveFrom: '2026-09-23', percent: 1 }]);
  const moved = await h.put(`/api/documents/${euro}/seller`, { sellerPersonnelId: two.id, version: await docVersion(h, euro) });
  if (moved.status !== 200) wrong.push(`another seller answered ${brief(moved)}`);
  expectEqual(wrong, 'the sale of the new seller', [(await mine(9))?.split(' ')[0], figures(await detail(h, two.id, 9))?.split(' ')[0]].join(), '0,90');
  return 'only money that is in hand and on an invoice of the seller gives a commission, on its own day';
}

async function payslipCase(h: Harness, wrong: string[]): Promise<string> {
  const { f, seller, sale, money, giveBack } = await commissionWorld(h);
  const salary = { salaryType: 'monthly_fixed', monthlySalary: '50000000' };
  const one = await seller('salaried', [{ effectiveFrom: '2026-09-23', percent: 10 }], salary);
  const big = await sale(one.id, '2026-09-25', 100 * M, {}, { quantity: 10 });
  await money(1_000 * M, '2026-09-26', { documentId: big });
  const first = await issued(h, one.id, MEHR);
  expectEqual(wrong, 'salary and commission', await slip(h, first), `${100 * M}/${100 * M}/${150 * M}`);

  // 300 comes back in Aban, 200 of other money comes: 20 earned less 30
  await giveBack(big, '2026-10-25', 100 * M, 3);
  const small = await sale(one.id, '2026-10-26', 200 * M);
  await money(200 * M, '2026-10-27', { documentId: small });
  expectEqual(wrong, 'Aban after a return', await preview(h, one.id, ABAN), `0 ${-10 * M} 0 ${10 * M}`);
  const second = await issued(h, one.id, ABAN);
  expectEqual(wrong, 'the salary is not touched', await slip(h, second), `0/0/${50 * M}`);
  const third = await sale(one.id, '2026-11-23', 400 * M);
  await money(400 * M, '2026-11-24', { documentId: third });
  expectEqual(wrong, 'Azar takes the minus', await preview(h, one.id, AZAR), `${30 * M} ${40 * M} ${-10 * M} 0`);

  const none = await issue(h, one.id, AZAR, { salesCommission: 35 * M });
  if (none.status !== 422 || codeOf(none) !== 'PAYROLL_COMMISSION_REASON_REQUIRED') wrong.push(`another amount without a reason answered ${brief(none)}, expected 422 PAYROLL_COMMISSION_REASON_REQUIRED`);
  const minus = await issue(h, one.id, AZAR, { salesCommission: -1 });
  if (![400, 422].includes(minus.status)) wrong.push(`a minus answered ${brief(minus)}, expected a refusal`);
  const last = await issued(h, one.id, AZAR, { salesCommission: 35 * M, salesCommissionReason: 'agreed with the seller' });
  expectEqual(wrong, 'another amount with a reason', await slip(h, last), `${35 * M}/${30 * M}/${85 * M}`);
  expectEqual(wrong, 'the next payslip does not make up for it', await preview(h, one.id, { startDate: '2026-12-22', endDate: '2026-12-31' }), '0 0 0 0');
  const edit = async (body: Record<string, unknown>) => h.put(`/api/piecework/payrolls/${last}`, { version: await payrollVersion(last), ...body });
  const kept = await edit({ bonuses: M });
  if (kept.status !== 200) wrong.push(`an edit of the bonus answered ${brief(kept)}`);
  expectEqual(wrong, 'an edit that does not name it', await slip(h, last), `${35 * M}/${30 * M}/${86 * M}`);
  const back = await edit({ bonuses: 0, salesCommission: null });
  if (back.status !== 200) wrong.push(`an edit back to the calculated amount answered ${brief(back)}`);
  expectEqual(wrong, 'back to the calculated amount', await slip(h, last), `${30 * M}/${30 * M}/${80 * M}`);
  const [draft] = await h.q(`SELECT COUNT(*)::int AS n, SUM(i.debit)::float8 AS debit, SUM(i.credit)::float8 AS credit FROM journal_vouchers v JOIN journal_voucher_items i ON i.voucher_id = v.id AND i.is_deleted = 0 WHERE v.source_payroll_id = $1 AND v.is_deleted = 0`, [last]);
  expectEqual(wrong, 'the voucher of the edited draft', `${draft.debit}/${draft.credit}`, `${80 * M}/${80 * M}`);

  // the payslips of Mehr and Azar deleted: everything earned comes back, in whichever order they are issued again
  for (const id of [last, first]) {
    const res = await h.del(`/api/piecework/payrolls/${id}`);
    if (res.status !== 200) wrong.push(`deleting a draft answered ${brief(res)}`);
  }
  const azar = await issued(h, one.id, AZAR);
  expectEqual(wrong, 'Azar issued first takes it all', await slip(h, azar), `${130 * M}/${130 * M}/${180 * M}`);
  const mehr = await issued(h, one.id, MEHR);
  expectEqual(wrong, 'Mehr issued after it takes none again', await slip(h, mehr), `0/0/${50 * M}`);

  const plain = await seller('no percent', [], salary);
  expectEqual(wrong, 'someone without a percent', await preview(h, plain.id, MEHR), 'none 0 0 0');
  const given = await issue(h, plain.id, MEHR, { salesCommission: M, salesCommissionReason: 'x' });
  if (given.status !== 422 || codeOf(given) !== 'PAYROLL_COMMISSION_NOT_A_SELLER') wrong.push(`a commission without a percent answered ${brief(given)}, expected 422 PAYROLL_COMMISSION_NOT_A_SELLER`);
  expectEqual(wrong, 'their payslip', await slip(h, await issued(h, plain.id, MEHR)), `0/none/${50 * M}`);
  // two payslips of the same seller at the same moment give the commission once
  const pair = await seller('pair', [{ effectiveFrom: '2026-09-23', percent: 10 }]);
  const paid = await sale(pair.id, '2026-09-25', 100 * M, {}, { itemId: await f.item(5) });
  await money(100 * M, '2026-09-26', { documentId: paid });
  const both = await Promise.all([issue(h, pair.id, MEHR), issue(h, pair.id, { ...MEHR, startDate: '2026-09-24' })]);
  const [sum] = await h.q('SELECT COALESCE(SUM(sales_commission), 0)::float8 AS total FROM piecework_payrolls WHERE personnel_id = $1 AND is_deleted = 0', [pair.id]);
  expectEqual(wrong, 'two payslips at once', `${both.map(r => r.status).sort().join()} ${sum.total}`, `201,400 ${10 * M}`);
  return 'what was given once is never given again, and a minus waits for a commission';
}

async function statutoryCase(h: Harness, wrong: string[]): Promise<string> {
  const { seller, sale, money } = await commissionWorld(h);
  const rates = {
    employeeInsurancePercent: '7', employerInsurancePercent: '23', insuranceWageCap: '0',
    taxBrackets: [{ from: '0', to: null, rate: '10' }], deductInsuranceFromTax: false,
  };
  const put = async (extra: Record<string, unknown>) => {
    const version = (await h.q('SELECT version FROM payroll_statutory_rates WHERE jalali_year = 1405'))[0]?.version;
    const res = await h.put('/api/piecework/statutory-rates/1405', { ...rates, ...extra, version });
    if (res.status !== 200) throw new Error(`setup: the rates answered ${brief(res)}`);
  };
  const person = async (name: string) => {
    const row = await seller(name, [{ effectiveFrom: '2026-09-23', percent: 10 }], { salaryType: 'monthly_fixed', monthlySalary: '50000000', isInsuranceCovered: 1, isTaxCovered: 1 });
    await money(100 * M, '2026-09-26', { documentId: await sale(row.id, '2026-09-25', 100 * M) });
    return row;
  };
  const legal = async (id: number) => {
    const [row] = await h.q('SELECT employee_insurance::float8 AS worker, employer_insurance::float8 AS employer, income_tax::float8 AS tax, net_payable::float8 AS net FROM piecework_payrolls WHERE id = $1', [id]);
    return [row.worker, row.employer, row.tax, row.net].map(v => Number(v) / 1000).join(' ');
  };
  // salary 50, commission 10 (million): in both bases, in the tax alone, in neither
  for (const [what, extra, expected] of [
    ['the default', {}, '4200 13800 6000 49800'], ['not insured', { commissionInsured: false }, '3500 11500 6000 50500'],
    ['neither', { commissionInsured: false, commissionTaxed: false }, '3500 11500 5000 51500'],
  ] as const) {
    await put(extra);
    expectEqual(wrong, what, await legal(await issued(h, (await person(what)).id, MEHR)), expected);
  }

  const [alone, inMonth] = [await person('alone'), await person('in month')];
  const idle = await seller('commission only', [{ effectiveFrom: '2026-09-23', percent: 10 }]);
  await money(50 * M, '2026-09-26', { documentId: await sale(idle.id, '2026-09-25', 50 * M) });
  const unpaid = await seller('nothing earned', [{ effectiveFrom: '2026-09-23', percent: 10 }]);
  await sale(unpaid.id, '2026-09-25', 50 * M);
  const list = (await h.post('/api/piecework/payrolls/month/preview', { year: 1405, month: 7, entries: [] })).body as PayrollMonthPreview;
  const row = (id: number) => list.rows.find(r => r.personnelId === id);
  expectEqual(wrong, 'the month\'s list', [inMonth.id, idle.id, unpaid.id].map(id => `${row(id)?.figures?.commission}/${row(id)?.figures?.net}`).join(' | '), `${10 * M}/51500000 | ${5 * M}/${5 * M} | undefined/undefined`);
  const both = await h.post('/api/piecework/payrolls/month', { year: 1405, month: 7, rows: [inMonth.id, idle.id].map(id => ({ personnelId: id, advanceDeduction: 0, expectedNetPayable: row(id)?.figures?.net })) });
  if (both.status !== 201) wrong.push(`the month's issue answered ${brief(both)}`);
  const single = await issued(h, alone.id, MEHR);
  const ofMonth = async (id: number) => Number((await h.q('SELECT id FROM piecework_payrolls WHERE personnel_id = $1 AND is_deleted = 0', [id]))[0]?.id);
  expectEqual(wrong, 'the month\'s payslip and the single one', `${await slip(h, await ofMonth(inMonth.id))} ${await legal(await ofMonth(inMonth.id))}`, `${await slip(h, single)} ${await legal(single)}`);
  return 'the setting of the year moves the commission in and out of each base';
}

async function accessCase(h: Harness, wrong: string[]): Promise<string> {
  const { seller, sale, money } = await commissionWorld(h);
  const account = await h.sessionWith(['products.view']);
  const one = await seller('own', [], { userId: account.userId });
  const two = await seller('other', [{ effectiveFrom: '2026-09-23', percent: 2 }]);
  const view = async () => (await h.get(termsUrl(one.id))).body as CommissionTermsView;
  const empty = await view();
  const good = { effectiveFrom: '1405/07/01', percent: 2.5, monthlyTarget: 100 * M, targetBonus: M };
  const saved = await h.put(termsUrl(one.id), { version: empty.version, terms: [good] });
  expectEqual(wrong, 'the saved numbers', `${saved.status} ${JSON.stringify((saved.body as CommissionTermsView).terms)}`, `200 ${JSON.stringify([{ effectiveFrom: '2026-09-23', percent: '2.5', monthlyTarget: String(100 * M), targetBonus: String(M) }])}`);
  const stale = await h.put(termsUrl(one.id), { version: empty.version, terms: [] });
  if (stale.status !== 409 || codeOf(stale) !== 'OCC_CONFLICT') wrong.push(`an old version answered ${brief(stale)}, expected 409 OCC_CONFLICT`);
  const logs = async () => (await h.q(`SELECT details::text AS d FROM activity_logs WHERE entity = 'هدف و پورسانت فروش' AND entity_id = $1`, [String(one.id)])).length;
  const { version } = await view();
  const same = await h.put(termsUrl(one.id), { version, terms: [good] });
  expectEqual(wrong, 'the same numbers again', `${same.status} ${(same.body as CommissionTermsView).version === version} ${await logs()}`, '200 true 1');
  for (const [what, terms, code] of [
    ['a percent above 100', [{ ...good, percent: 101 }], 'COMMISSION_PERCENT_INVALID'], ['a minus', [{ ...good, monthlyTarget: -1 }], ''],
    ['a day twice', [good, { ...good, percent: 1 }], 'COMMISSION_TERM_DAY_REPEATED'], ['a bonus without a target', [{ ...good, monthlyTarget: 0 }], 'COMMISSION_TARGET_MISSING'],
    ['no day', [{ ...good, effectiveFrom: 'someday' }], ''], ['a word for a percent', [{ ...good, percent: 'ten' }], ''],
  ] as const) {
    const res = await h.put(termsUrl(one.id), { version, terms });
    if (![400, 422].includes(res.status) || (code && codeOf(res) !== code)) wrong.push(`${what} answered ${brief(res)}, expected a refusal ${code}`);
  }
  expectEqual(wrong, 'the numbers after the refusals', (await view()).version, version);
  for (const columns of ['percent = 101', 'percent = -1', 'target_bonus = 5, monthly_target = 0', "effective_from = '1405/07/01'"]) {
    if (await h.q(`UPDATE sales_commission_terms SET ${columns} WHERE personnel_id = $1 RETURNING id`, [one.id]).then(() => true, () => false)) wrong.push(`the database took ${columns}`);
  }
  await money(40 * M, '2026-09-26', { documentId: await sale(one.id, '2026-09-25', 40 * M) });

  const month = '?year=1405&month=7';
  const viewer = await h.sessionWith(['sales_commission.view']);
  const manager = await h.sessionWith(['sales_commission.manage']);
  const wages = await h.sessionWith(['piecework.payroll']);
  const previewUrl = `/api/piecework/commission-preview?personnelId=${one.id}&startDate=${MEHR.startDate}&endDate=${MEHR.endDate}`;
  for (const [what, session, url, expected] of [
    ['a viewer', viewer, `/api/sales-commission${month}`, 200], ['a viewer', viewer, `/api/sales-commission/sellers/${two.id}${month}`, 200], ['a viewer', viewer, termsUrl(one.id), 403],
    ['a manager', manager, termsUrl(one.id), 200], ['a manager', manager, `/api/sales-commission${month}`, 403],
    ['the seller', account, `/api/sales-commission${month}`, 403], ['the seller', account, `/api/sales-commission/sellers/${one.id}${month}`, 403], ['the seller', account, previewUrl, 403],
    ['the wages role', wages, previewUrl, 200], ['the wages role', wages, `/api/sales-commission${month}`, 403],
  ] as const) {
    const res = await h.get(url, session);
    if (res.status !== expected) wrong.push(`${what} on ${url} answered ${res.status}, expected ${expected}`);
  }
  const write = await h.put(termsUrl(one.id), { version, terms: [] }, viewer);
  if (write.status !== 403) wrong.push(`a viewer changed the numbers: ${brief(write)}`);
  const own = await h.get(`/api/sales-commission/mine${month}`, account);
  const ownMonth = own.body as SellerMonthDetail;
  expectEqual(wrong, 'the seller\'s own month', `${own.status} ${ownMonth.seller?.personnelId} ${figures(ownMonth)}`, `200 ${one.id} 40 40 1 0 1 1`);
  const stranger = (await h.get(`/api/sales-commission/mine${month}`, viewer)).body as SellerMonthDetail;
  expectEqual(wrong, 'an account without a seller', stranger.seller, null);

  // someone who left keeps the months before
  await orm.update(personnel).set({ isDeleted: 1 }).where(eq(personnel.id, one.id));
  expectEqual(wrong, 'the month of someone who left', figures(await detail(h, one.id, 7)), '40 40 1 0 1 1');
  const gone = await h.put(termsUrl(one.id), { version, terms: [] });
  if (gone.status !== 404) wrong.push(`the numbers of someone who left answered ${brief(gone)}, expected 404`);
  return 'the numbers are written over their version by their permission, and each seller reads their own';
}
