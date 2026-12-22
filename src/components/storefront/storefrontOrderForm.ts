import type { StorefrontOrderAction } from '../../hooks/queries/useStorefrontQueries';

/** What the parts of one site order's screen share: the look of a button and a field, and the action the order sends */
export const ORDER_BUTTON = 'min-h-11 rounded-xl px-4 py-2.5 text-sm font-bold disabled:opacity-50';
export const ORDER_FIELD = 'w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-base sm:text-sm';

export type RunOrderAction = (action: StorefrontOrderAction, done: string, after?: () => void) => void;
