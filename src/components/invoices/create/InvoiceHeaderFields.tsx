import { useId } from 'react';
import { FileText } from 'lucide-react';
import { formatCurrencyLabel, formatPersianNumber, getTodayIsoDate } from '../../../utils';
import { JalaliDateInput } from '../../common/JalaliDateInput';
import { TREASURY_CURRENCIES } from '../../../lib/treasury/treasuryCurrency';
import { ExchangeRateField } from '../../documents/ExchangeRateField';
import { DocumentDueDateInput } from '../../documents/DocumentDueDateInput';
import { DocumentProjectPicker } from '../../documents/DocumentProjectPicker';
import { DocumentSellerPicker } from '../../documents/DocumentSellerPicker';
import { SELLER_LABEL } from '../../../lib/reports/saleSeller';
import { DUE_DATE_LABEL, isDueDay } from '../../../lib/transactions/documentDueDate';
import { PAPER_NUMBER_LABEL, PAPER_NUMBER_MAX } from '../../../lib/transactions/paperNumber';
import { UNREADABLE_VALID_DAY, VALID_DAY_PASSED, VALID_UNTIL_LABEL } from '../../../lib/documents/proformaValidity';
import type { InvoiceDueDayFill } from '../../../hooks/invoices/useInvoiceDueDay';
import type { InvoiceProject, InvoiceSeller } from '../../../lib/invoices/invoiceForm';
import { ListState } from '../../common/ListState';
import type { ReadState } from '../../../lib/readState';
import type { WarehouseItem } from '../../../hooks/queries/useSettingsQueries';
import { InvoiceFormSection } from './InvoiceFormSection';
import { INVOICE_FIELD, INVOICE_LABEL, INVOICE_READONLY_FIELD } from './invoiceFormStyles';

/** متن گزینه‌های وضعیت سند؛ آزمون‌ها همین را می‌خوانند */
export const INVOICE_STATUS_LABELS = {
  proforma: 'پیش‌فاکتور (رزرو موقت)',
  final: 'فاکتور نهایی (کسر از انبار)',
} as const;

interface InvoiceHeaderFieldsProps {
  status: string;
  onStatusChange: (status: string) => void;
  /** گزینه «فاکتور نهایی» بسته است (بی مجوز یا در ویرایش) */
  finalDisabled: boolean;
  finalOptionNote: string;
  currency: string;
  onCurrencyChange: (currency: string) => void;
  exchangeRate: number;
  onExchangeRateChange: (rate: number) => void;
  warehouses: WarehouseItem[];
  /** the read of the warehouses: a list that was not read is not «no warehouse» */
  warehousesRead: ReadState;
  location: string;
  onLocationChange: (code: string) => void;
  multiWarehouseEdit: boolean;
  refNumber: string;
  date: string;
  onDateChange: (iso: string) => void;
  /** v12: the ISO day the buyer is to pay by, '' for none */
  dueDate: string;
  onDueDateChange: (iso: string) => void;
  /** v12: the payment days of the customer that fill the due day, now or when the proforma becomes final */
  dueDateFill: InvoiceDueDayFill;
  /** v12: the number printed on the paper invoice, '' for none */
  paperNumber: string;
  onPaperNumberChange: (text: string) => void;
  /** v12 evaluation: the last ISO day the proforma holds its goods, '' for no end */
  validUntil: string;
  /** the setting that proposes the day could not be read */
  validDaysUnread?: boolean;
  onValidUntilChange: (iso: string) => void;
  project: InvoiceProject | null;
  onProjectChange: (project: InvoiceProject | null) => void;
  /** v12 evaluation: the personnel who made the sale */
  seller: InvoiceSeller | null;
  onSellerChange: (seller: InvoiceSeller | null) => void;
}

/**
 * v10.2.4 (گزینه «ج»): بخش «مشخصات سند» فرم فاکتور و پیش‌فاکتور: وضعیت، ارز و نرخ، انبار خروج، شماره و تاریخ،
 * و از نسخهٔ ۱۲ مهلت پرداخت، شماره فاکتور کاغذی و پروژه‌ای که فروش از آن است (هر سه اختیاری).
 * روی گوشی یک ستون، روی رایانه سه ستون.
 */
