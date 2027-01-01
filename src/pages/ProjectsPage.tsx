import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { projectWorkspacePath, rememberProjectListSearch, type ProjectWorkspaceTab } from '../lib/projects/projectWorkspaceTabs';
import { confirmAction } from '../components/ConfirmDialogHost';
import { 
  Plus, Search, Layers, LayoutGrid, List, Calendar, CheckCircle2,
  Clock, PlayCircle, Edit3, Trash2,
  ChevronLeft, RefreshCw, Building, ShoppingCart,
  Paperclip, Ban
} from 'lucide-react';
import { Item } from '../types';
import { codeInText, formatPersianNumber } from '../utils';
import { CodeText } from '../components/common/CodeText';
import ProjectModal from '../components/ProjectModal';
import { SectionErrorBoundary } from '../components/common';
import { useSearch } from '../SearchContext';
import {
  useProjectListQuery,
  useCustomerOptionsQuery,
  useDeleteProjectMutation,
} from '../hooks/queries';
import { QUERY_KEYS } from '../lib/queryKeys';
import { LATE_PROJECTS_FILTER, LATE_PROJECTS_LABEL, PROJECT_LIST_PAGE_SIZE, projectStatusCountTotal, type ProjectListFilters, type ProjectListRow } from '../lib/projects/projectList';
import { ProjectListPager } from '../components/project/ProjectListPager';
import { PillBadge, type PillBadgeVariant, type PillBadgeVariants } from '../components/common/PillBadge';
import { useProjectPermissions } from '../hooks/useProjectPermissions';
import { PROJECT_PRIORITIES, PROJECT_PRIORITY_LABELS, PROJECT_STATUSES, PROJECT_STATUS_LABELS, groupProjectsForKanban } from '../lib/projects/projectStatus';
import { ListState } from '../components/common/ListState';
import { knownCount, readStateOf } from '../lib/readState';

// v7.0.86 (TD-108): نشان اولویت و وضعیت پروژه
const PROJECT_PRIORITY_BASE = 'px-2 py-0.5 rounded font-bold text-[10px]';
// v10.2.1 (review U16): the badge says the level's one name (PROJECT_PRIORITY_LABELS)
const PROJECT_PRIORITY_BADGES: PillBadgeVariants = {
  urgent: { label: PROJECT_PRIORITY_LABELS.urgent, className: `${PROJECT_PRIORITY_BASE} bg-rose-100 text-rose-800` },
  high: { label: PROJECT_PRIORITY_LABELS.high, className: `${PROJECT_PRIORITY_BASE} bg-amber-100 text-amber-800` },
  medium: { label: PROJECT_PRIORITY_LABELS.medium, className: `${PROJECT_PRIORITY_BASE} bg-blue-100 text-blue-800` },
  low: { label: PROJECT_PRIORITY_LABELS.low, className: `${PROJECT_PRIORITY_BASE} bg-slate-100 text-slate-700` },
};
const PROJECT_PRIORITY_FALLBACK: PillBadgeVariant = { label: PROJECT_PRIORITY_LABELS.medium, className: `${PROJECT_PRIORITY_BASE} bg-blue-100 text-blue-800` };
const PROJECT_STATUS_BASE = 'px-2.5 py-1 rounded-full font-bold text-[11px] flex items-center gap-1';
const PROJECT_STATUS_BADGES: PillBadgeVariants = {
  completed: { label: 'تکمیل شده', icon: CheckCircle2, iconClassName: 'w-3.5 h-3.5', className: `${PROJECT_STATUS_BASE} bg-emerald-100 text-emerald-800` },
  in_progress: { label: 'در حال انجام', icon: PlayCircle, iconClassName: 'w-3.5 h-3.5', className: `${PROJECT_STATUS_BASE} bg-blue-100 text-blue-800` },
  paused: { label: 'متوقف شده', icon: Clock, iconClassName: 'w-3.5 h-3.5', className: `${PROJECT_STATUS_BASE} bg-amber-100 text-amber-800` },
  cancelled: { label: 'لغوشده', icon: Ban, iconClassName: 'w-3.5 h-3.5', className: `${PROJECT_STATUS_BASE} bg-rose-100 text-rose-800` },
};
const PROJECT_STATUS_FALLBACK: PillBadgeVariant = { label: 'برنامه‌ریزی‌شده', icon: Clock, iconClassName: 'w-3.5 h-3.5', className: `${PROJECT_STATUS_BASE} bg-slate-100 text-slate-700` };

