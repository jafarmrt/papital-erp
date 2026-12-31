import { asc, eq, inArray } from 'drizzle-orm';
import type { DbExecutor } from '../../../db/drizzle.js';
import { documentItems, documents, items, transactions } from '../../../db/schema.js';
import { NotFoundError, ValidationError } from '../../../errors/customErrors.js';
import {
  CONVERSION_MAX_LINES, CONVERSION_SIDE_TITLES, CONVERSION_TYPE, SHARE_TOTAL, splitConversionCost,
  type ConversionInput, type ConversionLineInput, type ConversionSide, type MadeLineInput,
} from '../../../lib/documents/itemConversion.js';
import { fin, type FinancialDecimal } from '../../../lib/financialDecimal.js';
import { deletedItemError } from '../../../lib/items/deletedItem.js';
import { money } from '../../../lib/money.js';
import { requireStorageDate } from '../../../lib/storageDate.js';
import { idempotentTransactionIn } from '../../../middleware/idempotency.js';
import { formatPersianNumber } from '../../../utils/persianNumber.js';
import { syncConversionVoucher } from '../../accounting/conversionVoucher.js';
import { FiscalPeriodService } from '../../accounting/fiscalPeriod.service.js';
import { linesInMainUnit, type EnteredAmounts } from '../../inventory/enteredUnits.js';
import { lockStockItems } from '../../inventory/stockItemLocks.js';
import { createWarehouseResolver } from '../../inventory/warehouseResolver.js';
import { logDocumentCreated, type DocumentAuditActor } from '../documentAudit.js';
import { DocumentRefNumberService } from '../documentRefNumber.service.js';
import { assertOutflowWithinSellable } from '../documentSellableGate.js';
import { DocumentStockEngine } from '../documentStockEngine.service.js';

/**
 * v12: conversion of goods («تبدیل کالا»). In one transaction the consumed goods leave the stock at their Kardex cost, and the
 * made ones come in at the sum of it and of an extra cost, split by quantity or by the shares the user typed; one number, one
 * day, one draft voucher (`conversionVoucher.ts`). Each part keeps the rules of every stock document: nothing leaves beyond
 * what is sellable or before the item's last movement, and one refused line records nothing.
 */
export interface ConversionActor {
  userId?: number;
  username: string;
  /** the user may record a stock document before the item's last movement; read from the role by the route, never from the body */
  allowBackdate: boolean;
  audit?: DocumentAuditActor & { req?: unknown };
  /** the end of the audit text, such as where the document came from */
  note?: string;
}

export interface RecordedConversion {
  documentId: number;
  refNumber: string;
  /** rials: the Kardex cost of the consumed goods with the extra cost */
  totalCost: string;
}

interface Line {
  itemId: number;
  quantity: FinancialDecimal;
  location: string;
  share: FinancialDecimal | null;
  entered?: EnteredAmounts;
}

const refuse = (message: string, code: string, details?: Record<string, unknown>) => new ValidationError(message, details, code);
const rowOf = (side: ConversionSide, place: number) => `ردیف ${formatPersianNumber(place + 1, 0)} «${CONVERSION_SIDE_TITLES[side]}»`;

function readLines(side: ConversionSide, input: ReadonlyArray<ConversionLineInput & Pick<MadeLineInput, 'share'>>, resolve: (raw: unknown) => string): Line[] {
  if (input.length === 0) throw refuse(`بخش «${CONVERSION_SIDE_TITLES[side]}» خالی است؛ دست‌کم یک کالا بنویسید.`, 'CONVERSION_SIDE_EMPTY', { side });
  if (input.length > CONVERSION_MAX_LINES) throw refuse(`هر بخش تبدیل حداکثر ${formatPersianNumber(CONVERSION_MAX_LINES, 0)} ردیف دارد.`, 'CONVERSION_TOO_MANY_LINES', { side });
  return input.map((line, place) => {
    const quantity = fin(line.quantity).round(4);
    if (!quantity.isPositive()) throw refuse(`تعداد ${rowOf(side, place)} باید بزرگ‌تر از صفر باشد.`, 'CONVERSION_QUANTITY', { side, place });
    const share = line.share === undefined || line.share === null || line.share === '' ? null : fin(line.share);
    return { itemId: line.itemId, quantity, location: resolve(line.location), share };
  });
}

