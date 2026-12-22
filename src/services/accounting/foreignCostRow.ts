import { fin, type DecimalValue, type FinancialDecimal } from '../../lib/financialDecimal.js';
import { isForeignRate, rateForRial, rowExchangeRate } from '../../lib/accounting/rateForRial.js';

export { rateForRial, rowExchangeRate };

/**
 * v8.0.18 (TD-261، تصمیم مالک محصول — گزینه ب): ردیف بهای ریالی (بهای تمام‌شده، موجودی کالا، کالای اهدایی) در سند ارزی.
 *
 * بهای کاردکس ریالی است. ردیف در ارز سند می‌ماند (مبلغ تا ۴ رقم اعشار) و نرخ همان ردیف = مبلغ ریالی ÷ مبلغ ارزی، تا
 * مبلغ × نرخ (قاعده تراز آزمایشی و گزارش‌ها) دقیقاً همان ارزش ریالی کاردکس باشد. پیش‌تر نرخ سند به کار می‌رفت و گرد
 * کردن مبلغ ارزی در هر ردیف تا نرخ/۲۰۰۰۰ ریال اختلاف می‌ساخت (۰٫۱۶۶۷ × ۶۰۰٬۰۰۰ = ۱۰۰٬۰۲۰ به‌جای ۱۰۰٬۰۰۰).
 * سند ریالی (نرخ ۱) بی‌تغییر است.
 */
const MIN_FOREIGN_AMOUNT = fin('0.0001');

export interface ForeignCostRow {
  /** مبلغ ردیف به ارز سند */
  amount: FinancialDecimal;
  /** نرخ همان ردیف (ریال برای یک واحد ارز سند) */
  exchangeRate: FinancialDecimal;
}

/** مبلغ ارزی بخش ریالی یک ردیف (بی نرخ ردیف)؛ مبلغ مثبتی که به صفر گرد شود کمینه ۰٫۰۰۰۱ است */
export function irrToForeignAmount(irrAmount: DecimalValue, docRate: DecimalValue): FinancialDecimal {
  const irr = fin(irrAmount);
  const rate = fin(docRate);
  if (!isForeignRate(rate)) return irr.round(4);
  if (!irr.isPositive()) return fin(0);
  const amount = irr.divide(rate, 4);
  return amount.isPositive() ? amount : MIN_FOREIGN_AMOUNT;
}

/** ردیف تمام‌ریالی (مثلاً بهای تمام‌شده یک گروه کالا) در سند ارزی */
export function foreignCostRow(irrAmount: DecimalValue, docRate: DecimalValue): ForeignCostRow {
  const amount = irrToForeignAmount(irrAmount, docRate);
  return { amount, exchangeRate: rowExchangeRate(irrAmount, amount, docRate) };
}

export interface BalancedCostRows {
  /** one row per rial part, each worth its part rounded to the rial */
  parts: ForeignCostRow[];
  /** the opposite row: the sum of the parts' amounts, worth exactly the sum of the parts' rials */
  total: ForeignCostRow;
}

/**
 * v10.0.12 (TD-1030): rial Kardex parts (finished goods, raw materials …) and their opposite row (cost of sales, work in
 * progress) of a foreign document, so that the voucher balances in rials as well as in its currency: each part is worth
 * its rial value rounded to the rial and the opposite row exactly their sum. A rial document keeps `foreignCostRow`.
 */
export function balancedCostRows(irrParts: DecimalValue[], docRate: DecimalValue): BalancedCostRows {
  const rate = fin(docRate);
  if (!isForeignRate(rate)) {
    const parts = irrParts.map(p => foreignCostRow(p, rate));
    const totalIrr = irrParts.reduce<FinancialDecimal>((sum, p) => sum.add(p), fin(0));
    const amount = parts.reduce<FinancialDecimal>((sum, p) => sum.add(p.amount), fin(0)).round(4);
    return { parts, total: { amount, exchangeRate: rowExchangeRate(totalIrr, amount, rate) } };
  }
  let totalRial = fin(0);
  let totalAmount = fin(0);
  const parts = irrParts.map(p => {
    const amount = irrToForeignAmount(p, rate);
    const rial = fin(p).round(0);
    if (!amount.isPositive()) return { amount, exchangeRate: rate };
    totalRial = totalRial.add(rial);
    totalAmount = totalAmount.add(amount);
    return { amount, exchangeRate: rateForRial(amount, rial, rate) };
  });
  const amount = totalAmount.round(4);
  return { parts, total: { amount, exchangeRate: rateForRial(amount, totalRial, rate) } };
}
