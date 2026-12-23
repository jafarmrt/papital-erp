import { and, eq, inArray } from 'drizzle-orm';
import type { DbExecutor } from '../../db/drizzle.js';
import { documentItems, items } from '../../db/schema.js';
import { fin, type DecimalValue } from '../../lib/financialDecimal.js';
import { netLineUnitPrice } from '../../lib/transactions/stockUnitPrice.js';
import { ValidationError } from '../../errors/customErrors.js';

/** Incoming documents that bring their own cost into stock (a sales return enters at the original invoice's cost) */
const COSTED_INCOMING_TYPES: ReadonlySet<string> = new Set(['receipt', 'purchase', 'production_receipt']);

/** Incoming documents whose zero-price line can be donated goods (a production receipt takes its cost from the project) */
const DONATED_LINE_TYPES: ReadonlySet<string> = new Set(['receipt', 'purchase']);

export interface IncomingCostLine {
  itemId: number | string;
  /** The line's net unit cost in IRR, as the stock movement records it */
  unitCostIrr: DecimalValue;
  /** The user confirmed that this line is donated goods */
  donated?: boolean | number | null;
}

export interface DonatedLineInput {
  itemId: number | string;
  quantity: DecimalValue;
  unitPrice: DecimalValue;
  discount?: DecimalValue | null;
  donated?: boolean | number | null;
}

const lineIsFree = (line: DonatedLineInput): boolean => !netLineUnitPrice(line.unitPrice, line.quantity, line.discount).isPositive();

/** A line of a receipt or purchase whose net price is zero */
export const isFreeIncomingLine = (docType: string, line: DonatedLineInput): boolean => DONATED_LINE_TYPES.has(docType) && lineIsFree(line);

/**
 * v12: the items whose «کالای اهدایی» an edit keeps when it says nothing about it: every line the item had was donated, and
 * the edit has no more free lines of it. Otherwise a priced line that loses its price, or a line added beside the donated
 * one, would take a mark nobody gave it.
 */
export function donatedItemsKept(
  docType: string, before: ReadonlyArray<{ itemId: number; donated: number }>,
  after: ReadonlyArray<Omit<DonatedLineInput, 'unitPrice'> & { unitPrice?: DecimalValue | null; unit_price?: DecimalValue | null }>,
): ReadonlySet<number> {
  const freeAfter = (itemId: number) => after.filter(line => Number(line.itemId) === itemId
    && isFreeIncomingLine(docType, { ...line, unitPrice: line.unit_price ?? line.unitPrice ?? 0 })).length;
  const linesOf = (itemId: number) => before.filter(line => line.itemId === itemId);
  return new Set(before.map(line => line.itemId)
    .filter(itemId => linesOf(itemId).every(line => line.donated === 1) && freeAfter(itemId) <= linesOf(itemId).length));
}

/** v12: the lines a user has to say are donated: priced zero on a receipt or purchase, and not said to be donated yet */
export const linesAwaitingDonatedConfirmation = <T extends DonatedLineInput>(docType: string, lines: readonly T[]): T[] =>
  lines.filter(line => !line.donated && isFreeIncomingLine(docType, line));

/**
 * v12: «کالای اهدایی» is said only of a zero-price line of a receipt or purchase; the same line with a price, or on another
 * document, is a mistake of the sender and is refused before anything is written.
 */
export function assertDonatedLinesAreFree(docType: string, lines: readonly DonatedLineInput[]): void {
  const donated = lines.filter(line => line.donated);
  if (donated.length === 0) return;
  if (!DONATED_LINE_TYPES.has(docType)) {
    throw new ValidationError('«کالای اهدایی» فقط برای ردیف رسید و خرید انبار است.', undefined, 'DONATED_LINE_DOCUMENT_TYPE');
  }
  const priced = donated.filter(line => !lineIsFree(line));
  if (priced.length === 0) return;
  throw new ValidationError(
    'ردیفی که «کالای اهدایی» است بها ندارد؛ یا بهای آن را صفر کنید یا گزینه «کالای اهدایی» را بردارید.',
    { itemIds: priced.map(line => Number(line.itemId)) }, 'DONATED_LINE_HAS_PRICE',
  );
}

/**
 * v9.0.453 (TD-906 / TD-916، یافته‌های P5-M04 و P5-P09 فاز ۵، تصمیم ت۲ الف): کالایی که هنوز میانگین موزون بها ندارد با بهای صفر
 * وارد انبار نمی‌شود؛ همان قاعده فرم هشدار نقطه سفارش (TD-830) اکنون در کارساز است، برای رسید و خرید قطعی، نهایی‌سازی آن‌ها
 * (تحویل سفارش تدارکات هم) و رسید تولید تحویل پروژه. پیش‌تر چنین ردیفی کالا را با بهای صفر وارد می‌کرد (کاردکس صفر، سند
 * حسابداری بی ردیف) و پس از آن هر فاکتور و حواله‌ای برای آن کالا ۴۲۲ «هنوز بهای تمام‌شده ندارد» می‌گرفت. ردیف بهای صفر کالایی
 * که میانگین دارد همان «کالای اهدایی» TD-268 است. کالاها پیش از این تابع قفل شده‌اند.
 *
 * v12 (rule 4.4 on the server): such a line of a receipt or purchase is accepted only when the user said it is donated
 * (`donated`). Before, only two forms of the app asked; a purchase order issued without a price entered the goods at zero
 * cost on delivery, with a donated-goods income and no payable to its supplier.
 */
