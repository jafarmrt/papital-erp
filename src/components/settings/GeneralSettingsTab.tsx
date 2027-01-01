import { useId } from 'react';
import { Building2, List, Globe, Landmark } from 'lucide-react';
import toast from 'react-hot-toast';
import { compressTo300KB } from '../../utils/imageCompression';
import { normalizeRialDisplayUnit, RIAL_DISPLAY_UNITS, RIAL_DISPLAY_UNIT_LABELS } from '../../lib/rialDisplay';
import { ProformaValidDaysField } from './ProformaValidDaysField';
import { ChequeReminderDaysField } from './ChequeReminderDaysField';
import { DataExportCard } from './DataExportCard';
import { DecimalInput } from '../common/DecimalInput';
import { RialEquivalent } from '../common/RialEquivalent';

/** the server's `ALLOWED_TIMEZONES`; v11 phase 6.3a (U21): each shown by its Persian name, not its English zone id */
const TIMEZONE_OPTIONS = [
  { value: 'Asia/Tehran', label: 'تهران (ایران)' },
  { value: 'Asia/Dubai', label: 'دبی (امارات)' },
  { value: 'Asia/Istanbul', label: 'استانبول (ترکیه)' },
  { value: 'Europe/Berlin', label: 'برلین (آلمان)' },
  { value: 'Europe/London', label: 'لندن (بریتانیا)' },
  { value: 'UTC', label: 'زمان هماهنگ جهانی' },
  { value: 'America/New_York', label: 'نیویورک (آمریکا)' },
] as const;

interface GeneralSettingsTabProps {
  companyName: string;
  setCompanyName: (val: string) => void;
  companyPhone: string;
  setCompanyPhone: (val: string) => void;
  companyAddress: string;
  setCompanyAddress: (val: string) => void;
  currency: string;
  setCurrency: (val: string) => void;
  displayTimezone?: string;
  setDisplayTimezone?: (val: string) => void;
  companyLogo: string;
  setCompanyLogo: (val: string) => void;
  invoiceStartNum: string;
  setInvoiceStartNum: (val: string) => void;
  fastMovingDays: string;
  setFastMovingDays: (val: string) => void;
  slowMovingDays: string;
  setSlowMovingDays: (val: string) => void;
  deadStockDays: string;
  setDeadStockDays: (val: string) => void;
  treasuryHighValueThreshold?: string;
  setTreasuryHighValueThreshold?: (val: string) => void;
  chequeReminderDays?: string;
  setChequeReminderDays?: (val: string) => void;
  proformaValidDays?: string;
  setProformaValidDays?: (val: string) => void;
  isSaving: boolean;
  onSave: () => void;
}

