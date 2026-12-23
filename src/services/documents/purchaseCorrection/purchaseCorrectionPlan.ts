import { AppError, ConflictError } from '../../../errors/customErrors.js';
import type { PriceShareUse } from '../../../lib/accounting/priceShare.js';
import type { PurchaseCorrectionLineInput } from '../../../lib/documents/purchaseCorrection.js';
import { fin, type FinancialDecimal } from '../../../lib/financialDecimal.js';
import { splitPriceDifference, type PriceDifferenceSplit, type PriceFlowRow, type PriceFlowShare } from '../../inventory/priceDifferenceFlow.js';
import { lineCostInRials } from '../../inventory/priceFlowRows.js';
import type { CorrectionLineState, CorrectionState } from './purchaseCorrectionState.js';

/**
 * v12: what a correction of purchase prices changes, worked out before anything is written; the preview and the record use
 * the same plan. For each line: the new net against the one now is the supplier's part (in the document's currency), and the
 * cost of the goods moves from what the books hold now to the new one. A line without a price entered at the average cost of
 * its day against «درآمد کالای اهدایی»; that value (with its share of the corrections of other receipts) counts as its cost
 * until it gets a price.
 */
export interface PlannedLine {
  line: CorrectionLineState;
  unitPrice: FinancialDecimal;
  discount: FinancialDecimal;
  donated: boolean;
  /** in the currency of the document */
  amount: FinancialDecimal;
  /** in rials: the change of the goods' cost, the part of it still in stock, and what each use of the goods that left takes */
  goods: FinancialDecimal;
  stock: FinancialDecimal;
  uses: ReadonlyMap<PriceShareUse, FinancialDecimal>;
  shares: readonly PriceFlowShare[];
  /** what the average cost of the item moves by when no goods are in stock: the next goods at the average of their day enter with it */
  average: FinancialDecimal;
  /** set by `planCorrection`: that average, for the `value` row of an item with no goods in stock; else null */
  averageOfNone: FinancialDecimal | null;
  /** the change of the donated goods' income */
  donatedIncome: FinancialDecimal;
}

export interface PlannedItem {
  itemId: number;
  itemName: string;
  unit: string;
  stockQuantity: FinancialDecimal;
  averageBefore: FinancialDecimal;
  averageAfter: FinancialDecimal;
}

export interface CorrectionPlan {
  lines: PlannedLine[];
  items: PlannedItem[];
  amount: FinancialDecimal;
  goods: FinancialDecimal;
  stock: FinancialDecimal;
  uses: Map<PriceShareUse, FinancialDecimal>;
  donatedIncome: FinancialDecimal;
}

/** The live stock and average cost of an item with its Kardex, read under its lock */
export interface ItemBooks { stock: FinancialDecimal; average: FinancialDecimal; flow: readonly PriceFlowRow[] }

const refuse = (message: string, code: string) => new AppError(message, 422, code);
const netOf = (line: CorrectionLineState, price: { unitPrice: FinancialDecimal; discount: FinancialDecimal }) =>
  line.quantity.multiply(price.unitPrice).subtract(price.discount).round(4);

/** What the lines planned before this one left: the cost of their Kardex rows, and what they put on a row that came in at the average cost */
interface PlannedBefore { costs: Map<number, FinancialDecimal | null>; shared: Map<number, FinancialDecimal> }

