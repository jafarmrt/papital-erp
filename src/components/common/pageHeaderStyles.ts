/** The buttons of a page header: one main button, the others plain (docs/rules/ui.md, «Page Header») */
const BASE = 'inline-flex max-md:min-h-10 items-center justify-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition-colors cursor-pointer disabled:cursor-not-allowed disabled:opacity-50';

export const HEADER_PRIMARY_BUTTON = `${BASE} bg-blue-600 text-white shadow-xs hover:bg-blue-700`;
export const HEADER_BUTTON = `${BASE} border border-slate-200 bg-white text-slate-700 hover:bg-slate-50`;

/** two or three views of one page side by side in its header */
export const HEADER_SWITCH = 'flex w-fit max-w-full flex-wrap gap-1 rounded-xl bg-slate-100 p-1';
export const headerSwitchButton = (active: boolean) =>
  `inline-flex items-center justify-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-bold transition-colors cursor-pointer ${active ? 'bg-white text-blue-700 shadow-xs' : 'text-slate-600 hover:text-slate-900'}`;
