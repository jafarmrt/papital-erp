import { and, desc, eq, inArray, isNotNull, isNull, or, sql, type SQL } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import { orm } from '../../db/drizzle.js';
import {
  accounts, documents, items, journalVoucherItems, journalVouchers, pieceworkLogs, productionProjects, projectBomAllocations, transactions,
} from '../../db/schema.js';
import { fin, type FinancialDecimal } from '../../lib/financialDecimal.js';
import { PROJECT_LINK_DOCUMENT_TYPES } from '../../lib/transactions/documentProject.js';
import { PROJECT_ISSUE_DOCUMENT_TYPES } from '../../lib/transactions/projectIssueTypes.js';
import { AccountMappingService } from '../accounting/accountMapping.service.js';
import { correctedShareSum } from '../accounting/priceShareSum.js';
import { PRICE_SHARE_REFERENCE_PREFIX, PURCHASE_CORRECTION_MODULE } from '../accounting/priceShareVoucher.js';
import { EXPENSE_ACCOUNT_TYPES } from '../accounting/treasury/expenseProject.js';
import { voucherItemReportAmountSql } from '../accounting/voucherItemAmount.js';
import { LEDGER_ROW_FILTER } from '../inventory/stockMovementDate.js';
import { PROJECT_ISSUE_ALLOCATION_STATUSES } from '../projects/projectIssuedQuantities.js';
import { salesFactsCte } from '../reports/salesReportQuery.js';
import { voucherChainCte } from '../reports/voucherChain.js';

/**
 * v12: what «سود پروژه‌ها» reads from the books, for every project or for one of them. The rules that make figures of it are
 * in `projectProfitFigures.ts`; nothing here writes.
 */

export interface ProfitProject {
  id: number;
  projectCode: string;
  title: string;
  customerName: string;
  status: string;
  products: unknown;
  itemId: number | null;
  itemName: string | null;
  quantity: number;
  unit: string | null;
}

/** goods that left a warehouse for a project, at their Kardex cost with the purchase prices corrected since */
export interface ProjectIssue {
  projectId: number;
  /** its Kardex row; none for an allocation from before allocations moved the stock */
  movementId: number | null;
  itemId: number;
  waste: boolean;
  quantity: FinancialDecimal;
  cost: FinancialDecimal;
  /** what each correction of a purchase price added to it, which `cost` holds already */
  corrections: IssueCorrection[];
}

export interface IssueCorrection {
  /** when it was recorded, in microseconds */
  at: number;
  amount: FinancialDecimal;
}

/** how a production receipt was priced against the work in progress of its project; none for one from before that was recorded */
export interface ReceiptPricing {
  /** when it was recorded, in microseconds */
  at: number;
  /** it completed the plan and took whatever the work in progress held */
  tookAll: boolean;
}

/** a row of a voided production receipt: until its void it held a part of the work in progress */
export interface VoidedReceipt {
  id: number;
  projectId: number;
  documentId: number;
  value: FinancialDecimal;
  receiptPricing: ReceiptPricing | null;
  /** the Kardex row that took it back */
  voidedById: number;
}

/** a live Kardex row of an item some project delivered */
export interface ItemMovement {
  id: number;
  itemId: number;
  day: string;
  type: string;
  quantity: FinancialDecimal;
  value: FinancialDecimal;
  documentType: string;
  documentId: number | null;
  /** the type of its document, which the Kardex row of an old document may not carry */
  documentKind: string | null;
  documentProjectId: number | null;
  returnOfDocumentId: number | null;
  receiptPricing: ReceiptPricing | null;
  /** the project an allocation gave the goods to */
  allocationProjectId: number | null;
  allocationReleased: boolean;
}

/** the lines of one item in a final sales document, in rials and before VAT, as the sales report counts them */
export interface SalesLine {
  documentId: number;
  itemId: number;
  kind: 'sale' | 'return';
  returnOfDocumentId: number | null;
  /** of the invoice a return came back from, else the document's own */
  projectId: number | null;
  quantity: FinancialDecimal;
  net: FinancialDecimal;
  cost: FinancialDecimal;
}

