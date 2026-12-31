import { sql, eq, and, desc, inArray, gte, lte, isNull, type SQL } from 'drizzle-orm';
import { orm } from '../../db/drizzle.js';
import { documents, documentItems, items, productionProjects, transactions, treasuryTransactions, warehouses } from '../../db/schema.js';
import { isConsumedLine, type ConversionSide } from '../../lib/documents/itemConversion.js';
import { fin } from '../../lib/financialDecimal.js';
import type { Money } from '../../lib/money.js';
import type { DecimalValue, FinancialDecimal } from '../../lib/financialDecimal.js';
import { MAX_PAGE_LIMIT } from '../../lib/pagination.js';
import { groupRowsBy } from '../../lib/groupRows.js';
import { NotFoundError } from '../../errors/customErrors.js';
import { foldedContains } from '../../lib/search/searchSql.js';
import { transferLocationsByDocument } from '../inventory/transferDocumentLocations.js';
import { stockCountVariances } from '../inventory/stockCountSheet.js';
import { createLedgerLocationResolver } from '../inventory/warehouseResolver.js';
import { fetchSettlementRows, settledAmount } from './documentSettlement.js';
import type { SettlementRow } from './documentSettlement.js';
import { fetchReturnCredits } from './documentReturnCredit.js';
import { fetchPriceCorrections } from '../accounting/documentPriceCorrections.js';
import { allocatedAmounts, fetchLiveAllocations } from './documentAllocations.js';
import { documentPartyCondition } from './documentParty.js';
import { NO_PROJECT_FILTER } from '../../lib/transactions/documentProject.js';
import { businessTodayIsoDate } from '../../lib/businessClock.js';
import { overdueDocumentIds } from './documentDueDate.js';
import { awaitingApprovalCondition, fetchInvoiceApprovals } from './invoiceApproval.service.js';
import { rejectedWorkflowDocumentIds } from './rejectedDraftDocuments.js';
import type { 
  GetDocumentsFilter, 
  FormattedDocument, 
  FormattedDocumentItem, 
  PaginatedDocumentsResult 
} from './types.js';

export class DocumentQueryService {
  /**
   * Retrieves a list of documents, optionally filtered by type, status, date range, search query, and pagination.
   */
  static async getDocuments(
    typeOrFilter?: string | GetDocumentsFilter
  ): Promise<FormattedDocument[] | PaginatedDocumentsResult> {
    const filter: GetDocumentsFilter = typeof typeOrFilter === 'string'
      ? { type: typeOrFilter }
      : (typeOrFilter || {});

    const conditions = [eq(documents.isDeleted, 0)];

    if (filter.type && filter.type !== 'all') {
      conditions.push(eq(documents.type, filter.type));
    }
    if (filter.types && filter.types.length > 0) {
      conditions.push(inArray(documents.type, filter.types));
    }
    const orAlso = (condition: SQL) => (filter.alsoIds?.length ? sql`(${condition} OR ${inArray(documents.id, filter.alsoIds)})` : condition);
    if (filter.buyerName !== undefined) {
      conditions.push(orAlso(sql`btrim(${documents.buyerName}) = ${filter.buyerName.trim()}::text`));
    }
    if (filter.party) {
      conditions.push(orAlso(documentPartyCondition(filter.party)));
    }
    if (filter.status && filter.status !== 'all') {
      conditions.push(eq(documents.status, filter.status));
    }
    // v10.0.103 (TD-1197): چند وضعیت با هم (پیش‌فاکتورها و پیش‌نویس‌های فروش جعبه «پیش فاکتورهای باز»)
    if (filter.statuses && filter.statuses.length > 0) conditions.push(inArray(documents.status, filter.statuses));
    // V3.1.46 (TD-070): فیلتر پروژه‌محور اسناد
    if (filter.projectId !== undefined && filter.projectId !== null && String(filter.projectId).trim() !== '' && String(filter.projectId) !== 'all') {
      const projId = Number(filter.projectId);
      if (String(filter.projectId) === NO_PROJECT_FILTER) conditions.push(isNull(documents.projectId));
      else if (!isNaN(projId) && projId > 0) {
        conditions.push(eq(documents.projectId, projId));
      }
    }
    // one parameter for all of them: a list would be one for each, of which PostgreSQL takes 65,535
    if (filter.overdue) conditions.push(sql`${documents.id} = ANY(${`{${(await overdueDocumentIds(orm, await businessTodayIsoDate())).join(',')}}`}::int[])`);
    if (filter.awaitingApproval) conditions.push(awaitingApprovalCondition());
    if (filter.where) conditions.push(filter.where);
    if (filter.startDate) {
      conditions.push(gte(documents.date, filter.startDate));
    }
    if (filter.endDate) {
      const endCondition = filter.endDate.length <= 10 ? filter.endDate + 'T23:59:59.999Z' : filter.endDate;
      conditions.push(lte(documents.date, endCondition));
    }
    // v11 phase 6.3p (U8): one search rule (`foldedContains`), so a buyer's phone in Latin digits finds the invoice
    const searched = foldedContains([
      documents.refNumber, documents.buyerName, documents.notes, documents.user, documents.buyerPhone, documents.buyerCity,
    ], filter.search);
    if (searched) conditions.push(searched);

    const whereClause = and(...conditions);

    let query = orm.select().from(documents).where(whereClause).orderBy(desc(documents.id));

    // V9-1.3: گارد دفاعی — مقدار NaN/منفی در page/limit هرگز نباید LIMIT را حذف کند
    const safePage = Number.isFinite(filter.page) && (filter.page as number) > 0 ? (filter.page as number) : 1;
    const rawLimit = filter.limit;
    const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(rawLimit as number, 0), MAX_PAGE_LIMIT) : ((typeof typeOrFilter === 'object' && filter.page) ? 50 : 0);
    const page = safePage;
    const offset = filter.offset !== undefined && Number.isFinite(filter.offset) ? filter.offset : (page - 1) * limit;

