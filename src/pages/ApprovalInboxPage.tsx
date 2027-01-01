import { useState, useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import { 
  useMyTasksQuery,
  useMyTaskOnInstanceQuery,
  useTaskStatsQuery,
  useExecuteTaskMutation,
  WorkflowState,
  WorkflowInstance
} from '../hooks/queries';
import { 
  Inbox, 
  CheckCircle2, 
  Clock, 
  FileText, 
  FolderKanban, 
  Package, 
  Search,
  RefreshCw,
  ShieldCheck,
  AlertTriangle,
  CheckSquare,
  UserCheck,
  User,
  Banknote,
  Layers,
  ShoppingCart,
  BookOpen,
  Landmark,
} from 'lucide-react';
import { formatPersianDate } from '../utils';
import { useDebounce } from '../hooks/useDebounce';
import { CodeText } from '../components/common/CodeText';
import { ListPager } from '../components/common/ListPager';
import { useShownRial } from '../contexts/RialDisplayContext';
import { useApprovalTaskEntity } from '../hooks/useApprovalTaskEntity';
import { MyDelegationsButton } from '../components/workflow/MyDelegationsWindow';
import { INBOX_ENTITY_TABS, workflowEntityTypeLabel } from '../lib/workflow/workflowEntityLabels';
// V9 Phase 5.2: مودال‌های مودولار کارتابل — استخراج از بدنه صفحه (FE-003)
import TaskExecuteModal, { type ApprovalRejectOption } from '../components/approval/TaskExecuteModal';
import PrintDocModal from '../components/approval/PrintDocModal';
import type { ApprovalDocumentDetails } from '../components/approval/DocumentDetailsPreview';
import { PHONE_TAP_TARGET } from '../lib/pwa/phoneLayout';
import { PillBadge, type PillBadgeVariant, type PillBadgeVariants } from '../components/common/PillBadge';
import { ListState } from '../components/common/ListState';
import { knownCount, readStateOf } from '../lib/readState';

type DocumentDetails = ApprovalDocumentDetails;

interface EntityContextData {
  priority?: string;
  amount?: number | null;
  totalAmount?: number | null;
  refNumber?: string;
  buyerName?: string;
  buyerCity?: string;
  createdByName?: string;
  currency?: string;
  notes?: string;
  [key: string]: unknown;
}

interface TaskItem {
  id: number;
  instanceId?: number;
  workflowInstanceId?: number;
  title: string;
  description?: string;
  status: string;
  priority?: string;
  assigneeId?: number;
  delegatedToId?: number;
  dueAt?: string;
  /** v9.0.41 (TD-448): تأخیر از زمان پایگاه‌داده */
  isOverdue?: boolean;
  createdAt: string;
  completedAt?: string;
  instance?: WorkflowInstance;
  currentState?: WorkflowState;
  entityType?: string;
  entityId?: string | number;
  entity_type?: string;
  entity_id?: string | number;
  entityContext?: EntityContextData;
  refNumber?: string;
  buyerName?: string;
  amount?: number | null;
  totalAmount?: number | null;
  currency?: string;
  notes?: string;
  /** TD-465: عنوان گام جاری از تصویر فرایند */
  currentStepTitle?: string;
  /** TD-465: تفویضی که کار را به کاربر رسانده */
  delegationInfo?: { delegatedFromUserId?: number; delegationScope?: string | null } | null;
  /** TD-463: اقدام‌های «رد» گام جاری */
  rejectTransitions?: ApprovalRejectOption[];
}


// v7.0.86 (TD-108): نشان اولویت کارتابل؛ برچسب‌های فارسی هم پذیرفته می‌شوند
/** TD-1151: icon of each inbox entity tab (`INBOX_ENTITY_TABS`) */
const INBOX_TAB_ICONS: Readonly<Record<string, typeof FileText>> = {
  all: Inbox,
  document: FileText,
  purchase_requisition: ShoppingCart,
  journal_voucher: BookOpen,
  pending_material: Package,
  item: Layers,
  bank_account: Landmark,
};

const APPROVAL_PRIORITY_BASE = 'px-2 py-0.5 rounded-md text-[10px] font-bold border';
const approvalCritical: PillBadgeVariant = { label: 'اولویت خیلی زیاد', className: `${APPROVAL_PRIORITY_BASE} bg-purple-100 text-purple-800 dark:bg-purple-950/40 dark:text-purple-300 border-purple-200 dark:border-purple-800` };
const approvalHigh: PillBadgeVariant = { label: 'اولویت زیاد', className: `${APPROVAL_PRIORITY_BASE} bg-rose-100 text-rose-800 dark:bg-rose-950/40 dark:text-rose-300 border-rose-200 dark:border-rose-800` };
const approvalUrgent: PillBadgeVariant = { label: 'اولویت فوری', className: `${APPROVAL_PRIORITY_BASE} bg-purple-100 text-purple-800 dark:bg-purple-950/40 dark:text-purple-300 border-purple-200 dark:border-purple-800` };
const approvalNormal: PillBadgeVariant = { label: 'اولویت عادی', className: `${APPROVAL_PRIORITY_BASE} bg-sky-100 text-sky-800 dark:bg-sky-950/40 dark:text-sky-300 border-sky-200 dark:border-sky-800` };
const approvalLow: PillBadgeVariant = { label: 'اولویت کم', className: `${APPROVAL_PRIORITY_BASE} bg-slate-100 text-slate-800 dark:bg-slate-800 dark:text-slate-300 border-slate-200 dark:border-slate-700` };
const APPROVAL_PRIORITY_BADGES: PillBadgeVariants = {
  critical: approvalCritical, 'خیلی زیاد': approvalCritical,
  high: approvalHigh, 'بالا': approvalHigh, 'زیاد': approvalHigh,
  low: approvalLow, 'پایین': approvalLow, 'کم': approvalLow,
  // v10.0.149 (TD-1178): the purchase requisition priorities (REQUISITION_PRIORITIES); «normal» showed as «متوسط»
  urgent: approvalUrgent, 'فوری': approvalUrgent,
  normal: approvalNormal, 'عادی': approvalNormal,
};
const APPROVAL_PRIORITY_FALLBACK: PillBadgeVariant = { label: 'اولویت متوسط', className: `${APPROVAL_PRIORITY_BASE} bg-amber-100 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300 border-amber-200 dark:border-amber-800` };

function ApprovalPriorityBadge({ priority }: { priority?: string }) {
  return <PillBadge variants={APPROVAL_PRIORITY_BADGES} value={(priority || 'medium').toLowerCase()} fallback={APPROVAL_PRIORITY_FALLBACK} />;
}

const INBOX_PAGE_SIZE = 50;

export function ApprovalInboxPage() {
  const [taskStatusFilter, setTaskStatusFilter] = useState<string>('pending');
  const rial = useShownRial();
  const [activeTab, setActiveTab] = useState<string>('all');
  const [search, setSearch] = useState<string>('');
  const [selectedTask, setSelectedTask] = useState<TaskItem | null>(null);
  const [taskAction, setTaskAction] = useState<'approve' | 'reject'>('approve');
  const [comment, setComment] = useState<string>('');
  const [rejectTransitionId, setRejectTransitionId] = useState<number | null>(null);
  
  const [printDoc, setPrintDoc] = useState<DocumentDetails | null>(null);
  const { docDetails, isLoadingDoc, requisitionDetails, isLoadingRequisition } = useApprovalTaskEntity(selectedTask);

  // full review, package 9: the server filters and pages the inbox; another tab or search opens on its first page
  const searchText = useDebounce(search.trim());
  const shownList = `${taskStatusFilter}|${activeTab}|${searchText}`;
  const [pageOf, setPageOf] = useState({ list: shownList, page: 1 });
  if (pageOf.list !== shownList) setPageOf({ list: shownList, page: 1 });
  const page = pageOf.list === shownList ? pageOf.page : 1;
  const tasksQuery = useMyTasksQuery(taskStatusFilter, page, INBOX_PAGE_SIZE, { entityType: activeTab === 'all' ? '' : activeTab, search: searchText });
  const { data: myTasksData, isLoading: isTasksLoading, isFetching, refetch: refetchTasks } = tasksQuery;
  const tasksRead = readStateOf(tasksQuery);
  const statsQuery = useTaskStatsQuery();
  const { data: taskStats, refetch: refetchStats } = statsQuery;
  const statsRead = readStateOf(statsQuery);

  const executeTaskMutation = useExecuteTaskMutation();

  const rawTasks = Array.isArray(myTasksData) ? myTasksData : (Array.isArray(myTasksData?.data) ? myTasksData.data : []);
  const myTasks: TaskItem[] = rawTasks;
  const total = Number(myTasksData?.total) || 0;
  const totalPages = Math.max(1, Math.ceil(total / INBOX_PAGE_SIZE));
  // the last task of the last page was done: the page before it
  if (!isFetching && tasksRead.known && page > totalPages) setPageOf({ list: shownList, page: totalPages });

  const handleRefreshAll = () => {
    void refetchTasks();
    void refetchStats();
  };

  // TD-462 (یافته B14-20): هر بار باز یا بسته شدن کار، تصمیم و توضیح از نو آغاز می‌شوند؛ پیش‌تر «رد» و دلیلِ کاری
  // که انصراف خورده بود برای کار بعدی از پیش انتخاب‌شده می‌ماند و ثبت، کار دوم را با دلیل کار اول رد می‌کرد
  const resetDecision = () => {
    setTaskAction('approve');
    setComment('');
    setRejectTransitionId(null);
  };
  const openTask = (task: TaskItem) => {
    resetDecision();
    setSelectedTask(task);
  };
  const closeTask = () => {
    resetDecision();
    setSelectedTask(null);
  };

  // v11 6.3p (U6): a task notice links to /approval-inbox?instance=<id>; that task is read fresh from the server (the
  // cached inbox page may predate it or not hold it) and opened, or the inbox says it is no longer the reader's
  const [searchParams, setSearchParams] = useSearchParams();
  const linkedInstance = Number(searchParams.get('instance')) || 0;
  const [linkedTaskGone, setLinkedTaskGone] = useState(false);
  const { data: linkedTaskData, isSuccess: linkedTaskRead, isError: linkedTaskFailed, isFetching: linkedTaskFetching } = useMyTaskOnInstanceQuery(linkedInstance);
  useEffect(() => {
    if (!linkedInstance || linkedTaskFetching || !(linkedTaskRead || linkedTaskFailed)) return;
    const rows: TaskItem[] = Array.isArray(linkedTaskData?.data) ? linkedTaskData.data : [];
    const linked = linkedTaskRead ? rows.find((t) => Number(t?.instanceId || t?.instance?.id) === linkedInstance) : undefined;
    if (linked) {
      setTaskAction('approve');
      setComment('');
      setRejectTransitionId(null);
      setSelectedTask(linked);
      void refetchTasks();
    }
    setLinkedTaskGone(linkedTaskRead && !linked);
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.delete('instance');
      return next;
    }, { replace: true });
  }, [linkedInstance, linkedTaskFetching, linkedTaskRead, linkedTaskFailed, linkedTaskData, refetchTasks, setSearchParams]);

  const handleExecuteTask = () => {
    if (!selectedTask) return;
    executeTaskMutation.mutate(
      {
        taskId: selectedTask.id,
        action: taskAction,
        comment,
        // TD-463 (یافته B14-21): اقدام «رد» انتخابی وقتی گام بیش از یکی دارد
        ...(taskAction === 'reject' && rejectTransitionId !== null ? { transitionId: rejectTransitionId } : {})
      },
      {
        onSuccess: () => {
          closeTask();
          handleRefreshAll();
        }
      }
    );
  };

  const getEntityTypeLabel = (type: string) => {
    switch (type) {
      case 'document':
        return { label: 'فاکتور / سند انبار', icon: FileText, color: 'bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-300' };
      case 'project':
        return { label: 'پروژه تولید', icon: FolderKanban, color: 'bg-indigo-100 text-indigo-800 dark:bg-indigo-900/30 dark:text-indigo-300' };
      case 'pending_material':
        return { label: 'ماده اولیه معلق', icon: Package, color: 'bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-300' };
      default:
        return { label: workflowEntityTypeLabel(type), icon: FileText, color: 'bg-gray-100 text-gray-800 dark:bg-gray-700 dark:text-gray-300' };
    }
  };


  return (
    <div className="p-4 md:p-6 max-w-7xl mx-auto">
      {/* Page Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-6">
        <div>
          <div className="flex items-center gap-2">
            <div className="p-2 bg-indigo-100 dark:bg-indigo-900/40 rounded-xl text-indigo-600 dark:text-indigo-400">
              <Inbox className="w-6 h-6" />
            </div>
            <div>
              <h1 className="text-xl font-bold text-gray-900 dark:text-white">
                کارتابل تأییدها و کارها
              </h1>
              <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                کارهای تأیید، مهلت انجام و تفویض اختیار
              </p>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start md:self-auto">
          {/* v10.1.16 (D-06 part C, OBS-R2-73): an approver gives a deputy from the inbox */}
          <MyDelegationsButton />
          <button
            onClick={handleRefreshAll}
            disabled={isFetching || isTasksLoading}
            className="flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 hover:bg-gray-50 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-200 rounded-lg transition-colors shadow-sm"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isFetching || isTasksLoading ? 'animate-spin' : ''}`} />
            <span>به‌روزرسانی کارتابل</span>
          </button>
        </div>
      </div>

      {linkedTaskGone && (
        <div role="status" className="mb-4 rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
          این کار دیگر در کارتابل شما نیست؛ کار دیگری آن را انجام داده یا فرایند بسته شده است.
        </div>
      )}

      {/* Task Summary KPI Cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-6">
        <button
          type="button"
          onClick={() => setTaskStatusFilter('pending')}
          className={`bg-white dark:bg-gray-800 rounded-xl p-4 border shadow-sm flex items-center justify-between text-right transition-all cursor-pointer ${
            taskStatusFilter === 'pending'
              ? 'ring-2 ring-blue-500 border-blue-500 bg-blue-50/20 dark:bg-blue-950/20'
              : 'border-gray-200 dark:border-gray-700 hover:border-blue-300'
          }`}
        >
          <div>
            <span className="text-[11px] font-medium text-gray-500 dark:text-gray-400 block">وظایف معلق</span>
            <span className="text-2xl font-black text-gray-900 dark:text-white">{knownCount(statsRead, taskStats?.pendingCount ?? 0)}</span>
          </div>
          <div className="p-2.5 bg-blue-50 dark:bg-blue-950/40 text-blue-600 dark:text-blue-400 rounded-xl">
            <CheckSquare className="w-5 h-5" />
          </div>
        </button>

        <button
          type="button"
          onClick={() => setTaskStatusFilter('overdue')}
          className={`bg-white dark:bg-gray-800 rounded-xl p-4 border shadow-sm flex items-center justify-between text-right transition-all cursor-pointer ${
            taskStatusFilter === 'overdue'
              ? 'ring-2 ring-rose-500 border-rose-500 bg-rose-50/20 dark:bg-rose-950/20'
              : 'border-gray-200 dark:border-gray-700 hover:border-rose-300'
          }`}
        >
          <div>
            <span className="text-[11px] font-medium text-gray-500 dark:text-gray-400 block">دارای تأخیر</span>
            <span className="text-2xl font-black text-rose-600 dark:text-rose-400">{knownCount(statsRead, taskStats?.overdueCount ?? 0)}</span>
          </div>
          <div className="p-2.5 bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-400 rounded-xl">
            <AlertTriangle className="w-5 h-5" />
          </div>
        </button>

        <button
          type="button"
          onClick={() => setTaskStatusFilter('delegated')}
          className={`bg-white dark:bg-gray-800 rounded-xl p-4 border shadow-sm flex items-center justify-between text-right transition-all cursor-pointer ${
            taskStatusFilter === 'delegated'
              ? 'ring-2 ring-indigo-500 border-indigo-500 bg-indigo-50/20 dark:bg-indigo-950/20'
              : 'border-gray-200 dark:border-gray-700 hover:border-indigo-300'
          }`}
        >
          <div>
            <span className="text-[11px] font-medium text-gray-500 dark:text-gray-400 block">دریافتی از تفویض</span>
            <span className="text-2xl font-black text-indigo-600 dark:text-indigo-400">{knownCount(statsRead, taskStats?.delegatedCount ?? 0)}</span>
          </div>
          <div className="p-2.5 bg-indigo-50 dark:bg-indigo-950/40 text-indigo-600 dark:text-indigo-400 rounded-xl">
            <UserCheck className="w-5 h-5" />
          </div>
        </button>

        <button
          type="button"
          onClick={() => setTaskStatusFilter('completed')}
          className={`bg-white dark:bg-gray-800 rounded-xl p-4 border shadow-sm flex items-center justify-between text-right transition-all cursor-pointer ${
            taskStatusFilter === 'completed'
              ? 'ring-2 ring-emerald-500 border-emerald-500 bg-emerald-50/20 dark:bg-emerald-950/20'
              : 'border-gray-200 dark:border-gray-700 hover:border-emerald-300'
          }`}
        >
          <div>
            <span className="text-[11px] font-medium text-gray-500 dark:text-gray-400 block">تکمیل‌شده</span>
            <span className="text-2xl font-black text-emerald-600 dark:text-emerald-400">{knownCount(statsRead, taskStats?.completedCount ?? 0)}</span>
          </div>
          <div className="p-2.5 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 dark:text-emerald-400 rounded-xl">
            <CheckCircle2 className="w-5 h-5" />
          </div>
        </button>
      </div>

      {/* Main Mode View Toggle */}
      <div className="bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 p-4 mb-6 shadow-sm">
        <div className="flex flex-col sm:flex-row items-center justify-between gap-4">
          {/* Search Box */}
          <div className="relative w-full sm:w-64">
            <Search className="w-4 h-4 absolute right-3 top-2.5 text-gray-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              maxLength={200}
              placeholder="جست‌وجو بر اساس شماره یا عنوان..."
              className="w-full pl-3 pr-9 py-2.5 sm:py-1.5 text-sm sm:text-xs rounded-lg border border-gray-200 dark:border-gray-700 dark:bg-gray-700 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>
        </div>

        {/* Sub Category Tabs */}
        <div className="flex items-center gap-1 overflow-x-auto w-full mt-3 pt-3 border-t border-gray-100 dark:border-gray-700">
          {INBOX_ENTITY_TABS.map((tab) => {
            const Icon = INBOX_TAB_ICONS[tab.id] ?? FileText;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium transition-all whitespace-nowrap ${
                  isActive
                    ? 'bg-gray-900 text-white dark:bg-white dark:text-gray-900 font-bold'
                    : 'text-gray-600 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-700'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* کارتابل کارها (workflow_tasks)؛ v9.0.42 (TD-449، ت۷ الف): «نمای نمونه‌ها» حذف شد */}
      <>
          {isTasksLoading ? (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {[1, 2, 3].map((i) => (
                <div key={i} className="bg-white dark:bg-gray-800 rounded-xl p-5 border border-gray-200 dark:border-gray-700 animate-pulse">
                  <div className="h-4 bg-gray-200 dark:bg-gray-700 rounded w-1/3 mb-3"></div>
                  <div className="h-3 bg-gray-100 dark:bg-gray-700 rounded w-2/3 mb-4"></div>
                  <div className="h-8 bg-gray-100 dark:bg-gray-700 rounded w-full"></div>
                </div>
              ))}
            </div>
          ) : myTasks.length === 0 ? (
            <ListState read={tasksRead} failedTitle="کارهای کارتابل از سرور خوانده نشد" empty={(
              <div className="bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 p-12 text-center">
                <div className="w-16 h-16 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-600 dark:text-emerald-400 rounded-full flex items-center justify-center mx-auto mb-3">
                  <CheckCircle2 className="w-8 h-8" />
                </div>
                <h3 className="font-bold text-gray-900 dark:text-white text-base mb-1">
                  {searchText || activeTab !== 'all'
                    ? 'کاری با این جست‌وجو یا این دسته پیدا نشد.'
                    : taskStatusFilter === 'completed'
                    ? 'هیچ وظیفه تکمیل‌شده‌ای در کارتابل شما یافت نشد!'
                    : taskStatusFilter === 'overdue'
                    ? 'هیچ کار دارای تأخیری نیست.'
                    : taskStatusFilter === 'delegated'
                    ? 'هیچ وظیفه تفویض‌شده‌ای یافت نشد!'
                    : 'هیچ وظیفه معلقی در کارتابل شما یافت نشد!'}
                </h3>
                <p className="text-xs text-gray-500 dark:text-gray-400 max-w-md mx-auto">
                  {searchText || activeTab !== 'all'
                    ? 'جست‌وجو را پاک کنید یا دستهٔ «همه موجودیت‌ها» را باز کنید.'
                    : taskStatusFilter === 'completed'
                    ? 'کارهایی که انجام دهید این‌جا نشان داده می‌شوند.'
                    : 'کاری برای تأیید شما در انتظار نیست.'}
                </p>
              </div>
            )} />
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {myTasks.map((t) => {
                const typeMeta = getEntityTypeLabel(t.instance?.entityType || 'document');
                const TypeIcon = typeMeta.icon;
                const overdue = t.isOverdue === true;
                // TD-465 (یافته B14-23): فیلدهایی که ردیف کارتابل واقعاً دارد؛ مبلغ ریالی است
                const amount = Number(t.amount) || 0;
                const requesterName = t.instance?.startedByName || 'نامشخص';
                const stepTitle = t.currentStepTitle || t.currentState?.title || t.title;
                const isCompletedTask = t.status === 'approved' || t.status === 'rejected' || t.status === 'completed';

                return (
                  <div
                    key={t.id}
                    className={`bg-white dark:bg-gray-800 rounded-xl border p-4 hover:shadow-md transition-shadow flex flex-col justify-between ${
                      overdue && !isCompletedTask ? 'border-rose-300 dark:border-rose-800 bg-rose-50/10' : 'border-gray-200 dark:border-gray-700'
                    }`}
                  >
                    <div>
                      {/* Top Badges: Entity, Priority & Delegation */}
                      <div className="flex items-center justify-between gap-2 mb-3 flex-wrap">
                        <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-semibold ${typeMeta.color}`}>
                          <TypeIcon className="w-3.5 h-3.5" />
                          {/* v10.0.149 (TD-1178): the entity's own number from the row, never its database id */}
                          <span>{typeMeta.label} <CodeText value={t.refNumber || t.instance?.entityId} /></span>
                        </span>

                        <div className="flex items-center gap-1">
                          {isCompletedTask ? (
                            <span className={`px-2 py-0.5 rounded-md text-[10px] font-bold border ${
                              t.status === 'approved' 
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800' 
                                : 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-800'
                            }`}>
                              {t.status === 'approved' ? 'تکمیل شده (تایید)' : 'تکمیل شده (رد)'}
                            </span>
                          ) : (
                            <ApprovalPriorityBadge priority={t.priority || t.entityContext?.priority} />
                          )}

                          {t.delegationInfo && (
                            <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-indigo-100 text-indigo-800 dark:bg-indigo-900/50 dark:text-indigo-300 flex items-center gap-1">
                              <UserCheck className="w-3 h-3" />
                              <span>از تفویض</span>
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Task Title & Description */}
                      <h3 className="font-bold text-gray-900 dark:text-white text-sm mb-1">
                        {t.title}
                      </h3>
                      <p className="text-xs text-gray-600 dark:text-gray-300 mb-3 line-clamp-2">
                        {t.description}
                      </p>

                      {/* Key Context Grid: Requester, Amount, Step, SLA */}
                      <div className="grid grid-cols-2 gap-2 text-xs bg-gray-50 dark:bg-gray-700/40 p-2.5 rounded-lg mb-3">
                        <div className="flex items-center gap-1.5 text-gray-600 dark:text-gray-300">
                          <User className="w-3.5 h-3.5 text-gray-400 shrink-0" />
                          <span className="truncate">متقاضی: <strong className="text-gray-800 dark:text-gray-100">{requesterName}</strong></span>
                        </div>

                        {amount > 0 && (
                          <div className="flex items-center gap-1.5 text-gray-600 dark:text-gray-300">
                            <Banknote className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                            <span className="truncate">ارزش: <strong className="text-emerald-700 dark:text-emerald-400">{rial.money(amount, t.currency)}</strong></span>
                          </div>
                        )}

                        <div className="flex items-center gap-1.5 text-gray-600 dark:text-gray-300 col-span-2">
                          <Layers className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
                          <span className="truncate">گام جاری: <strong className="text-indigo-700 dark:text-indigo-300">{stepTitle}</strong></span>
                        </div>
                      </div>

                      {/* SLA Due Badge */}
                      <div className="text-xs text-gray-500 dark:text-gray-400 mb-3">
                        <div className="flex items-center gap-1">
                          <Clock className={`w-3.5 h-3.5 ${overdue && !isCompletedTask ? 'text-rose-500' : 'text-gray-400'}`} />
                          <span className={overdue && !isCompletedTask ? 'text-rose-600 font-bold dark:text-rose-400' : ''}>
                            {isCompletedTask && t.completedAt
                              ? `تاریخ تکمیل: ${formatPersianDate(t.completedAt)}`
                              : overdue
                              ? 'مهلت تأیید گذشته است.'
                              : `مهلت تأیید: ${formatPersianDate(t.dueAt)}`}
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Action Button */}
                    <div className="pt-3 border-t border-gray-100 dark:border-gray-700 flex justify-end">
                      <button
                        onClick={() => openTask(t)}
                        className={`w-full sm:w-auto ${PHONE_TAP_TARGET} flex items-center justify-center gap-1 px-4 py-2 text-sm sm:text-xs font-bold rounded-xl transition-all shadow-sm ${
                          isCompletedTask
                            ? 'bg-gray-100 hover:bg-gray-200 dark:bg-gray-700 dark:hover:bg-gray-600 text-gray-800 dark:text-gray-200'
                            : 'bg-indigo-600 hover:bg-indigo-700 text-white'
                        }`}
                      >
                        {isCompletedTask ? <FileText className="w-3.5 h-3.5" /> : <ShieldCheck className="w-3.5 h-3.5" />}
                        <span>{isCompletedTask ? 'مشاهده جزئیات و سوابق' : 'بررسی و تعیین تکلیف وظیفه'}</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
          {tasksRead.known && <div className="mt-4">
            <ListPager page={page} totalPages={totalPages} total={total} limit={INBOX_PAGE_SIZE} disabled={isFetching} onPage={next => setPageOf({ list: shownList, page: next })} />
          </div>}
      </>

      {/* V9 Phase 5.2: مودال‌های مودولار استخراج‌شده */}
      {selectedTask && (
        <TaskExecuteModal
          selectedTask={selectedTask}
          onClose={closeTask}
          docDetails={docDetails}
          isLoadingDoc={isLoadingDoc}
          requisitionDetails={requisitionDetails}
          isLoadingRequisition={isLoadingRequisition}
          onPrintDoc={setPrintDoc}
          taskAction={taskAction}
          onTaskActionChange={setTaskAction}
          comment={comment}
          onCommentChange={setComment}
          rejectOptions={selectedTask.rejectTransitions ?? []}
          rejectTransitionId={rejectTransitionId}
          onRejectTransitionChange={setRejectTransitionId}
          onExecute={handleExecuteTask}
          isExecuting={executeTaskMutation.isPending}
        />
      )}

      {printDoc && <PrintDocModal printDoc={printDoc} onClose={() => setPrintDoc(null)} />}

    </div>
  );
};


export default ApprovalInboxPage;

