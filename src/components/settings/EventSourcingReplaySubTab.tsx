import { useState, useId } from 'react';
import { History, Play, RotateCcw, Search, CheckCircle2, AlertTriangle, FileText, Package, Users, Landmark, Layers, GitBranch, Clock, ShieldCheck, ChevronDown, ChevronUp, Sparkles, Zap } from 'lucide-react';
import { formatPersianDate, errorMessageOf, formatPersianNumber, formatPersianCode } from '../../utils';
import { fetchJson } from '../../api';
import { useHasPermission } from '../../contexts/AuthContext';
import { useDebounce } from '../../hooks/useDebounce';
import { DialogLayer } from '../common/DialogLayer';
import {
  useAggregateSearchQuery, useAggregateTimelineQuery, useAggregateTypesQuery, type AggregateTypeOption, type TimelineItem,
} from '../../hooks/queries/useEventAdminQueries';
import { useOpeningRead } from '../../hooks/queries/readOnEveryOpening';

/** v9.0.440 (TD-731): the aggregate search waits this long after the last keystroke before it asks the server. */
export const AGGREGATE_SEARCH_DELAY_MS = 350;

const NO_TYPES: AggregateTypeOption[] = [];
const NO_OPTIONS: Array<{ id: string; title: string }> = [];
const NO_TIMELINE: TimelineItem[] = [];

/**
 * 10.3 (ARCH review finding 3, part 14): the aggregate types, the records matching the settled keyword and the timeline of
 * the record picked are read through the shared cache, again on each opening of the tab; until the user picks a record,
 * the first of the list is shown. A failed read of the timeline is shown in its place with the server's reason (TD-730).
 */