    if (!filter.isExport && limit > 0) {
      query = query.limit(limit).offset(offset) as typeof query;
    }

    const docs = await query;

    // Fetch items ONLY for these retrieved docs to calculate totals efficiently
    const docIds = docs.map(d => d.id);
    let allItems: Array<{
      document_id: number;
      item_id: number;
      quantity: number;
      unit_price: Money | null;
      discount: Money | null;
      location: string | null;
      name: string | null;
      code: string | null;
      unit: string | null;
      category: string | null;
      conversionSide: ConversionSide | null;
      enteredQuantity: number | null;
      enteredUnit: string | null;
    }> = [];
    let treasurySettlements: SettlementRow[] = [];
    let returnCredits = new Map<number, FinancialDecimal>();
    let priceCorrections = new Map<number, FinancialDecimal>();
    let allocated = new Map<number, FinancialDecimal>();

    if (docIds.length > 0) {
      allItems = await orm.select({
        document_id: documentItems.documentId,
        item_id: documentItems.itemId,
        quantity: documentItems.quantity,
        unit_price: documentItems.unitPrice,
        discount: documentItems.discount,
        location: documentItems.location,
        name: items.name,
        code: items.code,
        unit: items.unit,
        category: items.category,
        conversionSide: documentItems.conversionSide,
        enteredQuantity: documentItems.enteredQuantity,
        enteredUnit: documentItems.enteredUnit,
      })
      .from(documentItems)
      .leftJoin(items, eq(documentItems.itemId, items.id))
      .where(and(inArray(documentItems.documentId, docIds), eq(documentItems.isDeleted, 0)));

      treasurySettlements = await fetchSettlementRows(docIds);
      returnCredits = await fetchReturnCredits(docIds, orm);
      priceCorrections = await fetchPriceCorrections(docIds, orm);
      // v11 phase 6.1t (M11): the live parts of receipts and cheques put on several documents
      allocated = allocatedAmounts(await fetchLiveAllocations(orm, docIds));
    }

