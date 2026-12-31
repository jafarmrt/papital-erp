import type { DbExecutor } from '../../db/drizzle.js';
import { ValidationError } from '../../errors/customErrors.js';
import { conversionSideOfKind, stockImportNotes, type StockImportRow } from '../../lib/historyImport/stockHistoryImport.js';
import { CONVERSION_TITLE } from '../../lib/documents/itemConversion.js';
import { isoToJalaliDate, toPersianDigits } from '../../utils.js';
import type { DocumentAuditActor } from '../documents/documentAudit.js';
import { ItemConversionService } from '../documents/itemConversion/itemConversion.service.js';

/**
 * v12: the «تبدیل» rows of the two warehouse sheets («خروج دستی» what was consumed, «ورود به انبار» what was made) that share a
 * number and a day are one conversion of goods, recorded as the window of the stock documents page records it. The made goods
 * take the cost of the consumed ones by quantity; what the sheet says about their cost is not read.
 */
export interface ConversionImportLine {
  row: StockImportRow;
  itemId: number;
  isoDate: string;
  written: { quantity: string; enteredUnit?: string };
}

const titleOf = (line: ConversionImportLine) => `تبدیل شمارهٔ ${toPersianDigits(String(line.row.invoiceRef ?? ''))} در ${toPersianDigits(isoToJalaliDate(line.isoDate))}`;

/** Why the rows of one conversion cannot be recorded, or null: a side is missing, or a row of it (`others`) is not ready */
export function conversionGroupRefusal(group: readonly ConversionImportLine[], others: readonly ConversionImportLine[]): string | null {
  if (others.length > 0) {
    return `${titleOf(group[0])} یک‌جا ثبت می‌شود و ردیف ${others.map(line => toPersianDigits(String(line.row.rowNo))).join('، ')} آن آماده نیست؛ اول آن را درست کنید.`;
  }
  const has = (side: 'out' | 'in') => group.some(line => conversionSideOfKind(line.row.kind) === side);
  if (!has('in')) return `${titleOf(group[0])} کالای ساخته‌شده ندارد؛ آن را در «ورود به انبار» با نوع «تبدیل» و همین شماره و تاریخ بنویسید.`;
  if (!has('out')) return `${titleOf(group[0])} کالای مصرف‌شده ندارد؛ آن را در «خروج دستی» با نوع «تبدیل» و همین شماره و تاریخ بنویسید.`;
  return null;
}

export async function postImportedConversion(
  tx: DbExecutor, group: readonly ConversionImportLine[], others: readonly ConversionImportLine[], options: { userId?: number; username?: string; audit?: DocumentAuditActor & { req?: unknown } },
): Promise<{ refNumber: string }> {
  const refusal = conversionGroupRefusal(group, others);
  if (refusal) throw new ValidationError(refusal, undefined, 'HISTORY_IMPORT_CONVERSION_INCOMPLETE');
  const side = (wanted: 'out' | 'in') => group.filter(line => conversionSideOfKind(line.row.kind) === wanted)
    .map(line => ({ itemId: line.itemId, ...line.written, location: (line.row.warehouse ?? '').trim() || null }));
  return ItemConversionService.record({
    date: group[0].isoDate,
    notes: stockImportNotes(group[0].row.invoiceRef, group.map(line => line.row.description)),
    consumed: side('out'),
    made: side('in'),
  }, {
    userId: options.userId, username: options.username || 'سیستم', allowBackdate: false, audit: options.audit, note: `${CONVERSION_TITLE} از ورود سابقه اکسل`,
  }, tx);
}
