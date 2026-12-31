import { priceInMainUnit } from '../../../lib/units/secondUnit.js';
import { sameUnit } from '../../../lib/units/standardUnits.js';
import { AppError, ConflictError } from '../../../errors/customErrors.js';
import type { PriceShareUse } from '../../../lib/accounting/priceShare.js';
import type { PurchaseCorrectionLineInput } from '../../../lib/documents/purchaseCorrection.js';
import { fin, type FinancialDecimal } from '../../../lib/financialDecimal.js';
import { splitPriceDifference, type PriceDifferenceSplit, type PriceFlowRow, type PriceFlowShare } from '../../inventory/priceDifferenceFlow.js';
import { lineCostInRials } from '../../inventory/priceFlowRows.js';
import type { CorrectedGoods, CorrectionLineState } from './purchaseCorrectionState.js';

/**
 * v12: what a correction of purchase prices, or a cost beside them, changes, worked out before anything is written; the
 * preview and the record use the same plan. For each line: the new net against the one now is the supplier's part (in the
 * document's currency), and the cost of the goods moves from what the books hold now to the new one. The cost of a line is its
 * net and its part of the costs beside the price. A line without a price entered at the average cost of its day against
 * «درآمد کالای اهدایی»; that value (with its share of the corrections of other receipts) counts as its cost until it gets a
 * price. Goods a stock count found without a cost are the same against the count's difference: they entered at zero and follow
 * the average cost of their day until they get a price, and go back to that when their price is set to zero. Opening stock
 * always has a price of its own; it is owed to nobody, and the change of its cost stands against the opening capital.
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
  /** what the right average cost of the item moves by */
  average: FinancialDecimal;
  /** set by `planCorrection`: the average for the `value` row when less than one unit is in stock (`createKardexReplayer`); else null */
  averageOfFew: FinancialDecimal | null;
  /** found goods without a price again, and nothing else gives the item a cost: what each row without a cost still carries, else null */
  emptied: readonly PriceFlowShare[] | null;
  /** the change of the donated goods' income */
  donatedIncome: FinancialDecimal;
}

/** The new cost of a line in rials (`null`: without a price), before it is spread over the goods */
interface CostChange extends Pick<PlannedLine, 'line' | 'unitPrice' | 'discount' | 'donated' | 'amount'> {
  before: FinancialDecimal | null;
  after: FinancialDecimal | null;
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
  /** what the goods a stock count found are worth more */
  found: FinancialDecimal;
  /** what the opening stock is worth more */
  opening: FinancialDecimal;
}

/** The live stock and average cost of an item with its Kardex, read under its lock */
export interface ItemBooks {
  stock: FinancialDecimal;
  average: FinancialDecimal;
  flow: readonly PriceFlowRow[];
  /** what the corrections so far added to the rows of the Kardex, by row */
  shares?: ReadonlyMap<number, { amount: FinancialDecimal }>;
}

const refuse = (message: string, code: string) => new AppError(message, 422, code);
const netOf = (line: CorrectionLineState, price: { unitPrice: FinancialDecimal; discount: FinancialDecimal }) =>
  line.quantity.multiply(price.unitPrice).subtract(price.discount).round(4);

/** What the lines planned before this one left: the cost of their Kardex rows, and what they put on a row that came in at the average cost */
interface PlannedBefore { costs: Map<number, FinancialDecimal | null>; shared: Map<number, FinancialDecimal> }

/** The cost of a line at a net amount, in rials, with its part of the costs beside the price */
function costAt(state: CorrectedGoods, line: CorrectionLineState, net: FinancialDecimal): FinancialDecimal | null {
  // opening stock entered without a price has a cost of zero, not the average of its day
  if (line.opening) return net;
  const cost = lineCostInRials(net, state.currency, state.exchangeRate);
  return cost === null ? null : cost.add(line.costs);
}

/**
 * v12 (request 7): the price of a line written in the second unit is given in that unit, as on the invoice of the supplier. Such
 * a line is not guessed at: a price that does not say its unit is refused, since the two are many times apart.
 */
