import { eq, sql } from 'drizzle-orm';
import { assertInvoiceMoney, euroInvoiceSummary, invoiceMoneyOf, rialInvoiceForReturn, saleLineRefusal } from './stockImportEuro.js';
import { bookedKeys, isBooked } from './stockImportBooked.js';
import { inItemUnits } from './stockImportUnits.js';
import { DOC_TITLE_OF, DOC_TYPE_OF, KIND_TITLE } from './stockImportKinds.js';
import type { DbExecutor } from '../../db/drizzle.js';
import { documents, historyImportPurchaseRefs } from '../../db/schema.js';
import { ForbiddenError, ValidationError } from '../../errors/customErrors.js';
import { fin, type FinancialDecimal } from '../../lib/financialDecimal.js';
import { requireStorageDate } from '../../lib/storageDate.js';
import { historyImportAmount } from '../../lib/historyImport/historyImportAmount.js';
import { purchaseRefKeys } from '../../lib/treasury/purchaseRef.js';
import { STOCK_OPENING_DAY } from '../../lib/historyImport/stockSheet.js';
import {
  SALE_EURO_COLUMNS_MESSAGE, STOCK_IMPORT_INCOMING_KINDS, conversionSideOfKind, excelInvoiceNumber, stockImportDocumentKey,
  PAPER_NUMBERS_DIFFER, chainedConversions, stockImportDuplicateKey, stockImportNotes, stockImportOrder,
  type StockImportAdvance, type StockImportEuroInvoice, type StockImportKind, type StockImportResult, type StockImportRow, type StockImportRowOutcome,
} from '../../lib/historyImport/stockHistoryImport.js';
import { isoToJalaliDate, toPersianDigits } from '../../utils.js';
import { DocumentService } from '../document.service.js';
import { setInvoiceAwaiting } from '../documents/invoiceApproval.service.js';
import { permissionToCreateDocument } from '../documents/documentRecordRule.js';
import { CONVERSION_PERMISSIONS } from '../../lib/documents/itemConversion.js';
import { postImportedConversion } from './stockImportConversion.js';
import { OPENING_STOCK_PERMISSION } from '../../lib/permissions/stockActionPermissions.js';
import { readDocumentPayableAndSettled } from '../documents/documentRemainingAmount.js';
import type { DocumentAuditActor } from '../documents/documentAudit.js';
import { lockPurchaseAdvances, settleReceiptFromAdvances } from '../accounting/treasury/purchaseAdvances.js';
import type { TreasuryAuditActor } from '../accounting/treasury/treasuryAudit.js';
import { FiscalPeriodService } from '../accounting/fiscalPeriod.service.js';
import { ItemOpeningService, itemIdsWithOpeningVoucher } from '../inventory/itemOpening.service.js';
import { OPENING_KARDEX_ROW } from '../inventory/itemOpeningValue.js';
import { recordWarehouseTransfer } from '../inventory/warehouseTransfer.service.js';
import { LEDGER_ROW_FILTER } from '../inventory/stockMovementDate.js';
import { cleanPaperNumber } from '../../lib/transactions/paperNumber.js';
import { priceInMainUnit } from '../../lib/units/secondUnit.js';
import { lockStockItems } from '../inventory/stockItemLocks.js';
import { getDefaultWarehouseCode } from '../inventory/warehouseResolver.js';
import { ImportItemIndex } from '../items/itemImportIndex.js';
import { lockHistoryImport, runImportRows, type RowAttempt } from './importRunner.js';
import { closeLeadWithImportedInvoice, documentOfExcelRef, lockLeadForImportedInvoice, lockLeadsOfImport, recordExcelRef } from './historyImportSalesLinks.js';
import { REPLAY_OPENING_NOTES, listOldOpenings, withdrawOldOpenings } from '../inventory/itemOpeningReplay.js';
import { orm } from '../../db/drizzle.js';
import { idempotentTransaction } from '../../middleware/idempotency.js';
import type { OldOpeningList, OldOpeningWithdrawResult } from '../../lib/historyImport/oldOpening.js';

