import { createContext, useContext, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { LucideIcon } from 'lucide-react';

/**
 * The one header of every page (docs/rules/ui.md, «Page Header»): a white card with the page's only `h1`, a line on what the
 * page is for and its buttons. The title is the name the page has in the side menu, so a message or a guide that names a page
 * names what its reader sees. What belongs to the whole page (tabs, its few numbers) comes as `children`, inside the card.
 */
export interface PageHeaderProps {
  icon: LucideIcon;
  title: string;
  /** a count or a state beside the title */
  badge?: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  /** takes the element that the buttons of a tab stand in (`PageActionsSlot`) */
  actionsRef?: (element: HTMLElement | null) => void;
  children?: ReactNode;
}

export function PageHeader({ icon: Icon, title, badge, description, actions, actionsRef, children }: PageHeaderProps) {
  return (
    <header className="no-print print:hidden shrink-0 rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 shadow-xs text-right space-y-4">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className={`flex min-w-0 flex-1 gap-3 ${description ? 'items-start' : 'items-center'}`}>
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-blue-700" aria-hidden="true">
            <Icon size={22} />
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <h1 className="text-lg font-black text-slate-900">{title}</h1>
              {badge}
            </div>
            {description && <p className="mt-1 max-w-4xl text-xs leading-5 text-slate-500 wrap-anywhere">{description}</p>}
          </div>
        </div>
        {(actions || actionsRef) && (
          <div className="flex flex-wrap items-center gap-2 lg:max-w-[70%] lg:shrink-0 lg:justify-end">
            {actionsRef && <div ref={actionsRef} className="contents" />}
            {actions}
          </div>
        )}
      </div>
      {children}
    </header>
  );
}

/** the place of a tab's buttons in the header of its page; a tab shown alone keeps them above its content */
export const PageActionsSlot = createContext<HTMLElement | null>(null);

/** the buttons of a tab, shown in the one header of the page, so the tab needs no second title card for them */
export function PageActions({ children }: { children: ReactNode }) {
  const slot = useContext(PageActionsSlot);
  if (slot) return createPortal(children, slot);
  return <div className="no-print print:hidden flex flex-wrap items-center justify-end gap-2">{children}</div>;
}

const STAT_TONES = {
  blue: 'bg-blue-50 text-blue-700',
  amber: 'bg-amber-50 text-amber-700',
  emerald: 'bg-emerald-50 text-emerald-700',
  rose: 'bg-rose-50 text-rose-700',
  purple: 'bg-purple-50 text-purple-700',
} as const;

interface PageStatProps {
  icon: LucideIcon;
  tone: keyof typeof STAT_TONES;
  label: string;
  /** takes the whole row while two cards stand in one */
  wide?: boolean;
  children: ReactNode;
}

/** one number of a page header */
export function PageStat({ icon: Icon, tone, label, wide = false, children }: PageStatProps) {
  return (
    <div className={`flex min-w-0 items-center gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3 ${wide ? 'col-span-2 xl:col-span-1' : ''}`}>
      <div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg ${STAT_TONES[tone]}`} aria-hidden="true">
        <Icon size={20} />
      </div>
      <div className="min-w-0">
        <p className="text-[11px] text-slate-600">{label}</p>
        {children}
      </div>
    </div>
  );
}
