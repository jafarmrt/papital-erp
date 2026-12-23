import React, { useState, useMemo } from 'react';
import { 
  Lock, 
  Search, 
  Filter, 
  Download, 
  Printer, 
  RefreshCw, 
  Package, 
  Layers, 
  FileOutput, 
  ShoppingCart, 
  ChevronDown, 
  ChevronUp, 
  DollarSign,
} from 'lucide-react';
import { formatPersianNumber, formatPersianDate, getTodayJalaliDate } from '../utils';
import { CodeText } from '../components/common/CodeText';
import { ReportPrintHeader } from '../components/reports/ReportPrintHeader';
import { downloadSheet } from '../lib/excel/downloadSheet';
import { useRialDisplay } from '../hooks/useAppCurrency';
import { toast } from 'react-hot-toast';
import { ErrorStateView } from '../components/common/ErrorStateView';
import type { ReservedItemsFullReport } from '../lib/inventory/reservedItemsReport';
import { reservationEntryRows, reservedItemSummaryRows, reservedItemsExportFileName } from '../lib/inventory/reservedItemsExport';
import { EXPORT_FAILED_MESSAGE } from '../lib/inventoryAudit/exportFileNames';
import { ReservationSourceLink } from '../components/reservedItems/ReservationSourceLink';
import { useReservedItemsReportQuery } from '../hooks/queries/useStockWindowQueries';
import { useOpeningRead } from '../hooks/queries/readOnEveryOpening';
import { normalizeSearchText } from '../lib/search/searchText';

const SOURCE_LABELS = {
  all: 'تمام منابع (پیش‌فاکتور + پروژه)',
  proforma: 'فقط رزروهای پیش‌فاکتور فروش',
  project: 'فقط رزروهای کنترل پروژه',
} as const;

