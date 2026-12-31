import { fin, type FinancialDecimal } from '../financialDecimal';
import type { EnteredUnitInput } from '../units/secondUnit';

/**
 * v12: conversion of goods («تبدیل کالا», the document type `conversion`): goods of the stock are consumed and the goods made
 * from them come in at the same cost, in one document (docs/rules/inventory.md «Conversion of Goods»). Shared by the server and
 * the window of the stock documents page; it depends on nothing of either.
 */
export { CONVERSION_TYPE } from './documentDirection';
export const CONVERSION_TITLE = 'تبدیل کالا';
export const CONVERSION_OWN_WINDOW = 'تبدیل کالا فقط از دکمهٔ «تبدیل کالا» در صفحهٔ «ورود و خروج انبار» ثبت می‌شود.';

/** `out`: the goods the conversion consumed; `in`: the goods it made */
export type ConversionSide = 'out' | 'in';
export const CONVERSION_SIDE_TITLES: Readonly<Record<ConversionSide, string>> = Object.freeze({ out: 'کالاهای مصرف‌شده', in: 'کالاهای ساخته‌شده' });

/** It takes goods out and brings goods in, so it asks for the key of both («ثبت خروج کالا» and «ثبت ورود کالا») */
export const CONVERSION_PERMISSIONS: Readonly<Record<ConversionSide, string>> = Object.freeze({ out: 'warehouse.out', in: 'warehouse.in' });

/** the lines of each part, at most */
export const CONVERSION_MAX_LINES = 100;

/** `quantity` is in the main unit of the item, or in the second one `enteredUnit` names (request 7) */
export interface ConversionLineInput extends EnteredUnitInput {
  itemId: number;
  /** decimal text */
  quantity: string;
  /** code or name; empty is the default warehouse */
  location?: string | null;
}

export interface MadeLineInput extends ConversionLineInput {
  /** the part of the cost this line takes, in percent; on every line or on none (then the cost goes by quantity) */
  share?: string | null;
}

export interface ConversionInput {
  date: string;
  /** empty or `auto` takes the next number of the series */
  refNumber?: string | null;
  notes?: string | null;
  /** rials beside the cost of the consumed goods that the made ones take */
  extraCost?: string | null;
  consumed: ConversionLineInput[];
  made: MadeLineInput[];
}

export const SHARE_TOTAL = 100;

/** The shares by quantity, in percent with four decimals; the last line takes what the rounding leaves, so they add up to 100 */
export function sharesByQuantity(quantities: readonly string[]): string[] {
  const read = quantities.map(q => fin(q || 0));
  const total = read.reduce((sum, q) => sum.add(q), fin(0));
  if (!total.isPositive()) return quantities.map(() => '');
  const last = read.map(q => q.isPositive()).lastIndexOf(true);
  let left = fin(SHARE_TOTAL);
  return read.map((quantity, place) => {
    if (!quantity.isPositive()) return '';
    const share = place === last ? left : quantity.multiply(SHARE_TOTAL).divide(total).round(4);
    left = left.subtract(share);
    return share.toString();
  });
}

/** What each made line takes of the cost, by its weight (its share, or its quantity); the last line takes what the rounding leaves */
export function splitConversionCost(total: FinancialDecimal, weights: readonly FinancialDecimal[]): FinancialDecimal[] {
  const sum = weights.reduce((all, weight) => all.add(weight), fin(0));
  let left = total;
  return weights.map((weight, place) => {
    const part = place === weights.length - 1 ? left : total.multiply(weight).divide(sum).round(4);
    left = left.subtract(part);
    return part;
  });
}

interface SidedLine { conversionSide?: ConversionSide | null }

/** Whether a line of a document is one of the goods a conversion consumed, which are no part of the value of the document */
export const isConsumedLine = (line: SidedLine): boolean => line.conversionSide === 'out';

/** The lines a document is worth: all of them, and of a conversion the made goods only (they carry the cost of the consumed ones) */
export const valuedLines = <T extends SidedLine>(lines: readonly T[]): T[] => lines.filter(line => !isConsumedLine(line));

/** The lines of a document as it is shown: the two parts of a conversion under their titles, any other document in one part */
export function documentParts<T extends SidedLine>(lines: readonly T[]): Array<{ title: string | null; lines: T[] }> {
  if (!lines.some(line => line.conversionSide)) return [{ title: null, lines: [...lines] }];
  return (['out', 'in'] as const).map(side => ({ title: CONVERSION_SIDE_TITLES[side], lines: lines.filter(line => line.conversionSide === side) }));
}
