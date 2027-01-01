import { Briefcase, Clock, Filter, PhoneCall, TrendingUp, type LucideIcon } from 'lucide-react';

export type CrmTab = 'kanban' | 'list' | 'activities' | 'followups' | 'funnel';

interface TabLook { key: CrmTab; label: string; icon: LucideIcon; active: string; idle: string }

const BLUE = { active: 'bg-blue-600 text-white shadow-sm shadow-blue-600/30', idle: 'bg-slate-100 text-slate-600 hover:bg-slate-200/80' };
const TABS: readonly TabLook[] = [
  { key: 'kanban', label: 'قیف فروش', icon: Briefcase, ...BLUE },
  { key: 'list', label: 'جدول پرونده‌های فروش', icon: Filter, ...BLUE },
  { key: 'activities', label: 'دفترچه تماس‌ها و اقدامات', icon: PhoneCall, ...BLUE },
  { key: 'followups', label: 'پیگیری‌های من', icon: Clock, active: 'bg-amber-600 text-white shadow-sm shadow-amber-600/30', idle: 'bg-amber-50 text-amber-800 hover:bg-amber-100' },
  { key: 'funnel', label: 'گزارش قیف', icon: TrendingUp, active: 'bg-indigo-600 text-white shadow-sm shadow-indigo-600/30', idle: 'bg-indigo-50 text-indigo-800 hover:bg-indigo-100' },
];

/** The tabs of the sales page. `ownOpenFollowups` is the reader's own open follow-ups, as the list the tab opens. */
export function CrmTabs({ active, ownOpenFollowups, onOpen }: { active: CrmTab; ownOpenFollowups: string; onOpen: (tab: CrmTab) => void }) {
  return (
    <div className="flex items-center gap-1.5 overflow-x-auto pb-1 lg:pb-0 custom-scrollbar">
      {TABS.map(({ key, label, icon: Icon, active: on, idle }) => (
        <button
          key={key}
          onClick={() => onOpen(key)}
          className={`shrink-0 whitespace-nowrap px-4 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-2 cursor-pointer ${active === key ? on : idle}`}
        >
          <Icon size={15} />
          {key === 'followups' ? `${label} (${ownOpenFollowups})` : label}
        </button>
      ))}
    </div>
  );
}