export async function assertIncomingLinesHaveCost(tx: DbExecutor, docType: string, lines: IncomingCostLine[], purchaseOrder?: string | null): Promise<void> {
  if (!COSTED_INCOMING_TYPES.has(docType)) return;
  const zeroCostIds = [...new Set(lines
    .filter(line => !fin(line.unitCostIrr).isPositive())
    .map(line => Number(line.itemId))
    .filter(id => Number.isInteger(id) && id > 0))];
  if (zeroCostIds.length === 0) return;

  const rows = await tx
    .select({ id: items.id, code: items.code, name: items.name, weightedAverageCost: items.weightedAverageCost })
    .from(items)
    .where(and(inArray(items.id, zeroCostIds), eq(items.isDeleted, 0)));
  const namesOf = (list: typeof rows) => list.map(row => `«${row.name}» (${row.code})`).join('، ');
  const detailsOf = (list: typeof rows) => ({ items: list.map(row => ({ itemId: row.id, code: row.code, name: row.name })) });
  const withoutCost = rows.filter(row => !fin(row.weightedAverageCost).isPositive()).sort((a, b) => a.id - b.id);
  if (withoutCost.length === 0) {
    const unsaidIds = new Set(DONATED_LINE_TYPES.has(docType)
      ? lines.filter(line => !line.donated && !fin(line.unitCostIrr).isPositive()).map(line => Number(line.itemId))
      : []);
    const unsaid = rows.filter(row => unsaidIds.has(row.id)).sort((a, b) => a.id - b.id);
    if (unsaid.length === 0) return;
    throw new ValidationError(
      purchaseOrder
        ? `بهای ${namesOf(unsaid)} در سفارش «${purchaseOrder}» صفر است. اگر رایگان دریافت شده است، سفارش را در «خرید و تدارکات» با «تایید و تحویل به انبار» تحویل بگیرید و آنجا «کالای اهدایی» را بزنید؛ وگرنه سفارش را ابطال و با قیمت خرید دوباره صادر کنید.`
        : `بهای ${namesOf(unsaid)} صفر است. اگر رایگان دریافت شده است، گزینه «کالای اهدایی» را برای آن بزنید؛ وگرنه بهای خرید آن را وارد کنید.`,
      detailsOf(unsaid), 'ZERO_PRICE_NOT_DONATED',
    );
  }

  const names = namesOf(withoutCost);
  throw new ValidationError(
    `${withoutCost.length === 1 ? 'کالای' : 'کالاهای'} ${names} هنوز میانگین موزون بها ندارد و با بهای صفر وارد انبار نمی‌شود؛ ` +
    'چنین کالایی پس از ورود بی بها در هیچ فروش و حواله‌ای پذیرفته نمی‌شود. بهای واحد آن را وارد کنید.',
    detailsOf(withoutCost),
    'INCOMING_LINE_WITHOUT_COST'
  );
}

type FinalizedLine = Pick<typeof documentItems.$inferSelect, 'id' | 'itemId' | 'quantity' | 'unitPrice' | 'discount' | 'donated'>;

/**
 * The incoming lines of a draft that is being finalized: the goods the user confirms as donated now are marked on their lines,
 * in the caller's transaction, and then every line needs its cost.
 */
export async function acceptIncomingLines<T extends FinalizedLine>(
  tx: DbExecutor, document: { type: string; refNumber: string | null; procurementRequisitionId: number | null }, lines: readonly T[],
  unitCostIrrOf: (line: T) => DecimalValue, donatedItemIds: readonly number[] = [],
): Promise<void> {
  const donatedNow = new Set(linesAwaitingDonatedConfirmation(document.type, lines.map(line => ({ ...line, unitPrice: line.unitPrice ?? 0 })))
    .filter(line => donatedItemIds.includes(line.itemId)).map(line => line.id));
  if (donatedNow.size > 0) await tx.update(documentItems).set({ donated: 1 }).where(inArray(documentItems.id, [...donatedNow]));
  await assertIncomingLinesHaveCost(tx, document.type, lines.map(line => ({
    itemId: line.itemId, unitCostIrr: unitCostIrrOf(line), donated: line.donated === 1 || donatedNow.has(line.id),
  })), document.procurementRequisitionId ? document.refNumber : null);
}