/** the rows of one voucher (with its reversals) that name the project on one account, debit less credit */
export interface ProjectVoucherRow {
  projectId: number;
  /** the voucher itself; a manual one may name two projects, when an amount moves from one to the other */
  voucherId: number;
  /** ISO day */
  day: string;
  accountId: number;
  /** `receipt` and `correction`: what the voucher of a production receipt or of a corrected purchase price writes beside the work in progress, which is no cost of its own */
  source: 'manual' | 'receipt' | 'correction' | 'automatic';
  /** on the work in progress, else on an expense or cost-of-sales account */
  onWorkInProgress: boolean;
  amount: FinancialDecimal;
}

export interface ProjectWages {
  total: FinancialDecimal;
  count: number;
}

export interface ProfitItem {
  code: string;
  name: string;
  unit: string | null;
}

export interface ProjectProfitFacts {
  projects: ProfitProject[];
  issues: ProjectIssue[];
  movements: ItemMovement[];
  voidedReceipts: VoidedReceipt[];
  sales: SalesLine[];
  vouchers: ProjectVoucherRow[];
  wages: Map<number, ProjectWages>;
  items: Map<number, ProfitItem>;
  /** foreign invoices without a rate, which no report turns into rials: of these projects and of none, by document */
  unratedInvoices: Map<number, UnratedInvoice>;
}

export interface UnratedInvoice {
  projectId: number | null;
  refNumber: string;
}

const num = (value: unknown): number => Number(value ?? 0);
const idOrNull = (value: unknown): number | null => (value === null || value === undefined ? null : Number(value));
const idList = (ids: readonly number[]): SQL => sql.join(ids.map(id => sql`${id}`), sql`, `);

async function readProjects(projectId: number | null): Promise<ProfitProject[]> {
  const rows = await orm.select({
    id: productionProjects.id, projectCode: productionProjects.projectCode, title: productionProjects.title, customerName: productionProjects.customerName,
    status: productionProjects.status, products: productionProjects.products, itemId: productionProjects.itemId, itemName: productionProjects.itemName,
    quantity: productionProjects.quantity, unit: productionProjects.unit,
  })
    .from(productionProjects)
    .where(and(eq(productionProjects.isDeleted, 0), projectId === null ? undefined : eq(productionProjects.id, projectId)))
    .orderBy(desc(productionProjects.id));
  return rows.map(row => ({ ...row, customerName: row.customerName ?? '', status: row.status || 'planned' }));
}

/** a recorded moment as a number two of them can be compared by */
const microseconds = (column: SQL | AnyPgColumn): SQL => sql`(EXTRACT(EPOCH FROM ${column}) * 1000000)::bigint`;

const correctionsOf = (value: unknown): IssueCorrection[] =>
  (Array.isArray(value) ? value as Array<{ at: number; amount: string }> : []).map(({ at, amount }) => ({ at: num(at), amount: fin(amount) }));

/**
 * The rows `projectIssuedQuantities` counts: open or consumed allocations, final remittances and waste. Each has its Kardex
 * cost and what the corrections of purchase prices after it added, as the materials list of the project counts it.
 */
