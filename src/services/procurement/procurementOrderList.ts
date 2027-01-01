import { and, desc, eq, inArray, isNotNull, ne, or, sql, type SQL } from 'drizzle-orm';
import { orm, type DbExecutor } from '../../db/drizzle.js';
import { documentItems, documents, items, purchaseRequisitions, warehouses } from '../../db/schema.js';
import { createLedgerLocationResolver } from '../inventory/warehouseResolver.js';
import { fin } from '../../lib/financialDecimal.js';
import { groupRowsBy } from '../../lib/groupRows.js';
import { procurementListPage } from '../../lib/procurement/procurementLists.js';
import { isSystemAdminRole } from '../../lib/permissions/permissionCatalog.js';
import { approvedEstimates, orderPriceOverruns, pendingOrderPrices, priceApprovalItem } from '../../lib/procurement/orderPriceLimit.js';
import type { ProcurementOrder, ProcurementOrderPriceApproval, PurchaseRequisitionItemRow } from '../../types.js';
import { normalizeCurrency } from '../../lib/transactions/stockUnitPrice.js';
import { fetchPriceCorrections } from '../accounting/documentPriceCorrections.js';
import { orderUnitPrices } from './orderPriceApproval.js';
import { foldedContains } from '../../lib/search/searchSql.js';

export interface ProcurementOrderListParams {
  /** 'all' | 'draft' | 'pending_delivery' | 'final' | 'delivered' */
  status?: string;
  requisitionId?: number;
  search?: string;
  page?: number;
  limit?: number;
}

/** سفارش تدارکات: سند زنده‌ای که ستون پیوندش به درخواست خرید پر است (v9.0.347، TD-691، ت۲) */
const linkedOrder = and(isNotNull(documents.procurementRequisitionId), eq(documents.isDeleted, 0));

function orderListConditions(params: ProcurementOrderListParams): SQL | undefined {
  const conditions: SQL[] = [linkedOrder as SQL];
  if (params.requisitionId) conditions.push(eq(documents.procurementRequisitionId, params.requisitionId));
  if (params.status === 'pending_delivery' || params.status === 'draft') {
    conditions.push(or(ne(documents.status, 'final'), sql`${documents.status} IS NULL`) as SQL);
  } else if (params.status === 'delivered' || params.status === 'final') {
    conditions.push(eq(documents.status, 'final'));
  }
  const search = params.search?.trim();
  // v11 phase 6.3p (U8): one search rule (`foldedContains`)
  const searched = foldedContains([
    documents.refNumber,
    documents.buyerName,
    documents.notes,
    purchaseRequisitions.code,
    purchaseRequisitions.title,
  ], search);
  if (searched) conditions.push(searched);
  return and(...conditions);
}

/** The price state of an order far above its estimate: waiting for approval (not once it is delivered), or approved; else null */
function priceApprovalOf(
  doc: typeof documents.$inferSelect,
  lines: Array<typeof documentItems.$inferSelect>,
  requisitionRows: PurchaseRequisitionItemRow[],
  viewer: { id?: number; role?: string },
): ProcurementOrderPriceApproval | null {
  const overruns = orderPriceOverruns(requisitionRows, orderUnitPrices({ currency: doc.currency, exchangeRate: doc.exchangeRate, items: lines }) ?? []);
  if (overruns.length === 0) return null;
  const approval = doc.orderPriceApproval;
  const waiting = new Set(pendingOrderPrices(overruns, approval).map(o => o.itemId));
  if (waiting.size > 0 && doc.status === 'final') return null;
  const items = overruns.map(({ exactPrice: _exact, ...overrun }) => ({
    ...overrun,
    pending: waiting.has(overrun.itemId),
    setByViewer: waiting.has(overrun.itemId) && !isSystemAdminRole(viewer.role) && (priceApprovalItem(approval, overrun.itemId)?.setByIds ?? []).some(id => id === viewer.id),
  }));
  const names = overruns.filter(o => !waiting.has(o.itemId)).map(o => priceApprovalItem(approval, o.itemId)?.approvedByName ?? '');
  return { pending: waiting.size > 0, items, approvedByName: [...new Set(names)].filter(Boolean).join(' و ') };
}

/**
 * v9.0.347 (TD-691 / TD-698، B10-04 و B10-11، ت۲): فهرست سفارش‌های تدارکات فقط سندهای دارای پیوند درخواست است، و
 * فیلتر، شمارش و صفحه‌بندی در SQL انجام می‌شود. پیش‌تر برای هر صفحه همه رسیدها، پیش‌فاکتورها و درخواست‌ها در حافظه
 * خوانده و با `slice` صفحه‌بندی می‌شد، و هر رسید عادی انبار سفارش تدارکات شمرده می‌شد.
 */
