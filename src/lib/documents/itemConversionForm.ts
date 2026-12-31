import { fin } from '../financialDecimal';
import { formatPersianNumber } from '../../utils/persianNumber';
import { CONVERSION_SIDE_TITLES, SHARE_TOTAL, sharesByQuantity, type ConversionInput, type ConversionSide } from './itemConversion';

/** v12: what the user typed in the window of a conversion of goods («تبدیل کالا»), and what still has to be put right */

export interface ConversionGoods {
  id: number;
  name: string;
  code: string;
  unit: string;
  /** what the item has in each warehouse, by its code */
  stocks?: Record<string, number>;
}

export interface ConversionLineDraft {
  key: number;
  goods: ConversionGoods | null;
  quantity: string;
  location: string;
  /** of a made line, in percent; read only when the user writes the shares */
  share: string;
}

export interface ConversionDraft {
  date: string;
  refNumber: string;
  notes: string;
  extraCost: number;
  consumed: ConversionLineDraft[];
  made: ConversionLineDraft[];
  /** the user writes the shares of the made goods; otherwise the cost goes by quantity */
  ownShares: boolean;
}

export const emptyConversionLine = (key: number, location: string): ConversionLineDraft => ({ key, goods: null, quantity: '', location, share: '' });

export const emptyConversion = (date: string): ConversionDraft => ({
  date, refNumber: '', notes: '', extraCost: 0, consumed: [emptyConversionLine(1, '')], made: [emptyConversionLine(2, '')], ownShares: false,
});

export const linesOf = (draft: ConversionDraft, side: ConversionSide): ConversionLineDraft[] => (side === 'out' ? draft.consumed : draft.made);
export const withLines = (draft: ConversionDraft, side: ConversionSide, lines: ConversionLineDraft[]): ConversionDraft => (
  side === 'out' ? { ...draft, consumed: lines } : { ...draft, made: lines, ownShares: draft.ownShares && lines.length > 1 }
);
export const nextLineKey = (draft: ConversionDraft): number => Math.max(...draft.consumed.map(l => l.key), ...draft.made.map(l => l.key), 0) + 1;

/** Turns the user's own shares on (starting from the shares by quantity) or off */
export function withOwnShares(draft: ConversionDraft, ownShares: boolean): ConversionDraft {
  if (!ownShares) return { ...draft, ownShares };
  const shares = sharesByQuantity(draft.made.map(line => line.quantity));
  return { ...draft, ownShares, made: draft.made.map((line, place) => ({ ...line, share: shares[place] })) };
}

/** What a line takes of the cost now, in percent, for the text under its quantity; empty while a quantity is missing */
export function shownShare(draft: ConversionDraft, line: ConversionLineDraft): string {
  const share = sharesByQuantity(draft.made.map(l => l.quantity))[draft.made.indexOf(line)];
  return share ? formatPersianNumber(fin(share).toNumber(), 2) : '';
}

const typed = (line: ConversionLineDraft) => line.goods !== null || fin(line.quantity || 0).isPositive();
/** the rows that hold something; an untouched one is left out */
const filled = (lines: readonly ConversionLineDraft[]) => lines.filter(typed);

/** How much of the line's goods its warehouse lacks, together with the other lines that take from it; 0 when nothing */
export function shortOf(draft: ConversionDraft, line: ConversionLineDraft): number {
  if (!line.goods?.stocks) return 0;
  const { id, stocks } = line.goods;
  const wanted = draft.consumed.filter(l => l.goods?.id === id && l.location === line.location).reduce((sum, l) => sum.add(l.quantity || 0), fin(0));
  const short = wanted.subtract(stocks[line.location] ?? 0);
  return short.isPositive() ? short.round(4).toNumber() : 0;
}

/** What the user still has to put right before the record; null when nothing */
export function conversionBlock(draft: ConversionDraft): string | null {
  if (!draft.date) return 'تاریخ تبدیل را بنویسید.';
  for (const side of ['out', 'in'] as const) {
    const title = CONVERSION_SIDE_TITLES[side];
    const lines = filled(linesOf(draft, side));
    if (lines.length === 0) return `در بخش «${title}» دست‌کم یک کالا بنویسید.`;
    if (lines.some(line => line.goods === null)) return `یک ردیف از «${title}» کالا ندارد؛ کالایش را انتخاب کنید یا ردیف را بردارید.`;
    const uncounted = lines.find(line => !fin(line.quantity || 0).isPositive());
    if (uncounted) return `تعداد «${uncounted.goods?.name}» را بنویسید.`;
  }
  const both = draft.made.find(line => line.goods && draft.consumed.some(l => l.goods?.id === line.goods?.id));
  if (both) return `«${both.goods?.name}» در هر دو بخش آمده است؛ یک کالا به خودش تبدیل نمی‌شود.`;
  const short = filled(draft.consumed).find(line => shortOf(draft, line) > 0);
  if (short) return `موجودی «${short.goods?.name}» در انبار انتخاب‌شده ${formatPersianNumber(shortOf(draft, short), 4)} ${short.goods?.unit ?? ''} کم است.`;
  if (draft.ownShares) {
    const shares = filled(draft.made).map(line => fin(line.share || 0));
    if (shares.some(share => !share.isPositive())) return 'سهم بهای هر کالای ساخته‌شده را بنویسید.';
    const total = shares.reduce((sum, share) => sum.add(share), fin(0));
    if (!total.equals(SHARE_TOTAL)) return `جمع سهم‌های بها ${formatPersianNumber(total.toNumber(), 4)} درصد است و باید ${formatPersianNumber(SHARE_TOTAL, 0)} باشد.`;
  }
  return null;
}

/** The body of the request; `refNumber` is what `refNumberToSend` made of the typed number */
export function conversionBody(draft: ConversionDraft, refNumber: string): ConversionInput {
  const line = (l: ConversionLineDraft) => ({ itemId: l.goods?.id ?? 0, quantity: l.quantity, location: l.location || null });
  return {
    date: draft.date, refNumber, notes: draft.notes.trim(), extraCost: String(draft.extraCost || 0),
    consumed: filled(draft.consumed).map(line),
    made: filled(draft.made).map(l => ({ ...line(l), ...(draft.ownShares ? { share: l.share } : {}) })),
  };
}