async function readIssues(projectIds: number[]): Promise<ProjectIssue[]> {
  const corrections = sql<unknown>`(SELECT json_agg(json_build_object('at', ${microseconds(sql`c.created_at`)}, 'amount', s.amount::text))
    FROM purchase_correction_shares s JOIN purchase_correction_lines l ON l.id = s.line_id JOIN purchase_corrections c ON c.id = l.correction_id
   WHERE s.transaction_id = ${transactions.id})`;
  const [allocations, moved] = await Promise.all([
    orm.select({
      projectId: projectBomAllocations.projectId, itemId: projectBomAllocations.itemId, quantity: sql<string>`${projectBomAllocations.quantity}::text`,
      movementId: transactions.id, cost: sql<string>`COALESCE(${transactions.unitPrice} * ${transactions.quantity} + ${correctedShareSum(transactions.id)}, 0)::text`, corrections,
    })
      .from(projectBomAllocations)
      .leftJoin(transactions, and(eq(transactions.id, projectBomAllocations.sourceTransactionId), eq(transactions.type, 'out')))
      .where(and(
        inArray(projectBomAllocations.projectId, projectIds), eq(projectBomAllocations.isDeleted, 0),
        inArray(projectBomAllocations.status, [...PROJECT_ISSUE_ALLOCATION_STATUSES]),
      )),
    orm.select({
      projectId: documents.projectId, itemId: transactions.itemId, quantity: sql<string>`${transactions.quantity}::text`,
      movementId: transactions.id, cost: sql<string>`(COALESCE(${transactions.totalPrice}, 0) + ${correctedShareSum(transactions.id)})::text`, corrections, type: documents.type,
    })
      .from(transactions)
      .innerJoin(documents, eq(documents.id, transactions.documentId))
      .where(and(
        inArray(documents.projectId, projectIds), eq(documents.isDeleted, 0), eq(documents.status, 'final'),
        inArray(documents.type, [...PROJECT_ISSUE_DOCUMENT_TYPES]),
        eq(transactions.type, 'out'), eq(transactions.isDeleted, 0), isNull(transactions.reversalOfId),
      )),
  ]);
  return [
    ...allocations.map(row => ({ ...row, waste: false, quantity: fin(row.quantity), cost: fin(row.cost), corrections: correctionsOf(row.corrections) })),
    ...moved.map(({ type, ...row }) => ({
      ...row, projectId: num(row.projectId), waste: type === 'waste', quantity: fin(row.quantity), cost: fin(row.cost), corrections: correctionsOf(row.corrections),
    })),
  ];
}

const receiptPricingOf = (row: Record<string, unknown>): ReceiptPricing | null => (row.priced_at === null ? null : { at: num(row.priced_at), tookAll: row.cost_rule === 'complete' });

/** the whole Kardex of every item these projects delivered: other projects and purchases of the item too, as they share its stock */
async function readMovements(projectId: number | null): Promise<ItemMovement[]> {
  const res = await orm.execute(sql`
    SELECT t.id, t.item_id, to_char(t.date, 'YYYY-MM-DD') AS day, t.type, t.quantity::text AS quantity, COALESCE(t.total_price, 0)::text AS value,
           COALESCE(t.document_type, '') AS document_type, t.document_id, d.type AS document_kind, d.project_id, d.return_of_document_id,
           ${microseconds(sql`p.created_at`)} AS priced_at, p.cost_rule,
           a.project_id AS allocation_project_id, COALESCE(a.status = 'released', false) AS allocation_released
      FROM transactions t
      LEFT JOIN documents d ON d.id = t.document_id
      LEFT JOIN production_receipt_costs p ON p.document_id = t.document_id
      LEFT JOIN LATERAL (
        SELECT b.project_id, b.status FROM project_bom_allocations b
         WHERE b.source_transaction_id = t.id AND b.is_deleted = 0 AND t.type = 'out'
         ORDER BY b.id LIMIT 1) a ON true
     WHERE ${LEDGER_ROW_FILTER}
       AND t.item_id IN (
         SELECT r.item_id FROM transactions r
           JOIN documents rd ON rd.id = r.document_id
          WHERE rd.type = 'production_receipt' AND rd.is_deleted = 0 AND r.type = 'in' AND r.is_deleted = 0
            AND ${projectId === null ? sql`rd.project_id IS NOT NULL` : sql`rd.project_id = ${projectId}`})
     ORDER BY t.item_id, t.date, t.id`);
  return (res.rows as Array<Record<string, unknown>>).map(row => ({
    id: num(row.id),
    itemId: num(row.item_id),
    day: String(row.day ?? ''),
    type: String(row.type ?? ''),
    quantity: fin(String(row.quantity ?? '0')),
    value: fin(String(row.value ?? '0')),
    documentType: String(row.document_type ?? ''),
    documentId: idOrNull(row.document_id),
    documentKind: row.document_kind === null ? null : String(row.document_kind),
    documentProjectId: idOrNull(row.project_id),
    returnOfDocumentId: idOrNull(row.return_of_document_id),
    receiptPricing: receiptPricingOf(row),
    allocationProjectId: idOrNull(row.allocation_project_id),
    allocationReleased: row.allocation_released === true,
  }));
}

