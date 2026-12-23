import { fin, FinancialMath, type DecimalValue, type FinancialDecimal } from '../../lib/financialDecimal.js';
import { PURCHASE_RETURN_TYPE } from '../../lib/transactions/correctedRowTypes.js';

/**
 * v8.0.4 (TD-258): بازپخش WAC کاردکس دقیقاً با الگوریتم و ترتیب موتور زنده (DocumentStockEngine).
 *
 * پیش‌تر بازسازی کاردکس به ترتیب تاریخ اجرا می‌شد و رسید ابطال‌شده را کامل کنار می‌گذاشت؛ موتور زنده اما WAC را به
 * ترتیب ثبت حساب می‌کند و ابطال ورود را هنگام ابطال با کم کردن ارزش همان رسید اعمال می‌کند. نتیجه این بود که ابزار
 * تعمیر WAC سالمِ همخوان با دفتر کل را به عددی ناهمخوان تغییر می‌داد. این تابع همان گام‌های موتور زنده را بازپخش می‌کند:
 *
 * - ترتیب: شناسه ردیف (ترتیب ثبت)؛
 * - ورود: `FinancialMath.calculateWAC` (همان applyStockMovement)؛ خروج WAC را تغییر نمی‌دهد؛
 * - ردیف سند ابطال‌شده (is_deleted = 1 با ردیف معکوس فعال) در جای خود اعمال می‌شود و ردیف معکوس آن با فرمول
 *   `applyStockReversal`: برگشتِ ورود ارزش همان ردیف را از ارزش انبار کم می‌کند، برگشتِ خروج (از v8.0.11، TD-254) کالا
 *   را با بهای همان خروج برمی‌گرداند و WAC را بازمحاسبه می‌کند — بازسازی این قاعده را بر ابطال‌های قدیمی‌تر هم اعمال
 *   می‌کند و WAC آن کالاها را با دفتر کل (که بهای اصلی را برگردانده بود) همخوان می‌کند؛
 * - انتقال بین انبارها (documentType = 'transfer')، ابطال آن (از v9.0.80، TD-489) و ردیف‌های معکوس قدیمی فقط مقدار را
 *   جابه‌جا می‌کنند.
 *
 * ردیف حذف‌شده بدون ردیف معکوس فعال (حذف‌های پیش از DB-009) نادیده گرفته می‌شود، مانند دفتر کاردکس (§12).
 *
 * v8.0.13 (TD-269): بازپخش از WAC صفر شروع می‌شود، مانند کالایی که هنوز گردشی ندارد. پیش‌تر از WAC کنونی کالا شروع
 * می‌شد و نخستین ورودِ با قیمت صفر (ارزش صفر در موتور زنده) به WAC کنونی ارزش‌گذاری می‌شد. از v8.0.12 ورود با قیمت صفر
 * کالای دارای WAC همان WAC را در کاردکس دارد (TD-256)، پس WAC پیش از نخستین گردش دیگر لازم نیست. WAC کنونی فقط وقتی
 * نتیجه است که بازپخش به WAC مثبتی نرسد (کالای بی‌ردیف قیمت‌دار، TD-136).
 *
 * v12: goods that left before anyone gave the item a cost come back without one (`averageWithGoodsBack`): their row and its
 * voucher are worth nothing, so they lower the average and the stock keeps the value the ledger has. Goods that a voided
 * receipt leaves behind with no more than a rial or two of rounding have no cost either (`valueLeftBehind`).
 *
 * v12: a row of type `value` moves no goods. Its `total_price` (rials, signed) is added to the value of the stock at that
 * point: the stock's share of a purchase price that was corrected after the receipt (`purchaseCorrection.service.ts`). When
 * less than one unit is in stock its `unit_price` is the average cost from there on: a share in whole rials says too little
 * about it, and goods that come in at the average of their day take it.
 *
 * v12: goods that go back to their supplier leave at what they cost when they came in (`supplierReturnUnitCost`), so they are
 * the one outgoing row that changes the average (`costBackToSupplier`).
 */
export const KARDEX_VALUE_TYPE = 'value';

export interface KardexReplayRow {
  id: number;
  type: string;
  quantity: DecimalValue;
  unitPrice: DecimalValue | null;
  /** Read only on a `value` row */
  totalPrice?: DecimalValue | null;
  documentType: string | null;
  documentRef: string | null;
  reversalOfId: number | null;
  isDeleted: number | null;
}

export interface KardexReplayResult {
  /** مانده کل پس از بازپخش */
  balance: FinancialDecimal;
  /** WAC پس از بازپخش؛ اگر به صفر یا کمتر برسد WAC کنونی کالا (fallbackWac) حفظ می‌شود (TD-136) */
  wac: FinancialDecimal;
  /** شناسه نخستین ردیفی که مانده کل را به ترتیب ثبت منفی کرد */
  firstNegativeRowId: number | null;
  /** کمترین مانده کل در طول بازپخش */
  minimumBalance: FinancialDecimal;
}

