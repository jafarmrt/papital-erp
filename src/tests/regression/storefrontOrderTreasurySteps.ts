import type request from 'supertest';
import { and, eq } from 'drizzle-orm';
import { orm } from '../../db/drizzle.js';
import { money } from '../../lib/money.js';
import { isoToJalaliDate } from '../../utils/calendarDate.js';
import { customers, settlementAllocations, storefrontOrders, treasuryTransactions } from '../../db/schema.js';

type Body = Record<string, unknown>;
export interface OpenSiteOrderTreasuryContext {
  erp: { get: (url: string) => request.Test; put: (url: string, body: Body) => request.Test; post: (url: string, body?: Body) => request.Test };
  orderNumber: string;
  /** the open order's proforma */
  documentId: number;
  bankId: number;
  today: string;
  wrong: string[];
}

/**
 * v12 phase 10 (launch pack, TD-1393), a step of `reg_storefront_orders_v11_8_2a` while the order is still open: the
 * treasury puts no money on its proforma, by a receipt made on it, a free receipt's or a cheque's part on it, or a move
 * onto it (409 `SETTLEMENT_SITE_ORDER_OPEN` with the order's number), and the pickers do not offer it. A part put there
 * before the guard (written straight to the table here) may stay or shrink but not grow, and comes off. Before, money on
 * it left the proforma impossible to void at its expiry while the buyer could pay the whole sum again.
 */
export async function openSiteOrderTreasurySteps(ctx: OpenSiteOrderTreasuryContext): Promise<void> {
  const { erp, documentId, wrong } = ctx;
  const [buyer] = await orm.select({ id: customers.id, name: customers.name }).from(customers)
    .innerJoin(storefrontOrders, eq(storefrontOrders.customerId, customers.id)).where(eq(storefrontOrders.orderNumber, ctx.orderNumber));
  const party = { partyType: 'customer', partyId: buyer.id, partyName: buyer.name };
  const receipt = (extra: Body) => erp.post('/api/accounting/treasury', {
    type: 'receipt', method: 'bank_transfer', bankAccountId: ctx.bankId, amount: 1_000, date: ctx.today, ...party, ...extra,
  });
  const cheque = (extra: Body) => erp.post('/api/accounting/cheques', {
    type: 'received', chequeNumber: `SFL${ctx.orderNumber}${Date.now() % 100000}`, amount: 1_000, bankName: 'ملت', issueDate: ctx.today, dueDate: ctx.today, ...party, ...extra,
  });
  const lockedOut = (what: string, res: request.Response) => {
    if (res.status !== 409 || res.body.code !== 'SETTLEMENT_SITE_ORDER_OPEN' || !String(res.body.error ?? res.body.message ?? '').includes(ctx.orderNumber)) {
      wrong.push(`${what}: ${res.status} ${String(res.body.code)}`);
    }
  };
  const parts = (amount: number) => ({ allocations: [{ documentId, amount }] });

  lockedOut('a receipt made on an open site order proforma', await receipt({ documentId }));
  lockedOut('a receipt made with a part on it', await receipt(parts(1_000)));
  lockedOut('a cheque made with a part on it', await cheque(parts(1_000)));

  const free = await receipt({});
  const freeId = Number(free.body?.id ?? free.body?.data?.id);
  if (free.status !== 201 && free.status !== 200) { wrong.push(`a free receipt for the buyer: ${free.status} ${JSON.stringify(free.body)}`); return; }
  lockedOut('a free receipt\'s part on it', await erp.put(`/api/accounting/treasury/${freeId}/allocations`, parts(1_000)));
  lockedOut('moving a free receipt onto it', await erp.put(`/api/accounting/treasury/${freeId}/document`, { documentId }));
  const offered = async (url: string) => {
    const res = await erp.get(url);
    const rows = (Array.isArray(res.body) ? res.body : res.body?.data) as Array<{ id: number; allocatedHere?: number }> | undefined;
    return { status: res.status, row: rows?.find(r => r.id === documentId) };
  };
  const options = await offered(`/api/documents/settlement-options?treasuryId=${freeId}`);
  const moves = await offered(`/api/accounting/treasury/${freeId}/document-options`);
  if (options.status !== 200 || options.row || moves.status !== 200 || moves.row) wrong.push(`the pickers offer the open order's proforma: ${options.status} ${!!options.row}, ${moves.status} ${!!moves.row}`);

  // a part from before the guard: it may stay or shrink, never grow, and comes off
  await orm.insert(settlementAllocations).values({ documentId, treasuryTransactionId: freeId, amount: money(600) });
  const kept = await offered(`/api/documents/settlement-options?treasuryId=${freeId}`);
  if (kept.row?.allocatedHere !== 600) wrong.push(`a kept part is not offered with its amount: ${JSON.stringify(kept.row)}`);
  const same = await erp.put(`/api/accounting/treasury/${freeId}/allocations`, parts(600));
  const less = await erp.put(`/api/accounting/treasury/${freeId}/allocations`, parts(400));
  if (same.status !== 200 || less.status !== 200) wrong.push(`a kept part kept or shrunk: ${same.status} ${String(same.body.code)}, ${less.status} ${String(less.body.code)}`);
  lockedOut('a kept part grown', await erp.put(`/api/accounting/treasury/${freeId}/allocations`, parts(500)));
  const off = await erp.put(`/api/accounting/treasury/${freeId}/allocations`, { allocations: [] });
  if (off.status !== 200) wrong.push(`a kept part taken off: ${off.status} ${String(off.body.code)}`);

  // a past receipt imported with «تسویه با قدیمی‌ترین» skips the open order's proforma (before: the whole row was refused)
  const imported = await erp.post('/api/accounting/treasury/history-import', { commit: false, rows: [{
    rowNo: 2, sheet: 'دریافت و پرداخت', date: isoToJalaliDate(ctx.today), kind: 'receipt', bankAccountId: ctx.bankId, amount: '1700',
    ...party, settleOldest: true, description: 'آزمون قفل پیش‌فاکتور سفارش باز سایت',
  }] });
  if (imported.status !== 200 || imported.body?.okCount !== 1 || imported.body?.errorCount !== 0) wrong.push(`a settle-oldest import for the buyer: ${imported.status} ${JSON.stringify(imported.body).slice(0, 400)}`);

  const voided = await erp.post(`/api/accounting/treasury/${freeId}/void`, { reason: 'آزمون قفل پیش‌فاکتور سفارش باز سایت' });
  if (voided.status !== 200) wrong.push(`voiding the free receipt: ${voided.status} ${JSON.stringify(voided.body)}`);
  const direct = await orm.select({ id: treasuryTransactions.id }).from(treasuryTransactions).where(eq(treasuryTransactions.documentId, documentId));
  const live = await orm.select({ id: settlementAllocations.id }).from(settlementAllocations)
    .where(and(eq(settlementAllocations.documentId, documentId), eq(settlementAllocations.isDeleted, 0)));
  if (direct.length !== 0 || live.length !== 0) wrong.push(`money on the open order's proforma: ${direct.length} rows, ${live.length} parts`);
}
