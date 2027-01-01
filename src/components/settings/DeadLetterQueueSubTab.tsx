import React, { useState, useId } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { confirmAction } from '../ConfirmDialogHost';
import { AlertOctagon, RefreshCw, Search, Filter, RotateCcw, CheckCircle2, XCircle, Trash2, Edit3, AlertTriangle, Layers, ChevronDown, ChevronUp, CheckSquare, Square } from 'lucide-react';
import { formatPersianDate, errorMessageOf, formatPersianNumber, formatPersianCode, toPersianDigits } from '../../utils';
import { eventAggregateLabel, eventTypeLabel } from '../../lib/events/eventTypeCatalog';
import { fetchJson } from '../../api';
import { useHasPermission } from '../../contexts/AuthContext';
import { DialogLayer } from '../common/DialogLayer';
import { useAskBeforeClose } from '../../hooks/useAskBeforeClose';
import { ListPager } from '../common/ListPager';
import { EVENT_LIST_PAGE_SIZE } from '../../hooks/queries/useEventQueries';
import { DLQ_KEY, useDlqPageQuery, useDlqStatsQuery, type DeadLetterItem } from '../../hooks/queries/useEventAdminQueries';
import { useOpeningRead } from '../../hooks/queries/readOnEveryOpening';
import { QUERY_KEYS } from '../../lib/queryKeys';

const NO_ROWS: DeadLetterItem[] = [];
const NO_IDS: number[] = [];
const countOf = (n: number | undefined) => (n === undefined ? '—' : n.toLocaleString('fa-IR'));

/**
 * 10.3 (ARCH review finding 3, part 14): the stats and the page of dead letters are read through the shared cache, again
 * on each opening of the tab and for each filter, page and submitted search; a replay, dismissal, edit or purge refreshes
 * everything under `events`. A failed read of the list is shown above it with the server's reason (TD-730).
 */