/** The average cost once the goods of a voided outgoing row are back at what that row cost; for the engine and the replay */
export function averageWithGoodsBack(stock: DecimalValue, average: DecimalValue, quantity: DecimalValue, unitCost: DecimalValue): FinancialDecimal {
  if (fin(unitCost).isPositive()) return FinancialMath.calculateWAC(stock, average, quantity, unitCost);
  return fin(stock).isPositive() ? fin(stock).multiply(average).divide(fin(stock).add(quantity)).round(4) : fin(0);
}

/**
 * The value of the goods in stock once a voided receipt is out at what it cost; for the engine and the replay. Costs are stored
 * to 4 decimals, again at each receipt and void, and corrections in whole rials, so goods without a cost can seem worth a
 * rial or two, or less than nothing.
 */
export function valueLeftBehind(stock: DecimalValue, average: DecimalValue, quantity: DecimalValue, unitCost: DecimalValue): FinancialDecimal {
  const value = fin(stock).multiply(average).subtract(fin(quantity).multiply(unitCost));
  return value.abs().lessThan(fin(stock).add(quantity).multiply('0.0005').add(2)) ? fin(0) : value;
}

/** What a unit of a receipt cost when it came in, and how many of its goods are still in stock (`ReceiptGoodsHeld`) */
export interface CostToSupplier { unitCost: DecimalValue; held: DecimalValue }

/**
 * What a unit costs that goes back to its supplier. The goods of the receipt that are still in stock leave at what they came in
 * at. When more goes back than those, the rest of the purchase left before at the average, mixed with the other goods, so the
 * others cover for it at what they cost: the goods that stay cost what they would without this purchase, never more than the
 * dearest of them nor less than the cheapest.
 */
export function supplierReturnUnitCost(stock: DecimalValue, average: DecimalValue, quantity: DecimalValue, { unitCost, held }: CostToSupplier): FinancialDecimal {
  const own = fin(quantity).lessThan(held) ? fin(quantity) : fin(held);
  const [rest, others] = [fin(quantity).subtract(own), fin(stock).subtract(held)];
  if (!rest.isPositive() || !others.isPositive()) return fin(unitCost);
  const othersCost = fin(stock).multiply(average).subtract(fin(held).multiply(unitCost)).divide(others, 12);
  return othersCost.isPositive() ? own.multiply(unitCost).add(rest.multiply(othersCost)).divide(quantity, 12) : fin(average);
}

/**
 * The average of the goods that stay when others go back to their supplier at `unitCost` (`supplierReturnUnitCost`), and what
 * those leave at; for the engine and the replay. At the average they leave where nothing stays, and where the stock is not
 * worth what the goods had cost: the goods that stay never get a cost of zero or less.
 */
export function costBackToSupplier(stock: DecimalValue, average: DecimalValue, quantity: DecimalValue, unitCost: DecimalValue): { unitCost: FinancialDecimal; average: FinancialDecimal } {
  const left = fin(stock).subtract(quantity);
  const value = valueLeftBehind(stock, average, quantity, unitCost);
  if (!left.isPositive() || !value.isPositive()) return { unitCost: fin(average), average: fin(average) };
  return { unitCost: fin(unitCost), average: value.divide(left, 12) };
}

const isInType = (type: string) => type === 'in' || type === 'transfer_in';
const isOutType = (type: string) => type === 'out' || type === 'transfer_out';

/**
 * What the engine does with a row: goods in or out at a cost (`in`, `out`), goods that go back to their supplier
 * (`supplierReturn`), goods that change place without a cost
 * (`quantity`: a transfer, an old reversal), the undo of an incoming or outgoing row of a voided document (`voidedIn`,
 * `voidedOut`), or a change of value alone (`value`).
 */
export type KardexMove = 'in' | 'out' | 'supplierReturn' | 'quantity' | 'voidedIn' | 'voidedOut' | 'value';

export interface KardexStep {
  balance: FinancialDecimal;
  wac: FinancialDecimal;
  /** Undo of an incoming row that would leave a negative value: the goods left keep their average and the rest is a residue */
  averageKept: boolean;
}

/**
 * v8.0.7 (TD-266): بازپخش گام‌به‌گام با همان فرمول‌ها، برای گزارش‌هایی که ردیف‌ها را به ترتیب دیگری (مثلاً تاریخ)
 * نشان می‌دهند. `apply` برای ردیفی که در دفتر اثری ندارد (حذف‌شده بی‌معکوس، معکوسِ حذف‌شده، نوع ناشناخته) null می‌دهد.
 */
