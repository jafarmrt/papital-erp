import { FileOutput, ShoppingCart, CreditCard, FileText } from 'lucide-react';
import { knownCount, UNKNOWN_NUMBER, type ReadState } from '../../../lib/readState';
import { ReadNotice } from '../../common/ListState';
import { formatPersianNumber } from '../../../utils';
import { Money } from '../../Money';
import { HIDDEN_AMOUNTS_TEXT } from '../../../lib/transactions/documentAmounts';
import type { DocumentListSummary } from '../../../lib/documents/documentListSummary';
import { OVERDUE_LABEL } from '../../../lib/transactions/documentDueDate';

/** v12: what of the documents of the card is unpaid after its due day; nothing when none is */
function OverdueLines({ totals }: { totals: Record<string, number> }) {
  return Object.entries(totals).map(([cur, val]) => (
    <span key={cur} className="text-[11px] text-rose-700 font-bold mt-0.5 block">
      {OVERDUE_LABEL}: <Money amount={val} currency={cur} />
    </span>
  ));
}

/** v12: how many documents of the card the total leaves out, because the reader does not see their amount */
function HiddenLine({ count }: { count: number }) {
  if (count === 0) return null;
  return <span className="text-[11px] text-slate-500 mt-0.5 block" title={HIDDEN_AMOUNTS_TEXT}>مبلغ {formatPersianNumber(count)} سند نشان داده نمی‌شود</span>;
}

/** the total of each currency; «—» until the list is known, never a zero */
function TotalLines({ read, totals, hidden = 0 }: { read: ReadState; totals: Record<string, number>; hidden?: number }) {
  if (!read.known || (hidden > 0 && Object.keys(totals).length === 0)) return <div>{UNKNOWN_NUMBER}</div>;
  return Object.entries(totals).map(([cur, val]) => (
    <div key={cur}>
      <Money amount={val} currency={cur} />
    </div>
  ));
}

/** TD-080 (بخش ۳): کارت‌های خلاصه بالای لیست اسناد (مبالغ به تفکیک ارز) */
export function InvoiceListKpiCards({ summaryMetrics, read }: { summaryMetrics: DocumentListSummary; read: ReadState }) {
  return (
    <section aria-label="جمع همهٔ سندهای این فهرست" className="space-y-2">
    <ReadNotice read={read} title="جمع‌های بالای فهرست از سرور خوانده نشد" />
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
      {/* Sales Invoices Card */}
      <div className="bg-white border border-blue-100 rounded-2xl p-4 shadow-2xs flex items-center justify-between">
        <div>
          <span className="text-[11px] text-slate-500 font-bold block mb-1">جمع فاکتورهای فروش</span>
          <div className="text-base font-black text-blue-900 font-mono">
            <TotalLines read={read} totals={summaryMetrics.salesTotals} />
          </div>
          <span className="text-[11px] text-blue-600 font-medium mt-0.5 block">
            {knownCount(read, summaryMetrics.salesCount)} فاکتور فروش نهایی
          </span>
          <OverdueLines totals={summaryMetrics.overdueSales} />
        </div>
        <div className="w-10 h-10 rounded-xl bg-blue-50 text-blue-600 border border-blue-200 flex items-center justify-center shrink-0">
          <CreditCard size={20} />
        </div>
      </div>

      {/* Purchase Receipts Card */}
      <div className="bg-white border border-emerald-100 rounded-2xl p-4 shadow-2xs flex items-center justify-between">
        <div>
          <span className="text-[11px] text-emerald-800 font-bold block mb-1">ورودی انبار / خرید کالا و مواد</span>
          <div className="text-base font-black text-emerald-950 font-mono">
            <TotalLines read={read} totals={summaryMetrics.purchaseTotals} hidden={summaryMetrics.purchasesHidden} />
          </div>
          <span className="text-[11px] text-emerald-700 font-medium mt-0.5 block">
            {knownCount(read, summaryMetrics.purchaseCount)} رسید خرید ثبت‌شده
          </span>
          <HiddenLine count={summaryMetrics.purchasesHidden} />
          <OverdueLines totals={summaryMetrics.overduePurchases} />
        </div>
        <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-600 border border-emerald-200 flex items-center justify-center shrink-0">
          <ShoppingCart size={20} />
        </div>
      </div>

      {/* Proformas Card */}
      <div className="bg-white border border-amber-100 rounded-2xl p-4 shadow-2xs flex items-center justify-between">
        <div>
          <span className="text-[11px] text-amber-800 font-bold block mb-1">ارزش پیش‌فاکتورها</span>
          <div className="text-base font-black text-amber-950 font-mono">
            <TotalLines read={read} totals={summaryMetrics.proformaTotals} hidden={summaryMetrics.proformasHidden} />
          </div>
          <span className="text-[11px] text-amber-700 font-medium mt-0.5 block">
            {knownCount(read, summaryMetrics.proformaCount)} پیش‌فاکتور در جریان
          </span>
          <HiddenLine count={summaryMetrics.proformasHidden} />
        </div>
        <div className="w-10 h-10 rounded-xl bg-amber-50 text-amber-600 border border-amber-200 flex items-center justify-center shrink-0">
          <FileText size={20} />
        </div>
      </div>

      {/* Remittances / Other Card */}
      <div className="bg-white border border-purple-100 rounded-2xl p-4 shadow-2xs flex items-center justify-between">
        <div>
          <span className="text-[11px] text-purple-800 font-bold block mb-1">حواله خروج و سایر اسناد</span>
          <div className="text-base font-black text-purple-950 font-mono">
            {knownCount(read, summaryMetrics.otherCount)} <span className="text-xs font-normal text-slate-500">سند</span>
          </div>
          <span className="text-[11px] text-purple-600 font-medium mt-0.5 block">
            مصرف در پروژه، مرجوعی و ضایعات
          </span>
        </div>
        <div className="w-10 h-10 rounded-xl bg-purple-50 text-purple-600 border border-purple-200 flex items-center justify-center shrink-0">
          <FileOutput size={20} />
        </div>
      </div>
    </div>
    <p className="text-[11px] text-slate-500">این جمع‌ها از همهٔ سندهایی است که با صافی‌های بالای فهرست می‌خوانند، نه فقط همین صفحه.</p>
    </section>
  );
}