async function readVoidedReceipts(projectId: number | null): Promise<VoidedReceipt[]> {
  const res = await orm.execute(sql`
    SELECT t.id, d.project_id, t.document_id, COALESCE(t.total_price, 0)::text AS value, ${microseconds(sql`p.created_at`)} AS priced_at, p.cost_rule, MIN(v.id) AS voided_by_id
      FROM documents d
      JOIN transactions t ON t.document_id = d.id AND t.type = 'in' AND t.is_deleted = 1
      JOIN transactions v ON v.document_id = d.id AND v.reversal_of_id = t.id
      LEFT JOIN production_receipt_costs p ON p.document_id = d.id
     WHERE d.type = 'production_receipt' AND d.is_deleted = 1 AND ${projectId === null ? sql`d.project_id IS NOT NULL` : sql`d.project_id = ${projectId}`}
     GROUP BY t.id, d.project_id, p.created_at, p.cost_rule`);
  return (res.rows as Array<Record<string, unknown>>).map(row => ({
    id: num(row.id),
    projectId: num(row.project_id),
    documentId: num(row.document_id),
    value: fin(String(row.value ?? '0')),
    receiptPricing: receiptPricingOf(row),
    voidedById: num(row.voided_by_id),
  }));
}

/** every day of the books */
const ALL_DAYS = { from: '0001-01-01', to: '9999-12-30' };

/** the sales of these projects, and those of the items they delivered, by the rules of the sales report */
async function readSales(projectId: number | null, itemIds: number[]): Promise<SalesLine[]> {
  // a return is of the project of its invoice, whatever it says itself
  const project = sql`CASE WHEN d.return_of_document_id IS NULL THEN d.project_id ELSE o.project_id END`;
  const ofProject = projectId === null ? sql`(${project}) IS NOT NULL` : sql`(${project}) = ${projectId}`;
  const res = await orm.execute(sql`${salesFactsCte({ range: ALL_DAYS, currency: 'all' })}
    SELECT f.doc_id, f.item_id, f.kind, d.return_of_document_id, ${project} AS project_id,
           f.qty::text AS quantity, f.net::text AS net, f.cost::text AS cost
      FROM sales_facts f
      JOIN documents d ON d.id = f.doc_id
      LEFT JOIN documents o ON o.id = d.return_of_document_id
     WHERE ${ofProject} ${itemIds.length > 0 ? sql`OR f.item_id IN (${idList(itemIds)})` : sql``}`);
  return (res.rows as Array<Record<string, unknown>>).map(row => ({
    documentId: num(row.doc_id),
    itemId: num(row.item_id),
    kind: row.kind === 'return' ? 'return' : 'sale',
    returnOfDocumentId: idOrNull(row.return_of_document_id),
    projectId: idOrNull(row.project_id),
    quantity: fin(String(row.quantity ?? '0')),
    net: fin(String(row.net ?? '0')),
    cost: fin(String(row.cost ?? '0')),
  }));
}

/** the sales documents the sales report leaves out: foreign, without a rate of their own */
const UNRATED = sql`UPPER(COALESCE(NULLIF(btrim(${documents.currency}), ''), 'IRR')) <> 'IRR' AND COALESCE(${documents.exchangeRate}, 0) = 0`;

