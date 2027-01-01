import { sql } from 'drizzle-orm';
import { orm } from '../../db/drizzle.js';
import type { SalesCorrectionPreview, SalesCorrectionSheet } from '../../lib/documents/salesCorrection.js';
import { fin } from '../../lib/financialDecimal.js';
import type { SalesReport } from '../../lib/reports/salesReport.js';
import type { VatReport } from '../../lib/reports/vatReport.js';
import { checkVatPayable } from '../invariants/ledgerIntegrityInvariants.js';
import { checkPartyBalances } from '../invariants/partyBalanceInvariant.js';
import type { sandboxAdminClient } from './fiscalClosingTests.js';
import { brief, type world } from './receiptsOnInvoicesV11Tests.js';

/** v12 request 9: what the scenarios of `salesCorrectionV12Tests.ts` read and send, through the real routes */
export type Admin = Awaited<ReturnType<typeof sandboxAdminClient>>;
export type World = Awaited<ReturnType<typeof world>>;
export interface Price { unitPrice: number | string; discount?: number | string }

export const rows = async (query: ReturnType<typeof sql>) => (await orm.execute(query)).rows as Array<Record<string, unknown>>;
export const one = async (query: ReturnType<typeof sql>) => (await rows(query))[0] ?? {};
export const num = (value: unknown) => fin(String(value ?? 0)).toNumber();

export async function sheetOf(admin: Admin, id: number): Promise<SalesCorrectionSheet> {
  const res = await admin.get(`/api/documents/${id}/sales-corrections`);
  if (res.status !== 200) throw new Error(`the sheet of ${id} answered ${brief(res)}`);
  return res.body as SalesCorrectionSheet;
}

/** the body that gives every line of the invoice (or the first ones) these prices */
export async function bodyOf(admin: Admin, w: World, id: number, prices: Price[], extra: Record<string, unknown> = {}) {
  const sheet = await sheetOf(admin, id);
  return {
    version: sheet.version, date: w.today, reason: 'توافق تازه با مشتری',
    lines: prices.map((p, i) => ({ documentItemId: sheet.lines[i].documentItemId, unitPrice: p.unitPrice, discount: p.discount ?? 0, ...(sheet.lines[i].enteredUnit ? { enteredUnit: sheet.lines[i].enteredUnit } : {}) })), ...extra,
  };
}

export const preview = async (admin: Admin, w: World, id: number, prices: Price[]) => {
  const res = await admin.post(`/api/documents/${id}/sales-corrections/preview`, await bodyOf(admin, w, id, prices));
  if (res.status !== 200) throw new Error(`the preview answered ${brief(res)}`);
  return res.body as SalesCorrectionPreview;
};
export const send = async (admin: Admin, w: World, id: number, prices: Price[], extra: Record<string, unknown> = {}) =>
  admin.post(`/api/documents/${id}/sales-corrections`, await bodyOf(admin, w, id, prices, extra));
export async function correct(admin: Admin, w: World, id: number, prices: Price[], extra: Record<string, unknown> = {}) {
  const res = await send(admin, w, id, prices, extra);
  if (res.status !== 201) throw new Error(`the correction answered ${brief(res)}`);
  return res.body as { correctionId: number; voucherId: number; amount: number; onAccount: number };
}

/** the customer's debt with the drafts, as their account card shows it */
export async function debtOf(admin: Admin, partyId: number, currency = 'IRR'): Promise<number> {
  const card = await admin.get(`/api/customers/${partyId}/account-card?currency=${currency}`);
  const debt = (card.body as { draftRows?: { balanceWithDrafts?: number } }).draftRows?.balanceWithDrafts;
  if (card.status !== 200 || debt === undefined) throw new Error(`the customer card answered ${brief(card)}`);
  return debt;
}

/** every Kardex row, stock and average cost: what a correction never moves */
export const stockPrint = async () => JSON.stringify([
  await rows(sql`SELECT id, item_id, type, quantity::text, unit_price::text, total_price::text, is_deleted FROM transactions ORDER BY id`),
  await rows(sql`SELECT id, current_stock::text, weighted_average_cost::text FROM items ORDER BY id`),
]);

export async function salesReport(admin: Admin, w: World, day = w.today): Promise<SalesReport> {
  const res = await admin.get(`/api/reports/sales?from=${day}&to=${day}`);
  if (res.status !== 200) throw new Error(`the sales report answered ${brief(res)}`);
  return res.body as SalesReport;
}
export async function vatReport(admin: Admin, w: World): Promise<VatReport> {
  const res = await admin.get(`/api/reports/vat?from=${w.today}&to=${w.today}`);
  if (res.status !== 200) throw new Error(`the VAT report answered ${brief(res)}`);
  return res.body as VatReport;
}

/** the rows of a voucher by account code, debit plus and credit minus */
export async function voucherOf(id: number) {
  const items = await rows(sql`SELECT a.code, SUM(i.debit - i.credit)::text AS net FROM journal_voucher_items i JOIN accounts a ON a.id = i.account_id
    WHERE i.voucher_id = ${id} AND i.is_deleted = 0 GROUP BY a.code ORDER BY a.code`);
  return Object.fromEntries(items.map(r => [String(r.code), num(r.net)]));
}

export const expectIs = (problems: string[], label: string, got: unknown, expected: unknown) => {
  if (JSON.stringify(got) !== JSON.stringify(expected)) problems.push(`${label}: got ${JSON.stringify(got)}, expected ${JSON.stringify(expected)}`);
};

export async function reportsAgree(problems: string[], admin: Admin, w: World, label: string): Promise<SalesReport> {
  const report = await salesReport(admin, w);
  expectIs(problems, `${label}, sales report against the ledger`, num(report.ledger?.difference), 0);
  const vat = await vatReport(admin, w);
  expectIs(problems, `${label}, VAT report against the ledger`, [num(vat.comparison?.difference), vat.comparison?.rowCount], [0, 0]);
  return report;
}

export const balanced = async (problems: string[], w: World, label: string) => {
  const everything = { documentIdAfter: 0, voucherIdAfter: 0 } as Parameters<typeof checkVatPayable>[0];
  const broken = [...await checkPartyBalances([w.customer.id]), ...await checkVatPayable(everything)];
  if (broken.length > 0) problems.push(`${label}: the balances broke: ${JSON.stringify(broken).slice(0, 300)}`);
};

export async function returnOf(admin: Admin, w: World, invoice: number, quantity: number, price?: number) {
  return admin.post('/api/documents', {
    docType: 'return', status: 'final', refNumber: 'auto', date: w.today, location: w.main, buyer_name: w.customer.name, partyId: w.customer.id,
    inOut: 'in', returnOfDocumentId: invoice, items: [{ itemId: w.item.id, quantity, ...(price === undefined ? {} : { unit_price: price }) }],
  });
}