export function GeneralSettingsTab({
  companyName,
  setCompanyName,
  companyPhone,
  setCompanyPhone,
  companyAddress,
  setCompanyAddress,
  currency,
  setCurrency,
  displayTimezone = 'Asia/Tehran',
  setDisplayTimezone,
  companyLogo,
  setCompanyLogo,
  invoiceStartNum,
  setInvoiceStartNum,
  fastMovingDays,
  setFastMovingDays,
  slowMovingDays,
  setSlowMovingDays,
  deadStockDays,
  setDeadStockDays,
  treasuryHighValueThreshold,
  setTreasuryHighValueThreshold,
  chequeReminderDays,
  setChequeReminderDays,
  proformaValidDays,
  setProformaValidDays,
  isSaving,
  onSave
}: GeneralSettingsTabProps) {
  const fieldId = useId();
  return (
    <div className="bg-white border border-slate-200 rounded-xl shadow-xs p-6 max-w-4xl mx-auto space-y-8 text-right font-farsi">
      {/* Section 1: Business / Store Details */}
      <div>
        <h3 className="font-bold border-b border-slate-200 pb-3 mb-6 text-slate-800 flex items-center gap-2 text-base">
          <Building2 size={18} className="text-blue-600" /> مشخصات کسب‌وکار و سربرگ فاکتورها
        </h3>
        <div className="grid md:grid-cols-2 gap-6">
          <div>
            <label htmlFor={`${fieldId}-company-name`} className="block text-sm font-medium mb-1 text-slate-700">نام فروشگاه / شرکت</label>
            <input
              id={`${fieldId}-company-name`}
              type="text"
              value={companyName}
              onChange={(e) => setCompanyName(e.target.value)}
              className="w-full border rounded-lg px-3 py-2 bg-white border-slate-300 text-sm focus:ring-2 focus:ring-blue-500/50 outline-none"
              placeholder="نام فروشگاه..."
            />
          </div>
          <div>
            <label htmlFor={`${fieldId}-company-phone`} className="block text-sm font-medium mb-1 text-slate-700">شماره تماس پشتیبانی</label>
            <input
              id={`${fieldId}-company-phone`}
              type="text"
              value={companyPhone}
              onChange={(e) => setCompanyPhone(e.target.value)}
              className="w-full border rounded-lg px-3 py-2 bg-white border-slate-300 text-sm focus:ring-2 focus:ring-blue-500/50 outline-none"
              placeholder="۰۲۱۸۸۸۸۸۸۸۸"
            />
          </div>
          <div className="md:col-span-2">
            <label htmlFor={`${fieldId}-company-address`} className="block text-sm font-medium mb-1 text-slate-700">آدرس فروشگاه / انبار مرکزی</label>
            <input
              id={`${fieldId}-company-address`}
              type="text"
              value={companyAddress}
              onChange={(e) => setCompanyAddress(e.target.value)}
              className="w-full border rounded-lg px-3 py-2 bg-white border-slate-300 text-sm focus:ring-2 focus:ring-blue-500/50 outline-none"
              placeholder="نشانی کامل..."
            />
          </div>
          <div>
            <label htmlFor={`${fieldId}-currency`} className="block text-sm font-medium mb-1 text-slate-700">واحد نمایش مبالغ ریالی</label>
            <select
              id={`${fieldId}-currency`}
              value={currency}
              onChange={(e) => setCurrency(e.target.value)}
              className="w-full border rounded-lg px-3 py-2 bg-white border-slate-300 text-sm focus:ring-2 focus:ring-blue-500/50 outline-none"
            >
              {RIAL_DISPLAY_UNITS.map(unit => <option key={unit} value={unit}>{RIAL_DISPLAY_UNIT_LABELS[unit]}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-sm font-medium mb-1 text-slate-700">نشان تجاری شرکت</label>
            <div className="flex items-center gap-3">
              {companyLogo && (
                <div className="relative w-12 h-12 border rounded-lg overflow-hidden bg-white p-1 shrink-0 flex items-center justify-center">
                  <img src={companyLogo} alt="Logo" className="max-w-full max-h-full object-contain" />
                  <button aria-label="برداشتن نشان تجاری" data-compact
                    type="button"
                    onClick={() => setCompanyLogo('')}
                    className="absolute top-0 right-0 bg-red-600 text-white rounded-bl p-0.5 text-[9px] cursor-pointer"
                  >
                    ✕
                  </button>
                </div>
              )}
              <label className="flex-1 cursor-pointer bg-slate-50 hover:bg-slate-100 border border-slate-300 px-3 py-2 rounded-lg text-xs font-medium text-slate-700 text-center transition-colors">
                بارگذاری نشان تجاری جدید
                <input
                  type="file"
                  accept="image/*"
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    if (!file.type.startsWith('image/')) {
                      toast.error('لطفاً یک فایل تصویری برای نشان تجاری انتخاب کنید');
                      return;
                    }
                    try {
                      // V10-2.3: استاندارد واحد فشرده‌سازی تصاویر (سقف ۳۰۰ کیلوبایت)
                      const dataUrl = await compressTo300KB(file);
                      setCompanyLogo(dataUrl);
                    } catch {
                      toast.error('خطا در پردازش تصویر. لطفاً فایل دیگری انتخاب کنید.');
                    }
                  }}
                  className="hidden"
                />
              </label>
            </div>
          </div>
        </div>
      </div>

      {/* Section 2: Circulation Days */}
      <div>
        <h3 className="font-bold border-b border-slate-200 pb-3 mb-6 text-slate-800 flex items-center gap-2 text-base">
          <List size={18} /> شماره‌گذاری اسناد و دوره‌های گردش
        </h3>
        <div className="grid md:grid-cols-2 gap-6 mb-8">
          <div>
            <label htmlFor={`${fieldId}-invoice-start-num`} className="block text-sm font-medium mb-1 text-slate-700">شماره شروع فاکتور چاپی</label>
            <input
              id={`${fieldId}-invoice-start-num`}
              type="text"
              value={invoiceStartNum}
              onChange={(e) => setInvoiceStartNum(e.target.value)}
              className="w-full border rounded-lg px-3 py-2 font-mono text-left bg-white border-slate-300 text-sm"
              dir="ltr"
            />
            <p className="text-xs text-slate-500 mt-1">شماره فاکتور بعدی از این عدد شروع خواهد شد.</p>
          </div>
          {setProformaValidDays && <ProformaValidDaysField value={proformaValidDays ?? ''} onChange={setProformaValidDays} />}
          <div>
            <label htmlFor={`${fieldId}-fast-moving-days`} className="block text-sm font-medium mb-1 text-slate-700">تند گردش (کمتر از چند روز)</label>
            <DecimalInput
              id={`${fieldId}-fast-moving-days`}
              min="1"
              max="3650"
              step="1"
              value={fastMovingDays}
              onValueChange={(v) => setFastMovingDays(v)}
              className="w-full border rounded-lg px-3 py-2 font-mono text-left bg-white border-slate-300 text-sm"
              dir="ltr"
            />
            <p className="text-xs text-slate-500 mt-1">کالاهایی که در این بازه خروج داشته باشند.</p>
          </div>
          <div>
            <label htmlFor={`${fieldId}-slow-moving-days`} className="block text-sm font-medium mb-1 text-slate-700">کند گردش (بیشتر از چند روز)</label>
            <DecimalInput
              id={`${fieldId}-slow-moving-days`}
              min="1"
              max="3650"
              step="1"
              value={slowMovingDays}
              onValueChange={(v) => setSlowMovingDays(v)}
              className="w-full border rounded-lg px-3 py-2 font-mono text-left bg-white border-slate-300 text-sm"
              dir="ltr"
            />
            <p className="text-xs text-slate-500 mt-1">شروع بازه بدون خروج متوسط (مثلا ۹۰ روز).</p>
          </div>
          <div>
            <label htmlFor={`${fieldId}-dead-stock-days`} className="block text-sm font-medium mb-1 text-slate-700">کالای راکد (بیشتر از چند روز)</label>
            <DecimalInput
              id={`${fieldId}-dead-stock-days`}
              min="1"
              max="3650"
              step="1"
              value={deadStockDays}
              onValueChange={(v) => setDeadStockDays(v)}
              className="w-full border rounded-lg px-3 py-2 font-mono text-left bg-white border-slate-300 text-sm"
              dir="ltr"
            />
            <p className="text-xs text-slate-500 mt-1">شروع بازه بدون خروج طولانی (مثلا ۱۸۰ روز).</p>
          </div>
        </div>
      </div>

      {/* 10.2 package 8 (TD-1297): the treasury event carries «تراکنش کلان» instead of its amount */}
      {setTreasuryHighValueThreshold && (
        <div>
          <h3 className="font-bold border-b border-slate-200 pb-3 mb-6 text-slate-800 flex items-center gap-2 text-base">
            <Landmark size={18} className="text-emerald-600" /> خزانه و چک
          </h3>
          <div className="grid md:grid-cols-2 gap-6">
            <div>
              <label htmlFor={`${fieldId}-treasury-high-value`} className="block text-sm font-medium mb-1 text-slate-700">آستانه تراکنش کلان خزانه (ریال)</label>
              <DecimalInput
                id={`${fieldId}-treasury-high-value`}
                min="1"
                step="1"
                value={treasuryHighValueThreshold ?? ''}
                onValueChange={(v) => setTreasuryHighValueThreshold(v)}
                className="w-full border rounded-lg px-3 py-2 font-mono text-left bg-white border-slate-300 text-sm"
                dir="ltr"
              />
              {/* the unit chosen above, saved or not */}
              <RialEquivalent value={treasuryHighValueThreshold ?? ''} unit={normalizeRialDisplayUnit(currency)} />
              <p className="text-xs text-slate-500 mt-1">رویداد خزانه مبلغ ندارد؛ قانون‌های خودکار با «تراکنش کلان» دریافت یا پرداختی را می‌شناسند که ارزش ریالی آن دست‌کم همین مبلغ باشد.</p>
            </div>
            {setChequeReminderDays && <ChequeReminderDaysField value={chequeReminderDays ?? ''} onChange={setChequeReminderDays} />}
          </div>
        </div>
      )}

      {/* V10-1.1: ساعت توافقی واحد */}
      <div>
        <h3 className="font-bold border-b border-slate-200 pb-3 mb-6 text-slate-800 flex items-center gap-2 text-base">
          <Globe size={18} className="text-indigo-600" /> منطقه زمانی و ساعت توافقی سامانه
        </h3>
        <div className="grid md:grid-cols-2 gap-6">
          <div>
            <label htmlFor={`${fieldId}-display-timezone`} className="block text-sm font-medium mb-1 text-slate-700">منطقه زمانی رسمی سامانه</label>
            <select
              id={`${fieldId}-display-timezone`}
              value={displayTimezone}
              onChange={(e) => setDisplayTimezone?.(e.target.value)}
              className="w-full border rounded-lg px-3 py-2 bg-white border-slate-300 text-sm focus:ring-2 focus:ring-blue-500/50 outline-none"
            >
              {TIMEZONE_OPTIONS.map(tz => (
                <option key={tz.value} value={tz.value}>{tz.label}</option>
              ))}
            </select>
            <p className="text-xs text-slate-500 mt-1">
              مرجع واحد تاریخ/ساعت سرور و نمایش همه کاربران. تاریخ‌ها بر اساس تقویم جلالی همین ساعت توافقی نمایش داده می‌شوند. تغییر پس از ذخیره، بلافاصله اعمال می‌شود.
            </p>
          </div>
        </div>
      </div>

      {/* v9.0.386 (TD-592): کارت خروجی داده‌ها، فقط برای مدیر سامانه */}
      <DataExportCard />

      <div className="flex justify-end pt-4 border-t border-slate-200">
        <button
          onClick={onSave}
          disabled={isSaving}
          className="bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white px-6 py-2 rounded-lg font-medium text-sm transition-colors cursor-pointer"
        >
          {isSaving ? 'در حال ذخیره...' : 'ذخیره تنظیمات'}
        </button>
      </div>
    </div>
  );
}