async function readUnratedInvoices(projectIds: number[]): Promise<Map<number, UnratedInvoice>> {
  const rows = await orm.select({ id: documents.id, projectId: documents.projectId, refNumber: documents.refNumber })
    .from(documents)
    .where(and(
      or(inArray(documents.projectId, projectIds), isNull(documents.projectId)), eq(documents.isDeleted, 0), eq(documents.status, 'final'),
      inArray(documents.type, [...PROJECT_LINK_DOCUMENT_TYPES]), UNRATED,
    ))
    .orderBy(documents.id);
  return new Map(rows.map(({ id, ...invoice }) => [id, invoice]));
}

/**
 * The voucher rows that name a project on an expense or cost-of-sales account, drafts too (automatic vouchers stay drafts
 * until they are approved), of every voucher that names one of these projects, and of every other voucher of a project beside
 * them there, as what its receipts left decides what its row is; not those of closing and opening a year. What
 * the voucher of a production receipt writes beside the work in progress («اختلاف بهای تولید») is told by the receipt behind
 * the voucher, as the account may be mapped to another one later. The voucher of a corrected purchase price, and that of goods
 * which came back after it, are told by their module: the cost of the issues carries what they write. The work in progress
 * account is read from manual vouchers alone, as the issues and receipts behind its automatic ones are counted from the
 * warehouse. A voucher and the reversal of it are one.
 */
async function readVouchers(projectIds: number[]): Promise<ProjectVoucherRow[]> {
  const wip = await AccountMappingService.getWorkInProgressAccount();
  const manual = sql`COALESCE(NULLIF(${journalVouchers.referenceModule}, ''), 'manual') = 'manual'`;
  const onWip = wip ? sql`${journalVoucherItems.accountId} = ${wip.id}` : sql`false`;
  const amount = sql`(${voucherItemReportAmountSql(journalVoucherItems.debit)} - ${voucherItemReportAmountSql(journalVoucherItems.credit)})`;
  const ofProject = and(eq(journalVoucherItems.isDeleted, 0), eq(journalVoucherItems.detailedType, 'project'), isNotNull(journalVoucherItems.detailedId));
  const vouchersNaming = (condition: SQL) => orm.select({ id: journalVoucherItems.voucherId }).from(journalVoucherItems).where(and(ofProject, condition));
  const beside = await orm.selectDistinct({ id: journalVoucherItems.detailedId }).from(journalVoucherItems)
    .where(and(ofProject, inArray(journalVoucherItems.voucherId, vouchersNaming(inArray(journalVoucherItems.detailedId, projectIds)))));
  if (beside.length === 0) return [];
  const rows = orm.select({
    voucherId: sql<number>`${journalVouchers.id}`.as('voucher_id'),
    projectId: sql<number>`${journalVoucherItems.detailedId}`.as('project_id'),
    accountId: sql<number>`${journalVoucherItems.accountId}`.as('account_id'),
    day: sql<string>`${journalVouchers.date}`.as('day'),
    manual: sql<boolean>`${manual}`.as('manual'),
    onWip: sql<boolean>`${onWip}`.as('on_wip'),
    amount: sql<string>`${amount}`.as('amount'),
  })
    .from(journalVoucherItems)
    .innerJoin(journalVouchers, eq(journalVouchers.id, journalVoucherItems.voucherId))
    .innerJoin(accounts, eq(accounts.id, journalVoucherItems.accountId))
    .where(and(
      ofProject, eq(journalVouchers.isDeleted, 0), isNull(journalVouchers.sourceFiscalYear),
      inArray(journalVoucherItems.voucherId, vouchersNaming(inArray(journalVoucherItems.detailedId, beside.map(row => num(row.id))))),
      sql`((${onWip} AND ${manual}) OR (NOT ${onWip} AND ${inArray(accounts.accountType, [...EXPENSE_ACCOUNT_TYPES])}))`,
    ));
  const res = await orm.execute(sql`WITH RECURSIVE project_rows AS (${rows}),
    ${voucherChainCte(sql`chain`, sql`SELECT voucher_id FROM project_rows`)},
    roots AS (SELECT DISTINCT ON (voucher_id) voucher_id, cur_id AS root_id FROM chain ORDER BY voucher_id, depth DESC),
    behind AS (
      SELECT c.voucher_id, bool_or(COALESCE(d.type = 'production_receipt', false)) AS of_receipt,
             bool_or(COALESCE(v.reference_module = ${PURCHASE_CORRECTION_MODULE}
               OR (v.reference_module = 'inventory' AND v.reference_number LIKE ${`${PRICE_SHARE_REFERENCE_PREFIX}%`}), false)) AS of_correction
        FROM chain c
        JOIN journal_vouchers v ON v.id = c.cur_id
        LEFT JOIN documents d ON d.id = v.source_document_id
       GROUP BY c.voucher_id)
    SELECT p.project_id, r.root_id, p.account_id, p.on_wip, bool_or(b.of_receipt) AS of_receipt, bool_or(b.of_correction) AS of_correction, bool_and(p.manual) AS manual,
           MIN(p.day) AS day, SUM(p.amount)::text AS amount
      FROM project_rows p
      JOIN roots r ON r.voucher_id = p.voucher_id
      JOIN behind b ON b.voucher_id = p.voucher_id
     GROUP BY p.project_id, r.root_id, p.account_id, p.on_wip
     ORDER BY r.root_id, p.project_id, p.account_id`);
  return (res.rows as Array<Record<string, unknown>>).map(row => ({
    projectId: num(row.project_id),
    voucherId: num(row.root_id),
    day: String(row.day ?? ''),
    accountId: num(row.account_id),
    source: row.of_correction === true ? 'correction' : row.of_receipt === true ? 'receipt' : row.manual === true ? 'manual' : 'automatic',
    onWorkInProgress: row.on_wip === true,
    amount: fin(String(row.amount ?? '0')),
  }));
}