// v7.0.140: سه ستون کانبان از یک پیکربندی ساخته می‌شوند (پیش‌تر سه بار تکرار شده بود)
const KANBAN_COLUMNS = [
  { status: 'planned', title: 'برنامه‌ریزی‌شده', icon: Clock, iconClassName: 'text-slate-500',
    columnClassName: 'bg-slate-100/80 border-slate-200', headerBorderClassName: 'border-slate-200/80',
    titleClassName: 'text-slate-800', countClassName: 'bg-slate-200 text-slate-700' },
  { status: 'in_progress', title: 'در حال انجام تولید', icon: PlayCircle, iconClassName: 'text-blue-600',
    columnClassName: 'bg-blue-50/60 border-blue-200/70', headerBorderClassName: 'border-blue-200',
    titleClassName: 'text-blue-900', countClassName: 'bg-blue-200 text-blue-900' },
  { status: 'completed', title: 'تکمیل شده', icon: CheckCircle2, iconClassName: 'text-emerald-600',
    columnClassName: 'bg-emerald-50/60 border-emerald-200/70', headerBorderClassName: 'border-emerald-200',
    titleClassName: 'text-emerald-900', countClassName: 'bg-emerald-200 text-emerald-900' },
  // v9.0.418 (TD-761): پروژه متوقف‌شده یا لغوشده در نمای پیش‌فرض دیده می‌شود
  { status: 'stopped', title: 'متوقف / لغوشده', icon: Ban, iconClassName: 'text-rose-600',
    columnClassName: 'bg-rose-50/50 border-rose-200/70', headerBorderClassName: 'border-rose-200',
    titleClassName: 'text-rose-900', countClassName: 'bg-rose-200 text-rose-900' },
] as const;

// v10.0.162 (TD-1211): the project form reads its items from the item pick list itself; the page reads no full item list,
// which needs products.view and answered 403 to a projects.view reader
const NO_PRELOADED_ITEMS: Item[] = [];