/**
 * v11 history import, tool 2: the warehouse rows of 1405 from Excel (decision of the owner, 6 Aban 1405: all of 1405 is
 * entered again from 1 Farvardin, each movement on its own day). Each document goes through the service the warehouse
 * form calls (`createDocumentWithDetails` for a purchase receipt, production receipt, consumption remittance or waste, the
 * warehouse transfer), so the Kardex rows, vouchers (draft) and audit rows are the ones a hand entry makes, with the same
 * rules: stock never below zero, a movement never before the item's last movement, an incoming line never without cost.
 * Opening stock enters on its day as the opening rows of an item that has not moved yet (the item form's opening, Kardex
 * reference «ثبت موجودی افتتاحیه»), with one draft opening voucher per day (Dr inventory / Cr opening capital). Rows run
 * day by day (in, then between warehouses, then out); a row like one already in the file or the books waits for the user.
 * A preview runs everything and keeps nothing; a post keeps everything or nothing.
 */

export interface StockImportOptions {
  commit: boolean;
  userId?: number;
  username?: string;
  audit?: DocumentAuditActor & { req?: unknown };
  /**
   * the kinds the user may record by hand (computed in the route from the permission each form asks, never read from the
   * body): a row of another kind is refused, as the hand entry would be
   */
  allowedKinds: ReadonlySet<StockImportKind>;
  /** whether the user may link a document to a sales file (`crm.manage`, as the invoice form asks); computed in the route */
  mayLinkLeads?: boolean;
  /** whether the user may read treasury rows: only then the answer names the payments a receipt was settled from */
  mayReadTreasury?: boolean;
}

interface PreparedRow {
  row: StockImportRow;
  /** the item the row's code names, found in the import's transaction (0 until then) */
  itemId: number;
  isoDate: string;
  /** in the item's main unit, once the item is found (`inItemUnits`); until then as written */
  quantity: string;
  /** what a document line takes: the quantity as written, with its second unit when it has one */
  written: { quantity: string; enteredUnit?: string };
  /** see `isBooked` */
  apart?: FinancialDecimal;
  unitCost: string | null;
  unitPrice: string | null;
  outcome: StockImportRowOutcome;
}

export const OPENING_KARDEX_REF = 'ثبت موجودی افتتاحیه';
/** the replay's opening rows carry these notes, so tool 8 never takes them back as an old opening */
const OPENING_KARDEX_NOTES = REPLAY_OPENING_NOTES;

const faDate = (iso: string) => toPersianDigits(isoToJalaliDate(iso));
/** opening stock is entered on the first day of 1405 only (owner's decision, 6 Aban 1405), as the window sends it */
const OPENING_DAY_ISO = requireStorageDate(STOCK_OPENING_DAY, 'روز موجودی اولیه');
const faRow = (n: number) => toPersianDigits(String(n));