    // v11 phase 6.1ch (C7): lines and settlements grouped once; a filter per document made an export quadratic
    const itemsByDocument = groupRowsBy(allItems, i => i.document_id);
    const settlementsByDocument = groupRowsBy(treasurySettlements, t => t.documentId);
    const formattedDocs: FormattedDocument[] = docs.map(d => {
      const dItems = itemsByDocument.get(d.id) ?? [];
      const itemsCount = dItems.length;
      // V3.0.0 Phase 1: وضعیت تسویه فاکتور و تجمیع تراکنش‌های خزانه
      const docSettlements = settlementsByDocument.get(d.id) ?? [];
      const isPurchase = ['receipt', 'production_receipt', 'purchase'].includes(d.type);
      // v7.0.32 (TD-197): مبلغ قابل وصول = جمع خالص اقلام + مالیات ساختاریافته (همان بدهکار مشتری در سند حسابداری)
      // v7.0.68 (P2-6): همه جمع‌ها با Decimal؛ خروجی عدد
      const amounts = documentAmounts(
        dItems.filter(i => !isConsumedLine(i)).map(i => ({ quantity: i.quantity, unitPrice: i.unit_price, discount: i.discount })),
        d.vatAmount,
        settledAmount(docSettlements, isPurchase).add(allocated.get(d.id) ?? 0),
        d.serviceChargeAmount,
        returnCredits.get(d.id),
        priceCorrections.get(d.id)
      );

      return {
        ...d,
        orderPriceApproval: undefined,
        buyer_name: d.buyerName,
        buyer_city: d.buyerCity,
        buyer_phone: d.buyerPhone,
        buyer_address: d.buyerAddress,
        ref_number: d.refNumber,
        projectId: d.projectId ?? null,
        project_id: d.projectId ?? null,
        itemsCount,
        totalQuantity: amounts.totalQuantity,
        totalAmount: amounts.totalAmount,
        totalDiscount: amounts.totalDiscount,
        grossAmount: amounts.grossAmount,
        vatPercent: Number(d.vatPercent) || 0,
        vatAmount: amounts.vatAmount,
        serviceChargeAmount: amounts.serviceChargeAmount,
        exchangeRate: d.exchangeRate?.toNumber() ?? null,
        conversionExtraCost: d.conversionExtraCost.toNumber(),
        payableAmount: amounts.payableAmount,
        paidAmount: amounts.paidAmount,
        returnedAmount: amounts.returnedAmount,
        correctedAmount: amounts.correctedAmount,
        remainingAmount: amounts.remainingAmount,
        settlementStatus: amounts.settlementStatus,
        items: dItems.map(i => ({
          ...i,
          unit_price: fin(i.unit_price).toNumber(),
          discount: fin(i.discount).toNumber(),
          location: i.location || ''
        }))
      };
    });

    // v9.0.80 (TD-489): انبار مبدأ و مقصد حواله‌های انتقال
    const transferLocations = await transferLocationsByDocument(docs.filter(d => d.type === 'transfer').map(d => d.id));
    for (const d of formattedDocs) {
      const loc = transferLocations.get(d.id);
      if (loc) Object.assign(d, loc);
    }
    const rejected = await rejectedWorkflowDocumentIds(docs.filter(d => d.status === 'draft').map(d => d.id));
    for (const d of formattedDocs) if (rejected.has(d.id)) d.workflowRejected = true;
    const approvals = await fetchInvoiceApprovals(orm, formattedDocs.filter(d => d.type === 'invoice').map(d => d.id));
    for (const d of formattedDocs) d.awaitingApproval = approvals.get(d.id)?.find(a => a.approvedAt === null) ?? null;

    if (filter.isExport || (filter.limit === undefined && filter.page === undefined && typeof typeOrFilter === 'string')) {
      return formattedDocs;
    }

    // Calculate total count using SQL COUNT
    const [countResult] = await orm.select({ count: sql`count(*)`.mapWith(Number) })
      .from(documents)
      .where(whereClause);
    
    const total = countResult?.count || 0;
    const totalPages = limit > 0 ? Math.ceil(total / limit) : 1;

