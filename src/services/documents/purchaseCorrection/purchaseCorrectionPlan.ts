import { AppError, ConflictError } from '../../../errors/customErrors.js';
import type { PriceShareUse } from '../../../lib/accounting/priceShare.js';
import type { PurchaseCorrectionLineInput } from '../../../lib/documents/purchaseCorrection.js';
import { fin, type FinancialDecimal } from '../../../lib/financialDecimal.js';
import { splitPriceDifference, type PriceFlowRow, type PriceFlowShare } from '../../inventory/priceDifferenceFlow.js';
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
  /** the corrected cost of one unit, in rials */
  unitCost: FinancialDecimal;
  shares: readonly PriceFlowShare[];
  /** the average cost of an item with no goods in stock, which the next goods at the average of their day enter with; else null */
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

/** `shared`: what the lines planned before this one put on its Kardex row, when it came in at their average cost */
function planLine(state: CorrectionState, line: CorrectionLineState, input: PurchaseCorrectionLineInput, books: ItemBooks, shared: FinancialDecimal): PlannedLine | null {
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

  const rial = (amount: FinancialDecimal) => (state.currency === 'IRR' ? amount : amount.multiply(state.exchangeRate).round(0));
  const unpriced = line.received.total.add(shared).round(0);
  const costOf = (amount: FinancialDecimal) => (amount.isZero() ? unpriced : rial(amount));
  const goods = costOf(net).subtract(costOf(issuedNet)).subtract(line.bookedGoods);
  const donatedIncome = (net.isZero() ? unpriced : fin(0)).subtract(netNow.isZero() ? unpriced : fin(0));
  const split = goods.isZero() ? null : splitPriceDifference(books.flow, line.received.id, goods);
  if (split && !split.balance.equals(books.stock)) {
    throw new ConflictError(
      `موجودی «${line.itemName}» با کاردکس آن نمی‌خواند، پس سهم کالای مانده در انبار معلوم نیست. اول مغایرت موجودی این کالا را برطرف کنید.`,
      { itemId: line.itemId }, 'PURCHASE_CORRECTION_STOCK_MISMATCH',
    );
  }
  return {
    line, unitPrice, discount, donated, amount: net.subtract(netNow), goods, donatedIncome, unitCost: costOf(net).divide(line.quantity, 12),
    stock: split?.stock ?? fin(0), uses: split?.used ?? new Map(), shares: split?.rows ?? [], averageOfNone: split && books.stock.isZero() ? books.average.add(split.perUnit).round(4) : null,
  };
}

/** the average cost after a `value` row of `amount` in `createKardexReplayer` */
const averageWith = (books: ItemBooks, average: FinancialDecimal, amount: FinancialDecimal) => books.stock.multiply(average).add(amount).divide(books.stock).round(4);

/**
 * Goods that came back and were undone while little was left may have taken their value with them, so what is left in stock is
 * worth less than the difference it should carry. As with a void (`averageKept`), the stock then takes no value below zero: it
 * stands at the corrected cost of this receipt, and the rest is a stock difference.
 */
function withPositiveAverage(planned: PlannedLine, books: ItemBooks, average: FinancialDecimal): PlannedLine {
  if (planned.stock.isZero() || averageWith(books, average, planned.stock).isPositive()) return planned;
  const stock = books.stock.multiply(planned.unitCost.subtract(average)).round(0);
  if (!averageWith(books, average, stock).isPositive()) {
    throw refuse(`با این قیمت بهای میانگین «${planned.line.itemName}» صفر یا منفی می‌شود. قیمت و تخفیف را دوباره ببینید.`, 'PURCHASE_CORRECTION_AVERAGE_NOT_POSITIVE');
  }
  return { ...planned, stock, uses: new Map(planned.uses).set('count', (planned.uses.get('count') ?? fin(0)).add(planned.stock).subtract(stock)) };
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
  // in the order the goods entered: a line without a price takes its share of the lines before it, and gets its price after them
  asked.sort((a, b) => (a.line.received?.id ?? 0) - (b.line.received?.id ?? 0));
  const sharedByRow = new Map<number, FinancialDecimal>();
  for (const { input, line } of asked) {
    const books = booksOf.get(line.itemId);
    if (!books) continue;
    const wanted = planLine(state, line, input, books, sharedByRow.get(line.received?.id ?? 0) ?? fin(0));
    if (!wanted) continue;
    const known = plan.items.find(i => i.itemId === line.itemId);
    const item = known ?? { itemId: line.itemId, itemName: line.itemName, unit: line.unit, stockQuantity: books.stock, averageBefore: books.average, averageAfter: books.average };
    if (!known) plan.items.push(item);
    const planned = withPositiveAverage(wanted, books, item.averageAfter);
    for (const { rowId, share } of planned.shares) sharedByRow.set(rowId, (sharedByRow.get(rowId) ?? fin(0)).add(share));
    plan.lines.push(planned);
    plan.amount = plan.amount.add(planned.amount);
    plan.goods = plan.goods.add(planned.goods);
    plan.stock = plan.stock.add(planned.stock);
    plan.donatedIncome = plan.donatedIncome.add(planned.donatedIncome);
    for (const [use, amount] of planned.uses) plan.uses.set(use, (plan.uses.get(use) ?? fin(0)).add(amount));

    if (!planned.stock.isZero()) item.averageAfter = averageWith(books, item.averageAfter, planned.stock);
    if (planned.averageOfNone !== null) {
      // two lines of one item: the second one starts from what the first left
      const average = planned.averageOfNone.add(item.averageAfter).subtract(books.average);
      planned.averageOfNone = average.isPositive() && !average.equals(item.averageAfter) ? average : null;
      item.averageAfter = planned.averageOfNone ?? item.averageAfter;
    }
  }
  if (plan.lines.length === 0) throw refuse('هیچ قیمتی عوض نشده است.', 'PURCHASE_CORRECTION_NOTHING_CHANGED');
  return plan;
}
