import { Search } from 'lucide-react';
import { isoToJalaliDate } from '../../../utils';
import { JalaliDateInput } from '../../common/JalaliDateInput';
import { DocumentSellerFilter } from '../../documents/DocumentSellerFilter';
import type { InvoiceListQueryState } from '../../../hooks/invoices/useInvoiceListQuery';
import { CONVERSION_TITLE, CONVERSION_TYPE } from '../../../lib/documents/itemConversion';
import { OVERDUE_FILTER, SALES_PROFORMA_FILTER } from '../../../lib/invoices/invoiceListDocuments';
import { AWAITING_APPROVAL_FILTER, INVOICE_AWAITING_LABEL } from '../../../lib/transactions/invoiceApproval';
import { useHasAnyPermission } from '../../../contexts/AuthContext';
import { READ_PERMISSIONS } from '../../../lib/recordReadPermissions';
import { showsCost } from '../../../lib/transactions/documentAmounts';
import { OVERDUE_DOCUMENT_TYPES, OVERDUE_LABEL } from '../../../lib/transactions/documentDueDate';

/** TD-080 (بخش ۳): نوار فیلتر لیست اسناد (جستجو، نوع، وضعیت، بازه تاریخ، پاک کردن شرط‌های جستجو) */
export function InvoiceListFilters({ query }: { query: InvoiceListQueryState }) {
  const {
    search, setSearch, filterType, setFilterType, filterStatus, setFilterStatus, filterSeller, setFilterSeller,
    startDate, setStartDate, endDate, setEndDate, hasActiveFilters, clearFilters,
  } = query;
  // v12: the server finds the overdue documents whose amounts the reader sees (`unpaidReadableBy`)
  const seesCosts = useHasAnyPermission(READ_PERMISSIONS.documentCosts);
  return (
    <div className="p-3 bg-slate-50/90 border-b border-slate-200 flex flex-wrap gap-3 items-center">
      {/* Search Box */}
      <div className="relative flex-1 min-w-[220px] max-w-sm">
        <Search className="absolute right-3 top-2.5 text-slate-500" size={16} />
        <input 
          type="text" 
          placeholder="شماره سند یا کاغذی، طرف حساب..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="w-full pl-3 pr-10 py-1.5 rounded-xl border border-slate-300 text-xs focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none bg-white font-medium"
        />
      </div>

      {/* Type Filter */}
      <select aria-label="نوع سند"
        value={filterType}
        onChange={(e) => setFilterType(e.target.value)}
        className="text-xs border border-slate-300 rounded-xl px-3 py-2 bg-white outline-none focus:ring-2 focus:ring-blue-500 text-slate-700 font-medium"
      >
        <option value="all">همه انواع سند (خرید، فروش، انبار)</option>
        <option value="receipt">رسید ورود / خرید کالا و مواد</option>
        <option value="invoice">فاکتور فروش کالا</option>
        <option value={SALES_PROFORMA_FILTER}>پیش‌فاکتور فروش</option>
        <option value="remittance">حواله خروج / مصرف</option>
        <option value="return">برگشت از فروش</option>
        <option value="purchase_return">برگشت از خرید</option>
        <option value="waste">حواله ضایعات</option>
        <option value="production_receipt">رسید تولید و تحویل محصول</option>
        <option value={CONVERSION_TYPE}>{CONVERSION_TITLE}</option>
      </select>

      {/* Status Filter — v9.0.344 (TD-800): «پیش‌فاکتور فروش» خودش وضعیت پیش‌فاکتور را می‌خواهد */}
      <select aria-label="وضعیت سند"
        value={filterType === SALES_PROFORMA_FILTER ? 'proforma' : filterStatus}
        onChange={(e) => setFilterStatus(e.target.value)}
        disabled={filterType === SALES_PROFORMA_FILTER}
        className="text-xs border border-slate-300 rounded-xl px-3 py-2 bg-white outline-none focus:ring-2 focus:ring-blue-500 text-slate-700 font-medium disabled:bg-slate-100 disabled:cursor-not-allowed"
      >
        <option value="all">همه وضعیت‌ها</option>
        <option value="final">نهایی شده (تأیید انبار و مالی)</option>
        <option value="proforma">پیش‌فاکتور (در انتظار تأیید)</option>
        <option value={AWAITING_APPROVAL_FILTER}>{INVOICE_AWAITING_LABEL} (فاکتور فروش)</option>
        <option value={OVERDUE_FILTER}>{OVERDUE_LABEL} (با ماندهٔ تسویه‌نشده)</option>
      </select>

      <DocumentSellerFilter value={filterSeller} onChange={setFilterSeller}
        className="text-xs border border-slate-300 rounded-xl px-3 py-2 bg-white outline-none focus:ring-2 focus:ring-blue-500 text-slate-700 font-medium max-w-48" />

      {/* Date Pickers */}
      <div className="flex gap-2 items-center flex-wrap">
        <div className="flex items-center gap-1.5 text-xs">
          <span className="text-slate-500 font-medium">از تاریخ:</span>
          <JalaliDateInput ariaLabel="از تاریخ"
            value={startDate}
            onChange={iso => setStartDate(isoToJalaliDate(iso))}
            className="p-1.5 border border-slate-300 rounded-xl text-xs focus:ring-2 focus:ring-blue-500 outline-none w-28 bg-white text-center font-medium"
            containerClassName="inline-block"
          />
        </div>
        <div className="flex items-center gap-1.5 text-xs">
          <span className="text-slate-500 font-medium">تا تاریخ:</span>
          <JalaliDateInput ariaLabel="تا تاریخ"
            value={endDate}
            onChange={iso => setEndDate(isoToJalaliDate(iso))}
            className="p-1.5 border border-slate-300 rounded-xl text-xs focus:ring-2 focus:ring-blue-500 outline-none w-28 bg-white text-center font-medium"
            containerClassName="inline-block"
          />
        </div>
        {hasActiveFilters && (
          <button 
            onClick={clearFilters}
            className="text-xs text-rose-600 hover:text-rose-800 font-bold px-2.5 py-1.5 bg-rose-50 rounded-xl border border-rose-200 cursor-pointer transition-colors"
          >
            پاک کردن شرط‌های جست‌وجو
          </button>
        )}
      </div>
      {filterStatus === OVERDUE_FILTER && (filterType === 'all' || (showsCost(filterType) && (OVERDUE_DOCUMENT_TYPES as readonly string[]).includes(filterType))) && !seesCosts && (
        <p className="w-full text-[11px] leading-5 text-slate-600">خریدهای سررسید گذشته در این فهرست نیست، چون مبلغ خرید با دسترسی «مشاهده کالاها و موجودی» دیده می‌شود.</p>
      )}
    </div>
  );
}
