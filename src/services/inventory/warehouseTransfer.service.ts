import { inArray } from 'drizzle-orm';
import { type DbExecutor } from '../../db/drizzle.js';
import { documentItems, documents, items, transactions } from '../../db/schema.js';
import { AppError, InsufficientStockError, NotFoundError, ValidationError } from '../../errors/customErrors.js';
import { logActivity } from '../../lib/auditLogger.js';
import { businessTodayIsoDate } from '../../lib/businessClock.js';
import { fin, type FinancialDecimal } from '../../lib/financialDecimal.js';
import type { RecordedTransfer, TransferInput, TransferLineInput } from '../../lib/inventory/warehouseTransfer.js';
import { deletedItemError } from '../../lib/items/deletedItem.js';
import { money } from '../../lib/money.js';
import { nextVersion } from '../../lib/occHelper.js';
import { requireStorageDate } from '../../lib/storageDate.js';
import { idempotentTransactionIn } from '../../middleware/idempotency.js';
import { formatPersianNumber, toPersianDigits } from '../../utils/persianNumber.js';
import { DocumentRefNumberService } from '../documents/documentRefNumber.service.js';
import { linesInMainUnit } from './enteredUnits.js';
import { ItemWarehouseStockService, type StockSnapshot, type WarehouseInfo } from './itemWarehouseStock.service.js';
import { lockStockItems } from './stockItemLocks.js';
import { assertStockMovementDate } from './stockMovementDate.js';
import { assertTransferKeepsReservations } from './transferReservations.js';

/** نوع سند حواله انتقال بین انبارها (documents.type و transactions.document_type) */
export const TRANSFER_DOCUMENT_TYPE = 'transfer';

export interface TransferActor {
  /** the name on the document and its Kardex rows */
  user?: string;
  /** v8.0.4 (TD-257): کاربر مجوز «ثبت سند انبار با تاریخ گذشته» دارد (بررسی در مسیر، هرگز از بدنه درخواست) */
  allowBackdate?: boolean;
  /** who the activity log names; without it (an internal call) no row is written */
  audit?: { req?: unknown; userId?: number; username?: string; userFullName?: string };
  /** where the transfer came from, for the activity log */
  note?: string;
}

type SingleTransfer = Omit<TransferInput, 'lines'> & TransferLineInput;
export type TransferParams = (TransferInput | SingleTransfer) & TransferActor;

interface MovedLine {
  itemId: number;
  quantity: FinancialDecimal;
  entered?: { enteredQuantity: number; enteredUnit: string; enteredRatio: number };
}

type TransferItem = typeof items.$inferSelect;

const labelOf = (item: TransferItem) => `«${item.name}» (${item.code})`;
const fa = (quantity: FinancialDecimal | number) => formatPersianNumber(fin(quantity).toNumber(), 4);

/** انبار فعال انتقال (کد، نام یا شناسه)؛ ناشناخته یا غیرفعال ۴۲۲ با نام طرف انتقال (v9.0.81، TD-494) */
async function resolveTransferWarehouse(tx: DbExecutor, raw: string, side: 'مبدأ' | 'مقصد') {
  try {
    return await ItemWarehouseStockService.resolveWarehouse(tx, raw);
  } catch (err) {
    if (err instanceof AppError && err.statusCode === 422) {
      throw new ValidationError(`انبار ${side} انتقال («${raw}») تعریف نشده یا غیرفعال است.`, { field: side === 'مبدأ' ? 'fromLocation' : 'toLocation', value: raw });
    }
    throw err;
  }
}

async function transferItems(tx: DbExecutor, ids: readonly number[]): Promise<Map<number, TransferItem>> {
  const rows = await tx.select().from(items).where(inArray(items.id, [...ids]));
  const known = new Map(rows.map(row => [row.id, row]));
  for (const id of ids) {
    const item = known.get(id);
    if (!item) throw new NotFoundError(`کالا با شناسه ${id} یافت نشد.`);
    if (item.isDeleted === 1) throw deletedItemError(item); // v11 phase 6.1j (N3)
  }
  return known;
}

/** What the lines take of each item together, by item id */
function totalsOf(lines: readonly MovedLine[]): Map<number, FinancialDecimal> {
  const totals = new Map<number, FinancialDecimal>();
  for (const line of lines) totals.set(line.itemId, (totals.get(line.itemId) ?? fin(0)).add(line.quantity));
  return totals;
}