export async function listProcurementOrders(
  params: ProcurementOrderListParams,
  viewer: { id?: number; role?: string } = {},
  db: DbExecutor = orm,
): Promise<{ data: ProcurementOrder[]; total: number; page: number; limit: number }> {
  const { page, limit } = procurementListPage(params.page, params.limit);
  const where = orderListConditions(params);
  const [{ total }] = await db.select({ total: sql<number>`count(*)::int` })
    .from(documents)
    .innerJoin(purchaseRequisitions, eq(purchaseRequisitions.id, documents.procurementRequisitionId))
    .where(where);
  const pageRows = await db.select({
    doc: documents,
    requisitionId: purchaseRequisitions.id,
    requisitionCode: purchaseRequisitions.code,
    requisitionProject: purchaseRequisitions.projectName,
    requisitionItems: purchaseRequisitions.items,
  })
    .from(documents)
    .innerJoin(purchaseRequisitions, eq(purchaseRequisitions.id, documents.procurementRequisitionId))
    .where(where)
    .orderBy(desc(documents.id))
    .limit(limit)
    .offset((page - 1) * limit);
  if (pageRows.length === 0) return { data: [], total: Number(total), page, limit };

  const lines = await db.select().from(documentItems).where(and(
    inArray(documentItems.documentId, pageRows.map(row => row.doc.id)),
    eq(documentItems.isDeleted, 0),
  )).orderBy(documentItems.id);
  const itemIds = [...new Set(lines.map(line => line.itemId))];
  const catalog = itemIds.length === 0 ? [] : await db.select({ id: items.id, code: items.code, name: items.name, unit: items.unit })
    .from(items).where(inArray(items.id, itemIds));
  const catalogById = new Map(catalog.map(item => [item.id, item]));
  // v10.0.61 (TD-1131): نام انبار مقصد کنار کدش؛ پیش‌تر تحویل سفارش کد خام انبار («raw») را نشان می‌داد
  const resolveWarehouse = createLedgerLocationResolver(await db.select({
    id: warehouses.id, code: warehouses.code, name: warehouses.name, isActive: warehouses.isActive,
  }).from(warehouses));
  const warehouseNameOf = (code: string): string => resolveWarehouse(code)?.name || code;

  const priceCorrections = await fetchPriceCorrections(pageRows.map(row => row.doc.id), db);
  const linesByOrder = groupRowsBy(lines, line => line.documentId);
  const data = pageRows.map(({ doc, requisitionId, requisitionCode, requisitionProject, requisitionItems }): ProcurementOrder => {
    const docLines = linesByOrder.get(doc.id) ?? [];
    const requisitionRows = Array.isArray(requisitionItems) ? requisitionItems as PurchaseRequisitionItemRow[] : [];
    const estimates = approvedEstimates(requisitionRows);
    // v7.0.113 (TD-239): جمع مبلغ سفارش خرید با FinancialDecimal؛ خروجی API عددی می‌ماند
    let totalAmount = fin(0);
    const orderItems = docLines.map(line => {
      const item = catalogById.get(line.itemId);
      const quantity = Number(line.quantity || 0);
      const unitPrice = fin(line.unitPrice);
      const lineTotal = unitPrice.multiply(quantity);
      totalAmount = totalAmount.add(lineTotal);
      return {
        id: line.id,
        itemId: line.itemId,
        itemName: item?.name || `کالای کد ${line.itemId}`,
        itemCode: item?.code || '',
        unit: item?.unit || 'عدد',
        quantity,
        unitPrice: unitPrice.toNumber(),
        // in rial, like the requisition; left out beside the prices of an order in another currency
        ...(normalizeCurrency(doc.currency) === 'IRR' ? { estimate: estimates.get(line.itemId)?.estimate.toNumber() ?? null } : {}),
        totalPrice: lineTotal.toNumber(),
        discount: fin(line.discount).toNumber(),
        donated: line.donated === 1,
        location: line.location || docLines[0]?.location || '',
        locationName: warehouseNameOf(line.location || docLines[0]?.location || ''),
      };
    });
    const priceCorrection = priceCorrections.get(doc.id) ?? fin(0);
    const projectName = requisitionProject || doc.notes?.match(/\[پروژه:\s*([^\]]+)\]/)?.[1]?.trim() || null;
    return {
      id: doc.id,
      refNumber: doc.refNumber,
      docType: doc.type,
      status: doc.status === 'final' ? 'final' : 'draft',
      date: doc.date,
      supplierName: doc.buyerName || 'تامین‌کننده تدارکات',
      notes: doc.notes || '',
      requisitionId,
      requisitionCode,
      projectName,
      location: docLines[0]?.location || '',
      locationName: warehouseNameOf(docLines[0]?.location || ''),
      totalAmount: totalAmount.add(priceCorrection).toNumber(),
      ...(priceCorrection.isZero() ? {} : { priceCorrection: priceCorrection.toNumber() }),
      ...(normalizeCurrency(doc.currency) === 'IRR' ? {} : { currency: normalizeCurrency(doc.currency) }),
      itemsCount: orderItems.length,
      items: orderItems,
      user: doc.user || 'کارشناس تدارکات',
      version: doc.version,
      priceApproval: priceApprovalOf(doc, docLines, requisitionRows, viewer),
    };
  });
  return { data, total: Number(total), page, limit };
}

/** شمار سفارش‌های تدارکات (فقط سندهای دارای پیوند درخواست؛ پیش‌تر هر رسید و پیش‌فاکتور فروش شمرده می‌شد) */
export async function procurementOrderCounts(db: DbExecutor = orm): Promise<{ total: number; delivered: number; pendingDelivery: number }> {
  const [row] = await db.select({
    total: sql<number>`count(*)::int`,
    delivered: sql<number>`(count(*) FILTER (WHERE ${documents.status} = 'final'))::int`,
  }).from(documents).where(linkedOrder);
  const total = Number(row?.total ?? 0);
  const delivered = Number(row?.delivered ?? 0);
  return { total, delivered, pendingDelivery: total - delivered };
}