    return {
      data: formattedDocs,
      total,
      page,
      limit: limit > 0 ? limit : total,
      totalPages: totalPages > 0 ? totalPages : 1
    };
  }

  /**
   * Retrieves a document by its ID, with its associated items.
   */
  static async getDocumentById(id: number): Promise<FormattedDocument | null> {
    const [doc] = await orm.select().from(documents).where(and(eq(documents.id, id), eq(documents.isDeleted, 0)));
    if (!doc) return null;

    const itemsResult = await orm.execute(sql`
      SELECT di.*, i.name, i.code, i.unit, i.category
      FROM ${documentItems} di
      LEFT JOIN ${items} i ON di.item_id = i.id
      WHERE di.document_id = ${doc.id} AND (di.is_deleted IS NULL OR di.is_deleted = 0)
    `);

    // v9.0.324 (TD-777): انحراف ردیف انبارگردانی با کلید (کالا، انبار) از ردیف‌های فعال و غیرمعکوس کاردکس همین سند
    let auditVarianceOf: (itemId: number, location: unknown) => number = () => 0;
    if (doc.type === 'audit') {
      const ledgerRows = await orm.select({ itemId: transactions.itemId, type: transactions.type, quantity: transactions.quantity, location: transactions.location })
        .from(transactions)
        .where(and(eq(transactions.documentId, doc.id), eq(transactions.isDeleted, 0), isNull(transactions.reversalOfId)));
      const resolveLocation = createLedgerLocationResolver(
        await orm.select({ id: warehouses.id, code: warehouses.code, name: warehouses.name, isActive: warehouses.isActive }).from(warehouses),
      );
      const keyOf = (location: unknown) => {
        const wh = resolveLocation(location);
        return wh ? `wh:${wh.id}` : `raw:${String(location ?? '').trim().toLowerCase()}`;
      };
      const variances = stockCountVariances(ledgerRows.map(r => ({ ...r, itemId: Number(r.itemId) })), keyOf);
      auditVarianceOf = (itemId, location) => variances.get(`${itemId}|${keyOf(location)}`) ?? 0;
    }

    const rows = (itemsResult.rows || []) as Array<Record<string, unknown>>;

    const formattedItems: FormattedDocumentItem[] = rows.map((row: Record<string, unknown>) => {
      const variance = auditVarianceOf(Number(row.item_id), row.location);
      const itemName = (row.name as string) || (row.item_name as string) || (row.code as string) || 'کالا';
      return {
        document_id: Number(row.document_id),
        item_id: Number(row.item_id),
        quantity: Number(row.quantity || 0),
        unit_price: Number(row.unit_price || 0),
        unitPrice: Number(row.unit_price || 0),
        discount: Number(row.discount || 0),
        location: String(row.location || 'main'),
        name: itemName,
        item_name: itemName,
        itemName: itemName,
        code: (row.code as string) || null,
        unit: (row.unit as string) || null,
        category: (row.category as string) || null,
        donated: Number(row.donated) === 1,
        ...(row.conversion_side ? { conversionSide: row.conversion_side as ConversionSide } : {}),
        ...(row.entered_unit ? { enteredQuantity: Number(row.entered_quantity), enteredUnit: String(row.entered_unit) } : {}),
        variance,
        system_stock: Number(row.quantity || 0) - variance
      };
    });


    // V3.0.0 Phase 1: بازیابی تراکنش‌های تسویه متصل به این سند
    const settlements = await orm.select({
      id: treasuryTransactions.id,
      transactionNumber: treasuryTransactions.transactionNumber,
      type: treasuryTransactions.type,
      method: treasuryTransactions.method,
      amount: treasuryTransactions.amount,
      date: treasuryTransactions.date,
      status: treasuryTransactions.status,
      trackingNumber: treasuryTransactions.trackingNumber,
      bankAccountId: treasuryTransactions.bankAccountId,
      description: treasuryTransactions.description,
    })
    .from(treasuryTransactions)
    .where(and(
      eq(treasuryTransactions.documentId, doc.id),
      eq(treasuryTransactions.isDeleted, 0),
      eq(treasuryTransactions.status, 'completed')
    ));
    // v9.0.68 (TD-500): جمع تسویه ردیف باطلِ معکوس‌شده را هم می‌خواند؛ فهرست نمایش همان ردیف‌های کامل است
    const settlementRows = await fetchSettlementRows([doc.id]);
    const returnCredit = (await fetchReturnCredits([doc.id], orm)).get(doc.id);
    const priceCorrection = (await fetchPriceCorrections([doc.id], orm)).get(doc.id);
    // v11 phase 6.1t (M11): parts of receipts and cheques put on this document with others
    const allocations = await fetchLiveAllocations(orm, [doc.id]);

    // v12: the invoice or receipt its goods came back from
    const [returnOf] = doc.returnOfDocumentId
      ? await orm.select({ refNumber: documents.refNumber }).from(documents).where(eq(documents.id, doc.returnOfDocumentId))
      : [];
    // v12: the name of its project, for the invoice form and the details window
    const [project] = doc.projectId
      ? await orm.select({ code: productionProjects.projectCode, title: productionProjects.title }).from(productionProjects).where(eq(productionProjects.id, doc.projectId))
      : [];

    const approvals = doc.type === 'invoice' ? (await fetchInvoiceApprovals(orm, [doc.id])).get(doc.id) ?? [] : [];

    const isPurchase = ['receipt', 'production_receipt', 'purchase'].includes(doc.type);
    // v7.0.32 (TD-197): مبلغ قابل وصول = جمع خالص اقلام + مالیات ساختاریافته
    // v7.0.68 (P2-6): جمع‌ها با Decimal از مقدار رشته‌ای پایگاه‌داده؛ خروجی عدد
    const amounts = documentAmounts(
      rows.filter(row => row.conversion_side !== 'out').map(row => ({ quantity: row.quantity as DecimalValue, unitPrice: row.unit_price as DecimalValue, discount: row.discount as DecimalValue })),
      doc.vatAmount,
      settledAmount(settlementRows, isPurchase).add(allocatedAmounts(allocations).get(doc.id) ?? 0),
      doc.serviceChargeAmount,
      returnCredit,
      priceCorrection
    );

    return {
      ...doc,
      orderPriceApproval: undefined,
      buyer_name: doc.buyerName,
      buyerName: doc.buyerName,
      buyer_city: doc.buyerCity,
      buyerCity: doc.buyerCity,
      buyer_phone: doc.buyerPhone,
      buyerPhone: doc.buyerPhone,
      buyer_address: doc.buyerAddress,
      buyerAddress: doc.buyerAddress,
      ref_number: doc.refNumber,
      refNumber: doc.refNumber,
      projectId: doc.projectId ?? null,
      project_id: doc.projectId ?? null,
      projectCode: project?.code ?? null,
      projectTitle: project?.title ?? null,
      itemsCount: formattedItems.length,
      totalQuantity: amounts.totalQuantity,
      totalDiscount: amounts.totalDiscount,
      grossAmount: amounts.grossAmount,
      total_amount: amounts.totalAmount,
      totalAmount: amounts.totalAmount,
      vatPercent: Number(doc.vatPercent) || 0,
      vat_percent: Number(doc.vatPercent) || 0,
      vatAmount: amounts.vatAmount,
      vat_amount: amounts.vatAmount,
      serviceChargeAmount: amounts.serviceChargeAmount,
      service_charge_amount: amounts.serviceChargeAmount,
      exchangeRate: doc.exchangeRate?.toNumber() ?? null,
      conversionExtraCost: doc.conversionExtraCost.toNumber(),
      returnOfDocumentId: doc.returnOfDocumentId ?? null,
      returnOfRefNumber: returnOf?.refNumber ?? null,
      awaitingApproval: approvals.find(a => a.approvedAt === null) ?? null,
      approvals,
      payableAmount: amounts.payableAmount,
      payable_amount: amounts.payableAmount,
      paidAmount: amounts.paidAmount,
      returnedAmount: amounts.returnedAmount,
      correctedAmount: amounts.correctedAmount,
      remainingAmount: amounts.remainingAmount,
      settlementStatus: amounts.settlementStatus,
      // قرارداد API: مبلغ عدد (P2-6)
      settlements: settlements.map(t => ({ ...t, amount: t.amount.toNumber() })),
      allocations,
      // v9.0.80 (TD-489): انبار مبدأ و مقصد حواله انتقال
      ...(doc.type === 'transfer' ? (await transferLocationsByDocument([doc.id])).get(doc.id) : {}),
      items: formattedItems
    };
  }

  /**
   * V3.0.0 Phase 1: Retrieves detailed invoice settlement status with payment breakdown.
   */
  static async getInvoiceSettlementStatus(documentId: number) {
    const doc = await this.getDocumentById(documentId);
    if (!doc) throw new NotFoundError('سند یافت نشد');
    return {
      documentId: doc.id,
      refNumber: doc.refNumber,
      type: doc.type,
      status: doc.status,
      buyerName: doc.buyerName,
      buyerPhone: doc.buyerPhone,
      currency: doc.currency,
      totalAmount: doc.totalAmount,
      vatAmount: doc.vatAmount ?? 0,
      payableAmount: doc.payableAmount ?? doc.totalAmount,
      paidAmount: doc.paidAmount || 0,
      returnedAmount: doc.returnedAmount || 0,
      correctedAmount: doc.correctedAmount || 0,
      remainingAmount: doc.remainingAmount || 0,
      settlementStatus: doc.settlementStatus || 'unpaid',
      settlements: doc.settlements || []
    };
  }

}

