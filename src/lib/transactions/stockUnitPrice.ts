import { ValidationError } from '../../errors/customErrors.js';
import { fin, type DecimalValue, type FinancialDecimal } from '../financialDecimal.js';

export function normalizeCurrency(currency: unknown): string {
  const cur = String(currency ?? '').trim().toUpperCase();
  return cur || 'IRR';
}

/**
 * v8.0.9 (TD-250): بهای ورود کالا به انبار در سند ورودی (رسید، خرید، رسید تولید) قیمت خالص پس از تخفیف ردیف است:
 * (مقدار × قیمت − تخفیف ردیف) ÷ مقدار، نه قیمت پیش از تخفیف. همان مبلغی که سند حسابداری خرید به موجودی می‌برد
 * (`syncPurchaseInvoiceVoucher`: خالص ردیف با کف صفر)، پس WAC و کاردکس با دفتر کل یکی می‌مانند. تسعیر ارزی روی همین
 * قیمت خالص انجام می‌شود (`stockUnitPriceInIrr`). پیش‌تر کالا با قیمت پیش از تخفیف وارد انبار می‌شد و WAC و ارزش انبار
 * بیش از بهای واقعی بود.
 */
const NET_UNIT_PRICE_SCALE = 12;

export function netLineUnitPrice(unitPrice: DecimalValue, quantity: DecimalValue, discount: DecimalValue | null | undefined): FinancialDecimal {
  const qty = fin(quantity);
  const price = fin(unitPrice);
  const lineDiscount = fin(discount ?? 0);
  if (!qty.isPositive() || lineDiscount.isZero()) return price;
  const net = qty.multiply(price).subtract(lineDiscount).round(4);
  // دقت میانی ۱۲ رقم: گرد کردن ۴ رقمی قیمت ارزی پیش از تسعیر، با نرخ بزرگ می‌شود (۰٫۰۰۰۰۵ دلار × ۶۰۰٬۰۰۰ = ۳۰ ریال در
  // هر واحد)؛ stockUnitPriceInIrr پس از تسعیر تا ۴ رقم گرد می‌کند و ستون پولی ریالی ۴ رقم نگه می‌دارد
  return net.isNegative() ? fin(0) : net.divide(qty, NET_UNIT_PRICE_SCALE);
}

/**
 * v7.0.69 (TD-227، تصمیم مالک محصول): قیمت واحد اقلام سند برای گردش انبار و بهای میانگین موزون (WAC) به ریال.
 * سند ریالی بدون تغییر؛ سند ارزی قیمت × نرخ تسعیر سند. سند ارزی بدون نرخ پذیرفته نمی‌شود (WAC ریالی با عدد ارزی خراب می‌شود).
 */
export function stockUnitPriceInIrr(unitPrice: DecimalValue, currency: unknown, exchangeRate: DecimalValue): FinancialDecimal {
  const cur = normalizeCurrency(currency);
  if (cur === 'IRR') return fin(unitPrice);
  const rate = fin(exchangeRate);
  if (!rate.isPositive()) {
    throw new ValidationError(`برای گردش انبار سند با ارز ${cur} نرخ تسعیر الزامی است.`);
  }
  return fin(unitPrice).multiply(rate).round(4);
}
