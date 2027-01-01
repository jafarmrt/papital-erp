import { and, asc, eq, inArray, isNull, or, sql, type SQL } from 'drizzle-orm';
import type { DbExecutor } from '../../db/drizzle.js';
import { cheques, documentItems, documents, salesCorrections, settlementAllocations, treasuryTransactions } from '../../db/schema.js';
import { fin } from '../../lib/financialDecimal.js';
import { groupRowsBy } from '../../lib/groupRows.js';
import type { PeriodBucket } from '../../lib/reports/reportPeriods.js';
import type { CommissionInvoice } from '../../lib/salesCommission/commissionLedger.js';
import { clearingDate } from '../accounting/treasury/bankReconciliation.js';
import { liveAllocationCondition } from '../accounting/treasury/liveAllocations.js';
import { salesFactsCte } from '../reports/salesReportQuery.js';

/**
 * v12 evaluation: what the commission of the sellers is worked out from (`src/lib/salesCommission/commissionLedger.ts`): their
 * final sales invoices with the returns, price corrections and money received on each, and their sales of each month as the
 * sales report counts them. An invoice whose buyer is a colleague or a partner (`running_account_personnel_id`) has none.
 */
export interface SellerInvoice extends CommissionInvoice {
  sellerId: number;
  refNumber: string;
  customer: string;
}

/** the net of the live lines of a document, in its currency */
const netOfDocuments = async (db: DbExecutor, ids: number[]): Promise<Map<number, string>> => {
  if (ids.length === 0) return new Map();
  const rows = await db.select({
    documentId: documentItems.documentId,
    net: sql<string>`ROUND(COALESCE(SUM(${documentItems.quantity} * COALESCE(${documentItems.unitPrice}, 0) - COALESCE(${documentItems.discount}, 0)), 0), 4)::text`,
  }).from(documentItems)
    .where(and(inArray(documentItems.documentId, ids), eq(documentItems.isDeleted, 0)))
    .groupBy(documentItems.documentId);
  return new Map(rows.map(row => [row.documentId, row.net]));
};

const dayOf = (value: unknown): string => String(value ?? '').slice(0, 10);
const isForeign = (currency: string | null): boolean => !['', 'IRR'].includes((currency ?? '').trim().toUpperCase());

interface ReceiptRow { documentId: number; day: string; amount: string }

/**
 * The money received on the invoices, in the currency of each: treasury rows linked to one directly (a refund is negative) and
 * the live parts of receipts and cheques. A cheque is money on the day it clears, or is handed on to a supplier.
 */
async function receiptsOf(db: DbExecutor, ids: number[]): Promise<ReceiptRow[]> {
  const direct = await db.select({
    documentId: treasuryTransactions.documentId, day: treasuryTransactions.date, type: treasuryTransactions.type, amount: treasuryTransactions.amount,
  }).from(treasuryTransactions)
    .where(and(
      inArray(treasuryTransactions.documentId, ids), eq(treasuryTransactions.isDeleted, 0),
      eq(treasuryTransactions.status, 'completed'), isNull(treasuryTransactions.reversalOfId),
    ));
  const parts = await db.select({
    documentId: settlementAllocations.documentId, amount: settlementAllocations.amount, treasuryDay: treasuryTransactions.date,
    chequeStatus: cheques.status, chequeHistory: cheques.statusHistory, chequeDueDate: cheques.dueDate,
  }).from(settlementAllocations)
    .leftJoin(treasuryTransactions, eq(treasuryTransactions.id, settlementAllocations.treasuryTransactionId))
    .leftJoin(cheques, eq(cheques.id, settlementAllocations.chequeId))
    .where(and(
      inArray(settlementAllocations.documentId, ids), liveAllocationCondition,
      or(sql`${treasuryTransactions.id} IS NOT NULL`, inArray(cheques.status, ['passed', 'spent'])),
    ));
  return [
    ...direct.map(row => ({ documentId: Number(row.documentId), day: dayOf(row.day), amount: (row.type === 'receipt' ? fin(row.amount) : fin(row.amount).negate()).toString() })),
    ...parts.map(row => ({
      documentId: Number(row.documentId),
      day: dayOf(row.treasuryDay ?? clearingDate(row.chequeHistory, row.chequeDueDate, row.chequeStatus === 'spent' ? 'spent' : 'passed')),
      amount: fin(row.amount).toString(),
    })),
  ];
}