/**
 * v7.0.68 (P2-6): جمع‌های سند (ناخالص، تخفیف، خالص، قابل پرداخت، پرداخت‌شده، مانده) با Decimal؛ خروجی عدد برای API.
 * پرداخت منفی صفر و مانده منفی صفر حساب می‌شود؛ تسویه کامل با آستانه ۰٫۰۱.
 * v10.0.106 (TD-909، تصمیم ت۶ الف): مرجوعی‌های قطعی فاکتور (`returned`) از مانده قابل وصول کم می‌شوند و در وضعیت تسویه
 * شمرده می‌شوند، همان‌طور که سند مرجوعی از حساب مشتری کم می‌کند.
 * v12: `corrected`: what the corrections of its purchase prices added to the payable amount; the total of the lines stays as issued.
 */
function documentAmounts(
  lines: Array<{ quantity: DecimalValue; unitPrice: DecimalValue; discount: DecimalValue }>,
  vatAmount: DecimalValue,
  paid: FinancialDecimal,
  serviceChargeAmount: DecimalValue | null | undefined = 0,
  returned: FinancialDecimal = fin(0),
  corrected: FinancialDecimal = fin(0)
) {
  let quantity = fin(0);
  let gross = fin(0);
  let discount = fin(0);
  for (const line of lines) {
    quantity = quantity.add(line.quantity);
    gross = gross.add(fin(line.quantity).multiply(line.unitPrice));
    discount = discount.add(line.discount);
  }
  // v12 (request 7): a unit price turned from the second unit has ten decimals; the amount is money again
  gross = gross.round(4);
  const total = gross.subtract(discount);
  // v7.0.103 (TD-191): هزینه ارسال و کارمزد ساختاریافته فاکتور جزء مبلغ قابل وصول است
  const payable = total.add(corrected).add(vatAmount).add(serviceChargeAmount ?? 0);
  const safePaid = paid.isNegative() ? fin(0) : paid;
  const settled = safePaid.add(returned);
  const remaining = payable.subtract(settled);
  const settlementStatus: 'unpaid' | 'partially_paid' | 'fully_paid' =
    payable.isPositive() && settled.greaterThanOrEqual(payable.subtract(0.01)) ? 'fully_paid'
      : settled.isPositive() ? 'partially_paid' : 'unpaid';
  return {
    totalQuantity: quantity.toNumber(),
    grossAmount: gross.toNumber(),
    totalDiscount: discount.toNumber(),
    totalAmount: total.toNumber(),
    vatAmount: fin(vatAmount).toNumber(),
    serviceChargeAmount: fin(serviceChargeAmount ?? 0).toNumber(),
    payableAmount: payable.toNumber(),
    paidAmount: safePaid.toNumber(),
    returnedAmount: returned.toNumber(),
    correctedAmount: corrected.toNumber(),
    remainingAmount: remaining.isNegative() ? 0 : remaining.toNumber(),
    settlementStatus,
  };
}