function planLine(state: CorrectionState, line: CorrectionLineState, input: PurchaseCorrectionLineInput, books: ItemBooks, planned: PlannedBefore): PlannedLine | null {
  const donated = input.donated === true;
  const [unitPrice, discount] = donated ? [fin(0), fin(0)] : [fin(input.unitPrice), fin(input.discount)];
  if (unitPrice.isNegative() || discount.isNegative()) throw refuse(`قیمت و تخفیف «${line.itemName}» منفی نمی‌شود.`, 'PURCHASE_CORRECTION_NEGATIVE');
  const [issuedNet, netNow, net] = [netOf(line, line.issued), netOf(line, line.now), netOf(line, { unitPrice, discount })];
  if (net.isNegative()) throw refuse(`تخفیف «${line.itemName}» از جمع همان ردیف بیشتر است.`, 'PURCHASE_CORRECTION_DISCOUNT');
  if (donated && issuedNet.isPositive()) {
    throw refuse(`«${line.itemName}» با قیمت ثبت شده است و کالای اهدایی نمی‌شود. اگر قیمتش اشتباه است، قیمت درست را بنویسید.`, 'PURCHASE_CORRECTION_PRICED_LINE_DONATED');
  }
  if (!donated && net.isZero() && !(netNow.isZero() && !line.donated)) {
    throw refuse(`قیمت «${line.itemName}» صفر است. اگر این کالا واقعاً رایگان بوده، «واقعاً رایگان بوده» را علامت بزنید.`, 'PURCHASE_CORRECTION_ZERO_PRICE');
  }
  if (net.equals(netNow) && donated === line.donated) return null;
  if (!line.received) {
    throw new ConflictError(
      `گردش انبار «${line.itemName}» با این سند نمی‌خواند و بهای آن از این‌جا اصلاح نمی‌شود. فهرست سلامت انبار را ببینید.`,
      { documentItemId: line.id }, 'PURCHASE_CORRECTION_KARDEX_MISMATCH',
    );
  }

  const rowId = line.received.id;
  const [before, after] = [netNow, net].map(amount => lineCostInRials(amount, state.currency, state.exchangeRate));
  /** the value the goods of a line without a price are booked at */
  const unpriced = line.received.total.add(planned.shared.get(rowId) ?? 0).round(0);
  const goods = (after ?? unpriced).subtract(before ?? unpriced);
  const donatedIncome = (after ? fin(0) : unpriced).subtract(before ? fin(0) : unpriced);
  let split: PriceDifferenceSplit | null = null;
  if (before !== null || after !== null) {
    split = splitPriceDifference(books.flow, { rowId, before, after, difference: goods }, planned.costs);
    planned.costs.set(rowId, after);
    for (const share of split.rows) planned.shared.set(share.rowId, (planned.shared.get(share.rowId) ?? fin(0)).add(share.share));
  }
  if (split && !split.balance.equals(books.stock)) {
    throw new ConflictError(
      `موجودی «${line.itemName}» با کاردکس آن نمی‌خواند، پس سهم کالای مانده در انبار معلوم نیست. اول مغایرت موجودی این کالا را برطرف کنید.`,
      { itemId: line.itemId }, 'PURCHASE_CORRECTION_STOCK_MISMATCH',
    );
  }
  return {
    line, unitPrice, discount, donated, amount: net.subtract(netNow), goods, donatedIncome, stock: split?.stock ?? fin(0), uses: split?.used ?? new Map(), shares: split?.rows ?? [],
    average: split && books.stock.isZero() ? split.average : fin(0), averageOfNone: null,
  };
}

export function planCorrection(state: CorrectionState, inputs: readonly PurchaseCorrectionLineInput[], booksOf: ReadonlyMap<number, ItemBooks>): CorrectionPlan {
  const plan: CorrectionPlan = { lines: [], items: [], amount: fin(0), goods: fin(0), stock: fin(0), uses: new Map(), donatedIncome: fin(0) };
  const asked = inputs.map(input => {
    const line = state.lines.find(l => l.id === input.documentItemId);
    if (!line || inputs.filter(i => i.documentItemId === input.documentItemId).length > 1) {
      throw refuse('ردیف‌های اصلاح با ردیف‌های سند نمی‌خواند. صفحه را تازه کنید.', 'PURCHASE_CORRECTION_LINE_UNKNOWN');
    }
    return { input, line };
  });
  // each line is planned over what the lines before it left
  const before: PlannedBefore = { costs: new Map(), shared: new Map() };
  for (const { input, line } of asked) {
    const books = booksOf.get(line.itemId);
    if (!books) continue;
    const planned = planLine(state, line, input, books, before);
    if (!planned) continue;
    const known = plan.items.find(i => i.itemId === line.itemId);
    const item = known ?? { itemId: line.itemId, itemName: line.itemName, unit: line.unit, stockQuantity: books.stock, averageBefore: books.average, averageAfter: books.average };
    if (!known) plan.items.push(item);
    plan.lines.push(planned);
    plan.amount = plan.amount.add(planned.amount);
    plan.goods = plan.goods.add(planned.goods);
    plan.stock = plan.stock.add(planned.stock);
    plan.donatedIncome = plan.donatedIncome.add(planned.donatedIncome);
    for (const [use, amount] of planned.uses) plan.uses.set(use, (plan.uses.get(use) ?? fin(0)).add(amount));

    // the step of a `value` row in `createKardexReplayer`
    const average = books.stock.isZero() ? item.averageAfter.add(planned.average).round(4) : books.stock.multiply(item.averageAfter).add(planned.stock).divide(books.stock).round(4);
    if (books.stock.isPositive() && !average.isPositive()) {
      throw refuse(`با این قیمت بهای میانگین «${line.itemName}» صفر یا منفی می‌شود. قیمت و تخفیف را دوباره ببینید.`, 'PURCHASE_CORRECTION_AVERAGE_NOT_POSITIVE');
    }
    if (books.stock.isZero() && average.isPositive() && !average.equals(item.averageAfter)) planned.averageOfNone = average;
    if (average.isPositive()) item.averageAfter = average;
  }
  if (plan.lines.length === 0) throw refuse('هیچ قیمتی عوض نشده است.', 'PURCHASE_CORRECTION_NOTHING_CHANGED');
  return plan;
}
