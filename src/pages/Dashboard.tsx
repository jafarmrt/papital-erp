import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth, useHasAnyPermission, useHasPermission } from '../contexts/AuthContext';
import { useDashboardCrm } from '../hooks/useDashboardCrm';
import { dashboardLeadCapNotice, isOpenLead } from '../lib/crm/crmListPages';
import { useDashboardDailyLogs } from '../hooks/useDashboardDailyLogs';
import { MyWorkCard } from '../components/dashboard/MyWorkCard';
import { PersonalBanner } from '../components/dashboard/PersonalBanner';
import { CustomizableShortcuts } from '../components/dashboard/CustomizableShortcuts';
import { InteractiveJalaliCalendar, CalendarEventItem } from '../components/dashboard/InteractiveJalaliCalendar';
import { CRMTasksWidget } from '../components/dashboard/CRMTasksWidget';
import { useCrmFollowups } from '../hooks/useCrmFollowups';
import type { FollowupScope } from '../lib/crm/followupAddress';
import { DailyLogsMentionsWidget } from '../components/dashboard/DailyLogsMentionsWidget';
import { KeyNumbersCard } from '../components/dashboard/KeyNumbersCard';
import { FairTradeCard } from '../components/dashboard/FairTradeCard';
import { doesWork } from '../lib/dashboard/roleWork';
import { DASHBOARD_NUMBERS_PERMISSIONS } from '../lib/permissions/reportPermissions';
import { MyBirthdayBanner } from '../components/dashboard/social/MyBirthdayBanner';
import { ColleagueBirthdaysCard } from '../components/dashboard/social/ColleagueBirthdaysCard';
import { OnlineColleaguesCard } from '../components/dashboard/social/OnlineColleaguesCard';
import { useBirthdaysQuery, usePresenceQuery } from '../hooks/queries/useSocialQueries';
import { Warehouse, ArrowLeft, Sparkles } from 'lucide-react';
import { isoToJalaliDate } from '../utils';
import { readsTogether, readStateOf } from '../lib/readState';

