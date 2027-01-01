import React, { useState, useRef, useMemo } from 'react';
import { X, Upload, Download, FileSpreadsheet, CheckCircle2, Loader2, ArrowRight, Check, AlertCircle } from 'lucide-react';
import toast from 'react-hot-toast';
import { fetchJson } from '../../api';
import { errorMessageOf, formatPersianNumber } from '../../utils';
import { Customer } from '../../types';
import type { PartyImportDecision, PlannedParty } from '../../lib/customers/partyImportPlan';
import {
  isWritingRow, partyImportPayload, planPartySheet, readPartySheet, type PartyRowDecisions, type PartySheetRow, type PlannedSheetRow,
} from '../../lib/customers/partyExcelRows';
import { PAYMENT_DAYS_LABEL } from '../../lib/customers/paymentDays';
import { CUSTOMER_DISCOUNT_PERCENT_LABEL } from '../../lib/transactions/discountPercent';
import { DialogLayer } from '../common/DialogLayer';
import { downloadSheet, loadXlsx } from '../../lib/excel/downloadSheet';
import { CustomerImportPreviewStep } from './CustomerImportPreviewStep';

interface CustomerExcelModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
  activeTabFilter?: 'all' | 'customer' | 'supplier';
}

/**
 * v10.1.51 (OBS-R2-25): the preview matches the file against every live party (`GET /customers?export=true`), never the
 * 50 rows of the list page, so a party outside that page is shown as an update and not as a new party.
 */
export async function fetchAllCustomersForImport(): Promise<Customer[]> {
  const res = await fetchJson('/customers?export=true');
  return Array.isArray(res) ? res : (Array.isArray(res?.data) ? res.data : []);
}

interface PartyImportAnswer {
  createdCount: number;
  updatedCount: number;
  unchangedCount?: number;
  totalProcessed: number;
  errors: Array<{ row: number; name?: string; message: string }>;
}

/** Rows that reached the server and what became of them, in one line */
function resultTitle(answer: PartyImportAnswer): string {
  const saved = answer.createdCount + answer.updatedCount;
  if (!answer.errors?.length) return 'همه ردیف‌های فرستاده‌شده ثبت شد';
  return saved === 0 ? 'هیچ ردیفی ثبت نشد' : `${formatPersianNumber(saved)} ردیف ثبت شد و ${formatPersianNumber(answer.errors.length)} ردیف ثبت نشد`;
}