export default function ReservedItemsReportPage() {
  const rial = useRialDisplay();
  const curLbl = rial.label;
  // 10.3 (ARCH review finding 3): the report comes from the shared cache under `inventory`, so a stock document, a
  // proforma or a project reservation saved while this page is open refreshes it; it still reads on every visit
  const reportQuery = useReservedItemsReportQuery<ReservedItemsFullReport>();
  // only this visit's read counts: a report or an error cached from an earlier visit is never shown
  const reportRead = useOpeningRead(reportQuery, true);
  const data = reportRead.data ?? null;
  const loading = reportQuery.isFetching;
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [sourceFilter, setSourceFilter] = useState<'all' | 'proforma' | 'project'>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [activeTab, setActiveTab] = useState<'items' | 'ledger'>('items');
  const [expandedItemCode, setExpandedItemCode] = useState<string | null>(null);
  // v9.0.394 (TD-821): a failed report is an error panel, never a page of zero reservations
  const loadError = reportRead.error
    ? (reportRead.error instanceof Error ? reportRead.error : new Error(String(reportRead.error)))
    : null;

  // v9.0.400 (TD-829): the server sends cost and value only to item cost readers; their columns follow `access`
  const showCost = data?.access?.cost !== false;
  const columnCount = showCost ? 10 : 9;

  const loadReport = () => { void reportQuery.refetch(); };

  // Extract unique categories for filter
  const categoriesList = useMemo(() => {
    if (!data?.itemSummaries) return [];
    const cats = new Set<string>();
    data.itemSummaries.forEach(s => {
      if (s.category) cats.add(s.category);
    });
    return Array.from(cats);
  }, [data]);

  // Filtered Item Summaries
  const filteredItemSummaries = useMemo(() => {
    if (!data?.itemSummaries) return [];

    return data.itemSummaries.filter(summary => {
      // Source filter check
      if (sourceFilter === 'proforma' && summary.proformaReservedQty <= 0) return false;
      if (sourceFilter === 'project' && summary.projectReservedQty <= 0) return false;

      // Category filter
      if (categoryFilter !== 'all' && summary.category !== categoryFilter) return false;

      // Search query
      if (searchQuery.trim()) {
        // review of #406 (U21): codes are shown in Persian digits, so a code typed in Persian digits is found too
        const q = normalizeSearchText(searchQuery);
        const has = (text: string) => normalizeSearchText(text).includes(q);
        const codeMatch = has(summary.itemCode);
        const nameMatch = has(summary.itemName);
        const catMatch = has(summary.category);
        const resMatch = summary.reservations.some(r => has(r.sourceRef) || has(r.sourceTitle) || has(r.buyerOrCustomer));
        return codeMatch || nameMatch || catMatch || resMatch;
      }

      return true;
    });
  }, [data, searchQuery, sourceFilter, categoryFilter]);

  // Filtered Ledger Entries
  const filteredLedgerEntries = useMemo(() => {
    if (!data?.allReservationEntries) return [];

    return data.allReservationEntries.filter(entry => {
      // Source filter check
      if (sourceFilter === 'proforma' && entry.sourceType !== 'proforma') return false;
      if (sourceFilter === 'project' && entry.sourceType !== 'project') return false;

      // Category filter
      if (categoryFilter !== 'all' && entry.category !== categoryFilter) return false;

      // Search query
      if (searchQuery.trim()) {
        const q = normalizeSearchText(searchQuery);
        return [entry.itemCode, entry.itemName, entry.sourceRef, entry.sourceTitle, entry.buyerOrCustomer, entry.category]
          .some(text => normalizeSearchText(text).includes(q));
      }

      return true;
    });
  }, [data, searchQuery, sourceFilter, categoryFilter]);

  // v9.0.402 (TD-828): a real xlsx file with a Persian name and Jalali date, rows built in lib/inventory/reservedItemsExport
  const handleExportExcel = async () => {
    if (!data) return;
    try {
      const rows = activeTab === 'items'
        ? reservedItemSummaryRows(filteredItemSummaries, showCost)
        : reservationEntryRows(filteredLedgerEntries, showCost, value => formatPersianDate(value, { englishDigits: true }));
      await downloadSheet(rows, activeTab === 'items' ? 'خلاصه کالاها' : 'ریز رزروها', reservedItemsExportFileName(getTodayJalaliDate()));
      toast.success('فایل اکسل اقلام رزروشده دریافت شد.');
    } catch {
      toast.error(EXPORT_FAILED_MESSAGE);
    }
  };

  const handlePrint = () => {
    window.print();
  };

  if (loadError && !loading) {
    return (
      <div className="p-6 max-w-7xl mx-auto">
        <ErrorStateView
          title="گزارش اقلام رزروی ساخته نشد"
          description="رزروها خوانده نشد و هیچ عددی نشان داده نمی‌شود تا رزرو صفر به جای خطا دیده نشود. دوباره تلاش کنید؛ اگر خطا ماند، به مدیر سامانه خبر دهید."
          error={loadError}
          onRetry={() => loadReport()}
        />
      </div>
    );
  }

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-6">
      <ReportPrintHeader
        wide
        title="گزارش اقلام رزروی انبار"
        meta={[
          ['بخش', activeTab === 'items' ? 'خلاصه به تفکیک کالا' : 'دفتر ریز پرونده‌های رزرو'],
          ['منبع رزرو', SOURCE_LABELS[sourceFilter]],
          ...(categoryFilter !== 'all' ? [['دسته‌بندی', categoryFilter] as [string, string]] : []),
          ...(searchQuery.trim() ? [['فقط ردیف‌های', `«${searchQuery.trim()}»`] as [string, string]] : []),
        ]}
      />
      {/* Header Bar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-white p-6 rounded-3xl border border-slate-200 shadow-sm print:hidden">
        <div className="flex items-center gap-3.5">
          <div className="w-12 h-12 rounded-2xl bg-amber-50 text-amber-600 flex items-center justify-center border border-amber-200 shadow-sm shrink-0">
            <Lock size={26} />
          </div>
          <div>
            <h1 className="text-xl font-black text-slate-900">گزارش اقلام رزروی انبار</h1>
            <p className="text-xs text-slate-500 mt-1">
              مدیریت و نظارت یکپارچه بر کالاهای رزرو شده در پیش‌فاکتورها و کنترل پروژه‌های فعال
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 print:hidden">
          <button
            onClick={() => loadReport()}
            disabled={loading}
            className="flex items-center gap-2 px-3.5 py-2.5 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-bold transition-all cursor-pointer"
            title="به‌روزرسانی اطلاعات"
          >
            <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
            <span>به‌روزرسانی</span>
          </button>
          <button
            onClick={() => void handleExportExcel()}
            className="flex items-center gap-2 px-3.5 py-2.5 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-bold transition-all cursor-pointer"
          >
            <Download size={15} />
            <span>خروجی اکسل</span>
          </button>
          <button
            onClick={handlePrint}
            className="flex items-center gap-2 px-3.5 py-2.5 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-bold transition-all shadow-sm cursor-pointer"
          >
            <Printer size={15} />
            <span>چاپ گزارش</span>
          </button>
        </div>
      </div>

      {/* KPI Cards Summary */}
      <div className={`grid grid-cols-1 sm:grid-cols-2 ${showCost ? 'lg:grid-cols-5' : 'lg:grid-cols-4'} gap-4`}>
        <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-xs flex flex-col justify-between">
          <div className="flex items-center justify-between mb-3">
            <span className="text-xs font-bold text-slate-500">تنوع اقلام رزروی</span>
            <div className="w-9 h-9 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center">
              <Package size={18} />
            </div>
          </div>
          <div>
            <div className="text-2xl font-black text-slate-900">
              {data ? formatPersianNumber(data.summaryMetrics.totalReservedItemsCount) : '۰'}
            </div>
            <span className="text-[11px] text-slate-400 mt-1 inline-block">کالای دارای رزرو فعال</span>
          </div>
        </div>

        <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-xs flex flex-col justify-between">
          <div className="flex items-center justify-between mb-3">
            <span className="text-xs font-bold text-slate-500">حجم کل رزرو</span>
            <div className="w-9 h-9 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center">
              <Layers size={18} />
            </div>
          </div>
          <div>
            <div className="text-2xl font-black text-slate-900">
              {data ? formatPersianNumber(data.summaryMetrics.totalReservedQty) : '۰'}
            </div>
            <span className="text-[11px] text-slate-400 mt-1 inline-block">مجموع تعداد واحد اقلام</span>
          </div>
        </div>

        {showCost && (
        <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-xs flex flex-col justify-between">
          <div className="flex items-center justify-between mb-3">
            <span className="text-xs font-bold text-slate-500">بهای تمام‌شده رزرو</span>
            <div className="w-9 h-9 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center">
              <DollarSign size={18} />
            </div>
          </div>
          <div>
            <div className="text-lg font-black text-slate-900 truncate" title={data ? rial.amount(data.summaryMetrics.totalReservedCost ?? 0) : '۰'}>
              {data ? rial.amount(data.summaryMetrics.totalReservedCost ?? 0) : '۰'}
            </div>
            <span className="text-[11px] text-slate-400 mt-1 inline-block">مقدار رزرو × میانگین موزون بها</span>
          </div>
        </div>
        )}

        <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-xs flex flex-col justify-between">
          <div className="flex items-center justify-between mb-3">
            <span className="text-xs font-bold text-slate-500">رزرو پیش‌فاکتورها</span>
            <div className="w-9 h-9 rounded-xl bg-purple-50 text-purple-600 flex items-center justify-center">
              <FileOutput size={18} />
            </div>
          </div>
          <div>
            <div className="text-2xl font-black text-purple-700">
              {data ? formatPersianNumber(data.summaryMetrics.proformaReservationsCount) : '۰'}
            </div>
            <span className="text-[11px] text-slate-400 mt-1 inline-block">مورد در پیش‌فاکتورهای باز</span>
          </div>
        </div>

        <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-xs flex flex-col justify-between">
          <div className="flex items-center justify-between mb-3">
            <span className="text-xs font-bold text-slate-500">رزرو کنترل پروژه</span>
            <div className="w-9 h-9 rounded-xl bg-cyan-50 text-cyan-600 flex items-center justify-center">
              <ShoppingCart size={18} />
            </div>
          </div>
          <div>
            <div className="text-2xl font-black text-cyan-700">
              {data ? formatPersianNumber(data.summaryMetrics.projectReservationsCount) : '۰'}
            </div>
            <span className="text-[11px] text-slate-400 mt-1 inline-block">مورد در پروژه‌های فعال</span>
          </div>
        </div>
      </div>

      {/* Filter and Tab Section */}
      <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs space-y-4 print:hidden">
        <div className="flex flex-col md:flex-row items-center justify-between gap-4">
          {/* Tabs */}
          <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-xl w-full md:w-auto">
            <button
              onClick={() => setActiveTab('items')}
              className={`flex-1 md:flex-initial px-4 py-2 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                activeTab === 'items'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              خلاصه تجمیعی به تفکیک کالا ({formatPersianNumber(filteredItemSummaries.length)})
            </button>
            <button
              onClick={() => setActiveTab('ledger')}
              className={`flex-1 md:flex-initial px-4 py-2 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                activeTab === 'ledger'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              دفتر ریز پرونده‌های رزرو ({formatPersianNumber(filteredLedgerEntries.length)})
            </button>
          </div>

          {/* Search Box */}
          <div className="relative w-full md:w-72">
            <Search size={16} className="absolute right-3.5 top-3 text-slate-400" />
            <input
              type="text"
              placeholder="جست‌وجو کالا، شماره پیش‌فاکتور یا پروژه..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pr-10 pl-4 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all"
            />
          </div>
        </div>

        {/* Dropdown Filters */}
        <div className="flex flex-wrap items-center gap-3 pt-3 border-t border-slate-100">
          <div className="flex items-center gap-2 text-xs text-slate-500 font-bold">
            <Filter size={14} />
            <span>شرط‌های جست‌وجو:</span>
          </div>

          {/* Source Filter */}
          <select
            value={sourceFilter}
            onChange={(e) => setSourceFilter(e.target.value as any)}
            className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium text-slate-700 focus:outline-none cursor-pointer"
          >
            {Object.entries(SOURCE_LABELS).map(([source, label]) => <option key={source} value={source}>{label}</option>)}
          </select>

          {/* Category Filter */}
          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium text-slate-700 focus:outline-none cursor-pointer"
          >
            <option value="all">تمام دسته‌بندی‌ها</option>
            {categoriesList.map(cat => (
              <option key={cat} value={cat}>{cat}</option>
            ))}
          </select>

          {(searchQuery || sourceFilter !== 'all' || categoryFilter !== 'all') && (
            <button
              onClick={() => {
                setSearchQuery('');
                setSourceFilter('all');
                setCategoryFilter('all');
              }}
              className="text-xs text-rose-600 hover:text-rose-700 font-bold underline cursor-pointer mr-auto"
            >
              پاک کردن شرط‌ها
            </button>
          )}
        </div>
      </div>

      {/* Main Content Area: a refresh keeps the rows on screen (the button spins); only the first read shows the spinner */}
      {loading && !data ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-12 text-center">
          <div className="w-8 h-8 border-2 border-blue-600 border-t-transparent rounded-full animate-spin mx-auto mb-3" />
          <p className="text-xs text-slate-500 font-semibold">در حال محاسبه و استخراج اقلام رزروی...</p>
        </div>
      ) : activeTab === 'items' ? (
        /* TAB 1: Item Summaries View */
        <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-right text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-bold">
                <tr>
                  <th className="p-3.5">کد کالا</th>
                  <th className="p-3.5">نام و مشخصات کالا</th>
                  <th className="p-3.5">دسته‌بندی</th>
                  <th className="p-3.5 text-center">موجودی کل انبار</th>
                  <th className="p-3.5 text-center">رزرو پیش‌فاکتور</th>
                  <th className="p-3.5 text-center">رزرو پروژه</th>
                  <th className="p-3.5 text-center">مجموع رزرو</th>
                  <th className="p-3.5 text-center">موجودی آزاد (قابل خروج)</th>
                  {showCost && <th className="p-3.5 text-left">{`بهای تمام‌شده رزرو (${curLbl})`}</th>}
                  <th className="p-3.5 text-center print:hidden">جزئیات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-slate-700">
                {filteredItemSummaries.length === 0 ? (
                  <tr>
                    <td colSpan={columnCount} className="p-8 text-center text-slate-400">
                      هیچ کالای رزرو شده‌ای متناسب با شرط‌های انتخابی یافت نشد.
                    </td>
                  </tr>
                ) : (
                  filteredItemSummaries.map((summary) => {
                    // v9.0.374 (TD-822): each summary is one item, keyed by its id
                    const rowKey = summary.itemId ? `id:${summary.itemId}` : `code:${summary.itemCode}`;
                    const isExpanded = expandedItemCode === rowKey;
                    return (
                      <React.Fragment key={rowKey}>
                        <tr className={`hover:bg-slate-50 transition-colors ${isExpanded ? 'bg-amber-50/40' : ''}`}>
                          <td className="p-3.5 font-mono font-bold text-slate-900">
                            <CodeText value={summary.itemCode} fallback="---" />
                          </td>
                          <td className="p-3.5 font-bold text-slate-800">
                            {summary.itemName}
                          </td>
                          <td className="p-3.5">
                            <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-600 text-[11px]">
                              {summary.category}
                            </span>
                          </td>
                          <td className="p-3.5 text-center font-bold">
                            {formatPersianNumber(summary.currentStock)} {summary.unit}
                          </td>
                          <td className="p-3.5 text-center font-bold text-purple-700">
                            {summary.proformaReservedQty > 0 ? (
                              <span className="px-2 py-0.5 rounded-lg bg-purple-50 border border-purple-200">
                                {formatPersianNumber(summary.proformaReservedQty)} {summary.unit}
                              </span>
                            ) : (
                              <span className="text-slate-300">-</span>
                            )}
                          </td>
                          <td className="p-3.5 text-center font-bold text-cyan-700">
                            {summary.projectReservedQty > 0 ? (
                              <span className="px-2 py-0.5 rounded-lg bg-cyan-50 border border-cyan-200">
                                {formatPersianNumber(summary.projectReservedQty)} {summary.unit}
                              </span>
                            ) : (
                              <span className="text-slate-300">-</span>
                            )}
                          </td>
                          <td className="p-3.5 text-center font-black text-amber-700">
                            <span className="px-2.5 py-1 rounded-xl bg-amber-100 border border-amber-200 shadow-2xs">
                              🔒 {formatPersianNumber(summary.totalReservedQty)} {summary.unit}
                            </span>
                          </td>
                          <td className="p-3.5 text-center font-bold">
                            <span className={`px-2.5 py-1 rounded-xl border ${
                              summary.availableStock > 0 
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200' 
                                : 'bg-rose-50 text-rose-700 border-rose-200'
                            }`}>
                              {formatPersianNumber(summary.availableStock)} {summary.unit}
                            </span>
                          </td>
                          {showCost && (
                            <td className="p-3.5 text-left font-mono font-bold text-slate-900">
                              {rial.number(summary.totalReservedCost ?? 0)}
                            </td>
                          )}
                          <td className="p-3.5 text-center print:hidden">
                            <button
                              onClick={() => setExpandedItemCode(isExpanded ? null : rowKey)}
                              className="p-1.5 rounded-lg border border-slate-200 hover:bg-slate-100 text-slate-600 transition-colors cursor-pointer"
                              title={isExpanded ? "بستن جزئیات" : "مشاهده ریز رزروها"}
                            >
                              {isExpanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                            </button>
                          </td>
                        </tr>

                        {/* Expandable Rows Details */}
                        {isExpanded && (
                          <tr className="bg-amber-50/30 print:bg-transparent">
                            <td colSpan={columnCount} className="p-4 border-t border-amber-100">
                              <div className="bg-white p-4 rounded-xl border border-amber-200 space-y-3 shadow-xs">
                                <h4 className="font-bold text-slate-800 text-xs flex items-center gap-2">
                                  <Lock size={14} className="text-amber-600" />
                                  <span>ریز منابع رزرو کننده کالای «{summary.itemName}»:</span>
                                </h4>
                                <div className="overflow-x-auto">
                                  <table className="w-full text-right text-[11px]">
                                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                                      <tr>
                                        <th className="p-2">منبع رزرو</th>
                                        <th className="p-2">کد / مرجع</th>
                                        <th className="p-2">عنوان / خریدار</th>
                                        <th className="p-2 text-center">مقدار رزرو</th>
                                        {showCost && <th className="p-2 text-left">{`بهای تمام‌شده (${curLbl})`}</th>}
                                        <th className="p-2 text-center">تاریخ</th>
                                        <th className="p-2 text-center print:hidden">عملیات</th>
                                      </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-100">
                                      {summary.reservations.map(res => (
                                        <tr key={res.id} className="hover:bg-slate-50">
                                          <td className="p-2">
                                            <span className={`px-2 py-0.5 rounded-md font-bold text-[10px] ${
                                              res.sourceType === 'proforma' 
                                                ? 'bg-purple-100 text-purple-800' 
                                                : 'bg-cyan-100 text-cyan-800'
                                            }`}>
                                              {res.sourceLabel}
                                            </span>
                                          </td>
                                          <td className="p-2 font-mono font-bold">{res.sourceRef}</td>
                                          <td className="p-2 font-semibold text-slate-800">{res.sourceTitle}</td>
                                          <td className="p-2 text-center font-bold text-amber-700">
                                            {formatPersianNumber(res.reservedQty)} {res.unit}
                                          </td>
                                          {showCost && <td className="p-2 text-left font-mono">{rial.number(res.totalCost ?? 0)}</td>}
                                          <td className="p-2 text-center text-slate-500">{formatPersianDate(res.date)}</td>
                                          <td className="p-2 text-center print:hidden">
                                            <ReservationSourceLink entry={res} />
                                          </td>
                                        </tr>
                                      ))}
                                    </tbody>
                                  </table>
                                </div>
                              </div>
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
      ) : (
        /* TAB 2: Flat Ledger View */
        <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-right text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-bold">
                <tr>
                  <th className="p-3.5">نوع منبع</th>
                  <th className="p-3.5">کد / مرجع</th>
                  <th className="p-3.5">عنوان مرجع / خریدار</th>
                  <th className="p-3.5">کد کالا</th>
                  <th className="p-3.5">نام کالا</th>
                  <th className="p-3.5">دسته‌بندی</th>
                  <th className="p-3.5 text-center">مقدار رزرو</th>
                  {showCost && <th className="p-3.5 text-left">{`بهای تمام‌شده (${curLbl})`}</th>}
                  <th className="p-3.5 text-center">تاریخ</th>
                  <th className="p-3.5 text-center print:hidden">لینک مستند</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-slate-700">
                {filteredLedgerEntries.length === 0 ? (
                  <tr>
                    <td colSpan={columnCount} className="p-8 text-center text-slate-400">
                      هیچ پرونده رزروی متناسب با شرط‌ها یافت نشد.
                    </td>
                  </tr>
                ) : (
                  filteredLedgerEntries.map((entry) => (
                    <tr key={entry.id} className="hover:bg-slate-50 transition-colors">
                      <td className="p-3.5">
                        <span className={`px-2.5 py-1 rounded-lg font-bold text-[10px] ${
                          entry.sourceType === 'proforma' 
                            ? 'bg-purple-100 text-purple-800 border border-purple-200' 
                            : 'bg-cyan-100 text-cyan-800 border border-cyan-200'
                        }`}>
                          {entry.sourceLabel}
                        </span>
                      </td>
                      <td className="p-3.5 font-mono font-bold text-slate-900">
                        {entry.sourceRef}
                      </td>
                      <td className="p-3.5 font-bold text-slate-800">
                        {entry.sourceTitle}
                      </td>
                      <td className="p-3.5 font-mono text-slate-600">
                        <CodeText value={entry.itemCode} />
                      </td>
                      <td className="p-3.5 font-bold text-slate-900">
                        {entry.itemName}
                      </td>
                      <td className="p-3.5 text-slate-500">
                        {entry.category}
                      </td>
                      <td className="p-3.5 text-center font-bold text-amber-700">
                        <span className="px-2 py-0.5 rounded-lg bg-amber-50 border border-amber-200">
                          {formatPersianNumber(entry.reservedQty)} {entry.unit}
                        </span>
                      </td>
                      {showCost && (
                        <td className="p-3.5 text-left font-mono font-bold text-slate-900">
                          {rial.number(entry.totalCost ?? 0)}
                        </td>
                      )}
                      <td className="p-3.5 text-center text-slate-500">
                        {formatPersianDate(entry.date)}
                      </td>
                      <td className="p-3.5 text-center print:hidden">
                        <ReservationSourceLink entry={entry} />
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