function givenPrice(line: CorrectionLineState, input: PurchaseCorrectionLineInput): FinancialDecimal {
  if (!line.entered && !input.enteredUnit) return fin(input.unitPrice);
  if (!input.enteredUnit) throw refuse(`ردیف «${line.itemName}» با واحد «${line.entered?.unit}» ثبت شده است؛ بنویسید بهای تازه برای کدام واحد است.`, 'PURCHASE_CORRECTION_UNIT');
  if (sameUnit(input.enteredUnit, line.unit)) return fin(input.unitPrice);
  if (!line.entered || !sameUnit(input.enteredUnit, line.entered.unit)) throw refuse(`ردیف «${line.itemName}» با واحد «${input.enteredUnit}» ثبت نشده است. صفحه را تازه کنید.`, 'PURCHASE_CORRECTION_UNIT');
  return priceInMainUnit(input.unitPrice, line.entered.quantity, line.quantity);
}

/** The price the user gave a line, or null when it is the one it has now */
function priceChange(state: CorrectedGoods, line: CorrectionLineState, input: PurchaseCorrectionLineInput): CostChange | null {
  const donated = input.donated === true;
  if (donated && line.found) throw refuse(`«${line.itemName}» در شمارش پیدا شده است و کالای اهدایی نمی‌شود. بهای واحد آن را بنویسید.`, 'PURCHASE_CORRECTION_COUNT_DONATED');
  const [unitPrice, discount] = donated ? [fin(0), fin(0)] : [givenPrice(line, input), fin(input.discount)];
  if (unitPrice.isNegative() || discount.isNegative()) throw refuse(`قیمت و تخفیف «${line.itemName}» منفی نمی‌شود.`, 'PURCHASE_CORRECTION_NEGATIVE');
  const [issuedNet, netNow, net] = [netOf(line, line.issued), netOf(line, line.now), netOf(line, { unitPrice, discount })];
  if (net.isNegative()) throw refuse(`تخفیف «${line.itemName}» از جمع همان ردیف بیشتر است.`, 'PURCHASE_CORRECTION_DISCOUNT');
  if (donated && issuedNet.isPositive()) {
    throw refuse(`«${line.itemName}» با قیمت ثبت شده است و کالای اهدایی نمی‌شود. اگر قیمتش اشتباه است، قیمت درست را بنویسید.`, 'PURCHASE_CORRECTION_PRICED_LINE_DONATED');
  }
  if (line.opening && !net.isPositive()) throw refuse(`قیمت واحد «${line.itemName}» باید بیشتر از صفر باشد، چون کالا بی‌بها در انبار نمی‌ماند.`, 'OPENING_CORRECTION_ZERO_PRICE');
  if (!donated && !line.found && net.isZero() && !(netNow.isZero() && !line.donated)) {
    throw refuse(`قیمت «${line.itemName}» صفر است. اگر این کالا واقعاً رایگان بوده، «واقعاً رایگان بوده» را علامت بزنید.`, 'PURCHASE_CORRECTION_ZERO_PRICE');
  }
  if (net.equals(netNow) && donated === line.donated) return null;
  if (donated && line.costs.isPositive()) {
    throw refuse(`روی «${line.itemName}» هزینهٔ خرید (مثل کرایه) نشسته است و کالای اهدایی نمی‌شود. اول آن هزینه را در «هزینه‌های خرید» همین سند لغو کنید.`, 'PURCHASE_CORRECTION_DONATED_WITH_COST');
  }
  // goods found at a count and opening stock are owed to nobody
  return { line, unitPrice, discount, donated, amount: line.found || line.opening ? fin(0) : net.subtract(netNow), before: costAt(state, line, netNow), after: costAt(state, line, net) };
}