export function createKardexReplayer(allRows: KardexReplayRow[], startWac: DecimalValue) {
  const byId = new Map(allRows.map(r => [r.id, r]));
  const activelyReversed = new Set<number>();
  for (const r of allRows) {
    if (r.isDeleted !== 1 && r.reversalOfId !== null) activelyReversed.add(r.reversalOfId);
  }
  let balance = fin(0);
  let wac = fin(startWac);

  const counts = (row: KardexReplayRow): boolean => {
    if (!isInType(row.type) && !isOutType(row.type) && row.type !== KARDEX_VALUE_TYPE) return false;
    if (row.isDeleted === 1 && !activelyReversed.has(row.id)) return false;
    return !(row.isDeleted === 1 && row.reversalOfId !== null);
  };

  const moveOf = (row: KardexReplayRow): KardexMove | null => {
    if (!counts(row)) return null;
    if (row.type === KARDEX_VALUE_TYPE) return 'value';
    const isIn = isInType(row.type);
    const original = row.reversalOfId !== null ? byId.get(row.reversalOfId) : undefined;
    // v9.0.80 (TD-489): ابطال حواله انتقال (ردیف معکوسِ ردیف انتقال) مثل خود انتقال فقط مقدار را جابه‌جا می‌کند
    if (original && original.isDeleted === 1 && original.documentType !== 'transfer') return isIn ? 'voidedOut' : 'voidedIn';
    const quantityOnly = (row.reversalOfId !== null && original?.isDeleted !== 1)
      || String(row.documentRef ?? '').startsWith('REV-')
      || row.documentType === 'transfer';
    // An outgoing row never changes the average, but for goods that go back to their supplier
    if (quantityOnly) return 'quantity';
    if (isIn) return 'in';
    return row.documentType === PURCHASE_RETURN_TYPE ? 'supplierReturn' : 'out';
  };

  const apply = (row: KardexReplayRow): KardexStep | null => {
    const move = moveOf(row);
    if (move === null) return null;
    const qty = fin(row.quantity);
    const unitPrice = fin(row.unitPrice ?? 0);
    let averageKept = false;

    if (move === 'value') {
      if (unitPrice.isPositive()) wac = unitPrice;
      else if (balance.isPositive()) wac = balance.multiply(wac).add(row.totalPrice ?? 0).divide(balance).round(4);
    } else if (move === 'voidedIn') {
      // ابطال سند: همان فرمول DocumentStockEngine.applyStockReversal
      const newBalance = balance.subtract(qty);
      if (newBalance.isPositive()) {
        const remainingValue = valueLeftBehind(balance, wac, qty, unitPrice);
        averageKept = remainingValue.isNegative();
        if (!averageKept) wac = remainingValue.divide(newBalance).round(4);
      }
      balance = newBalance;
    } else if (move === 'voidedOut' || move === 'in') {
      // v8.0.11 (TD-254): برگشتِ خروج با بهای همان خروج و بازمحاسبه WAC (applyStockReversal)
      wac = (move === 'in' ? FinancialMath.calculateWAC : averageWithGoodsBack)(balance, wac, qty, unitPrice);
      balance = balance.add(qty);
    } else {
      if (move === 'supplierReturn') wac = costBackToSupplier(balance, wac, qty, unitPrice).average.round(4);
      balance = isInType(row.type) ? balance.add(qty) : balance.subtract(qty);
    }
    return { balance, wac, averageKept };
  };

  return { apply, counts, moveOf, isVoidedOriginal: (row: KardexReplayRow) => row.isDeleted === 1 && activelyReversed.has(row.id) };
}

export function replayKardexWac(rows: KardexReplayRow[], fallbackWac: DecimalValue): KardexReplayResult {
  const sorted = [...rows].sort((a, b) => a.id - b.id);
  const replayer = createKardexReplayer(sorted, 0);
  let balance = fin(0);
  let wac = fin(0);
  let minimumBalance = fin(0);
  let firstNegativeRowId: number | null = null;

  for (const row of sorted) {
    const step = replayer.apply(row);
    if (!step) continue;
    balance = step.balance;
    wac = step.wac;
    if (balance.lessThan(minimumBalance)) minimumBalance = balance;
    if (balance.isNegative() && firstNegativeRowId === null) firstNegativeRowId = row.id;
  }

  return {
    balance,
    wac: wac.lessThanOrEqual(0) ? fin(fallbackWac) : wac,
    firstNegativeRowId,
    minimumBalance,
  };
}

/** v9.0.88 (TD-486): بیشترین اختلاف WAC زنده و بازپخش که هنوز «همخوان» است (همان آستانه ناوردایی I13) */
export const KARDEX_WAC_TOLERANCE = 0.01;

/**
 * v9.0.88 (TD-486): WAC زنده کالای دارای موجودی با WAC بازپخش کاردکس نمی‌خواند. گزارش «بررسی سلامت و تطبیق موجودی»،
 * بازسازی و ناوردایی I13 همین قاعده را به کار می‌برند؛ کالای بی موجودی هیچ‌وقت مغایر نیست.
 */
export function wacDiffersFromReplay(liveWac: DecimalValue, replayWac: DecimalValue, stock: DecimalValue): boolean {
  return fin(stock).isPositive() && fin(liveWac).subtract(fin(replayWac)).abs().greaterThan(fin(KARDEX_WAC_TOLERANCE));
}
