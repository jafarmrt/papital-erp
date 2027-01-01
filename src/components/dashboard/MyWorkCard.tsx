import { Link } from 'react-router-dom';
import { CalendarClock, CheckSquare, ChevronLeft, CreditCard, FileText, Hammer, ListTodo, Package, PhoneCall, ShoppingBag, Users, type LucideIcon } from 'lucide-react';
import { useMyWorkQuery } from '../../hooks/queries/useDashboardQueries';
import { mayHaveWork, myWorkLabel, type MyWorkKey } from '../../lib/dashboard/myWork';
import type { ViewerAccess } from '../../lib/permissions/pageAccess';
import { formatPersianNumber } from '../../utils';

const ICONS: Record<MyWorkKey, LucideIcon> = {
  approvals: CheckSquare,
  due_followups: PhoneCall,
  team_followups: Users,
  late_projects: CalendarClock,
  draft_vouchers: FileText,
  due_cheques: CreditCard,
  open_requisitions: ShoppingBag,
  reorder_items: Package,
  workshop_tasks: Hammer,
};

/**
 * Full review fixes, package 8: «کار امروز من» at the top of the dashboard. Each row is one number and the list that holds
 * exactly those records; a row with nothing waiting is left out, and a number that could not be read says so. After a failed
 * refresh the rows stay under the message. A user whose role does none of these works sees no card.
 */
export function MyWorkCard({ viewer }: { viewer: ViewerAccess }) {
  const enabled = mayHaveWork(viewer);
  const { data: rows, isError, isFetching, refetch } = useMyWorkQuery(enabled);
  if (!enabled || (!isError && rows?.length === 0)) return null;
  const waiting = (rows ?? []).filter(row => row.count !== 0 && myWorkLabel(row));
  return (
    <section className="bg-white rounded-3xl border border-slate-200 shadow-xs p-5" aria-labelledby="my-work-title">
      <header className="flex items-center gap-2 mb-3">
        <span className="w-9 h-9 rounded-xl bg-blue-100 text-blue-600 flex items-center justify-center" aria-hidden="true"><ListTodo size={18} /></span>
        <h2 id="my-work-title" className="text-sm font-extrabold text-slate-800">کار امروز من</h2>
      </header>
      {isError && (
        <p className="text-xs text-slate-600 mb-2" role="alert">
          کارهای منتظر شما {rows ? 'به‌روز' : 'خوانده'} نشد.{' '}
          <button type="button" className="font-bold text-blue-700 underline disabled:opacity-60" disabled={isFetching} onClick={() => void refetch()}>تلاش دوباره</button>
        </p>
      )}
      {!rows ? (
        !isError && <p className="text-xs text-slate-500 min-h-11">در حال بارگذاری…</p>
      ) : waiting.length === 0 ? (
        <p className="text-xs text-slate-500">کاری منتظر شما نیست.</p>
      ) : (
        <ul className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
          {waiting.map(row => {
            const Icon = ICONS[row.key];
            return (
              <li key={row.key}>
                <Link to={row.path} className="flex items-center gap-2.5 min-h-11 rounded-xl border border-slate-200 px-3 py-2 hover:bg-slate-50 hover:border-blue-300">
                  <Icon size={16} className="text-slate-500 shrink-0" aria-hidden="true" />
                  <span className="flex-1 min-w-0 text-xs text-slate-700">
                    {row.count === null ? `${myWorkLabel(row)}: شمار آن خوانده نشد` : (
                      <><strong className="text-base font-black text-blue-700">{formatPersianNumber(row.count)}</strong> {myWorkLabel(row)}</>
                    )}
                  </span>
                  <ChevronLeft size={14} className="text-slate-400 shrink-0" aria-hidden="true" />
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