function prepare(rows: StockImportRow[]): PreparedRow[] {
  return rows.map(row => {
    const outcome: StockImportRowOutcome = { rowNo: row.rowNo, sheet: row.sheet, status: 'ok' };
    const fail = (message: string) => {
      outcome.status = 'error';
      outcome.message = message;
    };
    let isoDate = '';
    try {
      isoDate = requireStorageDate(row.date, `تاریخ ردیف ${faRow(row.rowNo)}`);
      if (!isoDate) fail('تاریخ ردیف خالی است؛ هر ردیف با تاریخ خودش ثبت می‌شود.');
    } catch (err) {
      fail(err instanceof ValidationError ? err.message : 'تاریخ ردیف خوانده نشد.');
    }
    const quantity = historyImportAmount(row.quantity) ?? '';
    const unitCost = historyImportAmount(row.unitCost);
    const unitPrice = historyImportAmount(row.unitPrice);
    const invoiceRef = excelInvoiceNumber(row.invoiceRef);
    row.invoiceRef = invoiceRef;
    if (outcome.status === 'ok') {
      if (!quantity) fail('تعداد ردیف خالی یا نادرست است؛ یک عدد بزرگ‌تر از صفر بنویسید.');
      else if (STOCK_IMPORT_INCOMING_KINDS.has(row.kind) && !unitCost) fail('قیمت واحد این ردیف خالی یا نادرست است؛ موجودی اولیه، خرید و تولید با بهای واحد (ریال) وارد انبار می‌شوند.');
      else if (row.kind === 'purchase' && !row.supplierId) fail('تأمین‌کنندهٔ این خرید مشخص نیست.');
      else if (row.kind === 'transfer' && !(row.toWarehouse ?? '').trim()) fail('انبار مقصد این انتقال مشخص نیست.');
      else if ((row.kind === 'sale' || row.kind === 'return') && !invoiceRef) fail('شمارهٔ فاکتور اکسل این ردیف خالی است.');
      else if (conversionSideOfKind(row.kind) && !invoiceRef) fail('شمارهٔ این تبدیل خالی است؛ ردیف‌های یک تبدیل در هر دو برگه یک شماره دارند.');
      else if (row.kind === 'sale' && !row.customerId) fail('مشتری این فاکتور مشخص نیست.');
      else if (row.kind === 'sale' && !unitPrice) fail(row.currency ? SALE_EURO_COLUMNS_MESSAGE : 'قیمت این ردیف فاکتور خالی یا نادرست است؛ یک عدد بزرگ‌تر از صفر (ریال) بنویسید.');
      // v12 colleague sales part B3: a euro line needs its rate and is worth the rial floor at it
      else if (saleLineRefusal(row, unitPrice)) fail(String(saleLineRefusal(row, unitPrice)));
      else if (row.kind !== 'sale' && row.leadId) fail('«شماره پرونده» فقط برای فاکتور فروش است.');
      else if (row.kind === 'opening' && isoDate !== OPENING_DAY_ISO) fail(`موجودی اولیه فقط با تاریخ ${faDate(OPENING_DAY_ISO)} ثبت می‌شود.`);
    }
    return { row, itemId: 0, isoDate, quantity, written: { quantity }, unitCost, unitPrice, outcome };
  });
}

/**
 * The opening of an item: only while the item has not moved (no live Kardex row but opening rows) and has no opening
 * voucher yet. Several opening rows of one item (one per warehouse) are fine; the day's voucher takes them all.
 */
async function postOpening(tx: DbExecutor, p: PreparedRow, options: StockImportOptions, defaultWarehouse: string): Promise<void> {
  await lockStockItems(tx, [p.itemId]);
  await FiscalPeriodService.assertOpen(p.isoDate, tx);
  const moved = await tx.execute(sql`
    SELECT to_char(MIN(t.date), 'YYYY-MM-DD') AS day FROM transactions t
     WHERE t.item_id = ${p.itemId} AND ${LEDGER_ROW_FILTER} AND NOT ${OPENING_KARDEX_ROW}`);
  const movedDay = (moved.rows?.[0] as { day?: string | null } | undefined)?.day;
  if (movedDay) {
    throw new ValidationError(`این کالا از ${faDate(movedDay)} در انبار گردش دارد؛ موجودی اولیه فقط برای کالایی ثبت می‌شود که هنوز گردشی ندارد. سندهای انبار پیشین این کالا را باطل کنید یا موجودی را با رسید وارد کنید.`);
  }
  // an old item can hold stock without Kardex rows (from before the Kardex backfill): an opening on top would part the
  // stock and its average cost from the Kardex
  // (the opening rows of other warehouses this import already wrote are on the Kardex)
  const held = await tx.execute(sql`
    SELECT (SELECT coalesce(sum(current_stock), 0) FROM item_warehouse_stocks WHERE item_id = ${p.itemId})
         - (SELECT coalesce(sum(CASE WHEN t.type = 'in' THEN t.quantity ELSE -t.quantity END), 0) FROM transactions t
             WHERE t.item_id = ${p.itemId} AND ${LEDGER_ROW_FILTER}) AS qty`);
  const heldQty = fin(String((held.rows?.[0] as { qty?: string | number } | undefined)?.qty ?? 0));
  if (!heldQty.isZero()) {
    throw new ValidationError(`این کالا ${toPersianDigits(heldQty.toString())} واحد موجودی دارد که در کاردکس نیست؛ موجودی اولیه از اکسل فقط برای کالایی با موجودی صفر ثبت می‌شود. موجودی ۱ فروردین این کالا را با دست ثبت کنید (انبارگردانی با تاریخ ۱۴۰۵/۰۱/۰۱) و ردیفش را از پرونده بردارید.`);
  }
  if ((await itemIdsWithOpeningVoucher(tx, [p.itemId])).size > 0) {
    throw new ValidationError('این کالا پیش‌تر سند افتتاحیهٔ موجودی دارد؛ موجودی اولیه دوباره ثبت نمی‌شود.');
  }
  await DocumentService.applyStockMovement(tx, {
    itemId: p.itemId,
    inOut: 'in',
    quantity: Number(p.quantity),
    price: p.unitCost ? priceInMainUnit(p.unitCost, p.written.quantity, p.quantity) : '0',
    date: p.isoDate,
    documentType: 'audit',
    documentRef: OPENING_KARDEX_REF,
    user: options.username || 'سیستم',
    targetLoc: (p.row.warehouse ?? '').trim() || defaultWarehouse,
    notes: OPENING_KARDEX_NOTES,
  });
}

