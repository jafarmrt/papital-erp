import { fin } from '../financialDecimal.js';
import type { PurchaseCostBasis, PurchaseCostInput, PurchaseCostSheet } from './purchaseCost.js';

/** v12: the form of «هزینهٔ خرید»: one cost at a time, previewed before it is recorded */
export interface CostDraft {
  title: string;
  partyId: number | null;
  partyName: string;
  amount: number;
  currency: string;
  exchangeRate: number;
  basis: PurchaseCostBasis;
  date: string;
  note: string;
}

export const COST_REASON_MIN = 3;

export const emptyCostDraft = (today: string): CostDraft => ({
  title: '', partyId: null, partyName: '', amount: 0, currency: 'IRR', exchangeRate: 0, basis: 'value', date: today, note: '',
});

/** What the user still has to fill in; null when nothing */
export function costBlock(draft: CostDraft): string | null {
  if (draft.title.trim().length < 2) return 'بنویسید هزینه برای چه بوده است، مثل «کرایهٔ حمل».';
  if (draft.partyId === null) return 'انتخاب کنید این هزینه را به چه کسی بدهکارید.';
  if (!fin(draft.amount).isPositive()) return 'مبلغ هزینه را بنویسید.';
  if (draft.currency !== 'IRR' && !fin(draft.exchangeRate).isPositive()) return 'نرخ ارز هزینه را بنویسید.';
  return draft.date ? null : 'تاریخ هزینه را انتخاب کنید.';
}

export const costInput = (sheet: PurchaseCostSheet, draft: CostDraft): PurchaseCostInput => ({
  version: sheet.version, date: draft.date, title: draft.title.trim(), partyId: draft.partyId ?? 0, amount: draft.amount, currency: draft.currency,
  ...(draft.currency === 'IRR' ? {} : { exchangeRate: draft.exchangeRate }), basis: draft.basis, ...(draft.note.trim() ? { note: draft.note.trim() } : {}),
});