/** The lines written in the second unit of their items, in the main one (the items are locked) */
async function inMainUnit(tx: DbExecutor, lines: Line[], input: readonly ConversionLineInput[], way: 'out' | 'in', date: string): Promise<Line[]> {
  const written = lines.map((line, place) => ({ itemId: line.itemId, quantity: line.quantity, location: line.location, enteredUnit: input[place].enteredUnit, enteredRatio: input[place].enteredRatio }));
  const turned = await linesInMainUnit(tx, written, { date, way, warehouseOf: line => line.location });
  return lines.map((line, place) => {
    const main = turned.get(place);
    return main ? { ...line, quantity: fin(main.quantity), entered: main.entered } : line;
  });
}

/** What each made line weighs in the split of the cost: its share when the user typed the shares, else its quantity */
function weightsOf(made: readonly Line[]): FinancialDecimal[] {
  const shares = made.flatMap(line => (line.share === null ? [] : [line.share]));
  if (shares.length === 0) return made.map(line => line.quantity);
  if (shares.length !== made.length) throw refuse('سهم بها را برای همهٔ کالاهای ساخته‌شده بنویسید یا برای هیچ‌کدام.', 'CONVERSION_SHARES');
  if (shares.some(share => !share.isPositive())) throw refuse('سهم بهای هر کالای ساخته‌شده باید بزرگ‌تر از صفر باشد.', 'CONVERSION_SHARES');
  const total = shares.reduce((sum, share) => sum.add(share), fin(0));
  if (!total.equals(SHARE_TOTAL)) {
    throw refuse(`جمع سهم‌های بها ${formatPersianNumber(total.toNumber(), 4)} درصد است و باید ${formatPersianNumber(SHARE_TOTAL, 0)} باشد.`, 'CONVERSION_SHARES', { total: total.toString() });
  }
  return shares;
}

async function assertKnownItems(tx: DbExecutor, consumed: readonly Line[], made: readonly Line[]): Promise<Map<number, string>> {
  const ids = [...new Set([...consumed, ...made].map(line => line.itemId))];
  const rows = await tx.select({ id: items.id, code: items.code, name: items.name, isDeleted: items.isDeleted }).from(items).where(inArray(items.id, ids)).orderBy(asc(items.id));
  const known = new Map(rows.map(row => [row.id, row]));
  const missing = ids.find(id => !known.has(id));
  if (missing !== undefined) throw new NotFoundError(`کالا با شناسه ${formatPersianNumber(missing, 0)} یافت نشد.`);
  const deleted = rows.find(row => row.isDeleted === 1);
  if (deleted) throw deletedItemError(deleted);
  const consumedIds = new Set(consumed.map(line => line.itemId));
  const both = rows.find(row => consumedIds.has(row.id) && made.some(line => line.itemId === row.id));
  if (both) throw refuse(`کالای «${both.name}» (${both.code}) در هر دو بخش آمده است؛ یک کالا به خودش تبدیل نمی‌شود.`, 'CONVERSION_SAME_ITEM', { itemId: both.id });
  return new Map(rows.map(row => [row.id, `«${row.name}» (${row.code})`]));
}

/** The unit cost each made line comes in at; four decimals, as the Kardex keeps it */
function madeUnitCosts(made: readonly Line[], total: FinancialDecimal, names: ReadonlyMap<number, string>): FinancialDecimal[] {
  return splitConversionCost(total, weightsOf(made)).map((cost, place) => {
    const unitCost = cost.divide(made[place].quantity).round(4);
    if (!unitCost.isPositive()) throw refuse(`بهای هر واحد ${names.get(made[place].itemId) ?? ''} صفر می‌شود؛ تعداد یا سهم بهای آن را درست کنید.`, 'CONVERSION_NO_COST', { itemId: made[place].itemId });
    return unitCost;
  });
}