export default function ProjectsPage() {
  const queryClient = useQueryClient();

  // Filters
  const { searchQuery, debouncedSearchQuery, setSearchQuery } = useSearch();
  // v10.2.1 (10.2 package 2, review L1): the status, priority, view and page live in the address, so coming back from a
  // project (its «بازگشت» button or the browser's back) shows the same page of the list
  const [listParams, setListParams] = useSearchParams();
  const statusFilter = listParams.get('status') || 'all';
  const priorityFilter = listParams.get('priority') || 'all';
  const viewParam = listParams.get('view');
  const viewMode: 'kanban' | 'list' | 'gantt' = viewParam === 'list' || viewParam === 'gantt' ? viewParam : 'kanban';
  const page = Math.max(1, Math.floor(Number(listParams.get('page'))) || 1);
  const updateListParams = useCallback((patch: Record<string, string | null>) => {
    setListParams(prev => {
      const next = new URLSearchParams(prev);
      for (const [key, value] of Object.entries(patch)) {
        if (value === null) next.delete(key); else next.set(key, value);
      }
      return next;
    }, { replace: true });
  }, [setListParams]);
  const setStatusFilter = (value: string) => updateListParams({ status: value === 'all' ? null : value, page: null });
  const setPriorityFilter = (value: string) => updateListParams({ priority: value === 'all' ? null : value, page: null });
  const setViewMode = (value: 'kanban' | 'list' | 'gantt') => updateListParams({ view: value === 'kanban' ? null : value });
  const setPage = useCallback((value: number) => updateListParams({ page: value > 1 ? String(value) : null }), [updateListParams]);
  useEffect(() => { rememberProjectListSearch(listParams.toString()); }, [listParams]);

  // v9.0.412 (TD-743): صافی‌ها و صفحه‌بندی در سرور؛ صافی تازه از صفحه نخست
  const filters = useMemo<ProjectListFilters>(
    () => ({ search: debouncedSearchQuery, status: statusFilter, priority: priorityFilter }),
    [debouncedSearchQuery, statusFilter, priorityFilter],
  );
  // a new search starts from the first page; the first render keeps the page the address names
  const searchedFor = useRef(debouncedSearchQuery);
  useEffect(() => {
    if (searchedFor.current === debouncedSearchQuery) return;
    searchedFor.current = debouncedSearchQuery;
    setPage(1);
  }, [debouncedSearchQuery, setPage]);

  const projectsQuery = useProjectListQuery(filters, page, PROJECT_LIST_PAGE_SIZE);
  const projectsRead = readStateOf(projectsQuery);
  const customersQuery = useCustomerOptionsQuery();
  const deleteProjectMutation = useDeleteProjectMutation();
  // v9.0.417 (TD-752): تعریف، ویرایش و حذف فقط با کلید API خودشان
  const { canCreate, canEdit, canDelete } = useProjectPermissions();

  const projects = useMemo(() => projectsQuery.data?.data ?? [], [projectsQuery.data]);
  const projectTotal = projectsQuery.data?.total ?? 0;
  const statusCounts = projectsQuery.data?.statusCounts ?? {};
  const customersList = customersQuery.data ?? [];
  const loading = projectsQuery.isPending || customersQuery.isPending;

  // صفحه‌ای که پس از حذف یا صافی دیگر پروژه‌ای ندارد به صفحه آخر برمی‌گردد
  const lastPage = Math.max(1, Math.ceil(projectTotal / PROJECT_LIST_PAGE_SIZE));
  useEffect(() => {
    if (!projectsQuery.isFetching && page > lastPage) setPage(lastPage);
  }, [projectsQuery.isFetching, page, lastPage, setPage]);

  // v10.2.1 (10.2 package 2, review U1): a project opens as its own page; the window here only defines a new project
  const navigate = useNavigate();
  const [isModalOpen, setIsModalOpen] = useState<boolean>(false);

  const loadInitialData = () => {
    void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.projects.all });
  };

  const handleOpenCreateModal = () => {
    setIsModalOpen(true);
  };

  const openProject = (projectId: number, tab: ProjectWorkspaceTab = 'overview') => {
    void navigate(projectWorkspacePath(projectId, tab));
  };

  // the specs are edited on the project's page (review U3)
  const editProject = (projectId: number) => {
    void navigate(`${projectWorkspacePath(projectId)}?edit=1`);
  };

  const handleDeleteProject = async (id: number, code: string) => {
    if (!(await confirmAction({ title: 'حذف پروژه تولید', message: `آیا از حذف پروژه تولید با کد ${codeInText(code)} مطمئن هستید؟` }))) return;
    // v10.0.147 (TD-1216): the mutation's onError shows a refusal (422); the rejection is not passed on to the click handler
    deleteProjectMutation.mutate(id);
  };

  // Summary Statistics (v9.0.412, TD-743): شمار هر وضعیت از سرور، با صافی‌های جستجو و اولویت
  const totalCount = projectStatusCountTotal(statusCounts);
  const inProgressCount = statusCounts.in_progress ?? 0;
  const plannedCount = statusCounts.planned ?? 0;
  const completedCount = statusCounts.completed ?? 0;
  const filteredProjects = projects;
  const filteredByStatus = useMemo(() => groupProjectsForKanban(projects), [projects]);

  return (
    <div className="p-4 md:p-6 max-w-7xl mx-auto space-y-6 text-xs animate-fadeIn">
      {/* Top Title Bar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-white p-5 rounded-3xl border border-slate-200/80 shadow-xs">
        <div className="flex items-center gap-3">
          <div className="w-12 h-12 rounded-2xl bg-slate-900 text-amber-400 font-bold flex items-center justify-center shadow-md shrink-0">
            <Layers className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-slate-900">کنترل پروژه‌های تولید</h1>
            <p className="text-slate-500 text-xs mt-0.5">
              مدیریت سفارشات، تخصیص منابع، زمان‌بندی و پایش پیشرفت مراحل تولید (کاشی، ترنسفر، مونتاژ)
            </p>
          </div>
        </div>

        {canCreate && (
          <button
            onClick={handleOpenCreateModal}
            className="px-5 py-2.5 bg-amber-400 hover:bg-amber-500 text-slate-950 font-bold rounded-2xl transition-all shadow-sm hover:shadow-md flex items-center justify-center gap-2 text-xs"
          >
            <Plus className="w-4 h-4" />
            تعریف پروژه جدید
          </button>
        )}
      </div>

      {/* Stats Bar */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <div className="bg-white p-4 rounded-2xl border border-slate-200/80 shadow-2xs flex items-center justify-between">
          <div>
            <p className="text-slate-500 font-bold text-[11px]">کل پروژه‌ها</p>
            <p className="text-xl font-black text-slate-900 font-mono mt-1">{knownCount(projectsRead, totalCount)}</p>
          </div>
          <div className="w-10 h-10 rounded-xl bg-slate-100 text-slate-700 font-bold flex items-center justify-center">
            <Layers className="w-5 h-5" />
          </div>
        </div>

        <div className="bg-white p-4 rounded-2xl border border-slate-200/80 shadow-2xs flex items-center justify-between">
          <div>
            <p className="text-slate-500 font-bold text-[11px]">در حال اجرای تولید</p>
            <p className="text-xl font-black text-blue-600 font-mono mt-1">{knownCount(projectsRead, inProgressCount)}</p>
          </div>
          <div className="w-10 h-10 rounded-xl bg-blue-50 text-blue-600 font-bold flex items-center justify-center">
            <PlayCircle className="w-5 h-5" />
          </div>
        </div>

        <div className="bg-white p-4 rounded-2xl border border-slate-200/80 shadow-2xs flex items-center justify-between">
          <div>
            <p className="text-slate-500 font-bold text-[11px]">برنامه‌ریزی اولیه</p>
            <p className="text-xl font-black text-slate-700 font-mono mt-1">{knownCount(projectsRead, plannedCount)}</p>
          </div>
          <div className="w-10 h-10 rounded-xl bg-amber-50 text-amber-600 font-bold flex items-center justify-center">
            <Clock className="w-5 h-5" />
          </div>
        </div>

        <div className="bg-white p-4 rounded-2xl border border-slate-200/80 shadow-2xs flex items-center justify-between">
          <div>
            <p className="text-slate-500 font-bold text-[11px]">تکمیل شده</p>
            <p className="text-xl font-black text-emerald-600 font-mono mt-1">{knownCount(projectsRead, completedCount)}</p>
          </div>
          <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-600 font-bold flex items-center justify-center">
            <CheckCircle2 className="w-5 h-5" />
          </div>
        </div>
      </div>

      {/* Filter and View Switcher Bar */}
      <div className="bg-white p-4 rounded-2xl border border-slate-200/80 shadow-2xs flex flex-col md:flex-row items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 w-full md:w-auto">
          {/* Search Box */}
          <div className="relative flex-1 md:w-64">
            <Search className="w-4 h-4 text-slate-400 absolute right-3 top-2.5" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="جست‌وجو (کد پروژه، مشتری، کالا)..."
              className="w-full pl-3 pr-9 py-2 border border-slate-200 rounded-xl bg-slate-50/50 focus:bg-white focus:ring-2 focus:ring-blue-500 focus:outline-none text-xs"
            />
          </div>

          {/* Status Filter */}
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="px-3 py-2 border border-slate-200 rounded-xl bg-slate-50/50 font-bold text-slate-700 text-xs focus:outline-none"
          >
            <option value="all">همه وضعیت‌ها</option>
            <option value={LATE_PROJECTS_FILTER}>{LATE_PROJECTS_LABEL}</option>
            {/* v9.0.418 (TD-761): همه وضعیت‌های فهرست بسته، «لغوشده» هم */}
            {PROJECT_STATUSES.map(s => <option key={s} value={s}>{PROJECT_STATUS_LABELS[s]}</option>)}
          </select>

          {/* Priority Filter */}
          <select
            value={priorityFilter}
            onChange={(e) => setPriorityFilter(e.target.value)}
            className="px-3 py-2 border border-slate-200 rounded-xl bg-slate-50/50 font-bold text-slate-700 text-xs focus:outline-none"
          >
            <option value="all">همه اولویت‌ها</option>
            {[...PROJECT_PRIORITIES].reverse().map(level => (
              <option key={level} value={level}>{PROJECT_PRIORITY_LABELS[level]}</option>
            ))}
          </select>
        </div>

        {/* View Modes Switcher */}
        <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-xl w-full md:w-auto justify-center">
          <button
            onClick={() => setViewMode('kanban')}
            className={`px-3 py-1.5 rounded-lg font-bold text-xs flex items-center gap-1.5 transition-all ${
              viewMode === 'kanban' 
                ? 'bg-white text-slate-900 shadow-2xs' 
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <LayoutGrid className="w-3.5 h-3.5" />
            نمای ستونی
          </button>

          <button
            onClick={() => setViewMode('list')}
            className={`px-3 py-1.5 rounded-lg font-bold text-xs flex items-center gap-1.5 transition-all ${
              viewMode === 'list' 
                ? 'bg-white text-slate-900 shadow-2xs' 
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <List className="w-3.5 h-3.5" />
            جدول لیست
          </button>

          <button
            onClick={() => setViewMode('gantt')}
            className={`px-3 py-1.5 rounded-lg font-bold text-xs flex items-center gap-1.5 transition-all ${
              viewMode === 'gantt' 
                ? 'bg-white text-slate-900 shadow-2xs' 
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Calendar className="w-3.5 h-3.5" />
            نمودار زمان‌بندی
          </button>
        </div>
      </div>

      {/* Main Content Area Based on View Mode */}
      <SectionErrorBoundary
        resetKeys={[viewMode]}
        onReset={() => loadInitialData()}
        title="خطا در نمایش نمای پروژه‌های تولید"
        description="در پردازش و ترسیم کارت‌ها یا نمودار زمان‌بندی پروژه‌ها مشکلی رخ داده است. می‌توانید دوباره تلاش کنید."
      >
        {loading ? (
        <div className="bg-white p-12 rounded-3xl border border-slate-200 text-center text-slate-500 flex flex-col items-center gap-2">
          <RefreshCw className="w-8 h-8 animate-spin text-blue-600" />
          <span>در حال دریافت اطلاعات پروژه‌های تولید...</span>
        </div>
      ) : filteredProjects.length === 0 ? (
        <ListState read={projectsRead} failedTitle="فهرست پروژه‌ها از سرور خوانده نشد" empty={(
          <div className="bg-white p-12 rounded-3xl border border-slate-200 text-center space-y-3">
            <Layers className="w-12 h-12 text-slate-300 mx-auto" />
            <h3 className="text-sm font-bold text-slate-800">هیچ پروژه تولیدی یافت نشد</h3>
            {canCreate && (
              <>
                <p className="text-slate-500 text-xs">برای شروع می‌توانید یک پروژه جدید تعریف کنید.</p>
                <button
                  onClick={handleOpenCreateModal}
                  className="px-4 py-2 bg-amber-400 hover:bg-amber-500 text-slate-950 font-bold rounded-xl text-xs transition-colors inline-flex items-center gap-1.5"
                >
                  <Plus className="w-4 h-4" />
                  تعریف پروژه جدید
                </button>
              </>
            )}
          </div>
        )} />
      ) : viewMode === 'kanban' ? (
        /* KANBAN BOARD VIEW */
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
          {KANBAN_COLUMNS.map((col) => (
            <div key={col.status} className={`${col.columnClassName} p-4 rounded-3xl border space-y-3`}>
              <div className={`flex items-center justify-between pb-2 border-b ${col.headerBorderClassName}`}>
                <span className={`font-bold ${col.titleClassName} flex items-center gap-1.5`}>
                  <col.icon className={`w-4 h-4 ${col.iconClassName}`} />
                  {col.title}
                </span>
                <span className={`w-5 h-5 rounded-full ${col.countClassName} font-bold flex items-center justify-center text-[10px]`}>
                  {formatPersianNumber(filteredByStatus[col.status].length)}
                </span>
              </div>

              <div className="space-y-3">
                {filteredByStatus[col.status].map(p => (
                  <ProjectKanbanCard
                    key={p.id}
                    project={p}
                    onDetail={() => openProject(p.id)}
                    onInventory={() => openProject(p.id, 'materials')}
                    onProductProgress={() => openProject(p.id, 'progress')}
                    onEdit={canEdit ? () => editProject(p.id) : undefined}
                    onDelete={canDelete ? () => handleDeleteProject(p.id, p.project_code) : undefined}
                    priorityBadge={<PillBadge variants={PROJECT_PRIORITY_BADGES} value={p.priority} fallback={PROJECT_PRIORITY_FALLBACK} />}
                  />
                ))}
              </div>
            </div>
          ))}
        </div>
      ) : viewMode === 'list' ? (
        /* TABLE LIST VIEW */
        <div className="bg-white rounded-3xl border border-slate-200/80 overflow-hidden shadow-2xs">
          <div className="overflow-x-auto">
            <table className="w-full text-right text-xs">
              <thead className="bg-slate-50 text-slate-600 font-bold border-b border-slate-200">
                <tr>
                  <th className="p-3.5">کد پروژه</th>
                  <th className="p-3.5">عنوان پروژه</th>
                  <th className="p-3.5">مشتری</th>
                  <th className="p-3.5">تعداد سفارش</th>
                  <th className="p-3.5">پیشرفت مراحل</th>
                  <th className="p-3.5">وضعیت</th>
                  <th className="p-3.5 text-center">عملیات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredProjects.map(p => (
                  <tr key={p.id} className="hover:bg-slate-50/80 transition-colors">
                    <td className="p-3.5 font-mono font-bold text-blue-700 ltr text-right"><CodeText value={p.project_code} /></td>
                    <td className="p-3.5 font-bold text-slate-900">
                      <div className="flex items-center gap-1.5">
                        <span>{p.title}</span>
                        {p.attachments_count > 0 && (
                          <span 
                            className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 border border-amber-200 text-[10px] font-bold flex items-center gap-0.5 shrink-0"
                            title={`${formatPersianNumber(p.attachments_count)} فایل ضمیمه`}
                          >
                            <Paperclip className="w-2.5 h-2.5" />
                            <span>{formatPersianNumber(p.attachments_count)}</span>
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="p-3.5 text-slate-700 font-medium">{p.customer_name || '-'}</td>
                    <td className="p-3.5 font-mono font-bold text-slate-800">{formatPersianNumber(p.quantity)} {p.unit}</td>
                    <td className="p-3.5 min-w-[140px]">
                      <div className="flex items-center gap-2">
                        <div className="flex-1 h-2 bg-slate-100 rounded-full overflow-hidden border border-slate-200">
                          <div 
                            className="h-full bg-blue-600 rounded-full"
                            style={{ width: `${p.progress_percent || 0}%` }}
                          />
                        </div>
                        <span className="font-mono text-[11px] font-bold text-slate-600">{formatPersianNumber(p.progress_percent || 0)}٪</span>
                      </div>
                    </td>
                    <td className="p-3.5"><PillBadge variants={PROJECT_STATUS_BADGES} value={p.status} fallback={PROJECT_STATUS_FALLBACK} /></td>
                    <td className="p-3.5">
                      <div className="flex items-center justify-center gap-1">
                        <button
                          onClick={() => openProject(p.id)}
                          className="px-2.5 py-1 rounded-xl bg-blue-50 text-blue-700 hover:bg-blue-100 font-bold transition-colors cursor-pointer"
                        >
                          مدیریت مراحل
                        </button>
                        <button
                          onClick={() => openProject(p.id, 'materials')}
                          className="px-2.5 py-1 rounded-xl bg-amber-50 text-amber-900 hover:bg-amber-100 font-bold transition-colors border border-amber-200/80 flex items-center gap-1 cursor-pointer"
                          title="کنترل موجودی و خرید فهرست مواد"
                        >
                          <ShoppingCart className="w-3.5 h-3.5 text-amber-600" />
                          انبار و خرید فهرست مواد
                        </button>
                        <button
                          onClick={() => openProject(p.id, 'progress')}
                          className="px-2.5 py-1 rounded-xl bg-emerald-50 text-emerald-900 hover:bg-emerald-100 font-bold transition-colors border border-emerald-200/80 flex items-center gap-1 cursor-pointer"
                          title="پیشرفت به تفکیک هر کد کالا (مرحله × محصول)"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                          پیشرفت کدها
                        </button>
                        {canEdit && (
                          <button
                            onClick={() => editProject(p.id)}
                            className="p-1.5 text-slate-500 hover:text-slate-800 rounded-lg hover:bg-slate-100 cursor-pointer"
                            title="ویرایش پروژه"
                          >
                            <Edit3 className="w-4 h-4" />
                          </button>
                        )}
                        {canDelete && (
                          <button
                            onClick={() => handleDeleteProject(p.id, p.project_code)}
                            className="p-1.5 text-rose-500 hover:text-rose-700 rounded-lg hover:bg-rose-50"
                            title="حذف پروژه"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        /* GANTT TIMELINE VIEW */
        <div className="bg-white p-5 rounded-3xl border border-slate-200/80 shadow-2xs space-y-6">
          <div className="flex items-center justify-between border-b border-slate-200 pb-3">
            <h3 className="font-bold text-slate-900 text-sm flex items-center gap-2">
              <Calendar className="w-4 h-4 text-amber-500" />
              نمودار زمان‌بندی پروژه‌های تولید
            </h3>
            <span className="text-slate-500 text-xs">نمایش روند زمان‌بندی و مراحل هر پروژه</span>
          </div>

          <div className="space-y-4">
            {filteredProjects.map(p => (
              <div key={p.id} className="p-4 bg-slate-50 border border-slate-200 rounded-2xl space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs font-bold text-blue-700 px-2 py-0.5 bg-blue-100 rounded">
                      <CodeText value={p.project_code} />
                    </span>
                    <h4 className="font-bold text-slate-900 text-xs">{p.title}</h4>
                    <span className="text-slate-500 text-[11px]">({p.customer_name})</span>
                  </div>

                  <button
                    onClick={() => openProject(p.id)}
                    className="text-blue-600 font-bold hover:underline flex items-center gap-1 text-[11px]"
                  >
                    جزئیات فرآیند <ChevronLeft className="w-3.5 h-3.5" />
                  </button>
                </div>

                {/* Stages Gantt Bar */}
                {p.stages && p.stages.length > 0 ? (
                  <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 lg:grid-cols-5 gap-2 pt-2 border-t border-slate-200/80">
                    {p.stages.map((stg, idx) => (
                      <div 
                        key={stg.id}
                        className={`p-2.5 rounded-xl border text-right transition-all ${
                          stg.status === 'completed'
                            ? 'bg-emerald-100/70 border-emerald-300 text-emerald-950'
                            : stg.status === 'in_progress'
                            ? 'bg-blue-100/70 border-blue-300 text-blue-950'
                            : 'bg-white border-slate-200 text-slate-700'
                        }`}
                      >
                        <div className="flex items-center justify-between text-[11px] font-bold">
                          <span>{formatPersianNumber(idx + 1)}. {stg.title}</span>
                          <span>{formatPersianNumber(stg.progress_percent || 0)}٪</span>
                        </div>
                        <div className="w-full h-1.5 bg-slate-200 rounded-full overflow-hidden mt-1.5">
                          <div 
                            className={`h-full rounded-full ${stg.status === 'completed' ? 'bg-emerald-600' : 'bg-blue-600'}`}
                            style={{ width: `${stg.progress_percent || 0}%` }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-slate-400 italic text-[11px]">مراحل تعیین نشده است.</p>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
      </SectionErrorBoundary>

      {!loading && projectTotal > 0 && (
        <ProjectListPager page={page} limit={PROJECT_LIST_PAGE_SIZE} total={projectTotal} onPageChange={setPage} />
      )}

      {/* Project Create Modal */}
      <ProjectModal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        customersList={customersList}
        itemsList={NO_PRELOADED_ITEMS}
        onSuccess={loadInitialData}
      />
    </div>
  );
}

function ProjectKanbanCard({
  project,
  onDetail,
  onInventory,
  onProductProgress,
  onEdit,
  onDelete,
  priorityBadge
}: {
  key?: React.Key;
  project: ProjectListRow;
  onDetail: () => void;
  onInventory?: () => void;
  onProductProgress?: () => void;
  /** بی ویرایش یا حذف (نبود مجوز)، دکمه‌اش نشان داده نمی‌شود (TD-752) */
  onEdit?: () => void;
  onDelete?: () => void;
  priorityBadge: React.ReactNode;
}) {
  return (
    <div className="bg-white p-4 rounded-2xl border border-slate-200/80 shadow-2xs hover:shadow-md transition-all space-y-3">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-1.5">
          <span className="font-mono font-bold text-xs text-blue-700 bg-blue-50 px-2 py-0.5 rounded border border-blue-200/60">
            <CodeText value={project.project_code} />
          </span>
          {project.attachments_count > 0 && (
            <span 
              className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 border border-amber-200 text-[10px] font-bold flex items-center gap-1"
              title={`${formatPersianNumber(project.attachments_count)} فایل ضمیمه`}
            >
              <Paperclip className="w-2.5 h-2.5" />
              <span>{formatPersianNumber(project.attachments_count)}</span>
            </span>
          )}
        </div>
        {priorityBadge}
      </div>

      <div>
        <h4 className="font-bold text-slate-900 text-xs hover:text-blue-600 cursor-pointer" onClick={onDetail}>
          {project.title}
        </h4>
        <p className="text-slate-500 text-[11px] mt-0.5 flex items-center gap-1">
          <Building className="w-3 h-3 text-slate-400" />
          {project.customer_name || 'بدون مشتری'}
        </p>
      </div>

      <div className="bg-slate-50 p-2.5 rounded-xl border border-slate-100 flex items-center justify-between text-[11px]">
        <span className="text-slate-500 font-bold">میزان سفارش:</span>
        <span className="font-mono font-bold text-slate-900">{formatPersianNumber(project.quantity)} {project.unit}</span>
      </div>

      {/* Progress */}
      <div>
        <div className="flex items-center justify-between text-[11px] font-bold mb-1">
          <span className="text-slate-600">پیشرفت کل ({formatPersianNumber(project.completed_stages || 0)}/{formatPersianNumber(project.total_stages || 0)} مرحله)</span>
          <span className="font-mono text-blue-600">{formatPersianNumber(project.progress_percent || 0)}٪</span>
        </div>
        <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden border border-slate-200">
          <div 
            className="h-full bg-blue-600 rounded-full transition-all"
            style={{ width: `${project.progress_percent || 0}%` }}
          />
        </div>
      </div>

      {/* Card Actions */}
      <div className="pt-2 border-t border-slate-100 flex items-center justify-between gap-1">
        <div className="flex items-center gap-1.5">
          <button
            onClick={onDetail}
            className="text-blue-600 hover:text-blue-800 font-bold text-[11px] flex items-center gap-0.5 cursor-pointer"
          >
            مراحل <ChevronLeft className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={onInventory || onDetail}
            className="text-amber-800 hover:text-amber-950 bg-amber-50 hover:bg-amber-100 px-2 py-0.5 rounded-lg font-bold text-[10px] flex items-center gap-1 border border-amber-200 cursor-pointer"
            title="کنترل موجودی و خرید فهرست مواد"
          >
            <ShoppingCart className="w-3 h-3 text-amber-600" />
            خرید فهرست مواد
          </button>
          {onProductProgress && (
            <button
              onClick={onProductProgress}
              className="text-emerald-800 hover:text-emerald-950 bg-emerald-50 hover:bg-emerald-100 px-2 py-0.5 rounded-lg font-bold text-[10px] flex items-center gap-1 border border-emerald-200 cursor-pointer"
              title="پیشرفت به تفکیک هر کد کالا (مرحله × محصول)"
            >
              <CheckCircle2 className="w-3 h-3 text-emerald-600" />
              پیشرفت کدها
            </button>
          )}
        </div>

        <div className="flex items-center gap-1">
          {onEdit && (
            <button
              onClick={onEdit}
              className="p-1 text-slate-400 hover:text-slate-700 rounded-lg"
              title="ویرایش"
            >
              <Edit3 className="w-3.5 h-3.5" />
            </button>
          )}
          {onDelete && (
            <button
              onClick={onDelete}
              className="p-1 text-rose-400 hover:text-rose-600 rounded-lg"
              title="حذف"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
