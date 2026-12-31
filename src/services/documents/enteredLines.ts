import { eq } from 'drizzle-orm';
import type { DbExecutor } from '../../db/drizzle.js';
import { documentItems } from '../../db/schema.js';
import { ValidationError } from '../../errors/customErrors.js';
import { PURCHASE_RETURN_TYPE } from '../../lib/documents/purchaseReturn.js';
import { fin } from '../../lib/financialDecimal.js';
import { money } from '../../lib/money.js';
import { UNIT_PRICE_PLACES } from '../../lib/units/secondUnit.js';
import { linesInMainUnit, recordedLinesInMainUnit, turnedPrice, type EnteredAmounts, type MovedStock } from '../inventory/enteredUnits.js';
import { createWarehouseResolver } from '../inventory/warehouseResolver.js';
import { stockDirectionOf } from './documentRecordRule.js';
import type { DocumentLineItemInput } from './types.js';

/** The stock the lines of a final document move; a sales return is measured with its invoice, not with the stock */
async function movedStock(tx: DbExecutor, docType: string, location: string, date: string): Promise<MovedStock<{ location?: string | null }> | null> {
  if (docType === 'return') return null;
  const resolve = await createWarehouseResolver(tx);
  return { date, way: stockDirectionOf(docType), warehouseOf: line => resolve(line.location || location || '') };
}

/**
 * v12 (request 7): the lines of a document in the main unit of their items, with their amounts (quantity × price) unchanged.
 * Called first in the document's transaction, after the items are locked, so every rule below sees the quantity that moves.
 */
export async function documentLinesInMainUnit(
  tx: DbExecutor, docType: string, lines: DocumentLineItemInput[], at: { location: string; date: string; final: boolean },
): Promise<DocumentLineItemInput[]> {
  if (!Array.isArray(lines) || !lines.some(line => line.enteredUnit?.trim())) return lines;
  if (docType === PURCHASE_RETURN_TYPE) {
    throw new ValidationError('برگشت به تأمین‌کننده با واحد اصلی کالا ثبت می‌شود.', undefined, 'LINE_UNIT_DOCUMENT_TYPE');
  }
  const turned = await linesInMainUnit(tx, lines, at.final ? await movedStock(tx, docType, at.location, at.date) : null);
  return lines.map((line, place) => {
    const main = turned.get(place);
    if (!main) return line;
    const { unit_price, unitPrice, price, ...rest } = line;
    const sent = unit_price ?? unitPrice ?? price;
    return { ...rest, quantity: main.quantity, ...(sent === undefined ? {} : { unit_price: turnedPrice(sent, main) }), entered: main.entered };
  });
}

/**
 * The lines of a draft on the day it becomes final (the items are locked): what was written in a second unit is turned again
 * beside the stock it finds now, with the ratio kept on the line; the amount of the line stays. Changed lines are saved.
 */
export async function draftLinesInMainUnit<L extends typeof documentItems.$inferSelect>(tx: DbExecutor, docType: string, lines: L[], date: string): Promise<L[]> {
  if (!lines.some(line => line.enteredUnit)) return lines;
  const moved = await movedStock(tx, docType, '', date);
  if (!moved) return lines;
  const turned = await recordedLinesInMainUnit(tx, lines, moved);
  const out: L[] = [];
  for (const [place, line] of lines.entries()) {
    const quantity = turned.get(place);
    if (!quantity || quantity.equals(line.quantity)) {
      out.push(line);
      continue;
    }
    const unitPrice = fin(line.unitPrice).multiply(line.quantity).divide(quantity, UNIT_PRICE_PLACES);
    const change = { quantity: quantity.toNumber(), unitPrice: money(unitPrice) };
    await tx.update(documentItems).set(change).where(eq(documentItems.id, line.id));
    out.push({ ...line, ...change });
  }
  return out;
}

/** The columns of a document line that keep what was written in the second unit */
export const enteredColumns = (line: { entered?: EnteredAmounts }): Partial<EnteredAmounts> => line.entered ?? {};