function planLine({ before, after, ...change }: CostChange, books: ItemBooks, planned: PlannedBefore): PlannedLine {
  const { line } = change;
  if (!line.received) {
    throw new ConflictError(
      `گردش انبار «${line.itemName}» با این سند نمی‌خواند و بهای آن از این‌جا اصلاح نمی‌شود. فهرست سلامت انبار را ببینید.`,
      { documentItemId: line.id }, 'PURCHASE_CORRECTION_KARDEX_MISMATCH',
    );
  }
  const rowId = line.received.id;
  /** the value the goods of a line without a price are booked at */
  const unpriced = line.received.total.add(planned.shared.get(rowId) ?? 0).round(0);
  const goods = (after ?? unpriced).subtract(before ?? unpriced);
  const donatedIncome = line.found ? fin(0) : (after ? fin(0) : unpriced).subtract(before ? fin(0) : unpriced);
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
  // goods without a cost are not sold or used, and a return or a release could not bring them back at one
  if (line.found && split?.leftWithoutCost) {
    throw new ConflictError(
      `بخشی از «${line.itemName}» که در شمارش پیدا شد با همین بها فروخته، مصرف یا ضایع شده است (حتی اگر بعد برگشته باشد)، پس بهایش صفر یا نزدیک صفر نمی‌شود. بهای درست را بنویسید، یا اول برگشت‌ها و خروج‌های آن را ابطال و تخصیص‌هایش به پروژه را آزاد کنید.`,
      { itemId: line.itemId }, 'PURCHASE_CORRECTION_COUNT_USED',
    );
  }
  // the last average of a sold out item prices its next goods, and no row of the Kardex can take it back to none
  if (line.found && after === null && split?.worthless && !books.stock.isPositive()) {
    throw new ConflictError(
      `از «${line.itemName}» چیزی در انبار نمانده است، پس بهایش صفر نمی‌شود. بهای درست را بنویسید، یا اول سندی را که آخرین موجودی آن را کم کرده است (مثل شمارش بعدی) ابطال کنید.`,
      { itemId: line.itemId }, 'PURCHASE_CORRECTION_COUNT_USED',
    );
  }
  // with the shares this plan has put on the rows
  const costNow = new Map(books.flow.map(row => [row.id, fin(row.totalPrice ?? 0).add(books.shares?.get(row.id)?.amount ?? 0).add(planned.shared.get(row.id) ?? 0)]));
  const emptied = line.found && after === null && split?.worthless ? split.emptied.map(row => ({ ...row, share: costNow.get(row.rowId) ?? fin(0) })) : null;
  return {
    ...change, goods, donatedIncome, stock: split?.stock ?? fin(0), uses: split?.used ?? new Map(), shares: split?.rows ?? [],
    average: split?.average ?? fin(0), averageOfFew: null, emptied,
  };
}

/**
 * Found goods that lose the cost they were given are again worth nothing to the last rial, in the stock and on every row that
 * has no cost any more: what the rounding of the shares left goes to the count's difference.
 */
function withoutValue(planned: PlannedLine, emptied: readonly PriceFlowShare[], stockValue: FinancialDecimal): PlannedLine {
  const stock = stockValue.negate();
  const uses = new Map(planned.uses);
  const add = (use: PriceShareUse, amount: FinancialDecimal) => uses.set(use, (uses.get(use) ?? fin(0)).add(amount));
  add('count', planned.stock.subtract(stock));
  const shares = [...planned.shares];
  for (const row of emptied) {
    if (row.share.isZero()) continue;
    const place = shares.findIndex(s => s.rowId === row.rowId);
    if (place < 0) shares.push({ ...row, share: row.share.negate() });
    else shares[place] = { ...shares[place], share: shares[place].share.subtract(row.share) };
    const debit = row.incoming ? row.share : row.share.negate();
    add(row.use, debit);
    add('count', debit.negate());
  }
  return { ...planned, stock, uses, shares: shares.filter(row => !row.share.isZero()) };
}

