import { customType } from 'drizzle-orm/pg-core';
import { Money, money, moneyToDriver } from '../../lib/money.js';

/**
 * v7.0.67 (P2-6 / TD-210): ستون مبلغ numeric(18,4) که مقدارش در سرور Money (Decimal) است، نه double.
 * نوع پایگاه‌داده تغییر نمی‌کند (مهاجرت لازم نیست)؛ فقط نگاشت درایور عوض می‌شود.
 */
export const moneyNumeric = customType<{ data: Money; driverData: string; config: { precision?: number; scale?: number } }>({
  dataType(config) {
    return `numeric(${config?.precision ?? 18}, ${config?.scale ?? 4})`;
  },
  fromDriver(value: string): Money {
    return new Money(value);
  },
  toDriver(value: Money): string {
    return moneyToDriver(value);
  },
});

/**
 * v12 (request 7): the unit price of a document line, numeric(24,10). A line written in the second unit of its item keeps its
 * amount (quantity × price) only when the price of the main unit has more than the four decimals of an amount.
 */
export const unitPriceNumeric = customType<{ data: Money; driverData: string }>({
  dataType: () => 'numeric(24, 10)',
  fromDriver: (value: string): Money => new Money(value),
  toDriver: (value: Money): string => money(value).round(10).toString(),
});