/** the piecework logged with these projects, paid or not; a total alone, so no one's wage can be read from it */
async function readWages(projectIds: number[]): Promise<Map<number, ProjectWages>> {
  const rows = await orm.select({
    projectId: pieceworkLogs.projectId,
    total: sql<string>`COALESCE(SUM(${pieceworkLogs.totalAmount}), 0)::text`,
    count: sql<number>`COUNT(*)::int`,
  })
    .from(pieceworkLogs)
    .where(and(inArray(pieceworkLogs.projectId, projectIds), eq(pieceworkLogs.isDeleted, 0)))
    .groupBy(pieceworkLogs.projectId);
  return new Map(rows.map(row => [num(row.projectId), { total: fin(row.total), count: num(row.count) }]));
}

async function readItems(itemIds: number[]): Promise<Map<number, ProfitItem>> {
  if (itemIds.length === 0) return new Map();
  const rows = await orm.select({ id: items.id, code: items.code, name: items.name, unit: items.unit }).from(items).where(inArray(items.id, itemIds));
  return new Map(rows.map(row => [row.id, { code: row.code ?? '', name: row.name ?? '', unit: row.unit || null }]));
}

/** `projectId`: one project, else every live one */
export async function readProjectProfitFacts(projectId: number | null, productIdsOf: (project: ProfitProject) => number[]): Promise<ProjectProfitFacts> {
  const projects = await readProjects(projectId);
  if (projects.length === 0) {
    return { projects, issues: [], movements: [], voidedReceipts: [], sales: [], vouchers: [], wages: new Map(), items: new Map(), unratedInvoices: new Map() };
  }
  const ids = projects.map(project => project.id);
  const movements = await readMovements(projectId);
  const movedIds = [...new Set(movements.map(row => row.itemId))];
  const itemIds = [...new Set([...movedIds, ...projects.flatMap(productIdsOf)])];
  const [issues, sales, vouchers, wages, itemRows, unratedInvoices, voidedReceipts] = await Promise.all([
    readIssues(ids), readSales(projectId, movedIds), readVouchers(ids), readWages(ids), readItems(itemIds), readUnratedInvoices(ids), readVoidedReceipts(projectId),
  ]);
  return { projects, issues, movements, voidedReceipts, sales, vouchers, wages, items: itemRows, unratedInvoices };
}
