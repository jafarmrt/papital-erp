import React from 'react';
import { Download, Upload, Loader2, Info } from 'lucide-react';

interface ExcelUploadStepProps {
  /** v9.0.154 (TD-648): ورود فقط برای دارنده «تعریف کالای جدید» یا «ویرایش اطلاعات کالا» */
  canImport: boolean;
  /** بخش‌هایی از ورود که کاربر مجوزشان را ندارد */
  permissionNotices: string[];
  isExporting: boolean;
  isLoadingMetadata: boolean;
  fileInputRef: React.RefObject<HTMLInputElement | null>;
  onDownloadExport: () => void;
  onDownloadTemplate: () => void;
  onFileChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
}

export const ExcelUploadStep: React.FC<ExcelUploadStepProps> = ({
  canImport,
  permissionNotices,
  isExporting,
  isLoadingMetadata,
  fileInputRef,
  onDownloadExport,
  onDownloadTemplate,
  onFileChange
}) => {
  return (
    <div className="space-y-6">
      {/* Information box */}
      <div className="bg-blue-50 border border-blue-200 rounded-xl p-4 text-xs text-blue-800 leading-relaxed space-y-2">
        <div className="flex items-center gap-2 font-bold text-blue-900 text-sm">
          <Info size={16} />
          راهنمای ورود و خروجی اکسل و کنترل کدگذاری:
        </div>
        <ul className="list-disc list-inside space-y-1 text-slate-700">
          <li>پیش از ثبت، پیش‌نمایش هر ردیف را می‌بینید: چه چیزی، از چه مقداری به چه مقداری می‌رود. تا تأیید نکنید چیزی ثبت نمی‌شود.</li>
          <li>کالا با کد شناخته می‌شود. خانهٔ خالی یعنی «بی‌تغییر»، و دو کالای هم‌نام ثبت نمی‌شود.</li>
          <li>موجودی کالاهای موجود فقط وقتی عوض می‌شود که در پیش‌نمایش آن را بخواهید؛ آن‌گاه مانند انبارگردانی گردش انبار و سند حسابداری ساخته می‌شود.</li>
          <li>ستون اختیاری «از تاریخ» (مانند ۱۴۰۵/۰۷/۰۱) روز شروع قیمت‌های همان ردیف است؛ خالی یعنی از امروز.</li>
          <li>برای ویرایش، همیشه خروجی تازه بگیرید. اگر مقداری پس از گرفتن فایل در سامانه عوض شده باشد، فایل آن را به عقب برنمی‌گرداند.</li>
        </ul>
      </div>

      {permissionNotices.length > 0 && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 text-xs text-amber-900 leading-relaxed">
          <ul className="list-disc list-inside space-y-1">
            {permissionNotices.map(n => <li key={n}>{n}</li>)}
          </ul>
        </div>
      )}

      {/* Action Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        {/* Download Export */}
        <div className="border border-slate-200 rounded-2xl p-5 hover:border-emerald-300 hover:bg-emerald-50/30 transition-all flex flex-col justify-between space-y-4">
          <div>
            <div className="flex items-center gap-2 text-emerald-700 font-bold text-sm mb-1">
              <Download size={18} />
              دانلود خروجی کامل
            </div>
            <p className="text-xs text-slate-500 leading-relaxed">
              دریافت فایل اکسل کامل شامل مشخصات فنی کالاها، میانگین موزون بها، موجودی انبارها و قیمت همه فهرست‌های قیمت
            </p>
          </div>
          <button
            onClick={onDownloadExport}
            disabled={isExporting}
            className="w-full bg-emerald-700 hover:bg-emerald-800 disabled:bg-emerald-300 text-white font-bold text-xs py-2.5 rounded-xl transition-all flex items-center justify-center gap-2 shadow-sm cursor-pointer"
          >
            {isExporting ? <Loader2 size={16} className="animate-spin" /> : <Download size={16} />}
            دریافت خروجی اکسل (.xlsx)
          </button>
        </div>

        {/* Upload File */}
        <div className="border border-slate-200 rounded-2xl p-5 hover:border-purple-300 hover:bg-purple-50/30 transition-all flex flex-col justify-between space-y-4">
          <div>
            <div className="flex items-center gap-2 text-purple-700 font-bold text-sm mb-1">
              <Upload size={18} />
              بارگذاری اکسل و بررسی صحت
            </div>
            <p className="text-xs text-slate-500 leading-relaxed">
              فایل را انتخاب کنید و پیش از ثبت، پیش‌نمایش کالاهای تازه و تغییر هر کالا را ببینید
            </p>
          </div>
          <div>
            <input
              type="file"
              ref={fileInputRef}
              accept=".xlsx, .xls"
              onChange={onFileChange}
              className="hidden"
            />
            <button
              onClick={() => fileInputRef.current?.click()}
              disabled={isLoadingMetadata || !canImport}
              title={canImport ? undefined : 'برای ورود اکسل مجوز «تعریف کالای جدید» یا «ویرایش اطلاعات کالا» لازم است.'}
              className="w-full bg-purple-600 hover:bg-purple-700 disabled:bg-purple-300 text-white font-bold text-xs py-2.5 rounded-xl transition-all flex items-center justify-center gap-2 shadow-sm cursor-pointer"
            >
              {isLoadingMetadata ? <Loader2 size={16} className="animate-spin" /> : <Upload size={16} />}
              انتخاب و تحلیل فایل اکسل
            </button>
          </div>
        </div>
      </div>

      {/* Download sample template button */}
      <div className="flex justify-center pt-2">
        <button
          onClick={onDownloadTemplate}
          className="text-xs text-blue-600 hover:text-blue-800 font-bold hover:underline flex items-center gap-1.5 transition-colors cursor-pointer"
        >
          <Download size={14} />
          دریافت الگوی استاندارد اکسل
        </button>
      </div>
    </div>
  );
};
