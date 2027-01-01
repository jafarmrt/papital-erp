import type { BudgetTone } from '../../../lib/accounting/budget';

/** v12: the colour of «نتیجه»; the words beside it always say the same, for paper and for whoever does not see the colour */
export const BUDGET_TONE_CLASS: Record<BudgetTone, string> = {
  good: 'text-emerald-700 dark:text-emerald-300',
  over: 'text-rose-700 dark:text-rose-300',
  under: 'text-amber-700 dark:text-amber-300',
  even: 'text-slate-700 dark:text-slate-200',
  none: 'text-slate-500 dark:text-slate-400',
};