async function refOf(tx: DbExecutor, docId: number): Promise<string> {
  const [doc] = await tx.select({ refNumber: documents.refNumber }).from(documents).where(eq(documents.id, docId));
  return doc?.refNumber ?? String(docId);
}

/**
 * The lines of one Excel invoice must be one invoice as a hand entry makes it: one day and one customer. Lines of another
 * day would otherwise be posted out of the day order.
 */
function assertOneInvoice(group: PreparedRow[]): void {
  const days = new Set(group.map(p => p.isoDate));
  const customers = new Set(group.map(p => p.row.customerId ?? 0));
  const leads = new Set(group.map(p => p.row.leadId ?? 0));
  if (days.size > 1) throw new ValidationError(`ردیف‌های فاکتور ${toPersianDigits(String(group[0].row.invoiceRef))} اکسل تاریخ‌های مختلف دارند (${[...days].map(faDate).join('، ')})؛ یک فاکتور یک تاریخ دارد.`);
  if (customers.size > 1) throw new ValidationError(`ردیف‌های فاکتور ${toPersianDigits(String(group[0].row.invoiceRef))} اکسل مشتری‌های مختلف دارند؛ یک فاکتور یک مشتری دارد.`);
  if (new Set(group.map(p => cleanPaperNumber(p.row.paperNumber)).filter(Boolean)).size > 1) throw new ValidationError(`فاکتور ${toPersianDigits(String(group[0].row.invoiceRef))} اکسل: ${PAPER_NUMBERS_DIFFER}.`);
  if (leads.size > 1) throw new ValidationError(`ردیف‌های فاکتور ${toPersianDigits(String(group[0].row.invoiceRef))} اکسل «شماره پرونده»های مختلف دارند؛ یک فاکتور حداکثر یک پرونده فروش را می‌بندد.`);
}

interface PostedDocument {
  refNumber: string;
  euroInvoice?: StockImportEuroInvoice | null;
  advances?: StockImportAdvance[];
}

