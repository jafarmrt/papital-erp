import React, { useState, useEffect, useEffectEvent, useId } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { confirmAction } from '../ConfirmDialogHost';
import { Layers, Plus, Edit3, Trash2, Search, FolderPlus, Tag, X } from 'lucide-react';
import { fetchJson } from '../../api';
import { formatPersianNumber, formatCurrencyLabel, errorMessageOf } from '../../utils';
import { CodeText } from '../common/CodeText';
import { useRialDisplay } from '../../hooks/useAppCurrency';
import { toast } from 'react-hot-toast';
import { FinancialAmountInput } from '../common/FinancialAmountInput';
import { DialogLayer } from '../common/DialogLayer';
import { useAskBeforeClose } from '../../hooks/useAskBeforeClose';
import type { PieceworkTask } from '../../types';
import { usePieceworkCategoriesQuery, usePieceworkTasksQuery, type PieceworkCategory as TaskCategory } from '../../hooks/queries/usePieceworkQueries';
import { useOpeningRead } from '../../hooks/queries/readOnEveryOpening';
import { invalidateDomain } from '../../lib/queryInvalidation';
import { normalizeSearchText } from '../../lib/search/searchText';
import { isRecordConflict } from '../../lib/recordVersion';

const NO_TASKS: PieceworkTask[] = [];
const NO_CATEGORIES: TaskCategory[] = [];

/**
 * The piecework titles and their categories. 10.3 (ARCH review finding 3, part 13): they are read through the shared
 * cache of the payroll page (`piecework`), again on each opening of the tab; a change here refreshes the payroll page and
 * the workshop tab, and a change there refreshes this tab while it is open.
 */
