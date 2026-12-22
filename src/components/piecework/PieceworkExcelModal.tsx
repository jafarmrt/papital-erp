import React, { useState, useRef } from 'react';
import { X, FileSpreadsheet, Upload, Download, CheckCircle2, Loader2 } from 'lucide-react';
import toast from 'react-hot-toast';
import { PieceworkTask } from '../../types';
import { errorMessageOf, formatPersianNumber } from '../../utils';
import { usePieceworkPermissions } from '../../hooks/usePieceworkPermissions';
import { replaceNeedsWholeFile, taskImportCounts } from '../../lib/piecework/taskImport';
import { DialogLayer } from '../common/DialogLayer';
import { PieceworkImportPreviewStep } from './PieceworkImportPreviewStep';
import { downloadPieceworkTemplate, exportPieceworkTasksToExcel, readPieceworkTaskFile } from './pieceworkExcelUtils';
import { usePieceworkTaskImport } from './usePieceworkTaskImport';

interface PieceworkExcelModalProps {
  isOpen: boolean;
  onClose: () => void;
  tasksList: PieceworkTask[];
  onSuccess: () => void;
}

export function PieceworkExcelModal({
  isOpen,
  onClose,
  tasksList,
  onSuccess
}: PieceworkExcelModalProps) {
  const { canManageTasks } = usePieceworkPermissions();
  const taskImport = usePieceworkTaskImport(onSuccess);
  const { file, preview, mode, isSaving, result } = taskImport;
  const [isProcessing, setIsProcessing] = useState<boolean>(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  if (!isOpen) return null;

  const step = result ? 'result' : file ? 'preview' : 'upload';
  const counts = taskImportCounts(preview);
  const writing = counts.created + counts.updated + counts.removed;
  const canSave = preview !== null && writing > 0 && !replaceNeedsWholeFile(mode, preview.rows);

  const openFile = async (picked: File | undefined) => {
    if (!picked) return;
    setIsProcessing(true);
    try {
      taskImport.open(await readPieceworkTaskFile(picked));
    } catch (err) {
      toast.error(errorMessageOf(err) || 'فایل اکسل خوانده نشد؛ ساختار آن را بررسی کنید.');
    } finally {
      setIsProcessing(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    void openFile(e.dataTransfer.files?.[0]);
  };

  const handleExportExisting = async () => {
    try {
      await exportPieceworkTasksToExcel(tasksList);
      toast.success('فایل اکسل عناوین کاری دانلود شد.');
    } catch (err) {
      toast.error(`خطا در خروجی فایل اکسل: ${errorMessageOf(err)}`);
    }
  };

  return (
    <div role="dialog" aria-modal="true" className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs z-[90] flex items-center justify-center p-4">
      <DialogLayer onClose={onClose} disabled={isSaving} />
      <div className="bg-white rounded-3xl shadow-2xl w-full max-w-4xl overflow-hidden flex flex-col max-h-[90vh] border border-slate-200 animate-in fade-in zoom-in-95 duration-200">
        
        {/* Header */}
        <div className="px-6 py-4 bg-slate-900 text-white flex justify-between items-center shrink-0">
          <div className="flex items-center gap-3">
            <div className="p-2.5 bg-blue-600/30 text-blue-400 rounded-2xl border border-blue-500/30">
              <FileSpreadsheet size={22} />
            </div>
            <div>
              <h3 className="font-black text-base">مدیریت اکسل عناوین و نرخ‌های پایه کارها</h3>
              <p className="text-xs text-slate-300 font-medium mt-0.5">
                {step === 'upload' && 'بارگذاری، دریافت فایل الگو یا استخراج اکسل عناوین کارمزدی'}
                {step === 'preview' && `پیش‌نمایش تغییرهای «${file?.name}»`}
                {step === 'result' && 'نتیجهٔ ثبت فایل'}
              </p>
            </div>
          </div>
          <button aria-label="بستن"
            onClick={onClose}
            className="p-1.5 hover:bg-slate-800 rounded-xl text-slate-400 hover:text-white transition-colors cursor-pointer"
          >
            <X size={20} />
          </button>
        </div>

        {/* Body */}
        <div className="p-6 overflow-y-auto flex-1 space-y-6">
          
          {/* STEP 1: UPLOAD & ACTIONS */}
          {step === 'upload' && (
            <div className="space-y-6">
              
              {/* Quick Action Cards */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                
                {/* Download Template Card */}
                <div className="p-5 bg-blue-50/70 border border-blue-200/80 rounded-2xl flex flex-col justify-between">
                  <div>
                    <div className="flex items-center gap-2 text-blue-900 font-black text-sm mb-1.5">
                      <Download size={18} className="text-blue-600" />
                      <span>دانلود فایل الگوی خام</span>
                    </div>
                    <p className="text-xs text-blue-700 leading-relaxed font-medium">
                      جهت ورود داده‌ها بدون خطا، می‌توانید فایل نمونه آماده اکسل با ستون‌های استاندارد را دانلود کرده و مقادیر خود را در آن وارد کنید.
                    </p>
                  </div>
                  <button
                    onClick={() => void downloadPieceworkTemplate().catch(() => toast.error('خطا در دانلود قالب اکسل'))}
                    className="mt-4 w-full py-2.5 px-4 bg-blue-600 hover:bg-blue-700 active:scale-98 text-white rounded-xl text-xs font-black transition-all shadow-sm flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Download size={16} />
                    <span>دانلود قالب اکسل</span>
                  </button>
                </div>

                {/* Export Existing Tasks Card */}
                <div className="p-5 bg-emerald-50/70 border border-emerald-200/80 rounded-2xl flex flex-col justify-between">
                  <div>
                    <div className="flex items-center gap-2 text-emerald-900 font-black text-sm mb-1.5">
                      <FileSpreadsheet size={18} className="text-emerald-600" />
                      <span>استخراج خروجی اکسل از عناوین موجود</span>
                    </div>
                    <p className="text-xs text-emerald-700 leading-relaxed font-medium">
                      دریافت تمام عناوین و نرخ‌های پایه‌ای که هم‌اکنون در سامانه ثبت شده‌اند در قالب یک فایل اکسل کامل ({formatPersianNumber(tasksList.length)} عنوان).
                    </p>
                  </div>
                  <button
                    onClick={() => void handleExportExisting()}
                    disabled={tasksList.length === 0}
                    className="mt-4 w-full py-2.5 px-4 bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-200 disabled:text-slate-400 active:scale-98 text-white rounded-xl text-xs font-black transition-all shadow-sm flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <FileSpreadsheet size={16} />
                    <span>استخراج {formatPersianNumber(tasksList.length)} عنوان به اکسل</span>
                  </button>
                </div>

              </div>

              {/* Upload Drop Zone — v9.0.320 (TD-805): فقط با «مدیریت عناوین کاری و نرخ‌های پایه» */}
              {canManageTasks ? (
                <div
                  onDragOver={(e) => { e.preventDefault(); e.stopPropagation(); }}
                  onDrop={handleDrop}
                  onClick={() => fileInputRef.current?.click()}
                  className="border-2 border-dashed border-slate-300 hover:border-blue-500 bg-slate-50/80 hover:bg-blue-50/30 transition-all rounded-3xl p-8 flex flex-col items-center justify-center text-center cursor-pointer group space-y-3"
                >
                  <input
                    type="file"
                    ref={fileInputRef}
                    onChange={e => void openFile(e.target.files?.[0])}
                    accept=".xlsx,.xls,.csv"
                    className="hidden"
                  />
                
                  <div className="p-4 bg-white rounded-2xl shadow-sm border border-slate-200 group-hover:scale-105 group-hover:border-blue-400 transition-all text-blue-600">
                    {isProcessing ? (
                      <Loader2 size={32} className="animate-spin text-blue-600" />
                    ) : (
                      <Upload size={32} />
                    )}
                  </div>

                  <div>
                    <h4 className="text-sm font-black text-slate-800">
                      برای بارگذاری، فایل اکسل را اینجا بکشید یا کلیک کنید
                    </h4>
                    <p className="text-xs text-slate-500 font-medium mt-1">
                      قالب‌های مجاز: XLSX, XLS, CSV
                    </p>
                  </div>

                  <div className="inline-flex items-center gap-2 text-[11px] font-bold text-slate-400 bg-white px-3 py-1.5 rounded-xl border border-slate-200">
                    <span>ستون‌های شناسایی‌شده:</span>
                    <span className="text-slate-600">کد کار، عنوان کار، دسته‌بندی، نرخ پایه، واحد سنجش، توضیحات</span>
                  </div>
                </div>
              ) : (
                <div className="p-4 bg-amber-50 border border-amber-200 rounded-2xl text-xs font-bold text-amber-800">
                  بارگذاری اکسل عناوین مجوز «مدیریت عناوین کاری و نرخ‌های پایه» را می‌خواهد؛ الگو و خروجی اکسل در دسترس است.
                </div>
              )}

            </div>
          )}

          {step === 'preview' && file && <PieceworkImportPreviewStep file={file} taskImport={taskImport} />}

          {/* STEP 3: RESULT */}
          {result && (
            <div className="py-8 flex flex-col items-center justify-center text-center space-y-4">
              <div className="p-4 bg-emerald-100 text-emerald-600 rounded-3xl">
                <CheckCircle2 size={48} />
              </div>
              <p className="text-sm font-black text-slate-900">{result.message}</p>

              {/* v9.0.279 (TD-813): ردیف‌هایی که سرور ثبت نکرد، با دلیل */}
              {result.errors.length > 0 && (
                <ul className="w-full max-w-lg text-right text-xs bg-rose-50 border border-rose-200 rounded-2xl px-4 py-3 space-y-1">
                  {result.errors.map(e => (
                    <li key={e.row} className="text-rose-800 font-bold">
                      {`ردیف ${formatPersianNumber(file?.rowNumbers[e.row - 1] ?? e.row)}${e.title ? ` (${e.title})` : ''}: ${e.message}`}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

        </div>

        {/* Footer Actions */}
        <div className="px-6 py-4 bg-slate-50 border-t border-slate-200 flex justify-between items-center shrink-0">
          {step === 'upload' && (
            <>
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 bg-slate-200 hover:bg-slate-300 text-slate-700 rounded-xl text-xs font-bold transition-all cursor-pointer"
              >
                بستن
              </button>
              <div className="text-xs text-slate-500 font-bold">
                شمار عناوین فعلی در سامانه: {formatPersianNumber(tasksList.length)}
              </div>
            </>
          )}

          {step === 'preview' && (
            <>
              <button
                type="button"
                onClick={taskImport.reset}
                disabled={isSaving}
                className="px-4 py-2 bg-slate-200 hover:bg-slate-300 text-slate-700 rounded-xl text-xs font-bold transition-all cursor-pointer"
              >
                انتخاب فایل دیگر
              </button>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  disabled={isSaving}
                  className="px-4 py-2 bg-slate-200 hover:bg-slate-300 text-slate-700 rounded-xl text-xs font-bold transition-all cursor-pointer"
                >
                  انصراف
                </button>
                <button
                  type="button"
                  onClick={() => void taskImport.save()}
                  disabled={isSaving || !canSave}
                  className="px-5 py-2.5 bg-blue-600 hover:bg-blue-700 disabled:bg-blue-300 text-white rounded-xl text-xs font-black transition-all shadow-md flex items-center gap-2 cursor-pointer"
                >
                  {isSaving ? (
                    <>
                      <Loader2 size={16} className="animate-spin" />
                      <span>در حال ثبت…</span>
                    </>
                  ) : (
                    <>
                      <CheckCircle2 size={16} />
                      <span>تأیید و ثبت {formatPersianNumber(writing)} تغییر</span>
                    </>
                  )}
                </button>
              </div>
            </>
          )}

          {step === 'result' && (
            <div className="w-full flex justify-end">
              <button
                type="button"
                onClick={onClose}
                className="px-6 py-2.5 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-black transition-all shadow-md cursor-pointer"
              >
                بازگشت به فهرست
              </button>
            </div>
          )}
        </div>

      </div>
    </div>
  );
}