/** One short item refuses the whole transfer, and every short one is named, so a list of goods is put right at once */
function assertSourceHolds(from: WarehouseInfo, known: ReadonlyMap<number, TransferItem>, totals: ReadonlyMap<number, FinancialDecimal>, stocks: ReadonlyMap<number, StockSnapshot>): void {
  const short = [...totals].flatMap(([itemId, wanted]) => {
    const held = stocks.get(itemId)?.byCode[from.code] ?? 0;
    return wanted.greaterThan(held) ? [{ item: known.get(itemId) as TransferItem, held, wanted }] : [];
  });
  if (short.length === 0) return;
  throw new InsufficientStockError(
    `موجودی انبار مبدأ («${from.name || from.code}») برای ${short.map(s => `کالای ${labelOf(s.item)} کافی نیست: موجودی ${fa(s.held)}، درخواست ${fa(s.wanted)}`).join('؛ ')}. هیچ ردیفی از این حواله ثبت نشد.`,
    { items: short.map(s => ({ itemId: s.item.id, code: s.item.code, stock: s.held, requested: s.wanted.toNumber() })) },
  );
}

/**
 * v9.0.80 (TD-489، تصمیم ت۲ الف): هر انتقال یک سند «حواله انتقال» است — نوع transfer با شماره سری خودش (همان قاعده شماره
 * دستی و تکراری اسناد)، و برای هر کالا یک ردیف با بهای کاردکس و انبار مبدأ و دو ردیف کاردکس با document_id؛ با ابطال سند
 * (deleteDocument) همه ردیف‌ها با هم و فقط از نظر مقدار برمی‌گردند.
 *
 * v12 (request 10): one transfer takes any number of goods. Everything is checked for all of them before anything is written,
 * and all of it is one transaction, so it is recorded whole or not at all.
 */