async function record(tx: DbExecutor, input: ConversionInput, actor: ConversionActor): Promise<RecordedConversion> {
  const date = requireStorageDate(input.date, 'تاریخ تبدیل');
  if (!date) throw refuse('تاریخ تبدیل خالی است.', 'CONVERSION_DATE');
  const extraCost = fin(input.extraCost || 0).round(4);
  if (extraCost.isNegative()) throw refuse('هزینهٔ جانبی نمی‌تواند منفی باشد.', 'CONVERSION_EXTRA_COST');
  const resolve = await createWarehouseResolver(tx);
  const sentOut = readLines('out', input.consumed.map(({ itemId, quantity, location }) => ({ itemId, quantity, location })), resolve);
  const sentIn = readLines('in', input.made, resolve);
  weightsOf(sentIn);

  // the order of every stock document: the items by id, then the fiscal year, the number, the document
  await lockStockItems(tx, [...sentOut, ...sentIn].map(line => line.itemId));
  const consumed = await inMainUnit(tx, sentOut, input.consumed, 'out', date);
  const made = await inMainUnit(tx, sentIn, input.made, 'in', date);
  const names = await assertKnownItems(tx, consumed, made);
  await FiscalPeriodService.assertOpen(date, tx);
  await assertOutflowWithinSellable(tx, consumed.map(line => ({ itemId: line.itemId, quantity: line.quantity.toString(), location: line.location })), {});
  const { refNumber, refFiscalYear } = await DocumentRefNumberService.assignDocumentRefNumber(tx, CONVERSION_TYPE, date, input.refNumber || undefined);
  const [doc] = await tx.insert(documents).values({
    type: CONVERSION_TYPE, refNumber, refFiscalYear, date, user: actor.username, notes: (input.notes ?? '').trim(), status: 'final', currency: 'IRR', attachments: [], isDeleted: 0,
    conversionExtraCost: money(extraCost),
  }).returning({ id: documents.id });

  const move = async (side: ConversionSide, line: Line, price: FinancialDecimal) => {
    const { transactionId } = await DocumentStockEngine.applyStockMovement(tx, {
      itemId: line.itemId, documentId: doc.id, inOut: side, quantity: line.quantity.toNumber(), price, date, documentType: CONVERSION_TYPE, documentRef: refNumber,
      user: actor.username, targetLoc: line.location, allowBackdate: actor.allowBackdate,
    });
    const [row] = await tx.select({ unitPrice: transactions.unitPrice, totalPrice: transactions.totalPrice }).from(transactions).where(eq(transactions.id, transactionId));
    await tx.insert(documentItems).values({
      documentId: doc.id, itemId: line.itemId, quantity: line.quantity.toNumber(), unitPrice: money(row.unitPrice ?? 0), discount: money(0), location: line.location, conversionSide: side, ...line.entered,
    });
    return fin(row.totalPrice ?? 0);
  };
  let total = extraCost;
  for (const line of consumed) total = total.add(await move('out', line, fin(0)));
  const unitCosts = madeUnitCosts(made, total, names);
  for (const [place, line] of made.entries()) await move('in', line, unitCosts[place]);

  await syncConversionVoucher(doc.id, { userId: actor.userId, username: actor.username }, tx);
  await logDocumentCreated(tx, actor.audit ?? { userId: actor.userId, username: actor.username }, doc.id, { note: actor.note ?? '' });
  return { documentId: doc.id, refNumber, totalCost: total.toString() };
}

export class ItemConversionService {
  /** Records a conversion; inside the caller's transaction when one is passed (the Excel import), as a savepoint of it */
  static async record(input: ConversionInput, actor: ConversionActor, externalTx?: DbExecutor): Promise<RecordedConversion> {
    return idempotentTransactionIn(externalTx, tx => record(tx, input, actor));
  }
}