export function CustomerExcelModal({
  isOpen,
  onClose,
  onSuccess,
  activeTabFilter = 'all'
}: CustomerExcelModalProps) {
  const [step, setStep] = useState<'upload' | 'preview' | 'result'>('upload');
  const [isExporting, setIsExporting] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  const [updateIfExists, setUpdateIfExists] = useState(true);

  // The file's rows and the live parties they were read against; every row's effect follows from them and the answers
  const [sheet, setSheet] = useState<{ rows: PartySheetRow[]; parties: PlannedParty[] }>({ rows: [], parties: [] });
  const [decisions, setDecisions] = useState<PartyRowDecisions>({});
  const planned = useMemo(() => planPartySheet(sheet.rows, sheet.parties, updateIfExists, decisions), [sheet, updateIfExists, decisions]);
  const writing = planned.filter(isWritingRow);
  const leftOut = planned.filter(row => row.plan.action === 'ask' || row.plan.action === 'error');

  const [importResult, setImportResult] = useState<PartyImportAnswer | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);

  // v10.1.51 (OBS-R2-25): a closed window opens again on its first step, with no earlier file or result
  const handleClose = () => {
    if (isImporting) return;
    setStep('upload');
    setSheet({ rows: [], parties: [] });
    setDecisions({});
    setImportResult(null);
    setUpdateIfExists(true);
    if (fileInputRef.current) fileInputRef.current.value = '';
    onClose();
  };

  // Download complete export
  const handleDownloadExport = async (filterType?: 'all' | 'customer' | 'supplier') => {
    setIsExporting(true);
    try {
      const queryParam = filterType && filterType !== 'all' ? `?partyType=${filterType}` : '';
      const data = await fetchJson(`/customers/export-excel${queryParam}`);
      const rows = data.rows || [];

      if (rows.length === 0) {
        toast.error('هیچ طرف حسابی جهت دریافت خروجی یافت نشد.');
        return;
      }

      const colWidths = [
        { wch: 8 },  // شناسه
        { wch: 7 },  // نسخه
        { wch: 28 }, // نام طرف حساب
        { wch: 20 }, // شخص رابط
        { wch: 16 }, // شماره تماس
        { wch: 15 }, // نوع طرف حساب
        { wch: 18 }, // دسته تامین
        { wch: 16 }, // مهلت پرداخت
        { wch: 16 }, // تخفیف همیشگی
        { wch: 12 }, // کشور
        { wch: 14 }, // استان
        { wch: 14 }, // شهر
        { wch: 35 }, // آدرس
        { wch: 15 }, // نام بانک
        { wch: 18 }, // شماره حساب
        { wch: 20 }, // شماره کارت
        { wch: 26 }, // شماره شبا
        { wch: 24 }, // وب‌سایت
        { wch: 26 }, // ایمیل
        { wch: 18 }, // اینستاگرام
        { wch: 25 }, // یادداشت
      ];
      const filenameSuffix = filterType === 'supplier' ? 'تامین_کنندگان' : (filterType === 'customer' ? 'مشتریان' : 'جامع');
      await downloadSheet(rows, 'طرفین_حساب', `گزارش_${filenameSuffix}_طرفین_حساب.xlsx`, colWidths);
      toast.success('فایل اکسل طرفین حساب با موفقیت دانلود شد.');
    } catch (err: unknown) {
      console.error(err);
      toast.error('خطا در دریافت خروجی اکسل: ' + (errorMessageOf(err) || 'خطای سرور'));
    } finally {
      setIsExporting(false);
    }
  };

  // Download standard empty/sample template
  const handleDownloadTemplate = async () => {
    const sampleRows = [
      {
        'نام طرف حساب': 'شرکت بازرگانی آریان نگین',
        'شخص رابط': 'مهندس محمدی',
        'شماره تماس': '09121112233',
        'نوع طرف حساب': 'مشتری',
        'دسته تامین': '',
        [PAYMENT_DAYS_LABEL]: 30,
        [CUSTOMER_DISCOUNT_PERCENT_LABEL]: 5,
        'کشور': 'ایران',
        'استان': 'تهران',
        'شهر': 'تهران',
        'آدرس کامل': 'میدان ونک، خیابان ملاصدرا، پلاک ۴۲',
        'نام بانک': 'ملت',
        'شماره حساب': '1234567890',
        'شماره کارت': '6104337890123456',
        'شماره شبا': 'IR120120000000001234567890',
        'وب‌سایت': 'ariannegin.ir',
        'ایمیل': 'info@ariannegin.ir',
        'اینستاگرام': 'ariannegin',
        'یادداشت': 'خریدار عمده زیورآلات فانتزی'
      },
      {
        'نام طرف حساب': 'تامین متریال البرز (سنگ و عقیق)',
        'شخص رابط': 'آقای شریفی',
        'شماره تماس': '09355556677',
        'نوع طرف حساب': 'تامین‌کننده',
        'دسته تامین': 'سنگ، مهره و عقیق',
        [PAYMENT_DAYS_LABEL]: '',
        [CUSTOMER_DISCOUNT_PERCENT_LABEL]: '',
        'کشور': 'ایران',
        'استان': 'البرز',
        'شهر': 'کرج',
        'آدرس کامل': 'شهرک صنعتی بهارستان، بلوار تلاش، کوچه گلستان',
        'نام بانک': 'سامان',
        'شماره حساب': '987654321',
        'شماره کارت': '6219861012345678',
        'شماره شبا': 'IR560560000000009876543210',
        'وب‌سایت': '',
        'ایمیل': '',
        'اینستاگرام': '',
        'یادداشت': 'تامین‌کننده اصلی سنگ‌های ژئود و مهره‌ها'
      }
    ];

    try {
      await downloadSheet(sampleRows, 'الگوی_طرفین_حساب', 'الگوی_استاندارد_ورود_طرفین_حساب.xlsx', [
        { wch: 28 }, { wch: 20 }, { wch: 16 }, { wch: 15 }, { wch: 20 }, { wch: 16 }, { wch: 16 }, { wch: 12 }, { wch: 12 }, { wch: 14 }, { wch: 35 },
        { wch: 15 }, { wch: 18 }, { wch: 20 }, { wch: 26 }, { wch: 24 }, { wch: 26 }, { wch: 18 }, { wch: 28 },
      ]);
    } catch (err) {
      console.error(err);
      toast.error('الگوی اکسل ساخته نشد؛ دوباره تلاش کنید.');
      return;
    }
    toast.success('الگوی استاندارد اکسل دانلود شد.');
  };

  // Parse Excel file from buffer
  const processExcelFile = (file: File) => {
    const reader = new FileReader();

    // v10.1.51 (OBS-R2-25): the preview first reads every live party, so the handler is async
    reader.onload = (e) => { void (async () => {
      try {
        const bstr = e.target?.result;
        const xlsx = await loadXlsx();
        const wb = xlsx.read(bstr, { type: 'binary' });
        const firstSheetName = wb.SheetNames[0];
        const ws = wb.Sheets[firstSheetName];
        const rawRows = xlsx.utils.sheet_to_json<Record<string, unknown>>(ws);

        if (!rawRows || rawRows.length === 0) {
          toast.error('فایل انتخاب‌شده خالی است یا سطری در آن یافت نشد.');
          return;
        }

        let parties: Customer[];
        try {
          parties = await fetchAllCustomersForImport();
        } catch (loadErr) {
          console.error(loadErr);
          toast.error('فهرست طرفین حساب برای مقایسه با فایل خوانده نشد؛ دوباره تلاش کنید.');
          return;
        }
        const rows = readPartySheet(rawRows);
        setSheet({ rows, parties });
        setDecisions({});
        setStep('preview');
        toast.success(`${formatPersianNumber(rows.length)} سطر از فایل اکسل خوانده شد.`);
      } catch (err: unknown) {
        console.error(err);
        toast.error('خطا در خواندن فایل اکسل. لطفاً از سالم بودن فایل مطمئن شوید.');
      }
    })(); };

    reader.readAsBinaryString(file);
  };

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) processExcelFile(file);
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    const file = e.dataTransfer.files?.[0];
    if (file) {
      if (file.name.endsWith('.xlsx') || file.name.endsWith('.xls')) {
        processExcelFile(file);
      } else {
        toast.error('لطفاً فقط فایل اکسل با فرمت xlsx یا xls آپلود کنید.');
      }
    }
  };

  const handleDecide = (row: PlannedSheetRow, decision: PartyImportDecision | '') => {
    const { question } = row;
    if (!question) return;
    setDecisions(({ [row.sheetRow]: _before, ...rest }) => (decision ? { ...rest, [row.sheetRow]: { decision, partyId: question.party.id } } : rest));
  };

  /** One answer for every row still waiting that offers it */
  const handleDecideAll = (decision: PartyImportDecision) => {
    const answers = planned.flatMap(row => (row.plan.action === 'ask' && row.plan.choices.includes(decision)
      ? [[row.sheetRow, { decision, partyId: row.plan.party.id }] as const] : []));
    setDecisions(before => ({ ...before, ...Object.fromEntries(answers) }));
  };

  // Submit bulk import to API
  const handleConfirmImport = async () => {
    if (writing.length === 0) {
      toast.error('هیچ سطر معتبری برای ثبت یا به‌روزرسانی وجود ندارد.');
      return;
    }

    setIsImporting(true);
    try {
      const res = await fetchJson('/customers/bulk-import', {
        method: 'POST',
        body: JSON.stringify({ rows: partyImportPayload(writing), updateIfExists })
      });

      setImportResult(res);
      setStep('result');
      if (res.errors?.length) toast.error(`${formatPersianNumber(res.errors.length)} ردیف ثبت نشد؛ دلیل هر کدام در همین پنجره است.`);
      else toast.success('عملیات بارگذاری و همگام‌سازی اکسل طرفین حساب انجام شد.');
      onSuccess();
    } catch (err: unknown) {
      console.error(err);
      toast.error('خطا در ثبت نهایی: ' + (errorMessageOf(err) || 'خطای شبکه'));
    } finally {
      setIsImporting(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs animate-in fade-in duration-200">
      <DialogLayer onClose={handleClose} disabled={isImporting} />
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-5xl max-h-[90vh] flex flex-col overflow-hidden text-right font-farsi">
        {/* Header */}
        <div className="p-5 border-b border-slate-100 flex items-center justify-between bg-slate-50/70 shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-600/10 text-emerald-600 flex items-center justify-center font-bold">
              <FileSpreadsheet size={22} />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-800">مدیریت و همگام‌سازی اکسل طرفین حساب</h3>
              <p className="text-xs text-slate-500 mt-0.5">دریافت خروجی جامع یا به‌روزرسانی و ثبت انبوه اطلاعات طرفین حساب</p>
            </div>
          </div>
          <button aria-label="بستن"
            type="button"
            onClick={handleClose}
            className="w-9 h-9 flex items-center justify-center text-slate-500 hover:text-slate-600 hover:bg-slate-200/50 rounded-xl transition-colors cursor-pointer"
          >
            <X size={18} />
          </button>
        </div>

        {/* Content Body */}
        <div className="flex-1 overflow-y-auto p-5 sm:p-6">
          {/* STEP 1: UPLOAD & EXPORT CHOICES */}
          {step === 'upload' && (
            <div className="space-y-6">
              {/* Quick Actions Grid */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {/* Download Standard Template */}
                <div className="border border-slate-200 rounded-2xl p-4 bg-white hover:border-blue-300 hover:shadow-xs transition-all flex flex-col justify-between">
                  <div className="flex items-start gap-3">
                    <div className="w-9 h-9 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center shrink-0">
                      <Download size={18} />
                    </div>
                    <div>
                      <h4 className="text-xs font-bold text-slate-800">دانلود قالب آماده اکسل</h4>
                      <p className="text-[11px] text-slate-500 mt-1 leading-relaxed">
                        فایل خام با ستون‌های استاندارد و سطرهای نمونه (مشتری و تامین‌کننده) جهت تکمیل سریع
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleDownloadTemplate()}
                    className="mt-4 w-full py-2 bg-blue-50 hover:bg-blue-100 text-blue-700 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer border border-blue-200/60"
                  >
                    <Download size={14} />
                    <span>دانلود قالب نمونه (.xlsx)</span>
                  </button>
                </div>

                {/* Export Current Counterparties */}
                <div className="border border-slate-200 rounded-2xl p-4 bg-white hover:border-emerald-300 hover:shadow-xs transition-all flex flex-col justify-between">
                  <div className="flex items-start gap-3">
                    <div className="w-9 h-9 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0">
                      <FileSpreadsheet size={18} />
                    </div>
                    <div>
                      <h4 className="text-xs font-bold text-slate-800">دانلود خروجی کامل طرفین حساب</h4>
                      <p className="text-[11px] text-slate-500 mt-1 leading-relaxed">
                        دریافت کل اطلاعات ثبت‌شده در سامانه با تمام جزئیات مالی، آدرس و مشخصات تماس
                      </p>
                    </div>
                  </div>
                  <div className="mt-4 flex items-center gap-2">
                    <button
                      type="button"
                      disabled={isExporting}
                      onClick={() => handleDownloadExport('all')}
                      className="flex-1 py-2 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer border border-emerald-200/60 disabled:opacity-50"
                    >
                      {isExporting ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} />}
                      <span>خروجی همه طرف‌ها</span>
                    </button>
                    <button
                      type="button"
                      disabled={isExporting}
                      onClick={() => handleDownloadExport(activeTabFilter === 'all' ? undefined : activeTabFilter)}
                      title="خروجی فیلتر تب فعال"
                      className="px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold flex items-center justify-center gap-1 transition-colors cursor-pointer"
                    >
                      <span>تب جاری</span>
                    </button>
                  </div>
                </div>
              </div>

              {/* Upload Drop Zone */}
              <div className="border-2 border-dashed border-slate-200 hover:border-emerald-400 rounded-2xl p-8 bg-slate-50/50 hover:bg-emerald-50/30 transition-all text-center flex flex-col items-center justify-center cursor-pointer group"
                onDragOver={(e) => e.preventDefault()}
                onDrop={handleDrop}
                onClick={() => fileInputRef.current?.click()}
              >
                <input
                  type="file"
                  ref={fileInputRef}
                  className="hidden"
                  accept=".xlsx, .xls"
                  onChange={handleFileInputChange}
                />
                <div className="w-14 h-14 rounded-2xl bg-emerald-100/70 text-emerald-600 flex items-center justify-center mb-3 group-hover:scale-105 transition-transform">
                  <Upload size={26} />
                </div>
                <h4 className="text-sm font-bold text-slate-800 mb-1">
                  فایل اکسل خود را بکشید و اینجا رها کنید
                </h4>
                <p className="text-xs text-slate-500 mb-4">
                  یا برای انتخاب فایل از رایانه کلیک کنید (فرمت‌های .xlsx و .xls)
                </p>
                <div className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white border border-slate-200 rounded-lg text-xs font-medium text-slate-600 shadow-2xs">
                  <span>پشتیبانی هوشمند از نام ستون‌های فارسی و انگلیسی</span>
                </div>
              </div>

              {/* Options */}
              <div className="p-4 bg-blue-50/60 border border-blue-100 rounded-xl flex items-start gap-3">
                <input
                  type="checkbox"
                  id="updateIfExistsCheckbox"
                  checked={updateIfExists}
                  onChange={(e) => setUpdateIfExists(e.target.checked)}
                  className="mt-1 w-4 h-4 text-blue-600 rounded border-slate-300 focus:ring-blue-500 cursor-pointer"
                />
                <label htmlFor="updateIfExistsCheckbox" className="text-xs text-slate-700 leading-relaxed cursor-pointer select-none">
                  <span className="font-bold text-blue-900 block mb-0.5">طرف حساب‌های موجود هم به‌روز شوند</span>
                  با این تیک، خانه‌های پر فایل جای اطلاعات کنونی همان طرف حساب می‌نشیند و خانه خالی چیزی را عوض نمی‌کند. اگر شماره یکی باشد و نام نه، یا نام یکی باشد و شماره فرق کند، در پیش‌نمایش از شما پرسیده می‌شود. بی این تیک، فقط طرف حساب‌های تازه ثبت می‌شوند.
                </label>
              </div>
            </div>
          )}

          {/* STEP 2: PREVIEW & VALIDATION */}
          {step === 'preview' && (
            <CustomerImportPreviewStep rows={planned} onDecide={handleDecide} onDecideAll={handleDecideAll} />
          )}

          {/* STEP 3: RESULT SUMMARY */}
          {step === 'result' && importResult && (
            <div className="py-8 text-center space-y-5">
              <div className={`w-16 h-16 rounded-full flex items-center justify-center mx-auto ${importResult.errors?.length ? 'bg-amber-100 text-amber-700' : 'bg-emerald-100 text-emerald-600'}`}>
                {importResult.errors?.length ? <AlertCircle size={36} /> : <CheckCircle2 size={36} />}
              </div>
              <div>
                <h4 className="text-lg font-bold text-slate-800">{resultTitle(importResult)}</h4>
              </div>

              <div className="grid grid-cols-3 gap-3 max-w-md mx-auto pt-2">
                <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl">
                  <span className="text-xs text-emerald-700 block mb-0.5">ثبت جدید</span>
                  <span className="text-lg font-black text-emerald-800">{formatPersianNumber(importResult.createdCount)}</span>
                </div>
                <div className="p-3 bg-sky-50 border border-sky-200 rounded-xl">
                  <span className="text-xs text-sky-700 block mb-0.5">به‌روزرسانی</span>
                  <span className="text-lg font-black text-sky-800">{formatPersianNumber(importResult.updatedCount)}</span>
                </div>
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl">
                  <span className="text-xs text-slate-600 block mb-0.5">کل سطرهای فرستاده‌شده</span>
                  <span className="text-lg font-black text-slate-800">{formatPersianNumber(importResult.totalProcessed)}</span>
                </div>
              </div>

              {leftOut.length > 0 && (
                <p data-testid="customer-import-left-out" className="max-w-md mx-auto p-3 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-900">
                  {formatPersianNumber(leftOut.length)} ردیف فایل ثبت نشد، چون خطا داشت یا تصمیمی برایش گرفته نشد: ردیف {leftOut.map(row => formatPersianNumber(row.sheetRow)).join('، ')}
                </p>
              )}

              {importResult.errors && importResult.errors.length > 0 && (
                <div className="text-right max-w-md mx-auto p-4 bg-rose-50 border border-rose-200 rounded-xl text-xs">
                  <span className="font-bold text-rose-800 block mb-1">خطاهای پردازش ({formatPersianNumber(importResult.errors.length)}):</span>
                  {/* v10.1.51 (OBS-R2-25): every error, in a scrolling list; before, only the first five were shown */}
                  <ul data-testid="customer-import-errors" className="max-h-48 overflow-y-auto space-y-1 custom-scrollbar">
                    {importResult.errors.map((err, i) => (
                      <li key={`err-${i}`} className="text-rose-700 text-[11px]">
                        سطر {formatPersianNumber(err.row)}: {err.message}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Modal Footer */}
        <div className="p-4 border-t border-slate-200 bg-slate-50/70 flex items-center justify-between shrink-0">
          {step === 'upload' && (
            <>
              <button
                type="button"
                onClick={handleClose}
                className="px-4 py-2 text-xs font-bold text-slate-600 hover:text-slate-800 hover:bg-slate-200/60 rounded-xl transition-colors cursor-pointer"
              >
                انصراف و بستن
              </button>
              <span className="text-[11px] text-slate-500">یک فایل اکسل جهت شروع انتخاب کنید</span>
            </>
          )}

          {step === 'preview' && (
            <>
              <button
                type="button"
                onClick={() => setStep('upload')}
                className="px-4 py-2 text-xs font-bold text-slate-600 hover:text-slate-800 hover:bg-slate-200/60 rounded-xl transition-colors cursor-pointer flex items-center gap-1.5"
              >
                <ArrowRight size={14} />
                <span>انتخاب فایل دیگر</span>
              </button>

              <button
                type="button"
                disabled={isImporting || writing.length === 0}
                onClick={handleConfirmImport}
                className="px-5 py-2.5 bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl text-xs font-bold flex items-center gap-2 shadow-sm transition-all cursor-pointer disabled:opacity-50"
              >
                {isImporting ? (
                  <>
                    <Loader2 size={14} className="animate-spin" />
                    <span>در حال اعمال تغییرات...</span>
                  </>
                ) : (
                  <>
                    <Check size={14} />
                    <span>تایید و اعمال نهایی در سامانه ({formatPersianNumber(writing.length)} سطر)</span>
                  </>
                )}
              </button>
            </>
          )}

          {step === 'result' && (
            <div className="w-full flex justify-end">
              <button
                type="button"
                onClick={handleClose}
                className="px-6 py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold transition-all cursor-pointer"
              >
                بستن و مشاهده فهرست طرفین حساب
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