export function InvoiceHeaderFields(props: InvoiceHeaderFieldsProps) {
  const id = useId();
  const { status, onStatusChange, finalDisabled, finalOptionNote, currency, onCurrencyChange, exchangeRate, onExchangeRateChange,
    warehouses, warehousesRead, location, onLocationChange, multiWarehouseEdit, refNumber, date, onDateChange, dueDate, onDueDateChange, dueDateFill,
    paperNumber, onPaperNumberChange, validUntil, validDaysUnread, onValidUntilChange, project, onProjectChange, seller, onSellerChange } = props;
  return (
    <InvoiceFormSection icon={FileText} title="مشخصات سند">
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        <div>
          <label htmlFor={`${id}-status`} className={INVOICE_LABEL}>وضعیت سند</label>
          <select id={`${id}-status`} className={`${INVOICE_FIELD} font-bold`} value={status} onChange={e => onStatusChange(e.target.value)}>
            <option value="proforma">{INVOICE_STATUS_LABELS.proforma}</option>
            <option value="final" disabled={finalDisabled}>{INVOICE_STATUS_LABELS.final}{finalOptionNote}</option>
          </select>
        </div>
        <div>
          <label htmlFor={`${id}-currency`} className={INVOICE_LABEL}>ارز</label>
          <select id={`${id}-currency`} className={`${INVOICE_FIELD} font-bold`} value={currency} onChange={e => onCurrencyChange(e.target.value)}>
            {TREASURY_CURRENCIES.map(code => <option key={code} value={code}>{formatCurrencyLabel(code)}</option>)}
          </select>
          <ExchangeRateField currency={currency} value={exchangeRate} onChange={onExchangeRateChange} />
        </div>
        <div>
          {warehouses.length > 0 ? (
            <>
              <label htmlFor={`${id}-warehouse`} className={INVOICE_LABEL}>انبار خروج</label>
              <select id={`${id}-warehouse`} className={`${INVOICE_FIELD} font-bold`} value={location} onChange={e => onLocationChange(e.target.value)}>
                {warehouses.map(w => <option key={w.code} value={w.code}>{w.name}</option>)}
              </select>
            </>
          ) : (
            <>
              {/* بی انبار کادری نیست که برچسب به آن اشاره کند؛ عنوان، نام پیام وضعیت است */}
              <span id={`${id}-warehouse-title`} className={INVOICE_LABEL}>انبار خروج</span>
              <ListState read={warehousesRead} failedTitle="فهرست انبارها از سرور خوانده نشد" className="rounded-xl"
                loading={<p role="status" className="py-2 text-xs text-slate-500">در حال خواندن…</p>} empty={(
                <p role="status" aria-labelledby={`${id}-warehouse-title`} className="text-xs text-amber-800 bg-amber-50 border border-amber-200 px-3 py-2 rounded-xl">
                هنوز انباری تعریف نشده است (تنظیمات، انبارها).
                </p>
              )} />
            </>
          )}
          {multiWarehouseEdit && (
            <p className="mt-1 text-[11px] text-amber-800">
              ردیف‌های این پیش‌فاکتور از چند انبار است و هر ردیف از انبار خودش ذخیره می‌شود. تغییر این انبار همه ردیف‌ها را به آن می‌برد.
            </p>
          )}
        </div>
        <div>
          {/* v9.0.327 (TD-783، تصمیم ت۹ الف): شماره فقط از سری سرور؛ سند تازه شماره را هنگام ثبت می‌گیرد */}
          <label htmlFor={`${id}-ref-number`} className={INVOICE_LABEL}>شماره سند</label>
          <input id={`${id}-ref-number`} type="text" value={refNumber} readOnly dir="ltr"
            title="شماره هنگام ثبت از سری فاکتورهای سامانه داده می‌شود"
            className={`${INVOICE_READONLY_FIELD} text-left font-mono`} />
          <p className="mt-1 text-[11px] text-slate-500">هنگام ثبت از سری سامانه داده می‌شود.</p>
        </div>
        <div>
          <label htmlFor={`${id}-date`} className={INVOICE_LABEL}>تاریخ</label>
          <JalaliDateInput id={`${id}-date`} value={date} onChange={onDateChange} className={INVOICE_FIELD} />
        </div>
        <div>
          <label htmlFor={`${id}-due-date`} className={INVOICE_LABEL}>{DUE_DATE_LABEL} (اختیاری)</label>
          <DocumentDueDateInput id={`${id}-due-date`} value={dueDate} onChange={onDueDateChange} className={INVOICE_FIELD} />
          <p className="mt-1 text-[11px] text-slate-500">فاکتوری که تا این روز تسویه نشود، «سررسید گذشته» نشان داده می‌شود.</p>
          {dueDateFill && (
            <p className="mt-1 text-[11px] text-blue-700">
              {dueDateFill.later
                ? `اگر خالی بماند، هنگام قطعی شدن با مهلت این مشتری (${formatPersianNumber(dueDateFill.days ?? 0)} روز) پر می‌شود.`
                : `از مهلت این مشتری (${formatPersianNumber(dueDateFill.days ?? 0)} روز) پر شده است و می‌توانید آن را عوض کنید.`}
            </p>
          )}
        </div>
        <div>
          <label htmlFor={`${id}-paper-number`} className={INVOICE_LABEL}>{PAPER_NUMBER_LABEL} (اختیاری)</label>
          <input id={`${id}-paper-number`} type="text" dir="ltr" value={paperNumber} maxLength={PAPER_NUMBER_MAX}
            onChange={e => onPaperNumberChange(e.target.value)} className={INVOICE_FIELD} />
          <p className="mt-1 text-[11px] text-slate-500">اگر فاکتور را روی کاغذ هم نوشته‌اید، شمارهٔ آن را وارد کنید تا با همان پیدا شود.</p>
        </div>
        {status !== 'final' && (
          <div>
            <label htmlFor={`${id}-valid-until`} className={INVOICE_LABEL}>{VALID_UNTIL_LABEL} (اختیاری)</label>
            <DocumentDueDateInput id={`${id}-valid-until`} value={validUntil} onChange={onValidUntilChange} className={INVOICE_FIELD}
              label={VALID_UNTIL_LABEL} unreadableText={UNREADABLE_VALID_DAY} placeholder="بی پایان" />
            <p className="mt-1 text-[11px] text-slate-500">پس از این روز کالای پیش‌فاکتور آزاد می‌شود. خالی یعنی تا وقتی باز است، کالا رزرو می‌ماند.</p>
            {isDueDay(validUntil) && validUntil < getTodayIsoDate() && <p role="alert" className="mt-1 text-[11px] font-bold text-amber-800">{VALID_DAY_PASSED}</p>}
            {validDaysUnread && <p role="alert" className="mt-1 text-[11px] font-bold text-amber-800">«اعتبار پیش‌فاکتور» از تنظیمات خوانده نشد؛ اگر روز پایان می‌خواهید، خودتان بنویسید.</p>}
          </div>
        )}
        <div>
          <label htmlFor={`${id}-project`} className={INVOICE_LABEL}>پروژه (اختیاری)</label>
          <DocumentProjectPicker id={`${id}-project`} project={project} onChange={onProjectChange} />
          <p className="mt-1 text-[11px] text-slate-500">اگر این فروش از یک پروژهٔ تولید است، آن را انتخاب کنید.</p>
        </div>
        <div>
          <label htmlFor={`${id}-seller`} className={INVOICE_LABEL}>{SELLER_LABEL} (اختیاری)</label>
          <DocumentSellerPicker id={`${id}-seller`} seller={seller} onChange={onSellerChange} />
          <p className="mt-1 text-[11px] text-slate-500">کسی که این فروش را انجام داده است؛ در گزارش فروش دیده می‌شود و روی فاکتور چاپ نمی‌شود.</p>
        </div>
      </div>
    </InvoiceFormSection>
  );
}