export async function recordWarehouseTransfer(params: TransferParams, executor?: DbExecutor): Promise<RecordedTransfer> {
  const written: TransferLineInput[] = 'lines' in params
    ? params.lines
    : [{ itemId: params.itemId, quantity: params.quantity, enteredUnit: params.enteredUnit, enteredRatio: params.enteredRatio }];
  if (written.length === 0) throw new ValidationError('حواله انتقال کالایی ندارد؛ دست‌کم یک کالا بنویسید.', undefined, 'TRANSFER_EMPTY');
  if (written.some(line => !fin(line.quantity).round(4).isPositive())) throw new ValidationError('مقدار انتقال باید بزرگتر از صفر باشد.');
  if (params.fromLocation === params.toLocation) throw new ValidationError('مبدأ و مقصد انتقال نمی‌توانند یکسان باشند.');

  // v9.0.79 (TD-483): تاریخ شمسی یا میلادی به ISO؛ نامعتبر ۴۲۲ (پیش‌تر متن غیرتاریخ خطای ۵۰۰ پایگاه‌داده می‌داد)
  const date = params.date ? requireStorageDate(params.date, 'تاریخ انتقال') : await businessTodayIsoDate();
  const operatorName = params.user || 'سیستم';

  // v11 history import: inside the import's transaction when one is passed (a savepoint of it)
  return idempotentTransactionIn(executor, async (tx) => {
    // the order of every stock document: the items by id, then the number and the document
    const itemIds = [...new Set(written.map(line => line.itemId))].sort((a, b) => a - b);
    await lockStockItems(tx, itemIds);
    const known = await transferItems(tx, itemIds);

    // v9.0.81 (TD-494): انبار مبدأ و مقصد با resolver مشترک (کد یا نام، بی‌توجه به حروف بزرگ و کوچک، فقط انبار فعال)
    const from = await resolveTransferWarehouse(tx, params.fromLocation, 'مبدأ');
    const to = await resolveTransferWarehouse(tx, params.toLocation, 'مقصد');
    if (from.id === to.id) throw new ValidationError(`مبدأ و مقصد انتقال یک انبار است («${from.name || from.code}»).`);

    const turned = await linesInMainUnit(tx, written, { date, way: 'out', warehouseOf: () => from.code });
    const lines: MovedLine[] = written.map((line, place) => {
      const main = turned.get(place);
      return main ? { itemId: line.itemId, quantity: fin(main.quantity), entered: main.entered } : { itemId: line.itemId, quantity: fin(line.quantity).round(4) };
    });
    const totals = totalsOf(lines);
    const stocks = await ItemWarehouseStockService.getStocksForItems(tx, itemIds);
    assertSourceHolds(from, known, totals, stocks);
    for (const itemId of itemIds) {
      const item = known.get(itemId) as TransferItem;
      const quantity = (totals.get(itemId) as FinancialDecimal).toNumber();
      // v11 phase 6.1j (S4): the source keeps what the sales proformas taking from it reserve
      await assertTransferKeepsReservations(tx, {
        itemId, itemLabel: labelOf(item), unit: item.unit || 'عدد', from: { code: from.code, name: from.name || from.code },
        sourceStock: stocks.get(itemId)?.byCode[from.code] ?? 0, quantity,
      });
      // v8.0.4 (TD-257): تاریخ انتقال نه پیش از آخرین گردش کالا، مگر با مجوز و موجودی کافی انبار مبداء تا آن تاریخ و پس از آن
      await assertStockMovementDate(tx, {
        itemId, itemLabel: labelOf(item), date, inOut: 'out', quantity, warehouseId: from.id, warehouseName: from.name || from.code, allowBackdate: params.allowBackdate === true,
      });
    }

    const { refNumber, refFiscalYear } = await DocumentRefNumberService.assignDocumentRefNumber(tx, TRANSFER_DOCUMENT_TYPE, date, params.refNumber);
    const notes = params.notes?.trim() || `انتقال از «${from.name || from.code}» به «${to.name || to.code}»`;
    const [doc] = await tx.insert(documents).values({
      type: TRANSFER_DOCUMENT_TYPE, refNumber, refFiscalYear, date, user: operatorName, notes, status: 'final', currency: 'IRR', attachments: [], isDeleted: 0,
    }).returning({ id: documents.id });

    for (const line of lines) {
      const quantity = line.quantity.toNumber();
      const unitPrice = money((known.get(line.itemId) as TransferItem).weightedAverageCost);
      // v7.0.48 (TD-214): current_stock را تریگر پایگاه‌داده از item_warehouse_stocks می‌نویسد
      await ItemWarehouseStockService.applyMovement(tx, { itemId: line.itemId, warehouse: from, inOut: 'out', quantity });
      await ItemWarehouseStockService.applyMovement(tx, { itemId: line.itemId, warehouse: to, inOut: 'in', quantity });
      await tx.insert(documentItems).values({
        documentId: doc.id, itemId: line.itemId, quantity, unitPrice, discount: money(0), location: from.code, ...line.entered,
      });
      await tx.insert(transactions).values(([['out', from], ['in', to]] as const).map(([type, warehouse]) => ({
        itemId: line.itemId, documentId: doc.id, type, quantity, unitPrice, totalPrice: money(unitPrice.multiply(quantity)), date,
        documentType: TRANSFER_DOCUMENT_TYPE, documentRef: refNumber, location: warehouse.code, notes, createdBy: operatorName, isDeleted: 0,
      })));
    }
    for (const itemId of itemIds) {
      await tx.update(items).set({ version: nextVersion((known.get(itemId) as TransferItem).version) }).where(inArray(items.id, [itemId]));
    }

    const recorded: RecordedTransfer = {
      success: true, transferDocId: doc.id, refNumber, fromLocation: from.code, toLocation: to.code,
      lines: lines.map(line => ({ itemId: line.itemId, quantity: line.quantity.toNumber() })),
    };
    if (params.audit) {
      await logActivity({
        tx,
        req: params.audit.req,
        userId: params.audit.userId,
        username: params.audit.username,
        userFullName: params.audit.userFullName,
        action: 'CREATE',
        entity: 'حواله انتقال انبار',
        entityId: String(doc.id),
        description: `ثبت حواله انتقال ${toPersianDigits(refNumber)}${params.note ? ` ${params.note}` : ''}: ${lines.length === 1 ? `${fa(lines[0].quantity)} ${known.get(lines[0].itemId)?.unit || 'عدد'} کالا` : `${fa(lines.length)} ردیف کالا`} از انبار «${from.name || from.code}» به انبار «${to.name || to.code}»`,
        details: recorded,
      });
    }
    return recorded;
  });
}