export async function sellerInvoices(db: DbExecutor, sellerIds: number[]): Promise<SellerInvoice[]> {
  if (sellerIds.length === 0) return [];
  const rows = await db.select({
    id: documents.id, sellerId: documents.sellerPersonnelId, refNumber: documents.refNumber, date: documents.date, customer: documents.buyerName,
    currency: documents.currency, exchangeRate: documents.exchangeRate, vat: documents.vatAmount, service: documents.serviceChargeAmount,
  }).from(documents)
    .where(and(
      inArray(documents.sellerPersonnelId, sellerIds), inArray(documents.type, ['invoice', 'proforma']),
      eq(documents.status, 'final'), eq(documents.isDeleted, 0), isNull(documents.runningAccountPersonnelId),
    ))
    .orderBy(asc(documents.date), asc(documents.id));
  const ids = rows.map(row => row.id);
  if (ids.length === 0) return [];
  const returns = await db.select({
    id: documents.id, invoiceId: documents.returnOfDocumentId, date: documents.date, vat: documents.vatAmount, service: documents.serviceChargeAmount,
  }).from(documents)
    .where(and(inArray(documents.returnOfDocumentId, ids), eq(documents.type, 'return'), eq(documents.status, 'final'), eq(documents.isDeleted, 0)));
  const nets = await netOfDocuments(db, [...ids, ...returns.map(row => row.id)]);
  const corrections = await db.select({
    documentId: salesCorrections.documentId, day: salesCorrections.date, gross: salesCorrections.grossAmount, discount: salesCorrections.discountAmount, vat: salesCorrections.vatAmount,
  }).from(salesCorrections).where(inArray(salesCorrections.documentId, ids));
  const returnsOf = groupRowsBy(returns, row => row.invoiceId);
  const correctionsOf = groupRowsBy(corrections, row => row.documentId);
  const receipts = groupRowsBy(await receiptsOf(db, ids), row => row.documentId);
  return rows.map(row => ({
    id: row.id,
    sellerId: Number(row.sellerId),
    refNumber: String(row.refNumber ?? ''),
    customer: row.customer ?? '',
    date: dayOf(row.date),
    rate: !isForeign(row.currency) ? 1 : fin(row.exchangeRate ?? 0).isPositive() ? fin(row.exchangeRate).toString() : null,
    net: nets.get(row.id) ?? '0',
    extra: fin(row.vat ?? 0).add(row.service ?? 0).toString(),
    changes: [
      ...(returnsOf.get(row.id) ?? []).map(back => ({
        day: dayOf(back.date), net: fin(nets.get(back.id) ?? 0).negate().toString(), extra: fin(back.vat ?? 0).add(back.service ?? 0).negate().toString(),
      })),
      ...(correctionsOf.get(row.id) ?? []).map(c => ({ day: dayOf(c.day), net: fin(c.gross).subtract(c.discount).toString(), extra: fin(c.vat).toString() })),
    ],
    receipts: (receipts.get(row.id) ?? []).map(({ day, amount }) => ({ day, amount })),
  }));
}

/** The sales facts of the sellers in these whole months, without what colleagues and partners bought */
function sellerSalesSql(sellerIds: number[] | null, months: readonly PeriodBucket[], select: SQL, rest: SQL): SQL {
  const range = { from: months[0].from, to: months[months.length - 1].to };
  const ofSellers = sellerIds === null ? sql`f.seller_id IS NOT NULL` : sql`f.seller_id IN (${sql.join(sellerIds.map(id => sql`${id}`), sql`, `)})`;
  return sql`${salesFactsCte({ range, currency: 'all', buckets: [...months] })}
    SELECT ${select}
      FROM sales_facts f
      JOIN documents d ON d.id = f.doc_id
      LEFT JOIN documents o ON o.id = d.return_of_document_id
     WHERE ${ofSellers} AND COALESCE(o.running_account_personnel_id, d.running_account_personnel_id) IS NULL
     ${rest}`;
}

/** The sales of each seller in each month (`YYYY/MM`), as the sales report counts them, in rials */
export async function salesOfMonths(db: DbExecutor, sellerIds: number[], months: readonly PeriodBucket[]): Promise<Map<number, Map<string, string>>> {
  const sales = new Map<number, Map<string, string>>();
  if (sellerIds.length === 0 || months.length === 0) return sales;
  const result = await db.execute(sellerSalesSql(sellerIds, months, sql`f.seller_id, f.period_key, ROUND(SUM(f.sign * f.net), 0)::text AS net`, sql`GROUP BY f.seller_id, f.period_key`));
  for (const row of result.rows as Array<{ seller_id: number; period_key: string; net: string }>) {
    const own = sales.get(Number(row.seller_id)) ?? new Map<string, string>();
    own.set(row.period_key, row.net);
    sales.set(Number(row.seller_id), own);
  }
  return sales;
}

/** What one document did to the sales of a seller in a month */
export interface SaleOfMonth { sellerId: number; documentId: number; invoiceId: number; kind: 'sale' | 'return' | 'correction'; voided: boolean; day: string; refNumber: string; customer: string; net: string }

export async function saleRowsOfMonth(db: DbExecutor, sellerIds: number[] | null, month: PeriodBucket): Promise<SaleOfMonth[]> {
  if (sellerIds !== null && sellerIds.length === 0) return [];
  const result = await db.execute(sellerSalesSql(sellerIds, [month],
    sql`f.seller_id, f.doc_id, COALESCE(d.return_of_document_id, d.id) AS invoice_id, f.kind, f.voided, f.day::text AS day, d.ref_number, COALESCE(d.buyer_name, '') AS customer, SUM(f.sign * f.net)::text AS net`,
    sql`GROUP BY f.seller_id, f.doc_id, d.return_of_document_id, d.id, f.kind, f.voided, f.day, d.ref_number, d.buyer_name ORDER BY f.day, f.doc_id`));
  return (result.rows as Array<Record<string, unknown>>).map(row => ({
    sellerId: Number(row.seller_id), documentId: Number(row.doc_id), invoiceId: Number(row.invoice_id), kind: row.kind as SaleOfMonth['kind'], voided: row.voided === true,
    day: dayOf(row.day), refNumber: String(row.ref_number ?? ''), customer: String(row.customer ?? ''), net: String(row.net ?? '0'),
  }));
}