export default function Dashboard() {
  const navigate = useNavigate();
  const { user, userPermissions } = useAuth();

  // v9.0.262 (TD-639): daily logs only for holders of daily_logs.view, with the dashboard's own requests
  const canViewDailyLogs = useHasPermission('daily_logs.view');
  const canCreateDailyLogs = useHasPermission('daily_logs.create');
  const {
    logs: dailyLogs,
    mentionedLogs,
    stats: dailyStats,
    statsKnown: dailyStatsKnown,
    loading: logsLoading,
    logsRead,
    mentionedRead,
  } = useDashboardDailyLogs(canViewDailyLogs);

  const hasCrmPermission = Boolean(
    userPermissions?.isAdmin ||
    Array.isArray(userPermissions?.permissions) && userPermissions.permissions.includes('crm.view')
  );

  // v9.0.290 (TD-674): پرونده‌ها و اقدام‌ها فقط برای دارنده crm.view و بی داده‌های صفحه ارتباط با مشتری که پیشخوان نشان نمی‌دهد
  const {
    leads,
    activities,
    loading: crmLoading,
    read: crmRead,
    leadsRead,
    refresh: fetchCRMData
  } = useDashboardCrm(hasCrmPermission);

  const leadCapNotice = hasCrmPermission ? dashboardLeadCapNotice(leads.filter(isOpenLead).length) : null;

  // v9.0.14 (TD-428): ویجت «امروز و معوق» از پیگیری‌های باز سرور، بی بازه تاریخ اقدام
  // v12: the reader's own, or everyone's for who may see them
  const [followupScope, setFollowupScope] = useState<FollowupScope>('mine');
  const openFollowups = useCrmFollowups({ status: 'pending', assignedPersonnelId: followupScope, page: 1, limit: 200 }, hasCrmPermission);

  // v7.0.53 / v7.0.55 (audit P2-10): کارت «وضعیت انبار» برای دارندگان reports.view یا warehouse.view (مجوز آمار داشبورد انبار)
  const canViewWarehouseStatus = Boolean(
    userPermissions?.isAdmin ||
    Array.isArray(userPermissions?.permissions) &&
      (userPermissions.permissions.includes('reports.view') || userPermissions.permissions.includes('warehouse.view'))
  );

  // v10.1.15 (D-03 بخش ۴، ت۱۴) و v12: «عددهای مهم» برای دارنده دست‌کم یکی از کلیدهای آن
  const canViewNumbers = useHasAnyPermission(DASHBOARD_NUMBERS_PERMISSIONS);

  // v10.2 package 9: the group dashboard («پیشخوان گروهی») for every signed-in user, no amounts
  const birthdays = useBirthdaysQuery();
  const presence = usePresenceQuery();

  // Convert CRM activities and Daily Logs into Calendar Event items
  const calendarEvents = useMemo<CalendarEventItem[]>(() => {
    const items: CalendarEventItem[] = [];

    // CRM Follow-ups (Only if user has CRM permission)
    if (hasCrmPermission && Array.isArray(activities)) {
      activities.forEach((act) => {
        if (act.nextFollowUpDate) {
          items.push({
            id: `crm-act-${act.id}`,
            title: act.title || 'پیگیری ارتباط با مشتری',
            // v7.0.132 (TD-232): سررسید میلادی ISO ذخیره می‌شود؛ تقویم داشبورد شمسی YYYY/MM/DD می‌خواهد
            date: isoToJalaliDate(act.nextFollowUpDate),
            type: 'crm_followup',
            customerName: act.customerName || '',
            assignedTo: act.assignedTo || '',
            raw: act
          });
        }
      });
    }

    // CRM Leads with expected close dates (Only if user has CRM permission)
    if (hasCrmPermission && Array.isArray(leads)) {
      leads.forEach((lead) => {
        if (lead.expectedCloseDate && lead.stage !== 'won' && lead.stage !== 'lost') {
          items.push({
            id: `crm-lead-${lead.id}`,
            title: `سررسید معامله: ${lead.title}`,
            date: isoToJalaliDate(lead.expectedCloseDate),
            type: 'crm_close',
            customerName: lead.customerName || lead.company || '',
            assignedTo: lead.assignedTo || '',
            raw: lead
          });
        }
      });
    }

    // Daily work logs
    if (Array.isArray(dailyLogs)) {
      dailyLogs.slice(0, 50).forEach((log) => {
        const d = log.date;
        if (d && typeof d === 'string') {
          items.push({
            id: `log-${log.id}`,
            title: `گزارش کار: ${log.userFullName || log.username || 'همکار'}`,
            date: isoToJalaliDate(d),
            type: 'daily_log',
            assignedTo: log.userFullName || log.username || '',
            raw: log
          });
        }
      });
    }

    return items;
  }, [activities, leads, dailyLogs, hasCrmPermission]);

  const handleCalendarEventClick = (event: CalendarEventItem) => {
    if (event.type === 'crm_followup' || event.type === 'crm_close') {
      const leadId = event.raw?.leadId || event.raw?.id;
      void navigate(`/crm${leadId ? `?leadId=${leadId}` : ''}`);
    } else if (event.type === 'daily_log') {
      const logId = (event.raw as { id?: number } | undefined)?.id;
      void navigate(logId ? `/daily-logs?id=${logId}` : '/daily-logs');
    }
  };

  if (!user) {
    return null;
  }

  const viewer = { permissions: userPermissions?.permissions, isAdmin: userPermissions?.isAdmin, role: user.role };

  // v12: the panel of a person's own work comes first; who only reads the sales files finds them under the daily logs
  const followupsPanel = hasCrmPermission && (
    <CRMTasksWidget
      key="followups"
      leads={leads}
      activities={openFollowups.data}
      dueCount={openFollowups.dueCount}
      openCount={openFollowups.openCount}
      scope={openFollowups.read.known ? openFollowups.scope : followupScope}
      everyoneDueCount={openFollowups.everyoneDueCount}
      onScopeChange={setFollowupScope}
      loading={crmLoading}
      followupsRead={openFollowups.read}
      leadsRead={leadsRead}
      onRefresh={fetchCRMData}
    />
  );
  const dailyLogsPanel = canViewDailyLogs && (
    <DailyLogsMentionsWidget
      key="daily-logs"
      user={user}
      logs={mentionedLogs}
      stats={dailyStatsKnown ? dailyStats : undefined}
      loading={logsLoading}
      read={mentionedRead}
      canCreate={canCreateDailyLogs}
    />
  );

  return (
    <div className="space-y-6 pb-12 animate-in fade-in duration-200">
      {/* 1. The greeting, in one row */}
      <PersonalBanner user={user} />

      {birthdays.data && <MyBirthdayBanner answer={birthdays.data} firstName={(user.full_name || '').trim().split(/\s+/)[0] ?? ''} />}

      {/* v12: the month's sales and collections, the cash and the receivables, each by its own key */}
      {canViewNumbers && <KeyNumbersCard viewer={viewer} />}

      {/* Package 8: what waits for this user today, by the keys of their role */}
      <MyWorkCard viewer={viewer} />

      {/* 2. Customizable Quick Shortcuts / User Workbench */}
      <CustomizableShortcuts user={user} userPermissions={userPermissions} />

      {/* 3. Main Dashboard Workspace Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Right / Main Column: the follow-ups and the daily logs of who may read them (7 Cols on desktop) */}
        <div className="lg:col-span-7 space-y-6">
          {doesWork('crm', viewer) ? [followupsPanel, dailyLogsPanel] : [dailyLogsPanel, followupsPanel]}
        </div>

        {/* Left Column: Interactive Jalali Calendar & Secondary Panels (5 Cols on desktop) */}
        <div className="lg:col-span-5 space-y-6">
          <ColleagueBirthdaysCard birthdays={birthdays.data?.birthdays ?? []} loading={birthdays.isLoading} read={readStateOf(birthdays)} />
          <OnlineColleaguesCard colleagues={presence.data ?? []} loading={presence.isLoading} read={readStateOf(presence)} />

          {/* Interactive Jalali Calendar */}
          <div className="min-h-[440px]">
            <InteractiveJalaliCalendar
              events={calendarEvents}
              read={readsTogether(...(hasCrmPermission ? [crmRead] : []), ...(canViewDailyLogs ? [logsRead] : []))}
              onEventClick={handleCalendarEventClick}
            />
          </div>
          {/* v11 phase 6.4 (C6): the calendar says when the open sales files alone fill its list */}
          {leadCapNotice && (
            <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-xl p-2.5" role="note">{leadCapNotice}</p>
          )}

          {/* Warehouse BI & Analytics Quick Link Card */}
          {canViewWarehouseStatus && (
            <div className="bg-gradient-to-br from-slate-900 via-slate-800 to-slate-900 text-white rounded-3xl p-5 border border-slate-700/80 shadow-md flex items-center justify-between gap-4">
              <div className="flex items-center gap-3.5 min-w-0">
                <div className="w-11 h-11 rounded-2xl bg-white/10 flex items-center justify-center text-blue-400 shrink-0 shadow-inner">
                  <Warehouse size={22} />
                </div>
                <div className="truncate">
                  <h3 className="text-sm font-extrabold text-white flex items-center gap-1.5">
                    <span>دیده‌بان وضعیت انبار و هوش تجاری</span>
                    <Sparkles size={13} className="text-amber-400" />
                  </h3>
                  <p className="text-[11px] text-slate-300 mt-0.5 truncate">
                    مشاهده ارزش مالی انبار، هشدارهای نقطه سفارش و تفکیک موجودی
                  </p>
                </div>
              </div>

              <button
                onClick={() => navigate('/inventory-status')}
                className="px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold transition-all shadow-xs flex items-center gap-1.5 shrink-0"
              >
                <span>مشاهده</span>
                <ArrowLeft size={13} />
              </button>
            </div>
          )}
        </div>
      </div>

      <FairTradeCard />
    </div>
  );
}