/** One document of the warehouse form (or a sales invoice or return) from the rows that share it. */
async function postDocument(tx: DbExecutor, group: PreparedRow[], options: StockImportOptions, defaultWarehouse: string): Promise<PostedDocument> {
  const first = group[0];
  const kind = first.row.kind;
  const docType = DOC_TYPE_OF[kind] as string;
  const warehouseOf = (p: PreparedRow) => (p.row.warehouse ?? '').trim() || defaultWarehouse || undefined;
  const excelRef = (first.row.invoiceRef ?? '').trim();
  let returnOfDocumentId: number | undefined;
  if (kind === 'sale') {
    assertOneInvoice(group);
    await assertInvoiceMoney(tx, group.map(p => p.row));
    const recorded = await documentOfExcelRef(tx, excelRef);
    if (recorded) throw new ValidationError(`فاکتور ${toPersianDigits(excelRef)} اکسل پیش‌تر با شمارهٔ ${toPersianDigits(recorded.refNumber)} در برنامه ثبت شده است.`, undefined, 'HISTORY_IMPORT_INVOICE_RECORDED');
  }
  const lead = kind === 'sale' && first.row.leadId
    ? await lockLeadForImportedInvoice(tx, first.row.leadId, { customerId: first.row.customerId ?? null, excelRef })
    : null;
  if (kind === 'return') {
    const invoice = await documentOfExcelRef(tx, excelRef);
    if (!invoice) throw new ValidationError(`فاکتور ${toPersianDigits(excelRef)} اکسل در برنامه نیست؛ برگشت پس از ثبت فاکتورش وارد می‌شود.`, undefined, 'HISTORY_IMPORT_INVOICE_MISSING');
    returnOfDocumentId = await rialInvoiceForReturn(tx, invoice.id, excelRef);
  }
  const notes = stockImportNotes(kind === 'sale' || kind === 'return' ? `فاکتور ${excelRef}` : first.row.slipRef, group.map(p => p.row.description));
  const { docId } = await DocumentService.createDocumentWithDetails({
    docType,
    status: 'final',
    date: first.isoDate,
    // v12 colleague sales part B3: a euro invoice at its own rate
    ...invoiceMoneyOf(kind === 'sale' ? first.row : null),
    notes,
    location: warehouseOf(first),
    partyId: kind === 'purchase' ? first.row.supplierId ?? null : kind === 'sale' ? first.row.customerId ?? null : undefined,
    recipientPersonnelId: kind === 'consumption' ? first.row.recipientPersonnelId ?? null : undefined,
    returnOfDocumentId,
    ...(kind === 'sale' ? { paperNumber: group.map(p => p.row.paperNumber).find(n => cleanPaperNumber(n)) } : {}),
    items: group.map(p => ({
      itemId: p.itemId,
      ...p.written,
      ...(p.unitCost ? { unit_price: p.unitCost } : {}),
      ...(kind === 'sale' && p.unitPrice ? { unit_price: p.unitPrice } : {}),
      // request 10: the lines of one invoice may leave different warehouses (every other document has one); a row without one
      // names the default itself, or it would take the warehouse of the invoice's first row
      location: warehouseOf(p),
    })),
    user: options.username || 'سیستم',
    externalTx: tx,
  }, {
    userId: options.userId,
    allowBackdate: false,
    createdAudit: options.audit ? { actor: options.audit, note: `${DOC_TITLE_OF[kind]} از ورود سابقه اکسل` } : undefined,
  });
  if (kind === 'sale') await recordExcelRef(tx, excelRef, docId);
  // request 23: the user is not sure of this invoice's price, so its voucher waits for the approval of the invoice
  if (kind === 'sale' && group.some(p => p.row.awaitingApproval)) {
    const text = group.find(p => p.row.awaitingReason?.trim())?.row.awaitingReason;
    await setInvoiceAwaiting(tx, docId, { awaiting: true, text }, { ...options.audit, userId: options.userId, username: options.audit?.username ?? options.username });
  }
  if (lead) await closeLeadWithImportedInvoice(tx, lead, docId, { id: options.userId ?? null, name: options.username || 'سیستم' });
  // tool 6: a past supplier payment that names one of these numbers settles this receipt first
  const purchaseRefs = kind === 'purchase' ? purchaseRefKeys(first.row.slipRef) : [];
  let advances: StockImportAdvance[] = [];
  if (purchaseRefs.length > 0 && first.row.supplierId) {
    await tx.insert(historyImportPurchaseRefs)
      .values(purchaseRefs.map(excelRef => ({ documentId: docId, supplierId: first.row.supplierId!, excelRef })))
      .onConflictDoNothing();
    // request 18: a payment made before these goods came in settles their receipt now
    const settled = await settleReceiptFromAdvances(tx, { documentId: docId, refNumber: await refOf(tx, docId), supplierId: first.row.supplierId, refs: purchaseRefs },
      { userId: options.userId, username: options.audit?.username ?? options.username, userFullName: options.audit?.userFullName, req: options.audit?.req as TreasuryAuditActor['req'] });
    advances = settled.map(a => ({ slipRef: (first.row.slipRef ?? '').trim(), paymentNumber: a.transactionNumber, paymentDate: a.date, amount: a.amount, left: a.left }));
  }
  const amounts = kind === 'sale' && first.row.currency === 'EUR' ? await readDocumentPayableAndSettled(tx, docId) : null;
  return { refNumber: await refOf(tx, docId), euroInvoice: amounts && euroInvoiceSummary(group.map(p => p.row), amounts.payable), advances };
}

