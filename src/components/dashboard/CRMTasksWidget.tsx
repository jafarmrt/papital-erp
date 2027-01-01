import { useState, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { Target, Clock, CheckCircle2, ArrowLeft, Sparkles, Search, X } from 'lucide-react';
import { toPersianDigits, formatPersianPrice, getTodayJalaliDate, isoToJalaliDate } from '../../utils';
import { CRMLead, CRMActivity } from '../../types';
import { searchMatches } from '../../lib/search/searchText';
import { followupListAddress, type FollowupScope } from '../../lib/crm/followupAddress';
import { knownCount, type ReadState } from '../../lib/readState';
import { leadAmount } from '../../lib/crm/leadAmount';
import { ListState } from '../common/ListState';

const NONE_OF_MINE = 'خودتان پیگیری معوق یا برای امروز ندارید.';

interface CRMTasksWidgetProps {
  leads: CRMLead[];
  /** v9.0.14 (TD-428): پیگیری‌های باز از `GET /crm/followups` (به ترتیب سررسید)، نه اقدام‌های ۳۰ روز اخیر */
  activities: CRMActivity[];
  /** شمار همه پیگیری‌های باز با سررسید امروز یا گذشته (سرور) */
  dueCount?: number;
  /** شمار همه پیگیری‌های باز (سرور) */
  openCount?: number;
  /** v12: whose follow-ups these are */
  scope?: FollowupScope;
  /** the due ones of everyone; only for a reader who may see them, who may then change the scope */
  everyoneDueCount?: number;
  onScopeChange?: (scope: FollowupScope) => void;
  loading?: boolean;
  followupsRead: ReadState;
  leadsRead: ReadState;
  onRefresh?: () => void;
  onSelectLead?: (lead: CRMLead) => void;
}

export function CRMTasksWidget({
  leads = [],
  activities = [],
  dueCount,
  openCount,
  scope = 'mine',
  everyoneDueCount,
  onScopeChange,
  loading = false,
  followupsRead,
  leadsRead,
  onRefresh,
  onSelectLead
}: CRMTasksWidgetProps) {
  const navigate = useNavigate();
  const todayJalali = getTodayJalaliDate();
  const [activeFilter, setActiveFilter] = useState<'today_overdue' | 'all_pending' | 'won_deals'>('today_overdue');
  const [searchQuery, setSearchQuery] = useState<string>('');

  // Filter activities with followups
  const pendingFollowups = useMemo(() => {
    return activities
      .filter((act) => act.nextFollowUpDate && !act.isFollowUpCompleted && (act as any).isDeleted !== 1)
      .sort((a, b) => (a.nextFollowUpDate || '').localeCompare(b.nextFollowUpDate || ''));
  }, [activities]);

  const todayAndOverdueFollowups = useMemo(() => {
    return pendingFollowups.filter((act) => {
      // v7.0.132 (TD-232): سررسید ذخیره‌شده میلادی ISO است؛ برای مقایسه با امروز به شمسی YYYY/MM/DD تبدیل می‌شود
      return isoToJalaliDate(act.nextFollowUpDate) <= todayJalali;
    });
  }, [pendingFollowups, todayJalali]);

  const wonLeads = useMemo(() => {
    return leads
      .filter((l) => l.stage === 'won')
      .sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
  }, [leads]);

  // Search filtration
  const displayedItems = useMemo(() => {
    if (activeFilter === 'won_deals') {
      return wonLeads.filter((l) => searchMatches(searchQuery, l.title, l.customerName, l.company, l.assignedTo));
    }

    const baseList = activeFilter === 'today_overdue' ? todayAndOverdueFollowups : pendingFollowups;
    return baseList.filter((act) => searchMatches(
      searchQuery, act.title, act.customerName, (act as any).leadCustomerName, act.nextFollowUpTask, act.assignedTo, act.loggedBy,
    ));
  }, [activeFilter, wonLeads, todayAndOverdueFollowups, pendingFollowups, searchQuery]);

  // v9.0.14 (TD-428): شمارها از سرور؛ فهرست فقط صفحه اول پیگیری‌های باز است
  const dueTotal = Math.max(dueCount ?? 0, todayAndOverdueFollowups.length);
  const openTotal = Math.max(openCount ?? 0, pendingFollowups.length);
  const colleaguesDue = scope === 'mine' ? Math.max(0, (everyoneDueCount ?? 0) - dueTotal) : 0;
  const totalCountForTab =
    activeFilter === 'today_overdue'
      ? dueTotal
      : activeFilter === 'all_pending'
      ? openTotal
      : wonLeads.length;

  return (
    <div className="bg-white border border-slate-200/80 rounded-3xl p-5 shadow-xs flex flex-col h-full">
      {/* Header */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 mb-3">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-rose-50 text-rose-600 flex items-center justify-center font-bold shrink-0">
            <Target size={18} />
          </div>
          <div>
            <h2 className="text-sm font-extrabold text-slate-800 flex items-center gap-2">
              <span>پیگیری‌های ارتباط با مشتری و فروش</span>
              {dueTotal > 0 && (
                <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-rose-600 text-white animate-pulse">
                  {toPersianDigits(dueTotal)} نیازمند اقدام
                </span>
              )}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">{scope === 'mine' ? 'تماس‌ها و جلسه‌هایی که خودتان مسئول آن‌هایید' : 'تماس‌ها و جلسه‌های همه همکاران'}</p>
            {dueTotal > 0 && colleaguesDue > 0 && <p className="text-xs text-amber-700 mt-0.5">همکارانتان هم {toPersianDigits(colleaguesDue)} پیگیری معوق یا برای امروز دارند.</p>}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto justify-end">
          {(everyoneDueCount !== undefined || scope === 'all') && onScopeChange && (
            <div role="group" aria-label="پیگیری‌های چه کسی" className="flex rounded-xl border border-slate-200 overflow-hidden text-xs font-bold">
              {([['mine', 'خودم'], ['all', 'همه همکاران']] as const).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={scope === value}
                  onClick={() => { onScopeChange(value); setSearchQuery(''); }}
                  className={`px-2.5 py-1.5 ${scope === value ? 'bg-slate-800 text-white' : 'bg-white text-slate-600 hover:bg-slate-50'}`}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
          <button
            onClick={() => navigate('/crm')}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-rose-50 text-rose-700 hover:bg-rose-100 text-xs font-bold transition-colors"
          >
            <span>ورود به ارتباط با مشتری</span>
            <ArrowLeft size={13} />
          </button>
        </div>
      </div>

      {/* Filter Tabs */}
      <div className="flex items-center gap-1.5 p-1 bg-slate-100/80 rounded-2xl mb-2.5 text-xs font-semibold">
        {([
          { key: 'today_overdue', label: 'امروز و معوق', icon: Clock, color: 'text-rose-500', count: knownCount(followupsRead, dueTotal) },
          { key: 'all_pending', label: 'همه پیگیری‌ها', icon: Target, color: 'text-blue-500', count: knownCount(followupsRead, openTotal) },
          { key: 'won_deals', label: 'معاملات موفق', icon: Sparkles, color: 'text-emerald-500', count: knownCount(leadsRead, wonLeads.length) },
        ] as const).map(({ key, label, icon: Icon, color, count }) => (
          <button
            key={key}
            onClick={() => {
              setActiveFilter(key);
              setSearchQuery('');
            }}
            className={`flex-1 py-1.5 px-2.5 rounded-xl transition-all flex items-center justify-center gap-1.5 ${
              activeFilter === key ? 'bg-white text-slate-900 shadow-xs font-bold' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Icon size={13} className={activeFilter === key ? color : ''} />
            <span>{label}</span>
            <span className="text-[11px] px-1.5 py-0.2 bg-slate-200/80 rounded-full">{count}</span>
          </button>
        ))}
      </div>

      {/* Search Bar when items > 3 */}
      {totalCountForTab > 3 && (
        <div className="relative mb-2.5">
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="جست‌وجو در نام مشتری، عنوان یا اقدام بعدی..."
            className="w-full pl-8 pr-8 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-1 focus:ring-rose-400 text-slate-700"
          />
          <Search size={13} className="absolute right-2.5 top-2.5 text-slate-500" />
          {searchQuery && (
            <button aria-label="پاک کردن جست‌وجو"
              onClick={() => setSearchQuery('')}
              className="absolute left-0 md:left-2.5 inset-y-0 my-auto h-fit flex items-center justify-center text-slate-500 hover:text-slate-600"
            >
              <X size={13} />
            </button>
          )}
        </div>
      )}

      {/* List content with scrollbar */}
      <div className="flex-1 overflow-y-auto space-y-2.5 max-h-72 sm:max-h-80 pr-1">
        {loading ? (
          <div className="space-y-2 py-4">
            {Array.from({ length: 3 }).map((_, i) => (
              <div key={i} className="h-16 bg-slate-100 rounded-2xl animate-pulse" />
            ))}
          </div>
        ) : activeFilter === 'today_overdue' && todayAndOverdueFollowups.length === 0 ? (
          <ListState read={followupsRead} failedTitle="پیگیری‌ها از سرور خوانده نشد" empty={colleaguesDue > 0 ? (
            <div className="text-center py-8 px-4 bg-amber-50 border border-amber-200 rounded-2xl text-xs text-amber-900">
              <p className="font-bold">{NONE_OF_MINE}</p>
              <p className="mt-1">همکارانتان {toPersianDigits(colleaguesDue)} پیگیری معوق یا برای امروز دارند؛ «همه همکاران» را بزنید.</p>
            </div>
          ) : (
            <div className="text-center py-8 px-4 bg-emerald-50/50 border border-emerald-100 rounded-2xl">
              <div className="w-10 h-10 mx-auto rounded-full bg-emerald-100 text-emerald-600 flex items-center justify-center mb-2">
                <CheckCircle2 size={20} />
              </div>
              <p className="text-xs font-bold text-emerald-800">{scope === 'mine' ? NONE_OF_MINE : 'هیچ همکاری پیگیری معوق یا برای امروز ندارد.'}</p>
            </div>
          )} />
        ) : activeFilter === 'all_pending' && pendingFollowups.length === 0 ? (
          <ListState read={followupsRead} failedTitle="پیگیری‌ها از سرور خوانده نشد" empty={scope === 'mine' ? 'خودتان پیگیری بازی ندارید.' : 'هیچ پیگیری بازی ثبت نشده است.'} />
        ) : activeFilter === 'won_deals' && wonLeads.length === 0 ? (
          <ListState read={leadsRead} failedTitle="پرونده‌های فروش از سرور خوانده نشد" empty="هنوز معامله موفقی ثبت نشده است." />
        ) : displayedItems.length === 0 && searchQuery ? (
          <div className="text-center py-6 text-slate-500 text-xs bg-slate-50 rounded-2xl">
            موردی مطابق با عبارت «{searchQuery}» پیدا نشد.
          </div>
        ) : activeFilter === 'won_deals' ? (
          (displayedItems as CRMLead[]).map((lead) => (
            <div
              key={lead.id}
              onClick={() => navigate(`/crm?leadId=${lead.id}`)}
              className="p-3 bg-emerald-50/60 hover:bg-emerald-100/80 border border-emerald-200/80 rounded-2xl transition-all cursor-pointer flex items-center justify-between gap-3"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" />
                  <h4 className="font-bold text-xs text-slate-800 truncate">{lead.title}</h4>
                </div>
                <p className="text-[11px] text-slate-600 mt-0.5 truncate">
                  مشتری: {lead.customerName || lead.company || '—'}
                </p>
              </div>
              <div className="text-left shrink-0">
                <span className="text-xs font-black text-emerald-700">
                  {formatPersianPrice(leadAmount(lead).value, leadAmount(lead).currency ?? undefined)}
                </span>
                <span className="block text-[11px] text-slate-600 mt-0.5">مسئول: {lead.assignedTo || '—'}</span>
              </div>
            </div>
          ))
        ) : (
          (displayedItems as CRMActivity[]).map((act) => {
            const dueJalali = isoToJalaliDate(act.nextFollowUpDate);
            const isOverdue = dueJalali < todayJalali;
            const isToday = dueJalali === todayJalali;

            return (
              <div
                key={act.id}
                onClick={() => navigate(act.leadId ? `/crm?leadId=${act.leadId}` : `/crm?activityId=${act.id}`)}
                className={`p-3 rounded-2xl border transition-all cursor-pointer flex flex-col justify-between gap-2 ${
                  isOverdue
                    ? 'bg-rose-50/70 border-rose-200/80 hover:bg-rose-100/80'
                    : isToday
                    ? 'bg-amber-50/70 border-amber-200/80 hover:bg-amber-100/80'
                    : 'bg-slate-50 border-slate-200 hover:bg-slate-100/80'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`w-2 h-2 rounded-full shrink-0 ${
                          isOverdue ? 'bg-rose-500' : isToday ? 'bg-amber-500' : 'bg-blue-500'
                        }`}
                      />
                      <h4 className="font-bold text-xs text-slate-800 truncate">{act.title}</h4>
                    </div>
                    {act.nextFollowUpTask && (
                      <p className="text-[11px] text-slate-600 font-medium mt-1 truncate">
                        📝 اقدام بعدی: {act.nextFollowUpTask}
                      </p>
                    )}
                  </div>

                  <span
                    className={`px-2 py-0.5 rounded-lg text-[11px] font-extrabold shrink-0 ${
                      isOverdue
                        ? 'bg-rose-200/80 text-rose-800'
                        : isToday
                        ? 'bg-amber-200/80 text-amber-800'
                        : 'bg-slate-200 text-slate-700'
                    }`}
                  >
                    {isOverdue ? 'معوق' : isToday ? 'امروز' : toPersianDigits(dueJalali)}
                  </span>
                </div>

                <div className="flex items-center justify-between text-[11px] text-slate-600 pt-1 border-t border-slate-200/60">
                  <span className="truncate">
                    مشتری: {act.customerName || (act as any).leadCustomerName || '—'}
                  </span>
                  <span className="shrink-0 font-medium">مسئول: {act.assignedTo || act.loggedBy || '—'}</span>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Footer counter and quick link */}
      {totalCountForTab > 0 && (
        <div className="pt-2.5 mt-2 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-500">
          <span>
            نمایش {toPersianDigits(displayedItems.length)} از {toPersianDigits(totalCountForTab)} مورد
          </span>
          <button
            onClick={() => navigate(activeFilter === 'won_deals' ? '/crm' : followupListAddress({ dueOnly: activeFilter === 'today_overdue', scope }))}
            className="text-rose-600 hover:text-rose-800 font-bold flex items-center gap-1"
          >
            <span>مدیریت کامل در ارتباط با مشتری</span>
            <ArrowLeft size={12} />
          </button>
        </div>
      )}
    </div>
  );
}
