import { and, eq } from 'drizzle-orm';
import type { DbExecutor } from '../../db/drizzle.js';
import { documentItems, documents, items, journalVouchers } from '../../db/schema.js';
import { ValidationError } from '../../errors/customErrors.js';
import { fin, type FinancialDecimal } from '../../lib/financialDecimal.js';
import type { Account, JournalVoucher } from '../../types.js';
import { AccountMappingService } from './accountMapping.service.js';
import { withExchangeDifference } from './documentExchangeDifference.js';
import { documentOutflowCost } from './outflowVoucherCost.js';
import { VoucherService } from './voucher.service.js';

/**
 * v12: the draft voucher of goods that went back to their supplier (`purchase_return`):
 *
 *   debit   the supplier, what the goods were bought for, in the currency and at the rate of the receipt
 *   credit  the inventory accounts, what the goods left the stock at (the Kardex rows of the document)
 *   either  the stock difference, what is between the two: a cost beside the price that the supplier does not give back
 *           (freight), or the average the goods left at where the stock was not worth what they had cost
 *
 * A return that closes the supplier's foreign balance leaves no rials behind (`withExchangeDifference`), as a sales return.
 */
type VoucherLine = Parameters<typeof VoucherService.createJournalVoucher>[0]['items'][number];

const FINISHED = 'موجودی محصولات نهایی و کالای ساخته‌شده';
const RAW = 'موجودی مواد اولیه و ملزومات';
const DIFFERENCE = 'کسری و اضافات انبار';

async function account(found: Promise<Account | null>, title: string): Promise<Account> {
  const row = await found;
  if (!row) throw new ValidationError(`سرفصل «${title}» برای سند برگشت از خرید یافت نشد؛ آن را در نگاشت حساب‌ها تعیین کنید.`, undefined, 'PURCHASE_RETURN_ACCOUNT_MISSING');
  return row;
}

const rialRow = (accountId: number, credit: FinancialDecimal, name: string, description: string): VoucherLine => ({
  accountId, detailedType: 'other', detailedName: name, currency: 'IRR', exchangeRate: 1, description,
  debit: credit.isNegative() ? credit.negate() : 0, credit: credit.isPositive() ? credit : 0,
});

const currencyOf = (doc: { currency: string | null }): string => String(doc.currency ?? '').trim().toUpperCase() || 'IRR';

async function rowsOf(tx: DbExecutor, doc: typeof documents.$inferSelect, supplierId: number | null): Promise<VoucherLine[]> {
  const lines = await tx.select({
    itemId: documentItems.itemId, quantity: documentItems.quantity, unitPrice: documentItems.unitPrice, discount: documentItems.discount,
    itemType: items.type, weightedAverageCost: items.weightedAverageCost,
  }).from(documentItems)
    .innerJoin(items, eq(items.id, documentItems.itemId))
    .where(and(eq(documentItems.documentId, doc.id), eq(documentItems.isDeleted, 0)));
  const currency = currencyOf(doc);
  const exchangeRate = currency === 'IRR' ? fin(1) : fin(doc.exchangeRate ?? 0);
  const amount = lines.reduce((sum, line) => sum.add(fin(line.quantity).multiply(line.unitPrice).subtract(line.discount ?? 0)), fin(0)).round(4);
  const supplierRial = currency === 'IRR' ? amount : amount.multiply(exchangeRate).round(0);
  const cost = await documentOutflowCost(tx, doc.id, lines);
  // beside a foreign row every rial row is whole, as the supplier's rials are, so the voucher balances to the rial
  const places = currency === 'IRR' ? 4 : 0;
  let [raw, finished] = [cost.raw.round(places), cost.finished.round(places)];
  let difference = supplierRial.subtract(raw).subtract(finished);
  // what the 4 decimals of a unit cost, or whole rials of two kinds of goods, leave is no difference of the stock
  const rounding = currency === 'IRR' ? difference.abs().lessThan(1) : difference.abs().lessThanOrEqual(1);
  if (rounding) {
    if (raw.greaterThan(finished)) raw = raw.add(difference);
    else finished = finished.add(difference);
    difference = fin(0);
  }

  const what = `برگشت کالا به تأمین‌کننده شماره ${doc.refNumber}`;
  const rows: VoucherLine[] = [];
  if (amount.isPositive()) {
    const payables = await account(AccountMappingService.getTradePayablesAccount(tx), 'حساب‌های پرداختنی تجاری');
    const supplier: VoucherLine = {
      accountId: payables.id, detailedType: 'supplier', detailedId: supplierId ?? undefined, detailedName: doc.buyerName || 'تأمین‌کننده',
      debit: amount, credit: 0, currency, exchangeRate, description: `کاهش بدهی به تأمین‌کننده بابت ${what}`,
    };
    rows.push(supplier);
  }
  if (!raw.isZero()) rows.push(rialRow((await account(AccountMappingService.getInventoryRawMaterialsAccount(tx), RAW)).id, raw, RAW, `کاهش موجودی بابت ${what}`));
  if (!finished.isZero()) rows.push(rialRow((await account(AccountMappingService.getInventoryFinishedGoodsAccount(tx), FINISHED)).id, finished, FINISHED, `کاهش موجودی بابت ${what}`));
  if (!difference.isZero()) {
    rows.push(rialRow((await account(AccountMappingService.getInventoryCountDifferenceAccount(tx), DIFFERENCE)).id, difference, DIFFERENCE, `تفاوت بهای خرید و بهای انبار در ${what}`));
  }
  return rows;
}

/** Writes the draft voucher of a final return, or writes it again while it is a draft; `supplierId` is the document's party */
export async function syncPurchaseReturnVoucher(
  documentId: number, supplierId: number | null, actor: { userId?: number; username?: string }, tx: DbExecutor,
): Promise<JournalVoucher | null> {
  const [doc] = await tx.select().from(documents).where(and(eq(documents.id, documentId), eq(documents.isDeleted, 0)));
  if (!doc || doc.type !== 'purchase_return' || doc.status !== 'final') {
    throw new ValidationError(`سند با شناسه ${documentId} برگشت از خرید قطعی نیست یا ابطال شده است.`);
  }
  const [existing] = await tx.select({ id: journalVouchers.id, status: journalVouchers.status }).from(journalVouchers)
    .where(and(eq(journalVouchers.sourceDocumentId, documentId), eq(journalVouchers.isDeleted, 0)));
  if (existing && existing.status !== 'draft') return VoucherService.getJournalVoucherById(existing.id, tx);

  const rows = await rowsOf(tx, doc, supplierId);
  if (rows.length === 0) return null;
  const [supplier] = rows;
  const voucherItems = supplier.detailedType !== 'supplier' ? rows : await withExchangeDifference(tx, rows, {
    accountId: supplier.accountId, detailedType: 'supplier', partyId: supplier.detailedId ?? null, voucherId: existing?.id, keepsRate: true,
    of: `برگشت از خرید شماره ${doc.refNumber}`,
  });
  const voucher = {
    date: String(doc.date).slice(0, 10), voucherType: 'purchase' as const,
    description: `سند برگشت از خرید شماره ${doc.refNumber} - تأمین‌کننده: ${doc.buyerName || 'تأمین‌کننده'}`, items: voucherItems,
  };
  if (existing) return VoucherService.updateJournalVoucher(existing.id, voucher, tx);
  return VoucherService.createJournalVoucher({
    ...voucher, status: 'draft', referenceModule: 'invoice', referenceId: documentId, referenceNumber: doc.refNumber, sourceDocumentId: documentId,
    currency: currencyOf(doc), userId: actor.userId, username: actor.username,
  }, tx);
}