export function EventSourcingReplaySubTab() {
  const fieldId = useId();
  // v9.0.435 (TD-722): the replay simulation route is guarded by events.manage
  const canManage = useHasPermission('events.manage');
  const typesRead = useOpeningRead(useAggregateTypesQuery(), true);
  const types = typesRead.data ?? NO_TYPES;
  const typesError = typesRead.error ? errorMessageOf(typesRead.error) || 'نوع موجودیت‌ها خوانده نشد.' : '';
  const [selectedType, setSelectedType] = useState<string>('document');
  const [searchKeyword, setSearchKeyword] = useState<string>('');
  const debouncedKeyword = useDebounce(searchKeyword, AGGREGATE_SEARCH_DELAY_MS);
  const searchRead = useOpeningRead(useAggregateSearchQuery(selectedType, debouncedKeyword), true);
  const aggregateOptions = searchRead.data ?? NO_OPTIONS;
  const searchError = searchRead.error ? errorMessageOf(searchRead.error) || 'جست‌وجوی موجودیت انجام نشد.' : '';
  const isSearching = searchRead.data === undefined && !searchError;
  // null until the user picks one (or after another type): the first record of the list
  const [pickedAggregateId, setSelectedAggregateId] = useState<string | null>(null);
  const selectedAggregateId = pickedAggregateId ?? aggregateOptions[0]?.id ?? '';

  const timelineRead = useOpeningRead(useAggregateTimelineQuery(selectedType, selectedAggregateId), true);
  const timeline = timelineRead.data?.timeline ?? NO_TIMELINE;
  const timelineError = timelineRead.error ? errorMessageOf(timelineRead.error) || 'خط زمان بارگذاری نشد.' : '';
  const isLoadingTimeline = selectedAggregateId !== '' && timelineRead.data === undefined && !timelineRead.error;
  // v9.0.431 (TD-711): audit rows come only to holders of the audit log permission; the server says whether they were read
  const auditIncluded = timelineRead.data?.auditIncluded ?? true;
  const [expandedTimelineId, setExpandedTimelineId] = useState<string | number | null>(null);

  // Simulation & Replay Modal state
  const [selectedEventForReplay, setSelectedEventForReplay] = useState<TimelineItem | null>(null);
  const [isSimulating, setIsSimulating] = useState(false);
  const [simulationResult, setSimulationResult] = useState<any | null>(null);

  // Toast
  const [toast, setToast] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const showToast = (text: string, type: 'success' | 'error' = 'success') => {
    setToast({ text, type });
    setTimeout(() => setToast(null), 4500);
  };

  // v9.0.430 (TD-708, decision t5 a): the replay is only a simulation; the live replay of a made-up event is removed
  const handleSimulateReplay = async (item: TimelineItem) => {
    setIsSimulating(true);
    setSimulationResult(null);
    try {
      const data = await fetchJson<{ success?: boolean; message?: string }>('/events/event-sourcing/simulate-replay', {
        method: 'POST',
        body: JSON.stringify({
          eventId: item.eventId,
          eventType: item.eventType,
          aggregateType: selectedType,
          aggregateId: selectedAggregateId,
          payload: item.payload,
          dryRun: true
        })
      });
      if (data?.success) {
        setSimulationResult(data);
        showToast(data.message || 'شبیه‌سازی بازپخش بی‌اثر انجام شد.', 'success');
      } else {
        showToast(data?.message || 'خطا در اجرای بازپخش', 'error');
      }
    } catch (err) {
      showToast(errorMessageOf(err) || 'شبیه‌سازی بازپخش انجام نشد.', 'error');
    } finally {
      setIsSimulating(false);
    }
  };

  const getAggregateIcon = (type: string) => {
    switch (type) {
      case 'document':
        return <FileText className="w-4 h-4" />;
      case 'customer':
        return <Users className="w-4 h-4" />;
      case 'item':
        return <Package className="w-4 h-4" />;
      case 'treasury':
        return <Landmark className="w-4 h-4" />;
      case 'project':
        return <Layers className="w-4 h-4" />;
      case 'workflow':
        return <GitBranch className="w-4 h-4" />;
      default:
        return <History className="w-4 h-4" />;
    }
  };

  return (
    <div className="space-y-6" id="event-sourcing-replay-tab">
      {/* Toast */}
      {toast && (
        <div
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

      {/* Top Banner / Explanation */}
      <div className="bg-gradient-to-r from-indigo-900/20 via-slate-900/30 to-purple-900/20 border border-indigo-200 dark:border-indigo-800/40 rounded-2xl p-5 shadow-sm flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="p-3 bg-indigo-600 text-white rounded-2xl shadow-md">
            <History className="w-6 h-6" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <span>کاوشگر خط زمان و بازپخش تاریخچه رویدادها</span>
              <span className="text-[10px] px-2 py-0.5 rounded-full bg-indigo-100 dark:bg-indigo-950/80 text-indigo-700 dark:text-indigo-300 font-medium">
                وقایع‌نگاری
              </span>
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-1 max-w-2xl">
              بازسازی سیر هر موجودیت از لحظه ایجاد تا کنون، بررسی رویدادهای صف ارسال و سابقه ممیزی آن، و شبیه‌سازی بازپخش بی‌اثر.
            </p>
          </div>
        </div>
      </div>

      {/* Aggregate Selectors */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-sm space-y-4">
        {typesError && (
          <div role="alert" className="p-3 rounded-xl border border-rose-200 bg-rose-50 text-xs text-rose-700 dark:bg-rose-950/40 dark:border-rose-800/50 dark:text-rose-300">
            {typesError}
          </div>
        )}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
          {types.map(t => (
            <button
              key={t.type}
              onClick={() => {
                setSelectedType(t.type);
                setSelectedAggregateId(null);
              }}
              className={`p-3 rounded-xl text-right transition-all border flex flex-col justify-between gap-1.5 ${
                selectedType === t.type
                  ? 'bg-indigo-50 dark:bg-indigo-950/50 border-indigo-300 dark:border-indigo-700 text-indigo-900 dark:text-indigo-200 shadow-sm'
                  : 'bg-slate-50/70 dark:bg-slate-800/40 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:border-slate-300 dark:hover:border-slate-700'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold">{t.title.split(' ')[0]}</span>
                {getAggregateIcon(t.type)}
              </div>
              <span className="text-[10px] text-slate-500 line-clamp-1">{t.description}</span>
            </button>
          ))}
        </div>

        {/* Search and Specific Instance Dropdown */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-slate-100 dark:border-slate-800">
          <div className="space-y-1">
            <label htmlFor={`${fieldId}-search-keyword`} className="text-xs font-semibold text-slate-700 dark:text-slate-300">جست‌وجوی موجودیت:</label>
            <div className="relative">
              <input
                id={`${fieldId}-search-keyword`}
                type="text"
                placeholder="جست‌وجو با کد یا عنوان (مثال: فاکتور، کالا، مشتری)…"
                value={searchKeyword}
                onChange={e => setSearchKeyword(e.target.value)}
                className="w-full text-xs bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700/60 rounded-xl pr-9 pl-4 py-2.5 text-slate-800 dark:text-slate-200 placeholder-slate-400 focus:outline-none focus:border-indigo-500"
              />
              <Search className="w-4 h-4 text-slate-400 absolute right-3 top-3" />
            </div>
          </div>

          <div className="space-y-1">
            <label htmlFor={`${fieldId}-selected-aggregate-id`} className="text-xs font-semibold text-slate-700 dark:text-slate-300">انتخاب نمونه موجودیت:</label>
            <select
              id={`${fieldId}-selected-aggregate-id`}
              value={selectedAggregateId}
              onChange={e => setSelectedAggregateId(e.target.value)}
              className="w-full text-xs bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700/60 rounded-xl px-4 py-2.5 text-slate-800 dark:text-slate-200 focus:outline-none focus:border-indigo-500"
            >
              <option value="">-- یک نمونه را انتخاب کنید --</option>
              {aggregateOptions.map(opt => (
                <option key={opt.id} value={opt.id}>
                  {opt.title}
                </option>
              ))}
            </select>
            {searchError && <p role="alert" className="text-[11px] text-rose-600 dark:text-rose-400">{searchError}</p>}
          </div>
        </div>
      </div>

      {/* Chronological Timeline Container */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 shadow-sm">
        <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-4 mb-6">
          <div className="flex items-center gap-2">
            <Clock className="w-5 h-5 text-indigo-500" />
            <h4 className="text-sm font-bold text-slate-900 dark:text-white">
              خط زمان رویدادها: {selectedType} #{formatPersianCode(selectedAggregateId) || '...'}
            </h4>
          </div>
          <span className="text-xs text-slate-500 font-mono">
            {timeline.length.toLocaleString('fa-IR')} رخداد ثبت‌شده
          </span>
        </div>

        {!auditIncluded && selectedAggregateId && !isLoadingTimeline && (
          <p className="mb-3 text-[11px] text-slate-500 dark:text-slate-400">
            سطرهای سجل ممیزی فقط برای دارنده مجوز «مشاهده دفترچه سوابق تغییرات» نشان داده می‌شوند.
          </p>
        )}

        {isLoadingTimeline ? (
          <div className="p-12 text-center text-slate-500">
            <RotateCcw className="w-6 h-6 animate-spin mx-auto mb-2 text-indigo-500" />
            در حال بازخوانی خط زمان رویدادهای موجودیت…
          </div>
        ) : timelineError ? (
          <div role="alert" className="p-12 text-center text-rose-600 dark:text-rose-400">
            {timelineError}
          </div>
        ) : !selectedAggregateId ? (
          <div className="p-12 text-center text-slate-500">
            {isSearching
              ? 'در حال جست‌وجوی موجودیت‌ها…'
              : searchError
                ? 'فهرست موجودیت‌ها خوانده نشد؛ متن جست‌وجو را دوباره بنویسید.'
                : 'لطفاً از کادر بالا یک موجودیت را انتخاب کنید تا تاریخچه رویدادهای آن بارگذاری شود.'}
          </div>
        ) : timeline.length === 0 ? (
          <div className="p-12 text-center text-slate-500">
            هیچ رویدادی برای این موجودیت در گذرگاه ثبت نشده است.
          </div>
        ) : (
          <div className="relative pl-4 pr-6 space-y-6 before:absolute before:right-[23px] before:top-3 before:bottom-3 before:w-0.5 before:bg-slate-200 dark:before:bg-slate-800">
            {timeline.map((item, idx) => {
              const isExpanded = expandedTimelineId === item.id;
              const isOutbox = item.source === 'outbox';
              const isDlq = item.source === 'dlq';

              return (
                <div key={item.id} className="relative flex items-start gap-4 group">
                  {/* Timeline Icon Node */}
                  <div
                    className={`relative z-10 w-8 h-8 rounded-full flex items-center justify-center text-white shrink-0 shadow-md ${
                      isDlq
                        ? 'bg-rose-600 ring-4 ring-rose-100 dark:ring-rose-950/60'
                        : isOutbox
                        ? 'bg-indigo-600 ring-4 ring-indigo-100 dark:ring-indigo-950/60'
                        : 'bg-emerald-600 ring-4 ring-emerald-100 dark:ring-emerald-950/60'
                    }`}
                  >
                    {isDlq ? (
                      <AlertTriangle className="w-4 h-4" />
                    ) : isOutbox ? (
                      <Zap className="w-4 h-4" />
                    ) : (
                      <CheckCircle2 className="w-4 h-4" />
                    )}
                  </div>

                  {/* Card Body */}
                  <div className="flex-1 bg-slate-50/80 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700/60 rounded-2xl p-4 transition-all hover:shadow-md">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-xs font-bold text-slate-900 dark:text-white">{item.title}</span>
                        <span className="font-mono text-[10px] px-2 py-0.5 rounded-md bg-indigo-50 dark:bg-indigo-950/50 text-indigo-600 dark:text-indigo-400 border border-indigo-100 dark:border-indigo-900/50">
                          {item.eventType}
                        </span>
                        <span className="text-[10px] text-slate-500">توسط: {item.actor}</span>
                      </div>

                      <div className="flex items-center gap-2">
                        <span className="text-[11px] text-slate-500 font-mono">
                          {formatPersianDate(item.occurredAt)}
                        </span>

                        {canManage && (
                          <button
                            onClick={() => {
                              setSelectedEventForReplay(item);
                              setSimulationResult(null);
                            }}
                            className="px-2.5 py-1 text-[11px] font-medium bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg shadow-sm transition-all flex items-center gap-1"
                            title="شبیه‌سازی و بازپخش رویداد"
                          >
                            <Play className="w-3 h-3" />
                            <span>بازپخش</span>
                          </button>
                        )}

                        <button aria-expanded={isExpanded} aria-label="جزئیات رویداد"
                          onClick={() => setExpandedTimelineId(isExpanded ? null : item.id)}
                          className="p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 rounded-md"
                        >
                          {isExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                        </button>
                      </div>
                    </div>

                    <p className="text-xs text-slate-600 dark:text-slate-300 mt-2 font-medium">
                      {item.description}
                    </p>

                    {/* Collapsible Details */}
                    {isExpanded && (
                      <div className="mt-4 pt-3 border-t border-slate-200/80 dark:border-slate-700/60 space-y-3">
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                          <div>
                            <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 block mb-1">
                              داده رویداد:
                            </span>
                            <pre className="text-[11px] font-mono bg-slate-950 text-slate-100 p-2.5 rounded-xl overflow-x-auto max-h-40 dir-ltr text-left">
                              {JSON.stringify(item.payload, null, 2)}
                            </pre>
                          </div>

                          <div>
                            <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 block mb-1">
                              فراداده رویداد:
                            </span>
                            <pre className="text-[11px] font-mono bg-slate-950 text-emerald-400 p-2.5 rounded-xl overflow-x-auto max-h-40 dir-ltr text-left">
                              {JSON.stringify(item.metadata, null, 2)}
                            </pre>
                          </div>
                        </div>

                        {Boolean(item.changes) && (
                          <div className="p-2.5 bg-indigo-50/50 dark:bg-indigo-950/30 rounded-xl border border-indigo-100 dark:border-indigo-900/40">
                            <span className="text-[11px] font-bold text-indigo-700 dark:text-indigo-300 block mb-1">
                              تغییرات ثبت‌شده ممیزی:
                            </span>
                            <pre className="text-[11px] font-mono text-slate-700 dark:text-slate-300 dir-ltr text-left">
                              {JSON.stringify(item.changes, null, 2)}
                            </pre>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Simulation / Replay Modal */}
      {selectedEventForReplay && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <DialogLayer
            onClose={() => {
              setSelectedEventForReplay(null);
              setSimulationResult(null);
            }}
          />
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-6 max-w-2xl w-full shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <Play className="w-4 h-4 text-indigo-500" />
                  موتور بازپخش و شبیه‌سازی رویداد
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  رویداد <span className="font-mono text-indigo-400">{selectedEventForReplay.eventType}</span> برای {selectedType}#{formatPersianCode(selectedAggregateId)}
                </p>
              </div>
              <button aria-label="بستن"
                onClick={() => {
                  setSelectedEventForReplay(null);
                  setSimulationResult(null);
                }}
                className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              >
                ✕
              </button>
            </div>

            {/* Simulation Report */}
            {simulationResult ? (
              <div className="space-y-3">
                <div
                  className={`p-4 rounded-2xl border text-xs leading-relaxed ${
                    simulationResult.dryRun
                      ? 'bg-amber-50 border-amber-200 text-amber-900 dark:bg-amber-950/40 dark:border-amber-800 dark:text-amber-200'
                      : 'bg-emerald-50 border-emerald-200 text-emerald-900 dark:bg-emerald-950/40 dark:border-emerald-800 dark:text-emerald-200'
                  }`}
                >
                  <div className="flex items-center gap-2 font-bold mb-1">
                    <Sparkles className="w-4 h-4" />
                    <span>{simulationResult.message}</span>
                  </div>
                  <div>کل قانون‌های ارزیابی‌شده: {formatPersianNumber(simulationResult.evaluatedRulesCount ?? 0)} قانون</div>
                  <div>قوانین منطبق‌شده جهت اجرا: {formatPersianNumber(simulationResult.matchedRulesCount ?? 0)} قانون</div>
                </div>

                <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                  {simulationResult.rulesBreakdown?.map((rb: any, index: number) => (
                    <div
                      key={index}
                      className="p-3 bg-slate-50 dark:bg-slate-800/60 rounded-xl border border-slate-200 dark:border-slate-700/60 text-xs flex items-start justify-between gap-3"
                    >
                      <div>
                        <div className="font-bold text-slate-900 dark:text-white flex items-center gap-2">
                          <span>{rb.ruleName}</span>
                          <span className="text-[10px] font-mono text-slate-500">[{rb.actionType}]</span>
                        </div>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">{rb.simulatedOutcome}</p>
                      </div>
                      <span
                        className={`text-[10px] font-bold px-2 py-0.5 rounded-full shrink-0 ${
                          rb.matched
                            ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                            : 'bg-slate-200 text-slate-700 dark:bg-slate-700 dark:text-slate-300'
                        }`}
                      >
                        {rb.matched ? 'منطبق شد' : 'رد شد'}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <div className="space-y-3 text-xs text-slate-600 dark:text-slate-300">
                <div className="p-3.5 bg-slate-50 dark:bg-slate-800/60 rounded-2xl border border-slate-200 dark:border-slate-700/60">
                  <span className="font-semibold text-slate-800 dark:text-slate-200 block mb-1">توضیحات عملکرد:</span>
                  <ul className="list-disc list-inside space-y-1 text-slate-500 dark:text-slate-400 text-[11px]">
                    <li>
                      <strong>شبیه‌سازی بی‌اثر:</strong> بی هیچ تغییر، نشان می‌دهد کدام قانون خودکار با این رویداد جور می‌شد.
                    </li>
                    <li>
                      رویداد دوباره منتشر نمی‌شود و هیچ اعلان، ممیزی یا وب‌هوکی فرستاده نمی‌شود.
                    </li>
                  </ul>
                </div>

                <div>
                  <span className="text-xs font-semibold text-slate-700 dark:text-slate-300 block mb-1">پیش‌نمایش داده‌های رویداد:</span>
                  <pre className="text-[11px] font-mono bg-slate-950 text-slate-100 p-3 rounded-xl overflow-x-auto max-h-40 dir-ltr text-left">
                    {JSON.stringify(selectedEventForReplay.payload, null, 2)}
                  </pre>
                </div>
              </div>
            )}

            <div className="flex items-center justify-between pt-3 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={() => {
                  setSelectedEventForReplay(null);
                  setSimulationResult(null);
                }}
                className="px-4 py-2 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl"
              >
                بستن
              </button>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleSimulateReplay(selectedEventForReplay)}
                  disabled={isSimulating}
                  className="px-4 py-2 text-xs font-medium bg-amber-600 hover:bg-amber-700 text-white rounded-xl shadow-sm transition-all flex items-center gap-1.5 disabled:opacity-50"
                >
                  <ShieldCheck className={`w-3.5 h-3.5 ${isSimulating ? 'animate-spin' : ''}`} />
                  <span>شبیه‌سازی بی‌اثر</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