export function DeadLetterQueueSubTab() {
  const fieldId = useId();
  const queryClient = useQueryClient();
  // v9.0.435 (TD-722): replay, edit, dismiss and purge call routes guarded by events.manage
  const canManage = useHasPermission('events.manage');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [sourceFilter, setSourceFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [search, setSearch] = useState<string>('');
  // OBS-R2-86 (TD-1323): the dead letters are read one page at a time (the list stopped at its first 100 rows)
  const [page, setPage] = useState(1);
  const filter = { status: statusFilter, source: sourceFilter, search, page };
  const statsRead = useOpeningRead(useDlqStatsQuery(), true);
  const stats = statsRead.data ?? null;
  const statsError = statsRead.error ? errorMessageOf(statsRead.error) || 'آمار صف خطا خوانده نشد.' : '';
  const pageQuery = useDlqPageQuery(filter);
  const pageRead = useOpeningRead(pageQuery, true);
  const items = pageRead.data?.rows ?? NO_ROWS;
  const total = pageRead.data?.total ?? 0;
  const isLoading = pageRead.data === undefined && !pageRead.error;
  const listError = pageRead.error ? errorMessageOf(pageRead.error) || 'فهرست صف خطا بارگذاری نشد.' : '';
  // a replay, dismissal or purge that empties the last page shows the page before it
  if (pageRead.data && items.length === 0 && page > 1) setPage(page - 1);
  const [expandedId, setExpandedId] = useState<number | null>(null);
  // v10.1.51 (OBS-R2-87): a selection never outlives the list it was made in, so a batch replays only rows on screen
  const listKey = JSON.stringify(filter);
  const [selection, setSelection] = useState<{ of: string; ids: number[] }>({ of: '', ids: [] });
  // leaving a filter, search or page drops its selection, so coming back to it never checks those rows again
  if (selection.of !== listKey && selection.ids.length > 0) setSelection({ of: listKey, ids: [] });
  const selectedIds = selection.of === listKey ? selection.ids.filter(id => items.some(i => i.id === id)) : NO_IDS;
  const setSelectedIds = (ids: number[]) => setSelection({ of: listKey, ids });

  // Action Loading states
  const [actionLoadingId, setActionLoadingId] = useState<number | null>(null);
  const [isBatchReplaying, setIsBatchReplaying] = useState(false);
  const [isPurging, setIsPurging] = useState(false);

  // Edit Payload Modal state
  const [editingItem, setEditingItem] = useState<DeadLetterItem | null>(null);
  const [editedPayloadJson, setEditedPayloadJson] = useState<string>('');
  const [jsonError, setJsonError] = useState<string | null>(null);
  const [isSavingPayload, setIsSavingPayload] = useState(false);

  // Notification
  const [toast, setToast] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const showToast = (text: string, type: 'success' | 'error' = 'success') => {
    setToast({ text, type });
    setTimeout(() => setToast(null), 4500);
  };

  /** after a dead letter write: its stats and lists, and every event screen a replay publishes to */
  const refreshEvents = () => void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.events.all });

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    setSelection({ of: '', ids: [] });
    const next = searchQuery.trim();
    if (next === search && page === 1) void pageQuery.refetch();
    else {
      setSearch(next);
      setPage(1);
    }
  };

  const handleReplaySingle = async (id: number) => {
    setActionLoadingId(id);
    try {
      const data = await fetchJson<{ success?: boolean; message?: string }>(`/events/dlq/${id}/replay`, {
        method: 'POST',
        body: JSON.stringify({})
      });
      if (data?.success) {
        showToast('رویداد با موفقیت بازپخش و در گذرگاه پردازش شد.', 'success');
        refreshEvents();
      } else {
        showToast(data?.message || 'خطا در بازپخش رویداد', 'error');
      }
    } catch (err) {
      // v8.0.75 (TD-342): پیام سرور (در حال بازپخش، پیش‌تر بازپخش‌شده) نشان داده می‌شود، نه «خطای شبکه»
      showToast(errorMessageOf(err) || 'خطای شبکه در بازپخش رویداد', 'error');
    } finally {
      setActionLoadingId(null);
    }
  };

  const handleDismissSingle = async (id: number) => {
    setActionLoadingId(id);
    try {
      const data = await fetchJson<{ success?: boolean; message?: string }>(`/events/dlq/${id}/dismiss`, {
        method: 'POST',
        body: JSON.stringify({ notes: 'نادیده‌گرفته‌شده توسط کاربر مدیر' })
      });
      if (data?.success) {
        showToast('رویداد از صف فعال کنار گذاشته شد.', 'success');
        refreshEvents();
      } else {
        showToast(data?.message || 'خطا در نادیده‌گرفتن رویداد', 'error');
      }
    } catch (err) {
      showToast(errorMessageOf(err) || 'خطای شبکه در نادیده‌گرفتن رویداد', 'error');
    } finally {
      setActionLoadingId(null);
    }
  };

  const handleBatchReplay = async () => {
    if (selectedIds.length === 0) return;
    setIsBatchReplaying(true);
    try {
      const data = await fetchJson<{ success?: boolean; succeeded?: number; total?: number; message?: string }>('/events/dlq/replay-batch', {
        method: 'POST',
        body: JSON.stringify({ ids: selectedIds })
      });
      if (data?.success) {
        showToast(`بازپخش موفق: ${formatPersianNumber(data.succeeded ?? 0)} از ${formatPersianNumber(data.total ?? 0)} رویداد با موفقیت بازپخش شد.`, 'success');
        setSelection({ of: '', ids: [] });
        refreshEvents();
      } else {
        showToast(data?.message || 'خطا در بازپخش دسته‌ای', 'error');
      }
    } catch (err) {
      showToast(errorMessageOf(err) || 'بازپخش دسته‌ای انجام نشد.', 'error');
    } finally {
      setIsBatchReplaying(false);
    }
  };

  const handlePurgeResolved = async () => {
    if (!(await confirmAction({ title: 'پاکسازی صف خطا', message: 'رویدادهای بازپخش‌شده و صرف‌نظرشده از صف خطا پاک شوند؟' }))) return;
    setIsPurging(true);
    try {
      const data = await fetchJson<{ success?: boolean; message?: string }>('/events/dlq/purge', {
        method: 'POST'
      });
      if (data?.success) {
        showToast(data.message || 'پاکسازی با موفقیت انجام شد.', 'success');
        refreshEvents();
      } else {
        showToast(data?.message || 'خطا در پاکسازی', 'error');
      }
    } catch (err) {
      showToast(errorMessageOf(err) || 'پاکسازی انجام نشد.', 'error');
    } finally {
      setIsPurging(false);
    }
  };

  const openEditModal = (item: DeadLetterItem) => {
    setEditingItem(item);
    setEditedPayloadJson(JSON.stringify(item.payload || {}, null, 2));
    setJsonError(null);
  };

  const saveEditedPayloadAndReplay = async (andReplay: boolean = false) => {
    if (!editingItem) return;
    // v9.0.439 (TD-730): only a parse error is a JSON format error; a server refusal shows the server's reason
    let parsed: unknown;
    try {
      parsed = JSON.parse(editedPayloadJson);
    } catch (err) {
      setJsonError('قالب JSON داده رویداد نامعتبر است: ' + errorMessageOf(err));
      return;
    }
    setJsonError(null);
    try {
      setIsSavingPayload(true);

      const data = await fetchJson<{ success?: boolean; message?: string }>(`/events/dlq/${editingItem.id}/payload`, {
        method: 'PUT',
        body: JSON.stringify({ payload: parsed })
      });

      if (!data?.success) {
        showToast(data?.message || 'داده رویداد ذخیره نشد.', 'error');
        setIsSavingPayload(false);
        return;
      }

      if (andReplay) {
        await handleReplaySingle(editingItem.id);
      } else {
        showToast('داده رویداد ذخیره شد.', 'success');
        refreshEvents();
      }

      setEditingItem(null);
    } catch (err) {
      setJsonError(errorMessageOf(err) || 'داده رویداد ذخیره نشد.');
    } finally {
      setIsSavingPayload(false);
    }
  };

  const toggleSelectAll = () => {
    if (selectedIds.length === items.length) {
      setSelectedIds([]);
    } else {
      setSelectedIds(items.map(i => i.id));
    }
  };

  const toggleSelectOne = (id: number) => {
    if (selectedIds.includes(id)) {
      setSelectedIds(selectedIds.filter(i => i !== id));
    } else {
      setSelectedIds([...selectedIds, id]);
    }
  };

  const closeEditor = useAskBeforeClose(() => setEditingItem(null), editedPayloadJson, { open: editingItem !== null });
  return (
    <div className="space-y-6" id="dead-letter-queue-tab">
      {/* Toast Notification */}
      {toast && (
        <div
          id="dlq-toast"
          className={`p-4 rounded-xl shadow-lg border flex items-center justify-between text-sm transition-all duration-300 ${
            toast.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800 dark:bg-emerald-950/40 dark:border-emerald-800/50 dark:text-emerald-300'
              : 'bg-rose-50 border-rose-200 text-rose-800 dark:bg-rose-950/40 dark:border-rose-800/50 dark:text-rose-300'
          }`}
        >
          <div className="flex items-center gap-2">
            {toast.type === 'success' ? <CheckCircle2 className="w-5 h-5" /> : <AlertTriangle className="w-5 h-5" />}
            <span className="font-medium">{toast.text}</span>
          </div>
          <button onClick={() => setToast(null)} className="text-xs opacity-70 hover:opacity-100">
            بستن
          </button>
        </div>
      )}

      {/* Header Info & Stats: «—» while they are read or when they could not be, never a count that was not read */}
      {statsError && (
        <div role="alert" className="p-3 rounded-xl border border-rose-200 bg-rose-50 text-xs text-rose-700 dark:bg-rose-950/40 dark:border-rose-800/50 dark:text-rose-300">
          {statsError}
        </div>
      )}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">در قرنطینه</span>
            <div className="p-2 bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-400 rounded-xl">
              <AlertOctagon className="w-5 h-5" />
            </div>
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900 dark:text-white">
            {countOf(stats?.quarantined)}
          </div>
          <p className="text-xs text-slate-500 mt-1">رویدادهای نیازمند بازبینی و بازپخش</p>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">بازپخش‌شده</span>
            <div className="p-2 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 dark:text-emerald-400 rounded-xl">
              <CheckCircle2 className="w-5 h-5" />
            </div>
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900 dark:text-white">
            {countOf(stats?.replayed)}
          </div>
          <p className="text-xs text-slate-500 mt-1">رویدادهای بازیابی‌شده در گذرگاه</p>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">صرف‌نظرشده</span>
            <div className="p-2 bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 rounded-xl">
              <XCircle className="w-5 h-5" />
            </div>
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900 dark:text-white">
            {countOf(stats?.dismissed)}
          </div>
          <p className="text-xs text-slate-500 mt-1">رویدادهای نادیده‌گرفته توسط مدیر</p>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">کل رویدادهای صف خطا</span>
            <div className="p-2 bg-amber-50 dark:bg-amber-950/40 text-amber-600 dark:text-amber-400 rounded-xl">
              <Layers className="w-5 h-5" />
            </div>
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900 dark:text-white">
            {countOf(stats?.total)}
          </div>
          <p className="text-xs text-slate-500 mt-1">نرخ بقا و ذخیره امن رویدادها</p>
        </div>
      </div>

      {/* Control Bar: Filters & Batch Actions */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 shadow-sm flex flex-col md:flex-row items-stretch md:items-center justify-between gap-4">
        {/* Filters */}
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2 bg-slate-50 dark:bg-slate-800/80 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700/60">
            <Filter className="w-4 h-4 text-slate-400" />
            <select aria-label="وضعیت خطا"
              value={statusFilter}
              onChange={e => { setStatusFilter(e.target.value); setPage(1); }}
              className="bg-transparent text-xs font-medium text-slate-700 dark:text-slate-200 outline-none"
            >
              <option value="all">همه وضعیت‌ها</option>
              <option value="quarantined">فقط در قرنطینه</option>
              <option value="replayed">بازپخش‌شده</option>
              <option value="dismissed">صرف‌نظرشده</option>
            </select>
          </div>

          <div className="flex items-center gap-2 bg-slate-50 dark:bg-slate-800/80 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700/60">
            <span className="text-xs text-slate-500">منبع:</span>
            <select aria-label="منبع خطا"
              value={sourceFilter}
              onChange={e => { setSourceFilter(e.target.value); setPage(1); }}
              className="bg-transparent text-xs font-medium text-slate-700 dark:text-slate-200 outline-none"
            >
              <option value="all">تمام منابع</option>
              <option value="outbox">صف ارسال رویداد</option>
              <option value="action_engine">موتور واکنش خودکار</option>
              <option value="webhook">وب‌هوک‌ها</option>
              <option value="messenger">پیام‌رسان همکاران</option>
            </select>
          </div>

          <form onSubmit={handleSearch} className="relative flex-1 min-w-[200px]">
            <input
              type="text"
              placeholder="جست‌وجو در شناسه، نوع رویداد یا متن خطا…"
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              className="w-full text-xs bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700/60 rounded-xl pr-9 pl-4 py-2 text-slate-800 dark:text-slate-200 placeholder-slate-400 focus:outline-none focus:border-indigo-500"
            />
            <Search className="w-4 h-4 text-slate-400 absolute right-3 top-2.5" />
          </form>
        </div>

        {/* Action Buttons */}
        <div className="flex items-center gap-2 flex-wrap">
          {canManage && selectedIds.length > 0 && (
            <button
              onClick={handleBatchReplay}
              disabled={isBatchReplaying}
              className="flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl shadow-sm transition-all disabled:opacity-50"
            >
              <RotateCcw className={`w-3.5 h-3.5 ${isBatchReplaying ? 'animate-spin' : ''}`} />
              <span>بازپخش {formatPersianNumber(selectedIds.length)} مورد</span>
            </button>
          )}

          {canManage && (
            <button
              onClick={handlePurgeResolved}
              disabled={isPurging}
              className="flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 rounded-xl transition-all"
              title="پاکسازی ردیف‌های بازپخش‌شده یا صرف‌نظرشده"
            >
              <Trash2 className="w-3.5 h-3.5 text-slate-500" />
              <span>پاکسازی حل‌شده‌ها</span>
            </button>
          )}

          <button
            onClick={() => void queryClient.invalidateQueries({ queryKey: DLQ_KEY })}
            disabled={pageQuery.isFetching}
            className="p-2 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 rounded-xl transition-all"
            title="به‌روزرسانی جدول"
          >
            <RefreshCw className={`w-4 h-4 ${pageQuery.isFetching ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {listError && (
        <div role="alert" className="p-3 rounded-xl border border-rose-200 bg-rose-50 text-xs text-rose-700 dark:bg-rose-950/40 dark:border-rose-800/50 dark:text-rose-300">
          {listError}
        </div>
      )}

      {/* Events Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full text-right text-xs">
            <thead className="bg-slate-50/80 dark:bg-slate-800/50 text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
              <tr>
                <th className="p-3 w-10 text-center">
                  {canManage && <button aria-label="انتخاب همه" onClick={toggleSelectAll} className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200">
                    {selectedIds.length === items.length && items.length > 0 ? (
                      <CheckSquare className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                    ) : (
                      <Square className="w-4 h-4" />
                    )}
                  </button>}
                </th>
                <th className="p-3 font-semibold">شناسه رویداد / نوع</th>
                <th className="p-3 font-semibold">موجودیت</th>
                <th className="p-3 font-semibold">منبع و تلاش</th>
                <th className="p-3 font-semibold">علت شکست و قرنطینه</th>
                <th className="p-3 font-semibold">وضعیت</th>
                <th className="p-3 font-semibold">تاریخ قرنطینه</th>
                <th className="p-3 font-semibold text-center w-36">عملیات بازیابی</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
              {isLoading ? (
                <tr>
                  <td colSpan={8} className="p-12 text-center text-slate-500">
                    <RefreshCw className="w-6 h-6 animate-spin mx-auto mb-2 text-indigo-500" />
                    در حال بارگذاری صف خطا…
                  </td>
                </tr>
              ) : items.length === 0 && !listError ? (
                <tr>
                  <td colSpan={8} className="p-12 text-center text-slate-500">
                    <CheckCircle2 className="w-8 h-8 text-emerald-500 mx-auto mb-2" />
                    هیچ رویدادی در صف قرنطینه وجود ندارد. تمام جریان‌های دامنه‌ای پایدار و سلامت هستند.
                  </td>
                </tr>
              ) : (
                items.map(item => {
                  const isSelected = selectedIds.includes(item.id);
                  const isExpanded = expandedId === item.id;
                  const isActing = actionLoadingId === item.id;

                  return (
                    <React.Fragment key={item.id}>
                      <tr
                        className={`hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors ${
                          isSelected ? 'bg-indigo-50/40 dark:bg-indigo-950/20' : ''
                        }`}
                      >
                        <td className="p-3 text-center">
                          {canManage && <button aria-pressed={isSelected} aria-label={`انتخاب ردیف ${formatPersianNumber(item.id)}`} onClick={() => toggleSelectOne(item.id)}>
                            {isSelected ? (
                              <CheckSquare className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                            ) : (
                              <Square className="w-4 h-4 text-slate-400" />
                            )}
                          </button>}
                        </td>

                        <td className="p-3">
                          <div className="font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                            <span className="text-[11px] text-indigo-600 dark:text-indigo-400" title={item.eventType}>{eventTypeLabel(item.eventType)}</span>
                          </div>
                          <div className="text-[10px] text-slate-500 font-mono mt-0.5" title={item.originalEventId}>
                            {item.originalEventId.substring(0, 18)}...
                          </div>
                        </td>

                        <td className="p-3">
                          <span className="inline-block px-2 py-0.5 rounded-md text-[10px] font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                            {eventAggregateLabel(item.aggregateType)} #{formatPersianCode(item.aggregateId)}
                          </span>
                        </td>

                        <td className="p-3">
                          <div className="text-slate-700 dark:text-slate-300 font-medium">
                            {item.source === 'outbox'
                              ? 'صف ارسال رویداد'
                              : item.source === 'action_engine'
                              ? 'موتور واکنش خودکار'
                              : item.source === 'webhook'
                              ? 'وب‌هوک مقصد'
                              : item.source === 'messenger'
                              ? 'پیام‌رسان همکاران'
                              : item.source}
                          </div>
                          <div className="text-[10px] text-slate-500 mt-0.5">تعداد تلاش: {formatPersianNumber(item.retryCount ?? 0)} بار</div>
                        </td>

                        <td className="p-3 max-w-xs">
                          <div className="text-rose-600 dark:text-rose-400 line-clamp-2" title={item.failureReason}>
                            {item.failureReason}
                          </div>
                        </td>

                        <td className="p-3">
                          {item.status === 'quarantined' ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-semibold bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300 border border-rose-200 dark:border-rose-800">
                              <span className="w-1.5 h-1.5 rounded-full bg-rose-500 animate-pulse" />
                              در قرنطینه
                            </span>
                          ) : item.status === 'replayed' ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-semibold bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                              <CheckCircle2 className="w-3 h-3" />
                              بازپخش‌شده
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-semibold bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                              صرف‌نظرشده
                            </span>
                          )}
                        </td>

                        <td className="p-3 text-slate-500 dark:text-slate-400">
                          {formatPersianDate(item.quarantinedAt)}
                        </td>

                        <td className="p-3 text-center">
                          <div className="flex items-center justify-center gap-1">
                            {canManage && item.status !== 'replayed' && (
                              <button
                                onClick={() => handleReplaySingle(item.id)}
                                disabled={isActing}
                                className="p-1.5 bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/50 dark:hover:bg-emerald-900/50 text-emerald-700 dark:text-emerald-300 rounded-lg transition-all"
                                title="بازپخش فوری رویداد"
                              >
                                <RotateCcw className={`w-3.5 h-3.5 ${isActing ? 'animate-spin' : ''}`} />
                              </button>
                            )}

                            {/* v9.0.432 (TD-716): a replayed event already ran; its payload is never edited */}
                            {canManage && item.status !== 'replayed' && (
                              <button
                                onClick={() => openEditModal(item)}
                                className="p-1.5 bg-indigo-50 hover:bg-indigo-100 dark:bg-indigo-950/50 dark:hover:bg-indigo-900/50 text-indigo-700 dark:text-indigo-300 rounded-lg transition-all"
                                title="اصلاح داده و بازپخش"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                              </button>
                            )}

                            {canManage && item.status === 'quarantined' && (
                              <button
                                onClick={() => handleDismissSingle(item.id)}
                                disabled={isActing}
                                className="p-1.5 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-400 rounded-lg transition-all"
                                title="صرف‌نظر و نادیده‌گرفتن"
                              >
                                <XCircle className="w-3.5 h-3.5" />
                              </button>
                            )}

                            <button
                              onClick={() => setExpandedId(isExpanded ? null : item.id)}
                              className="p-1.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 rounded-lg"
                              title="نمایش داده رویداد"
                            >
                              {isExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                            </button>
                          </div>
                        </td>
                      </tr>

                      {/* Expanded View */}
                      {isExpanded && (
                        <tr className="bg-slate-50/90 dark:bg-slate-900/90 border-b border-slate-200 dark:border-slate-800">
                          <td colSpan={8} className="p-4">
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                              <div>
                                <div className="text-xs font-bold text-slate-700 dark:text-slate-300 mb-1 flex items-center justify-between">
                                  <span>داده رویداد:</span>
                                  {canManage && item.status !== 'replayed' && (
                                    <button
                                      onClick={() => openEditModal(item)}
                                      className="text-[11px] text-indigo-600 dark:text-indigo-400 hover:underline flex items-center gap-1"
                                    >
                                      <Edit3 className="w-3 h-3" /> ویرایش داده رویداد
                                    </button>
                                  )}
                                </div>
                                <pre className="text-[11px] font-mono bg-slate-900 text-slate-100 p-3 rounded-xl overflow-x-auto max-h-56 dir-ltr text-left">
                                  {JSON.stringify(item.payload, null, 2)}
                                </pre>
                              </div>

                              <div>
                                <div className="text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">ردیابی خطا:</div>
                                <div className="text-[11px] font-mono bg-rose-950/20 border border-rose-900/40 text-rose-300 p-3 rounded-xl overflow-x-auto max-h-56 dir-ltr text-left">
                                  {item.errorStack || item.failureReason || 'ردیابی ذخیره نشده است.'}
                                </div>
                              </div>
                            </div>

                            {item.resolvedAt && (
                              <div className="mt-3 text-[11px] text-emerald-700 dark:text-emerald-400 flex items-center gap-1.5">
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                <span>حل‌شده در تاریخ {formatPersianDate(item.resolvedAt)}: {item.resolutionNotes}</span>
                              </div>
                            )}
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      <ListPager page={page} totalPages={Math.max(1, Math.ceil(total / EVENT_LIST_PAGE_SIZE))} total={total}
        limit={EVENT_LIST_PAGE_SIZE} onPage={setPage} disabled={pageQuery.isFetching} />

      {/* Edit Payload Modal */}
      {editingItem && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <DialogLayer onClose={closeEditor} disabled={isSavingPayload} />
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl max-w-2xl w-full shadow-2xl space-y-4 p-6 max-h-[85vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <Edit3 className="w-4 h-4 text-indigo-500" />
                  اصلاح داده رویداد #{toPersianDigits(editingItem.id)} ({eventTypeLabel(editingItem.eventType)})
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  مقادیر معیوب را اصلاح کنید و سپس رویداد را در گذرگاه دامنه‌ای بازپخش کنید.
                </p>
              </div>
              <button aria-label="بستن" onClick={closeEditor} className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200">
                ✕
              </button>
            </div>

            {jsonError && (
              <div className="p-3 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 rounded-xl text-xs text-rose-700 dark:text-rose-300">
                {jsonError}
              </div>
            )}

            <div className="space-y-1">
              <label htmlFor={`${fieldId}-edited-payload-json`} className="text-xs font-semibold text-slate-700 dark:text-slate-300">داده رویداد (JSON):</label>
              <textarea
                id={`${fieldId}-edited-payload-json`}
                rows={12}
                value={editedPayloadJson}
                onChange={e => {
                  setEditedPayloadJson(e.target.value);
                  setJsonError(null);
                }}
                className="w-full font-mono text-xs p-3 bg-slate-950 text-emerald-400 rounded-xl border border-slate-800 focus:outline-none focus:border-indigo-500 dir-ltr text-left"
              />
            </div>

            <div className="flex items-center justify-between pt-3 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={closeEditor}
                className="px-4 py-2 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl"
              >
                انصراف
              </button>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => saveEditedPayloadAndReplay(false)}
                  disabled={isSavingPayload}
                  className="px-4 py-2 text-xs font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 text-slate-700 dark:text-slate-200 rounded-xl transition-all"
                >
                  صرفاً ذخیره تغییرات
                </button>
                <button
                  type="button"
                  onClick={() => saveEditedPayloadAndReplay(true)}
                  disabled={isSavingPayload}
                  className="px-4 py-2 text-xs font-medium bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl shadow-md transition-all flex items-center gap-1.5"
                >
                  <RotateCcw className={`w-3.5 h-3.5 ${isSavingPayload ? 'animate-spin' : ''}`} />
                  <span>ذخیره و بازپخش فوری</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