/** An «انتقال به نمایش» row, or the «انتقال» rows of one day, two warehouses and one slip number (request 10), as one transfer */
async function postTransfer(tx: DbExecutor, group: PreparedRow[], options: StockImportOptions, defaultWarehouse: string): Promise<PostedDocument> {
  const { row, isoDate } = group[0];
  const result = await recordWarehouseTransfer({
    fromLocation: (row.warehouse ?? '').trim() || defaultWarehouse,
    toLocation: (row.toWarehouse ?? '').trim(),
    lines: group.map(p => ({ itemId: p.itemId, ...p.written })),
    date: isoDate,
    notes: stockImportNotes(row.slipRef, group.map(p => p.row.description)),
    user: options.username || 'سیستم',
    allowBackdate: false,
    audit: { ...options.audit, userId: options.audit?.userId ?? options.userId, username: options.audit?.username ?? options.username },
    note: 'از ورود سابقه اکسل',
  }, tx);
  return { refNumber: result.refNumber };
}

/** The day's opening voucher, for every item that got opening rows on that day. */
async function issueOpeningVoucher(tx: DbExecutor, isoDate: string, itemIds: number[], options: StockImportOptions): Promise<string | null> {
  const voucher = await ItemOpeningService.issueImportOpeningVoucher(tx, itemIds, {
    userId: options.userId,
    username: options.username,
    date: isoToJalaliDate(isoDate).replace(/\//g, '-'),
    description: `سند افتتاحیه موجودی اولیه ${toPersianDigits(String(itemIds.length))} کالا از ورود سابقه اکسل`,
    referenceNumber: 'ورود سابقه اکسل',
  });
  return voucher ? String(voucher.voucherNumber ?? voucher.id) : null;
}

/** «ردیف‌های ۲، ۳ و ۴»; a long transfer names its first rows and how many more there are */
function rowsOfDocument(group: PreparedRow[]): string {
  const named = group.slice(0, group.length > 12 ? 5 : 12).map(q => faRow(q.row.rowNo)).join('، ');
  return `ردیف‌های ${named}${group.length > 12 ? ` و ${faRow(group.length - 5)} ردیف دیگر` : ''}`;
}

function markError(rows: PreparedRow[], message: string): void {
  for (const p of rows) {
    p.outcome.status = 'error';
    p.outcome.message = message;
  }
}

/** Each row's item by its code, with the rule of the item Excel import (exact code, else the one code equal but for letter
 * case, else the item that held this code before a code change). A code that names no item, or several, refuses its row.
 * The items stay locked for the import. */
async function resolveItems(tx: DbExecutor, rows: PreparedRow[]): Promise<PreparedRow[]> {
  const index = await ImportItemIndex.load(tx, rows.map(p => p.row.itemCode.trim()), []);
  return rows.filter(p => {
    const code = p.row.itemCode.trim();
    const found = index.findByCode(code);
    if (found.item) {
      p.itemId = found.item.id;
      return true;
    }
    p.outcome.status = 'error';
    if (found.ambiguous.length > 0) {
      p.outcome.message = `کد «${code}» به چند کالا می‌خورد (${found.ambiguous.join('، ')})؛ آن را به کد دقیق وصل کنید.`;
      p.outcome.unknownCode = code;
    } else {
      p.outcome.message = `کد «${code}» در برنامه نیست؛ آن را به کد کالای درست وصل کنید.`;
      p.outcome.unknownCode = code;
    }
    return false;
  });
}

/**
 * The permission each kind of row needs: what its hand form asks to record it final (the document's create permission, the
 * transfer form's `warehouse.transfer`, the item form's opening-stock permission).
 */
export const STOCK_IMPORT_KIND_PERMISSIONS: ReadonlyArray<readonly [StockImportKind, string | null]> = [
  ['opening', OPENING_STOCK_PERMISSION],
  ['purchase', permissionToCreateDocument({ docType: 'receipt', status: 'final' })],
  ['production', permissionToCreateDocument({ docType: 'production_receipt', status: 'final' })],
  ['consumption', permissionToCreateDocument({ docType: 'remittance', status: 'final' })],
  ['waste', permissionToCreateDocument({ docType: 'waste', status: 'final' })],
  ['transfer', 'warehouse.transfer'],
  ['conversion_out', CONVERSION_PERMISSIONS.out],
  ['conversion_in', CONVERSION_PERMISSIONS.in],
  ['sale', permissionToCreateDocument({ docType: 'invoice', status: 'final' })],
  ['return', permissionToCreateDocument({ docType: 'return', status: 'final' })],
];

async function postInOrder(tx: DbExecutor, attempt: RowAttempt, prepared: PreparedRow[], options: StockImportOptions, all: PreparedRow[]): Promise<{ euroInvoices: StockImportEuroInvoice[]; advances: StockImportAdvance[] }> {
  // the sales files, the items (`resolveItems`, level 40) and then the payments (80), all at once and before the first
  // document: the order the void of a document takes them in
  await lockLeadsOfImport(tx, prepared.flatMap(p => (p.row.kind === 'sale' && p.row.leadId ? [p.row.leadId] : [])));
  const ordered = chainedConversions(await inItemUnits(tx, await resolveItems(tx, prepared), (p, message) => markError([p], message)));
  await lockPurchaseAdvances(tx, ordered.flatMap(p => (p.row.kind === 'purchase' && p.row.supplierId ? [{ supplierId: p.row.supplierId, refs: purchaseRefKeys(p.row.slipRef) }] : [])));
  const defaultWarehouse = (await getDefaultWarehouseCode(tx)) ?? '';
  const booked = await bookedKeys(tx, ordered);
  const inFile = new Map<string, number>();
  const ready: PreparedRow[] = [];
  for (const p of ordered) {
    const key = stockImportDuplicateKey(p.isoDate, p.row, p.itemId, p.quantity);
    const seen = inFile.get(key);
    inFile.set(key, p.row.rowNo);
    if (!p.row.duplicateAccepted && (seen !== undefined || isBooked(booked, p))) {
      p.outcome.status = 'duplicate';
      p.outcome.message = seen !== undefined
        ? `این ردیف با ردیف ${faRow(seen)} همین پرونده یکی است (همان روز، نوع، کالا، تعداد و انبار).`
        : 'گردشی با همین روز، کالا، نوع و تعداد پیش‌تر در انبار ثبت شده است.';
      continue;
    }
    ready.push(p);
  }

  const done = new Set<PreparedRow>();
  const openingsByDay = new Map<string, PreparedRow[]>();
  const euroInvoices: StockImportEuroInvoice[] = [];
  const advances: StockImportAdvance[] = [];
  for (const p of ready) {
    if (done.has(p)) continue;
    const docKey = stockImportDocumentKey(p.isoDate, p.row);
    const group = docKey ? ready.filter(q => !done.has(q) && stockImportDocumentKey(q.isoDate, q.row) === docKey) : [p];
    for (const q of group) done.add(q);

    const forbidden = group.find(q => !options.allowedKinds.has(q.row.kind));
    if (forbidden) {
      const err = new ForbiddenError(`ثبت ${KIND_TITLE[p.row.kind]} مجوز همان فرم را می‌خواهد که شما ندارید.`, { kind: forbidden.row.kind }, 'HISTORY_IMPORT_KIND_FORBIDDEN');
      markError(group, err.message);
      continue;
    }
    if (group.some(q => q.row.leadId) && !options.mayLinkLeads) {
      const err = new ForbiddenError('وصل کردن فاکتور به پرونده فروش («شماره پرونده») مجوز مدیریت ارتباط با مشتری را می‌خواهد که شما ندارید؛ ستون را خالی بگذارید یا از مدیر بخواهید.', undefined, 'HISTORY_IMPORT_LEAD_FORBIDDEN');
      markError(group, err.message);
      continue;
    }
    if (p.row.kind === 'opening') {
      const result = await attempt(sp => postOpening(sp, p, options, defaultWarehouse));
      if (!result.ok) markError([p], result.message);
      else openingsByDay.set(p.isoDate, [...(openingsByDay.get(p.isoDate) ?? []), p]);
      continue;
    }
    // a row of the same conversion that is refused or waits for the user holds the whole conversion
    const waiting = conversionSideOfKind(p.row.kind) ? all.filter(q => !group.includes(q) && stockImportDocumentKey(q.isoDate, q.row) === docKey) : [];
    const result = await attempt((sp): Promise<PostedDocument> => {
      if (conversionSideOfKind(p.row.kind)) return postImportedConversion(sp, group, waiting, options);
      return p.row.kind === 'transfer' ? postTransfer(sp, group, options, defaultWarehouse) : postDocument(sp, group, options, defaultWarehouse);
    });
    if (!result.ok) {
      const rowsText = group.length > 1 ? ` (${rowsOfDocument(group)} در یک سند)` : '';
      markError(group, `${result.message}${rowsText}`);
      continue;
    }
    if (result.value.euroInvoice) euroInvoices.push(result.value.euroInvoice);
    if (options.mayReadTreasury) advances.push(...result.value.advances ?? []);
    if (options.commit) for (const q of group) q.outcome.created = [result.value.refNumber];
  }

  for (const [isoDate, rows] of openingsByDay) {
    const result = await attempt(sp => issueOpeningVoucher(sp, isoDate, [...new Set(rows.map(p => p.itemId))], options));
    if (!result.ok) markError(rows, `سند افتتاحیهٔ موجودی ${faDate(isoDate)} صادر نشد: ${result.message}`);
    else if (options.commit && result.value) for (const p of rows) p.outcome.created = [result.value];
  }
  return { euroInvoices, advances };
}

export async function importStockHistory(rows: StockImportRow[], options: StockImportOptions): Promise<StockImportResult> {
  const prepared = prepare(rows);
  const ordered = stockImportOrder(prepared.filter(p => p.outcome.status === 'ok'));

  // a post runs twice (a preview pass, then the real one), so the lists are the last pass's
  let euroInvoices: StockImportEuroInvoice[] = [];
  let advances: StockImportAdvance[] = [];
  await runImportRows({ commit: options.commit }, async (tx, attempt) => {
    ({ euroInvoices, advances } = await postInOrder(tx, attempt, ordered, options, prepared));
    return prepared.every(p => p.outcome.status === 'ok');
  });

  const outcomes = prepared.map(p => p.outcome).sort((a, b) => (a.sheet === b.sheet ? a.rowNo - b.rowNo : a.sheet < b.sheet ? -1 : 1));
  const count = (s: string) => outcomes.filter(o => o.status === s).length;
  const okCount = count('ok');
  // an invoice with a refused or doubtful line has no total to compare with the file yet
  const partial = new Set(prepared.filter(p => p.row.kind === 'sale' && p.outcome.status !== 'ok').map(p => String(p.row.invoiceRef ?? '')));
  const committed = options.commit && okCount === outcomes.length;
  if (!committed) for (const o of outcomes) delete o.created;
  return { committed, rows: outcomes, okCount, errorCount: count('error'), duplicateCount: count('duplicate'), euroInvoices: euroInvoices.filter(i => !partial.has(i.invoiceRef)), advances };
}

/** Tool 8, the first step of the stock import: the openings entered before the replay, and whether each can be taken back. */
export async function oldOpeningsBeforeReplay(): Promise<OldOpeningList> {
  return orm.transaction(async (tx) => {
    await lockHistoryImport(tx);
    return listOldOpenings(tx);
  });
}

/** Tool 8: takes back the chosen items' old openings and deletes their draft opening vouchers, all or nothing. */
export async function withdrawOpeningsBeforeReplay(
  itemIds: number[],
  actor: { userId?: number; username?: string; userFullName?: string; req?: unknown },
): Promise<OldOpeningWithdrawResult> {
  return idempotentTransaction(async (tx) => {
    await lockHistoryImport(tx);
    return withdrawOldOpenings(tx, itemIds, actor);
  });
}
