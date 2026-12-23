import type { Request } from 'express';
import { and, eq } from 'drizzle-orm';
import type { DbExecutor } from '../../db/drizzle.js';
import { customers, personnel, storefrontPaymentReceipts, treasuryTransactions } from '../../db/schema.js';
import { ValidationError } from '../../errors/customErrors.js';
import { systemNowUtcIso } from '../../lib/businessClock.js';
import { TreasuryTransactionService } from '../accounting/treasury/treasuryTransaction.service.js';
import type { StorefrontSettingValues } from '../../lib/storefront/storefrontContracts.js';
import { rialText } from './storefrontShipping.service.js';
import type { OrderActor } from './storefrontOrderLock.js';
import type { OrderRecord } from './storefrontOrderView.js';

/** The money side of a site order, always through the treasury's one path (docs/rules/treasury.md) */
export type ReceiptRow = typeof storefrontPaymentReceipts.$inferSelect;

export function siteTreasuryAccount(settings: StorefrontSettingValues): number {
  if (settings.treasuryAccountId) return settings.treasuryAccountId;
  throw new ValidationError('حساب دریافت کارت‌به‌کارت در تنظیمات «فروشگاه سایت» انتخاب نشده است.', undefined, 'STOREFRONT_TREASURY_ACCOUNT_UNSET');
}

export interface OrderParty {
  /** the party the treasury books the order's money on */
  fields: { partyType: 'customer' | 'personnel'; partyId: number; partyName: string; purpose?: string };
  runningAccount: 'colleague' | 'partner' | null;
}

/**
 * Whom the order's money belongs to.
 * v12 phase 8c review: the receipt names the order's ERP customer as the ERP keeps it (an existing customer found by the
 * phone keeps its own name, whatever name the buyer typed), as the invoice's voucher row does.
 * The link is read under a share lock (delta review of #508): a party edit that drops or changes it waits for this
 * confirm, so the receipt's form and the invoice's stamp read the same link (items, then the customer, then the bank; the
 * party edit itself locks a newly linked personnel row and then writes the customer row, and confirm locks no personnel
 * row, so the two never wait on each other in a cycle).
 * v12 colleague sales: a buyer linked to a colleague has the invoice settled from their running account at its finalize, so
 * the money they paid goes to that same running account («حساب جاری همکار», 3208, on their detail), not on the invoice.
 */
export async function orderParty(tx: DbExecutor, order: OrderRecord): Promise<OrderParty> {
  const [party] = await tx.select({ name: customers.name, personnelId: customers.personnelId, runningAccount: customers.runningAccount })
    .from(customers).where(eq(customers.id, order.customerId)).for('share');
  const name = party?.name || order.buyerName || order.recipientName;
  if (party?.runningAccount === 'colleague' && party.personnelId) {
    const [colleague] = await tx.select({ fullName: personnel.fullName }).from(personnel).where(eq(personnel.id, party.personnelId));
    return {
      fields: { partyType: 'personnel', partyId: party.personnelId, purpose: 'colleague_account', partyName: colleague?.fullName || name },
      runningAccount: 'colleague',
    };
  }
  return { fields: { partyType: 'customer', partyId: order.customerId, partyName: name }, runningAccount: party?.runningAccount === 'partner' ? 'partner' : null };
}

export interface PostedReceipt { receiptId: number; treasuryTransactionId: number }

/**
 * Launch pack part 6: one treasury receipt per bank transfer, each with its own reference, so the bank statement reconciles
 * line by line. `documentId` is the proforma they settle together, or null: money of an order that sells nothing any more,
 * on the buyer's account until it goes back.
 */
export async function postReceipts(
  tx: DbExecutor, req: Request, actor: OrderActor, bankAccountId: number, order: OrderRecord, party: OrderParty, receipts: readonly ReceiptRow[], documentId: number | null,
): Promise<PostedReceipt[]> {
  const posted: PostedReceipt[] = [];
  for (const [index, receipt] of receipts.entries()) {
    const kind = receipt.transferKind === 'sheba' ? 'پایا/ساتنا (شبا)' : 'کارت‌به‌کارت';
    const part = receipts.length > 1 ? ` (${index + 1} از ${receipts.length})` : '';
    const row = await TreasuryTransactionService.createTreasuryTransaction({
      type: 'receipt', method: 'bank_transfer', amount: Number(rialText(receipt.amount)), currency: 'IRR', bankAccountId,
      ...party.fields, ...(documentId !== null && party.fields.partyType === 'customer' ? { documentId } : {}),
      trackingNumber: receipt.reference,
      description: `دریافت ${kind} سفارش سایت ${order.orderNumber}${part}${documentId === null ? '، سفارش لغو شده و پول باید برگردد' : ''}`,
      userId: actor.userId, username: actor.username, audit: { req, userFullName: actor.userFullName },
    }, tx);
    posted.push({ receiptId: receipt.id, treasuryTransactionId: row.id });
  }
  return posted;
}

export async function acceptReceipts(tx: DbExecutor, posted: readonly PostedReceipt[], by: string, reviewNote: string): Promise<void> {
  const now = systemNowUtcIso();
  for (const row of posted) {
    await tx.update(storefrontPaymentReceipts).set({
      status: 'accepted', reviewedBy: by, reviewedAt: now, treasuryTransactionId: row.treasuryTransactionId, reviewNote,
    }).where(eq(storefrontPaymentReceipts.id, row.receiptId));
  }
}

/** The treasury receipts of an order's accepted receipts, and whether one of them was voided since */
export async function acceptedMoney(tx: DbExecutor, orderId: number): Promise<{ party: OrderParty['fields'] | null; voided: boolean }> {
  const rows = await tx.select({
    partyType: treasuryTransactions.partyType, partyId: treasuryTransactions.partyId, partyName: treasuryTransactions.partyName, purpose: treasuryTransactions.purpose,
    status: treasuryTransactions.status, isDeleted: treasuryTransactions.isDeleted,
  }).from(storefrontPaymentReceipts)
    .innerJoin(treasuryTransactions, eq(treasuryTransactions.id, storefrontPaymentReceipts.treasuryTransactionId))
    .where(and(eq(storefrontPaymentReceipts.orderId, orderId), eq(storefrontPaymentReceipts.status, 'accepted')))
    .orderBy(treasuryTransactions.id);
  const [first] = rows;
  return {
    party: first?.partyId ? {
      partyType: first.partyType === 'personnel' ? 'personnel' : 'customer', partyId: first.partyId, partyName: first.partyName,
      ...(first.purpose ? { purpose: first.purpose } : {}),
    } : null,
    voided: rows.length === 0 || rows.some(r => r.status !== 'completed' || r.isDeleted === 1),
  };
}