/** Each line is planned over what the lines before it left */
function planChanges(changes: readonly CostChange[], booksOf: ReadonlyMap<number, ItemBooks>): CorrectionPlan {
  const plan: CorrectionPlan = { lines: [], items: [], amount: fin(0), goods: fin(0), stock: fin(0), uses: new Map(), donatedIncome: fin(0), found: fin(0), opening: fin(0) };
  const before: PlannedBefore = { costs: new Map(), shared: new Map() };
  for (const change of changes) {
    const { line } = change;
    const books = booksOf.get(line.itemId);
    if (!books) continue;
    let planned = planLine(change, books, before);
    const known = plan.items.find(i => i.itemId === line.itemId);
    const item = known ?? { itemId: line.itemId, itemName: line.itemName, unit: line.unit, stockQuantity: books.stock, averageBefore: books.average, averageAfter: books.average };
    if (!known) plan.items.push(item);

    // the step of a `value` row in `createKardexReplayer`
    const few = books.stock.lessThan(1);
    const averageWith = (stock: FinancialDecimal) => books.stock.multiply(item.averageAfter).add(stock).divide(books.stock).round(4);
    let average = few ? item.averageAfter.add(planned.average).round(4) : averageWith(planned.stock);
    const withoutCost = planned.emptied !== null && average.abs().lessThan(1);
    if (withoutCost) {
      planned = withoutValue(planned, planned.emptied ?? [], books.stock.multiply(item.averageAfter).round(4));
      average = averageWith(planned.stock);
      for (const row of planned.emptied ?? []) before.shared.set(row.rowId, (before.shared.get(row.rowId) ?? fin(0)).subtract(row.share));
    } else if (books.stock.isPositive() && !average.isPositive()) {
      throw refuse(`با این تغییر بهای میانگین «${line.itemName}» صفر یا منفی می‌شود و ثبت نمی‌شود. مبلغ را دوباره ببینید.`, 'PURCHASE_CORRECTION_AVERAGE_NOT_POSITIVE');
    }
    if (few && average.isPositive() && !average.equals(item.averageAfter)) planned.averageOfFew = average;
    if (withoutCost || average.isPositive()) item.averageAfter = average;

    plan.lines.push(planned);
    plan.amount = plan.amount.add(planned.amount);
    plan.goods = plan.goods.add(planned.goods);
    plan.stock = plan.stock.add(planned.stock);
    plan.donatedIncome = plan.donatedIncome.add(planned.donatedIncome);
    if (line.found) plan.found = plan.found.add(planned.goods);
    if (line.opening) plan.opening = plan.opening.add(planned.goods);
    for (const [use, amount] of planned.uses) plan.uses.set(use, (plan.uses.get(use) ?? fin(0)).add(amount));
  }
  return plan;
}

export function planCorrection(state: CorrectedGoods, inputs: readonly PurchaseCorrectionLineInput[], booksOf: ReadonlyMap<number, ItemBooks>): CorrectionPlan {
  const changes = inputs.flatMap(input => {
    const line = state.lines.find(l => l.id === input.documentItemId);
    if (!line || inputs.filter(i => i.documentItemId === input.documentItemId).length > 1) {
      throw refuse('ردیف‌های اصلاح با ردیف‌های سند نمی‌خواند. صفحه را تازه کنید.', 'PURCHASE_CORRECTION_LINE_UNKNOWN');
    }
    return priceChange(state, line, input) ?? [];
  });
  const plan = planChanges(changes, booksOf);
  if (plan.lines.length === 0) throw refuse('هیچ قیمتی عوض نشده است.', 'PURCHASE_CORRECTION_NOTHING_CHANGED');
  return plan;
}

/** The part of a cost each line takes (or gives back, with a minus), in rials; the price of the lines and the supplier stay as they are */
export function planCostParts(state: CorrectedGoods, parts: ReadonlyMap<number, FinancialDecimal>, booksOf: ReadonlyMap<number, ItemBooks>): CorrectionPlan {
  return planChanges(state.lines.flatMap(line => {
    const part = parts.get(line.id);
    if (!part || part.isZero()) return [];
    const before = costAt(state, line, netOf(line, line.now));
    if (before === null) throw refuse(`«${line.itemName}» قیمت ندارد و سهمی از هزینه نمی‌گیرد.`, 'PURCHASE_COST_NO_PRICED_LINE');
    return { line, ...line.now, donated: line.donated, amount: fin(0), before, after: before.add(part) };
  }), booksOf);
}