export function TaskTitlesSettingsTab() {
  const fieldId = useId();
  const rial = useRialDisplay();
  const curLbl = rial.label;
  const queryClient = useQueryClient();
  const tasksRead = useOpeningRead(usePieceworkTasksQuery('active', { readOnEveryOpening: true }), true);
  const categoriesRead = useOpeningRead(usePieceworkCategoriesQuery({ readOnEveryOpening: true }), true);
  const tasks = tasksRead.data ?? NO_TASKS;
  const categories = categoriesRead.data ?? NO_CATEGORIES;
  const failedAt = Math.max(tasksRead.failedAt, categoriesRead.failedAt);
  const loading = (tasksRead.data === undefined || categoriesRead.data === undefined) && failedAt === 0;
  const sayFailed = useEffectEvent(() => { toast.error('خطا در دریافت اطلاعات عناوین کاری'); });
  useEffect(() => {
    if (failedAt) sayFailed();
  }, [failedAt]);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [selectedCatFilter, setSelectedCatFilter] = useState<string>('ALL');

  // Task Modal State
  const [isTaskModalOpen, setIsTaskModalOpen] = useState(false);
  const [editingTask, setEditingTask] = useState<PieceworkTask | null>(null);
  const [taskForm, setTaskForm] = useState({
    code: '',
    title: '',
    category: '',
    defaultRate: 0,
    unit: 'عدد',
    description: ''
  });
  const [isSavingTask, setIsSavingTask] = useState(false);

  // Category Modal State
  const [isCatModalOpen, setIsCatModalOpen] = useState(false);
  const [editingCat, setEditingCat] = useState<TaskCategory | null>(null);
  const [catName, setCatName] = useState('');
  const [catDesc, setCatDesc] = useState('');
  const [isSavingCat, setIsSavingCat] = useState(false);

  /** after a title or category change: the payroll page, the workshop tab and this tab read them again */
  const loadData = () => invalidateDomain(queryClient, 'piecework');

  // Save Task (Create or Edit)
  const handleSaveTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!taskForm.title.trim()) {
      toast.error('عنوان کاری الزامی است');
      return;
    }
    setIsSavingTask(true);
    try {
      if (editingTask) {
        await fetchJson(`/piecework/tasks/${editingTask.id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...taskForm, version: editingTask.version })
        });
        toast.success('عنوان کاری ویرایش شد');
      } else {
        await fetchJson('/piecework/tasks', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(taskForm)
        });
        toast.success('عنوان کاری جدید اضافه شد');
      }
      setIsTaskModalOpen(false);
      setEditingTask(null);
      void loadData();
    } catch (err) {
      if (isRecordConflict(err)) void loadData();
      toast.error(errorMessageOf(err) || 'خطا در ذخیره عنوان کاری');
    } finally {
      setIsSavingTask(false);
    }
  };

  // Delete Task
  const handleDeleteTask = async (task: PieceworkTask) => {
    if (!(await confirmAction({ title: 'حذف عنوان کاری', message: `آیا از حذف عنوان کاری «${task.title}» اطمینان دارید؟` }))) return;
    try {
      await fetchJson(`/piecework/tasks/${task.id}`, { method: 'DELETE' });
      toast.success('عنوان کاری حذف شد');
      void loadData();
    } catch (err) {
      toast.error(errorMessageOf(err) || 'خطا در حذف عنوان کاری');
    }
  };

  // Save Category
  const handleSaveCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!catName.trim()) {
      toast.error('نام دسته‌بندی الزامی است');
      return;
    }
    setIsSavingCat(true);
    try {
      if (editingCat) {
        await fetchJson(`/piecework/categories/${editingCat.id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: catName, description: catDesc, version: editingCat.version })
        });
        toast.success('دسته‌بندی کاری ویرایش شد');
      } else {
        await fetchJson('/piecework/categories', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: catName, description: catDesc })
        });
        toast.success('دسته‌بندی کاری جدید اضافه شد');
      }
      setIsCatModalOpen(false);
      setEditingCat(null);
      setCatName('');
      setCatDesc('');
      void loadData();
    } catch (err) {
      if (isRecordConflict(err)) void loadData();
      toast.error(errorMessageOf(err) || 'خطا در ذخیره دسته‌بندی');
    } finally {
      setIsSavingCat(false);
    }
  };

  // Delete Category
  const handleDeleteCategory = async (cat: TaskCategory) => {
    if (!(await confirmAction({ title: 'حذف دسته‌بندی', message: `آیا از حذف دسته‌بندی «${cat.name}» اطمینان دارید؟` }))) return;
    try {
      await fetchJson(`/piecework/categories/${cat.id}`, { method: 'DELETE' });
      toast.success('دسته‌بندی حذف شد');
      void loadData();
    } catch (err) {
      toast.error(errorMessageOf(err) || 'خطا در حذف دسته‌بندی');
    }
  };

  const filteredTasks = tasks.filter(t => {
    if (selectedCatFilter !== 'ALL' && t.category !== selectedCatFilter) return false;
    if (searchQuery.trim()) {
      // review of #406 (U21): a code typed in Persian digits is found too
      const q = normalizeSearchText(searchQuery);
      return normalizeSearchText(t.title).includes(q) || normalizeSearchText(t.code).includes(q) || (t.category && normalizeSearchText(t.category).includes(q));
    }
    return true;
  });

  const closeTaskForm = useAskBeforeClose(() => setIsTaskModalOpen(false), taskForm, { open: isTaskModalOpen });
  const closeCategoryForm = useAskBeforeClose(() => setIsCatModalOpen(false), { catName, catDesc }, { open: isCatModalOpen });
  return (
    <div className="space-y-6 max-w-6xl mx-auto font-farsi text-right">
      {/* HEADER & CATEGORIES MANAGEMENT CARD */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-xs">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 pb-4 mb-4">
          <div>
            <h3 className="font-bold text-slate-800 text-base flex items-center gap-2">
              <FolderPlus size={18} className="text-blue-600" />
              مدیریت دسته‌بندی‌های عناوین کاری
            </h3>
            <p className="text-xs text-slate-500 mt-1">
              تعریف و ویرایش گروه‌بندی‌های اصلی کارهای تولیدی و کارگاهی (قابل استفاده در ثبت کارکرد و کنترل پروژه)
            </p>
          </div>
          <button
            onClick={() => {
              setEditingCat(null);
              setCatName('');
              setCatDesc('');
              setIsCatModalOpen(true);
            }}
            className="px-3.5 py-2 bg-slate-800 hover:bg-slate-900 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer self-start sm:self-auto shrink-0 shadow-sm"
          >
            <Plus size={15} /> افزودن دسته‌بندی جدید
          </button>
        </div>

        {/* Categories Chips */}
        <div className="flex flex-wrap gap-2 items-center">
          {categories.length === 0 ? (
            <div className="text-xs text-slate-500 bg-slate-50 border border-dashed border-slate-300 rounded-xl px-4 py-3 w-full flex items-center justify-between">
              <span>هیچ دسته‌بندی کاری هنوز تعریف نشده است. با کلیک بر روی «افزودن دسته‌بندی جدید» می‌توانید دسته‌بندی‌های مورد نیاز کارگاه خود را از صفر تعریف کنید.</span>
            </div>
          ) : (
            categories.map((cat) => (
              <div
                key={cat.id}
                className="group flex items-center gap-2 px-3 py-1.5 bg-slate-100 hover:bg-slate-200/80 border border-slate-200 text-slate-800 rounded-xl text-xs font-medium transition-colors"
              >
                <Tag size={13} className="text-slate-500" />
                <span>{cat.name}</span>
                <div className="flex items-center gap-1 border-r border-slate-300 pr-1.5 mr-0.5">
                  <button
                    onClick={() => {
                      setEditingCat(cat);
                      setCatName(cat.name);
                      setCatDesc(cat.description || '');
                      setIsCatModalOpen(true);
                    }}
                    className="p-1 text-slate-500 hover:text-blue-600 transition-colors cursor-pointer"
                    title="ویرایش نام دسته‌بندی"
                  >
                    <Edit3 size={13} />
                  </button>
                  <button
                    onClick={() => handleDeleteCategory(cat)}
                    className="p-1 text-slate-500 hover:text-red-600 transition-colors cursor-pointer"
                    title="حذف دسته‌بندی"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </div>

      {/* WORK TASKS TABLE CARD */}
      <div className="bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden">
        <div className="p-4 border-b border-slate-200 bg-slate-50 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <Layers className="w-5 h-5 text-blue-600" />
            <h3 className="font-bold text-slate-800 text-sm">عناوین کاری و نرخ‌های پایه کارگاه ({formatPersianNumber(filteredTasks.length)} عنوان)</h3>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Category Filter */}
            <select aria-label="دسته‌بندی"
              value={selectedCatFilter}
              onChange={(e) => setSelectedCatFilter(e.target.value)}
              className="px-3 py-1.5 border border-slate-300 rounded-xl text-xs bg-white text-slate-700 outline-none focus:ring-2 focus:ring-blue-500/50"
            >
              <option value="ALL">همه دسته‌بندی‌ها</option>
              {categories.map((c, idx) => (
                <option key={`task-cat-flt-${c.id || idx}-${idx}`} value={c.name}>{c.name}</option>
              ))}
            </select>

            {/* Search Input */}
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute right-3 top-2.5" />
              <input
                type="text"
                placeholder="جست‌وجوی کد یا عنوان..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="pr-9 pl-3 py-1.5 border border-slate-300 rounded-xl text-xs bg-white focus:ring-2 focus:ring-blue-500/50 outline-none w-44 md:w-56"
              />
            </div>

            {/* Add Task Button */}
            <button
              onClick={() => {
                setEditingTask(null);
                setTaskForm({
                  code: '',
                  title: '',
                  category: categories[0]?.name || '',
                  defaultRate: 0,
                  unit: 'عدد',
                  description: ''
                });
                setIsTaskModalOpen(true);
              }}
              className="px-3.5 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer shadow-xs"
            >
              <Plus size={15} /> افزودن عنوان کاری جدید
            </button>
          </div>
        </div>

        {/* Table */}
        <div className="overflow-x-auto">
          <table className="w-full text-right text-sm">
            <thead className="bg-slate-100/80 text-slate-600 border-b border-slate-200 text-xs">
              <tr>
                <th className="p-3.5 font-bold">#</th>
                <th className="p-3.5 font-bold">کد کار</th>
                <th className="p-3.5 font-bold">عنوان کاری</th>
                <th className="p-3.5 font-bold">دسته‌بندی</th>
                <th className="p-3.5 font-bold text-center">واحد شمارش</th>
                <th className="p-3.5 font-bold text-center">{`نرخ پایه (${curLbl})`}</th>
                <th className="p-3.5 font-bold text-center">عملیات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {loading ? (
                <tr>
                  <td colSpan={7} className="p-8 text-center text-slate-500">
                    <div className="w-6 h-6 border-2 border-blue-600 border-t-transparent rounded-full animate-spin mx-auto mb-2"></div>
                    در حال بارگذاری اطلاعات...
                  </td>
                </tr>
              ) : filteredTasks.length === 0 ? (
                <tr>
                  <td colSpan={7} className="p-8 text-center text-slate-500">
                    هیچ عنوان کاری یافت نشد.
                  </td>
                </tr>
              ) : (
                filteredTasks.map((task, idx) => (
                  <tr key={task.id} className="hover:bg-slate-50 transition-colors">
                    <td className="p-3.5 text-slate-500 font-mono">{formatPersianNumber(idx + 1)}</td>
                    <td className="p-3.5 font-mono text-slate-700 font-bold"><CodeText value={task.code} /></td>
                    <td className="p-3.5 font-bold text-slate-900">{task.title}</td>
                    <td className="p-3.5">
                      <span className="inline-block px-2.5 py-1 bg-slate-100 text-slate-700 rounded-lg text-[10px] font-bold">
                        {task.category || 'سایر'}
                      </span>
                    </td>
                    <td className="p-3.5 text-center font-bold text-slate-700">
                      {task.unit === 'ساعت' ? (
                        <span className="inline-block px-2 py-0.5 bg-blue-50 text-blue-700 rounded-md">ساعت (زمان)</span>
                      ) : (
                        task.unit
                      )}
                    </td>
                    <td className="p-3.5 text-center font-bold font-mono text-blue-700">
                      {rial.number(task.defaultRate)}
                    </td>
                    <td className="p-3.5 text-center">
                      <div className="flex items-center justify-center gap-1">
                        <button
                          onClick={() => {
                            setEditingTask(task);
                            setTaskForm({
                              code: task.code,
                              title: task.title,
                              category: task.category || (categories[0]?.name || ''),
                              defaultRate: task.defaultRate,
                              unit: task.unit,
                              description: task.description || ''
                            });
                            setIsTaskModalOpen(true);
                          }}
                          className="p-1.5 hover:bg-slate-100 text-slate-600 rounded-lg transition-colors cursor-pointer"
                          title="ویرایش"
                        >
                          <Edit3 className="w-4 h-4" />
                        </button>
                        <button
                          onClick={() => handleDeleteTask(task)}
                          className="p-1.5 hover:bg-red-50 text-red-600 rounded-lg transition-colors cursor-pointer"
                          title="حذف"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* TASK MODAL */}
      {isTaskModalOpen && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 z-50">
          <DialogLayer onClose={closeTaskForm} />
          <div className="bg-white rounded-2xl max-w-lg w-full shadow-2xl border border-slate-200 max-h-[85vh] flex flex-col overflow-hidden">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3 mb-4 p-6 pb-3">
              <h3 className="font-bold text-slate-800 text-base">
                {editingTask ? 'ویرایش عنوان کاری' : 'افزودن عنوان کاری جدید'}
              </h3>
              <button aria-label="بستن"
                onClick={closeTaskForm}
                className="text-slate-400 hover:text-slate-600 p-1 rounded-lg"
              >
                <X size={18} />
              </button>
            </div>

            <div className="overflow-y-auto px-6 pb-6"><form onSubmit={handleSaveTask} className="space-y-4 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor={`${fieldId}-code`} className="block font-bold text-slate-700 mb-1">کد عنوان کاری</label>
                  <input
                    id={`${fieldId}-code`}
                    type="text"
                    placeholder="مثلا PW-001 (اختیاری)"
                    value={taskForm.code}
                    onChange={(e) => setTaskForm({ ...taskForm, code: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl focus:ring-2 focus:ring-blue-500/50 outline-none font-mono"
                  />
                </div>
                <div>
                  <label htmlFor={`${fieldId}-category`} className="block font-bold text-slate-700 mb-1">دسته‌بندی</label>
                  <select
                    id={`${fieldId}-category`}
                    value={taskForm.category}
                    onChange={(e) => setTaskForm({ ...taskForm, category: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl focus:ring-2 focus:ring-blue-500/50 outline-none"
                  >
                    {categories.length === 0 ? (
                      <option value="">بدون دسته‌بندی</option>
                    ) : (
                      <>
                        {!categories.some(c => c.name === taskForm.category) && taskForm.category && (
                          <option value={taskForm.category}>{taskForm.category}</option>
                        )}
                        {categories.map((c, idx) => (
                          <option key={`task-cat-form-${c.id || idx}-${idx}`} value={c.name}>{c.name}</option>
                        ))}
                      </>
                    )}
                  </select>
                </div>
              </div>

              <div>
                <label htmlFor={`${fieldId}-title`} className="block font-bold text-slate-700 mb-1">عنوان کامل کار *</label>
                <input
                  id={`${fieldId}-title`}
                  type="text"
                  required
                  placeholder="مثلا: ساخت کاشی ۲۰×۲۰"
                  value={taskForm.title}
                  onChange={(e) => setTaskForm({ ...taskForm, title: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl focus:ring-2 focus:ring-blue-500/50 outline-none font-bold"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor={`${fieldId}-unit`} className="block font-bold text-slate-700 mb-1">واحد اندازه‌گیری *</label>
                  <select
                    id={`${fieldId}-unit`}
                    value={taskForm.unit}
                    onChange={(e) => setTaskForm({ ...taskForm, unit: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl focus:ring-2 focus:ring-blue-500/50 outline-none font-bold text-blue-800"
                  >
                    {!['عدد', 'جفت', 'ساعت', 'درصدی', 'سایر'].includes(taskForm.unit) && taskForm.unit && (
                      <option value={taskForm.unit}>{taskForm.unit}</option>
                    )}
                    <option value="عدد">عدد</option>
                    <option value="جفت">جفت</option>
                    <option value="ساعت">ساعت</option>
                    <option value="درصدی">درصدی</option>
                    <option value="سایر">سایر</option>
                  </select>
                </div>

                <div>
                  <label htmlFor={`${fieldId}-default-rate`} className="block font-bold text-slate-700 mb-1">نرخ پایه ({formatCurrencyLabel('IRR')}) *</label>
                  <FinancialAmountInput
                    id={`${fieldId}-default-rate`}
                    value={taskForm.defaultRate}
                    onChange={(val) => setTaskForm({ ...taskForm, defaultRate: val })}
                    currency="IRR"
                    variant="compact"
                    showWordsBadge={true}
                    className="w-full"
                    containerClassName="w-full border border-slate-300 rounded-xl"
                    inputClassName="px-3 py-2 font-mono font-bold"
                  />
                </div>
              </div>

              <div>
                <label htmlFor={`${fieldId}-description`} className="block font-bold text-slate-700 mb-1">توضیحات (اختیاری)</label>
                <textarea
                  id={`${fieldId}-description`}
                  rows={2}
                  value={taskForm.description}
                  onChange={(e) => setTaskForm({ ...taskForm, description: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl focus:ring-2 focus:ring-blue-500/50 outline-none"
                />
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={closeTaskForm}
                  className="px-4 py-2 bg-slate-100 text-slate-700 hover:bg-slate-200 rounded-xl font-bold transition-colors cursor-pointer"
                >
                  انصراف
                </button>
                <button
                  type="submit"
                  disabled={isSavingTask}
                  className="px-5 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl font-bold transition-colors shadow-xs disabled:opacity-50 cursor-pointer"
                >
                  {isSavingTask ? 'در حال ذخیره...' : 'ثبت عنوان کاری'}
                </button>
              </div>
              </form></div>
          </div>
        </div>
      )}

      {/* CATEGORY MODAL */}
      {isCatModalOpen && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 z-50">
          <DialogLayer onClose={closeCategoryForm} />
          <div className="bg-white rounded-2xl max-w-md w-full shadow-2xl border border-slate-200 max-h-[85vh] flex flex-col overflow-hidden">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3 mb-4 p-6 pb-3">
              <h3 className="font-bold text-slate-800 text-base">
                {editingCat ? 'ویرایش دسته‌بندی کاری' : 'تعریف دسته‌بندی کاری جدید'}
              </h3>
              <button aria-label="بستن"
                onClick={closeCategoryForm}
                className="text-slate-400 hover:text-slate-600 p-1 rounded-lg"
              >
                <X size={18} />
              </button>
            </div>

            <div className="overflow-y-auto px-6 pb-6">
            <form onSubmit={handleSaveCategory} className="space-y-4 text-xs">
              <div>
                <label htmlFor={`${fieldId}-cat-name`} className="block font-bold text-slate-700 mb-1">نام دسته‌بندی *</label>
                <input
                  id={`${fieldId}-cat-name`}
                  type="text"
                  required
                  placeholder="مثلا: بسته‌بندی، روتوش، کاشی..."
                  value={catName}
                  onChange={(e) => setCatName(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl focus:ring-2 focus:ring-blue-500/50 outline-none font-bold"
                />
              </div>

              <div>
                <label htmlFor={`${fieldId}-cat-desc`} className="block font-bold text-slate-700 mb-1">توضیحات (اختیاری)</label>
                <input
                  id={`${fieldId}-cat-desc`}
                  type="text"
                  placeholder="توضیحات کوتاه درباره این دسته‌بندی"
                  value={catDesc}
                  onChange={(e) => setCatDesc(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl focus:ring-2 focus:ring-blue-500/50 outline-none"
                />
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={closeCategoryForm}
                  className="px-4 py-2 bg-slate-100 text-slate-700 hover:bg-slate-200 rounded-xl font-bold transition-colors cursor-pointer"
                >
                  انصراف
                </button>
                <button
                  type="submit"
                  disabled={isSavingCat}
                  className="px-5 py-2 bg-slate-800 hover:bg-slate-900 text-white rounded-xl font-bold transition-colors shadow-xs disabled:opacity-50 cursor-pointer"
                >
                  {isSavingCat ? 'در حال ذخیره...' : 'ثبت دسته‌بندی'}
                </button>
              </div>
              </form>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
