import { and, eq, isNull, sql } from 'drizzle-orm';
import type { DbExecutor } from '../../db/drizzle.js';
import { documents, items, journalVouchers, transactions } from '../../db/schema.js';
import { ValidationError } from '../../errors/customErrors.js';
import { CONVERSION_TYPE } from '../../lib/documents/documentDirection.js';
import type { ConversionSide } from '../../lib/documents/itemConversion.js';
import { fin, type FinancialDecimal } from '../../lib/financialDecimal.js';
import type { Account, JournalVoucher } from '../../types.js';
import { AccountMappingService } from './accountMapping.service.js';
import { VoucherService } from './voucher.service.js';

/**
 * v12: the draft voucher of a conversion of goods (`conversion`), from its own Kardex rows:
 *
 *   debit   the inventory accounts, what the made goods are worth
 *   credit  the inventory accounts, what the consumed goods left the stock at
 *   credit  the extra cost, on the account a production without a project takes its cost from («مصرف مواد بی پروژه»)
 *
 * The goods go from stock to stock, so nothing of them touches a cost or an income. What the four decimals of a unit cost leave
 * stands in the row of the made goods, never on an account of its own.
 */
type VoucherLine = Parameters<typeof VoucherService.createJournalVoucher>[0]['items'][number];
type GoodsKind = 'raw' | 'finished';

const GOODS: Record<GoodsKind, { title: string; account: (tx: DbExecutor) => Promise<Account | null> }> = {
  raw: { title: 'موجودی مواد اولیه و ملزومات', account: tx => AccountMappingService.getInventoryRawMaterialsAccount(tx) },
  finished: { title: 'موجودی محصولات نهایی و کالای ساخته‌شده', account: tx => AccountMappingService.getInventoryFinishedGoodsAccount(tx) },
};
const KINDS: readonly GoodsKind[] = ['raw', 'finished'];
const EXTRA_COST = 'مصرف مواد بی پروژه';

async function accountId(found: Promise<Account | null>, title: string): Promise<number> {
  const row = await found;
  if (!row) throw new ValidationError(`سرفصل «${title}» برای سند تبدیل کالا یافت نشد؛ آن را در نگاشت حساب‌ها تعیین کنید.`, undefined, 'CONVERSION_ACCOUNT_MISSING');
  return row.id;
}

/** What the Kardex rows of one part of the document are worth, by the kind of the goods */
async function kardexValue(tx: DbExecutor, documentId: number, side: ConversionSide): Promise<Record<GoodsKind, FinancialDecimal>> {
  const rows = await tx.select({ finished: sql<boolean>`${items.type} = 'product'`, total: sql<string>`COALESCE(SUM(${transactions.totalPrice}), 0)::text` })
    .from(transactions).innerJoin(items, eq(items.id, transactions.itemId))
    .where(and(eq(transactions.documentId, documentId), eq(transactions.type, side), eq(transactions.isDeleted, 0), isNull(transactions.reversalOfId)))
    .groupBy(sql`1`);
  const of = (finished: boolean) => rows.filter(row => row.finished === finished).reduce((sum, row) => sum.add(row.total), fin(0));
  return { raw: of(false), finished: of(true) };
}

async function rowsOf(tx: DbExecutor, doc: typeof documents.$inferSelect): Promise<VoucherLine[]> {
  const [consumed, made] = [await kardexValue(tx, doc.id, 'out'), await kardexValue(tx, doc.id, 'in')];
  const extra = fin(doc.conversionExtraCost);
  const rounding = consumed.raw.add(consumed.finished).add(extra).subtract(made.raw).subtract(made.finished);
  const larger: GoodsKind = made.raw.greaterThan(made.finished) ? 'raw' : 'finished';
  made[larger] = made[larger].add(rounding);

  const what = `تبدیل کالا شماره ${doc.refNumber}`;
  const row = (id: number, side: 'debit' | 'credit', amount: FinancialDecimal, name: string, description: string): VoucherLine => ({
    accountId: id, detailedType: 'other', detailedName: name, currency: 'IRR', exchangeRate: 1, description, debit: side === 'debit' ? amount : 0, credit: side === 'credit' ? amount : 0,
  });
  const rows: VoucherLine[] = [];
  for (const kind of KINDS) {
    const { title, account } = GOODS[kind];
    if (made[kind].isPositive()) rows.push(row(await accountId(account(tx), title), 'debit', made[kind], title, `ورود کالاهای ساخته‌شده بابت ${what}`));
  }
  for (const kind of KINDS) {
    const { title, account } = GOODS[kind];
    if (consumed[kind].isPositive()) rows.push(row(await accountId(account(tx), title), 'credit', consumed[kind], title, `خروج کالاهای مصرف‌شده بابت ${what}`));
  }
  if (extra.isPositive()) rows.push(row(await accountId(AccountMappingService.getUnassignedConsumptionAccount(tx), EXTRA_COST), 'credit', extra, EXTRA_COST, `انتقال هزینهٔ جانبی به بهای کالای ساخته‌شده بابت ${what}`));
  return rows;
}

/** Writes the draft voucher of a conversion, or writes it again while it is a draft */
export async function syncConversionVoucher(documentId: number, actor: { userId?: number; username?: string }, tx: DbExecutor): Promise<JournalVoucher | null> {
  const [doc] = await tx.select().from(documents).where(and(eq(documents.id, documentId), eq(documents.isDeleted, 0)));
  if (!doc || doc.type !== CONVERSION_TYPE || doc.status !== 'final') {
    throw new ValidationError(`سند با شناسه ${documentId} تبدیل کالای قطعی نیست یا ابطال شده است.`);
  }
  const [existing] = await tx.select({ id: journalVouchers.id, status: journalVouchers.status }).from(journalVouchers)
    .where(and(eq(journalVouchers.sourceDocumentId, documentId), eq(journalVouchers.isDeleted, 0)));
  if (existing && existing.status !== 'draft') return VoucherService.getJournalVoucherById(existing.id, tx);
  const voucher = {
    date: String(doc.date).slice(0, 10), voucherType: 'general' as const, description: `سند تبدیل کالا شماره ${doc.refNumber}`, items: await rowsOf(tx, doc),
  };
  if (existing) return VoucherService.updateJournalVoucher(existing.id, voucher, tx);
  return VoucherService.createJournalVoucher({
    ...voucher, status: 'draft', referenceModule: 'invoice', referenceId: documentId, referenceNumber: doc.refNumber, sourceDocumentId: documentId, currency: 'IRR',
    userId: actor.userId, username: actor.username,
  }, tx);
}
