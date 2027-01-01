import React, { useEffect, useState, useRef, lazy, Suspense } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { UnsavedPriceEditsBar } from '../components/pricing/UnsavedPriceEditsBar';
import { fetchJson } from '../api';
import { toast } from 'react-hot-toast';
import { Item } from '../types';
import { 
  Search, Save, LayoutGrid, List,
  Download, Upload, AlertCircle, Check, RefreshCw, FileSpreadsheet, Tag
} from 'lucide-react';
import { 
  cn, 
  formatPersianNumber, 
  getTodayIsoDate,
  getStrategyCanonicalKey,
  formatStrategyDisplayTitle,
  errorMessageOf,
  codeInText,
} from '../utils';
import { useSearch } from '../SearchContext';
import { useHasPermission } from '../contexts/AuthContext';
import { QUERY_KEYS } from '../lib/queryKeys';
import PriceHistoryModal from '../components/pricing/PriceHistoryModal';
import { PriceSaveDialog, type PriceStart } from '../components/pricing/PriceSaveDialog';
import { PricingGridView, PricingTableView } from '../components/pricing/PricingViews';
import { ReadNotice } from '../components/common/ListState';
import { knownCount, readStateOf } from '../lib/readState';
// v10.0.219 (OBS-R1-79): کتابخانه اکسل و پنجره جامع اکسل فقط هنگام نیاز بارگذاری می‌شوند
const UnifiedExcelModal = lazy(() => import('../components/UnifiedExcelModal'));
import { buildQuickPriceUpdates } from '../lib/items/quickPriceImport';
import { priceFieldText, priceSaveUpdates, type PriceFieldEdit, type PriceSaveUpdate } from '../lib/items/priceInput';
import { PRICE_START_MESSAGE, type PriceHistoryRow } from '../lib/items/priceTimeline';
import { pricesSavedMessage, type PriceSaveCounts } from '../lib/items/priceStartMessages';
import { ITEM_WAC_COLUMN, priceExportCells } from '../lib/items/excelPriceColumns';
import { priceMarginPercent } from '../lib/items/priceMargin';
import { PRICING_PAGE_SIZE, pricingPageUrl, type PricingPage, type PricingPageQuery, type PricingPagePrice } from '../lib/items/pricingPage';
import { DECIMAL_INPUT_MAX_SCALE, DECIMAL_INPUT_MAX_WHOLE_DIGITS } from '../lib/numericInput';

/** the saved price of a list among the prices of one item */
const savedPriceOf = (itemPrices: PricingPagePrice[] | undefined, title: string) =>
  itemPrices?.find(p => getStrategyCanonicalKey(p.title) === getStrategyCanonicalKey(title));

export default function PricingPage() {
  // v9.0.209 (O14): ورود سریع، فیلدهای قیمت و ذخیره فقط با مجوز مسیرهای ذخیره قیمت سرور، نه نقش «viewer»
  const canEditPrices = useHasPermission('products.edit_price');
  const { searchQuery: search, debouncedSearchQuery, setSearchQuery: setSearch } = useSearch();
  const [tab, setTab] = useState<'product'|'raw_material'>('product');
  const [selectedCategory, setSelectedCategory] = useState('');
  const [priceFilter, setPriceFilter] = useState<'all' | 'missing_price' | 'has_price'>('all');
  const [viewMode, setViewMode] = useState<'grid' | 'table'>('grid');
  const [showExcelModal, setShowExcelModal] = useState(false);
  
  const [currentPage, setCurrentPage] = useState(1);

  const excelInputRef = useRef<HTMLInputElement>(null);

  // V9 Phase 5.1: مهاجرت به React Query — چهار منبع داده در کوئری‌های مستقل با کش
  const queryClient = useQueryClient();

  // V4 Phase 6.2 (U-1): ریست صفحه با debouncedSearchQuery
  useEffect(() => {
    setCurrentPage(1);
  }, [debouncedSearchQuery, tab, selectedCategory, priceFilter]);
  
  const [historyItem, setHistoryItem] = useState<Item | null>(null);
  const [historyData, setHistoryData] = useState<PriceHistoryRow[]>([]);
  const [correctingHistory, setCorrectingHistory] = useState(false);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [historyStrategyFilter, setHistoryStrategyFilter] = useState<string>('all');
  
  // State for tracking un-saved local inputs: itemId -> { canonicalKey: { title: string, price: string, currency: string } }
  const [localEdits, setLocalEdits] = useState<Record<number, Record<string, { title: string; price: string; currency: string }>>>({});
  const [savingId, setSavingId] = useState<number | null>(null);
  const [isSavingAll, setIsSavingAll] = useState<boolean>(false);
  /** edits waiting for their start day; `itemId` null saves every edit of the page */
  const [pendingSave, setPendingSave] = useState<{ itemId: number | null; updates: PriceSaveUpdate[] } | null>(null);

  // v10.0.219 (OBS-R1-79): یک صفحه از کالاها با قیمت‌ها و فهرست‌های قیمتشان از سرور؛ پالایش، شمارش و صفحه‌بندی در سرور
  const pageQueryInput: PricingPageQuery = {
    type: tab, search: debouncedSearchQuery, category: selectedCategory, priceFilter, page: currentPage, limit: PRICING_PAGE_SIZE,
  };
  const pageQueryKey = [...QUERY_KEYS.items.list({ scope: 'pricing-page', ...pageQueryInput }), 'pricing-page'];
  const pageQuery = useQuery<PricingPage>({
    queryKey: pageQueryKey,
    queryFn: ({ signal }) => fetchJson(pricingPageUrl(pageQueryInput), { signal }),
    staleTime: 30 * 1000,
    gcTime: 30 * 60 * 1000,
    refetchOnWindowFocus: false,
    placeholderData: prev => prev,
  });

  const categoriesQuery = useQuery<any[]>({
    queryKey: QUERY_KEYS.categories.list('all'),
    queryFn: async ({ signal }) => {
      const cats = await fetchJson('/categories', { signal });
      return Array.isArray(cats) ? cats : [];
    },
    staleTime: 5 * 60 * 1000,
    gcTime: 30 * 60 * 1000,
    refetchOnWindowFocus: false,
  });

  const items = pageQuery.data?.data ?? [];
  const categories = categoriesQuery.data ?? [];
  const prices = pageQuery.data?.prices ?? {};
  const pageRead = readStateOf(pageQuery);
  const strategies = (pageQuery.data?.strategies ?? []).map(formatStrategyDisplayTitle).filter(Boolean);
  const totalItems = pageQuery.data?.total ?? 0;
  const totalPages = pageQuery.data?.totalPages ?? 1;

  /** همه کالاهای پالایش جاری (یا همه کالاهای این نوع) با قیمت‌هایشان، برای خروجی و ورود سریع اکسل */
  const fetchAllForExcel = (filtered: boolean): Promise<PricingPage> => fetchJson(pricingPageUrl(filtered
    ? { ...pageQueryInput, all: true }
    : { type: tab, all: true }));

  const loadData = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.items.all }),
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.prices.all }),
      queryClient.invalidateQueries({ queryKey: QUERY_KEYS.categories.all }),
    ]);
  };

  // Get effective price and currency for an item and strategy
  const getFieldValue = (itemId: number, strategyTitle: string): { price: string; currency: string } => {
    const targetCanonical = getStrategyCanonicalKey(strategyTitle);

    // Check local unsaved edits first
    const itemEdits = localEdits[itemId];
    if (itemEdits) {
      for (const [key, val] of Object.entries(itemEdits)) {
        if (getStrategyCanonicalKey(key) === targetCanonical) {
          const editVal = val as { title: string; price: string; currency: string };
          return { price: editVal.price, currency: editVal.currency || 'IRR' };
        }
      }
    }

    // Check existing prices loaded from DB
    const existing = savedPriceOf(prices[itemId], strategyTitle);

    if (existing) {
      return {
        price: priceFieldText(existing.price),
        currency: existing.currency || 'IRR'
      };
    }

    return {
      price: '',
      currency: 'IRR'
    };
  };

  const handlePriceChange = (itemId: number, strategyTitle: string, newPrice: string, currentCurrency?: string) => {
    const cleanTitle = formatStrategyDisplayTitle(strategyTitle);
    const canKey = getStrategyCanonicalKey(cleanTitle);
    const current = getFieldValue(itemId, cleanTitle);

    setLocalEdits(prev => ({
      ...prev,
      [itemId]: {
        ...(prev[itemId] || {}),
        [canKey]: {
          title: cleanTitle,
          price: newPrice,
          currency: currentCurrency || current.currency || 'IRR'
        }
      }
    }));
  };

  const handleCurrencyChange = (itemId: number, strategyTitle: string, newCurrency: string, currentPrice?: string) => {
    const cleanTitle = formatStrategyDisplayTitle(strategyTitle);
    const canKey = getStrategyCanonicalKey(cleanTitle);
    const current = getFieldValue(itemId, cleanTitle);

    setLocalEdits(prev => ({
      ...prev,
      [itemId]: {
        ...(prev[itemId] || {}),
        [canKey]: {
          title: cleanTitle,
          price: currentPrice !== undefined ? currentPrice : current.price,
          currency: newCurrency
        }
      }
    }));
  };

  /** today's and the coming prices of one item, read again without moving the item out of the filtered page */
  const refreshItemPrices = async (itemId: number) => {
    const [currentPrices, history] = await Promise.all([fetchJson(`/items/${itemId}/prices`), fetchJson(`/items/${itemId}/prices/history`)]);
    const upcoming = Array.isArray(history) ? (history as PriceHistoryRow[]).filter(h => h.status === 'upcoming').reverse().map(h => ({ ...h, itemId })) : [];
    queryClient.setQueryData<PricingPage>(pageQueryKey, (prev) => prev && ({
      ...prev,
      prices: { ...prev.prices, [itemId]: Array.isArray(currentPrices) ? currentPrices : [] },
      upcoming: { ...prev.upcoming, [itemId]: upcoming },
    }));
    // the invoice form keeps the prices it read
    await queryClient.invalidateQueries({ queryKey: QUERY_KEYS.prices.all });
  };

  /** after a saved change: a failed reading is not reported as a failed save */
  const readAgain = async (read: () => Promise<unknown>) => {
    try {
      await read();
    } catch {
      toast.error('تغییر ثبت شد، ولی قیمت‌ها دوباره خوانده نشد؛ صفحه را تازه کنید.');
    }
  };

  const dropEdits = (itemId: number) => setLocalEdits((prev) => {
    const next = { ...prev };
    delete next[itemId];
    return next;
  });

  const handleSaveItemPrices = async (itemId: number) => {
    const itemLocal = localEdits[itemId] || {};
    // v9.0.176 (TD-657): خانه خالی حذف صریح است و عدد نامعتبر فرستاده نمی‌شود (پیش‌تر صفر می‌رفت و قیمت پاک می‌شد)
    const edits: PriceFieldEdit[] = [];
    for (const st of strategies) {
      const cleanTitle = formatStrategyDisplayTitle(st);
      const fieldEdit = itemLocal[getStrategyCanonicalKey(cleanTitle)];
      if (fieldEdit !== undefined) edits.push({ title: cleanTitle, price: fieldEdit.price, currency: fieldEdit.currency || 'IRR' });
    }
    const { updates, errors } = priceSaveUpdates(edits.map(edit => ({ itemId, edit })));
    if (errors.length > 0) {
      toast.error(errors[0]);
      return;
    }
    if (updates.length > 0) {
      setPendingSave({ itemId, updates });
      return;
    }
    setSavingId(itemId);
    try {
      await refreshItemPrices(itemId);
      dropEdits(itemId);
      toast.success('قیمت‌های این کالا به‌روز شد.');
    } catch (err) {
      toast.error(errorMessageOf(err) || 'خطا در خواندن قیمت‌ها');
    } finally {
      setSavingId(null);
    }
  };

  const handleSaveAllLocalEdits = () => {
    const { updates, errors } = priceSaveUpdates(Object.entries(localEdits).flatMap(([itemIdStr, stMap]) =>
      Number(itemIdStr) ? Object.values(stMap).map(edit => ({ itemId: Number(itemIdStr), edit })) : []));

    if (errors.length > 0) {
      toast.error(errors.length > 1 ? `${errors[0]} (و ${formatPersianNumber(errors.length - 1)} خانه دیگر)` : errors[0]);
      return;
    }
    if (updates.length === 0) {
      toast('هیچ تغییر ذخیره‌نشده‌ای وجود ندارد.');
      return;
    }
    setPendingSave({ itemId: null, updates });
  };

  /** v12 (request 25): the edits are saved once their start day is chosen */
  const savePending = async (start: PriceStart) => {
    if (!pendingSave) return;
    const { itemId, updates } = pendingSave;
    setSavingId(itemId);
    setIsSavingAll(itemId === null);
    try {
      const saved: PriceSaveCounts = await fetchJson('/items/prices/batch-update', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ updates: updates.map(u => ({ ...u, ...start })) })
      });
      setPendingSave(null);
      if (itemId === null) setLocalEdits({});
      else dropEdits(itemId);
      if (start.effectiveFrom) toast.success(pricesSavedMessage(saved, start.effectiveFrom, getTodayIsoDate()));
      else if (itemId === null) toast.success(`تمام تغییرات قیمت (${formatPersianNumber(updates.length)} مورد) با موفقیت ذخیره گردید.`);
      else toast.success('قیمت‌های این کالا با موفقیت ذخیره شدند.');
      await readAgain(() => (itemId === null ? loadData() : refreshItemPrices(itemId)));
    } catch (err) {
      toast.error(errorMessageOf(err) || 'خطا در ذخیره قیمت‌ها');
    } finally {
      setSavingId(null);
      setIsSavingAll(false);
    }
  };

  // Dedicated Fast Excel Export
  const handleExportExcel = async () => {
    try {
      const [xlsx, all] = await Promise.all([import('xlsx'), fetchAllForExcel(true)]);
      const allStrategies = all.strategies.map(formatStrategyDisplayTitle).filter(Boolean);
      const exportData = all.data.map(item => {
        const row: Record<string, any> = {
          'کد کالا': item.code,
          'نام کالا': item.name,
          'دسته‌بندی': item.category || '-',
          'نوع کالا': item.type === 'product' ? 'محصول نهایی' : 'ماده اولیه',
          'موجودی کل': item.current_stock || 0,
          'واحد شمارش': item.unit || 'عدد',
          [ITEM_WAC_COLUMN]: item.weighted_average_cost || 0,
        };

        // v9.0.207 (O12): ارز هر فهرست در ستون خودش؛ ورود سریع همان ستون را می‌خواند
        // v12 (request 26): the price as it is stored, never an edit not saved yet, so the file read back changes no price
        Object.assign(row, priceExportCells(allStrategies, title => savedPriceOf(all.prices[item.id], title)));
        return row;
      });

      const ws = xlsx.utils.json_to_sheet(exportData);
      const wb = xlsx.utils.book_new();
      const sheetTitle = tab === 'product' ? 'قیمت_محصولات' : 'قیمت_مواد_اولیه';
      xlsx.utils.book_append_sheet(wb, ws, sheetTitle);
      xlsx.writeFile(wb, `${sheetTitle}.xlsx`);
      toast.success('فایل اکسل قیمت‌ها با موفقیت دانلود شد.');
    } catch (err) {
      console.error(err);
      toast.error('خطا در ایجاد فایل اکسل: ' + errorMessageOf(err));
    }
  };

  // Dedicated Fast Excel Import
  const handleImportExcel = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    // v10.0.220 (OBS-R1-78): پرونده‌ای که خوانده نشود پیام می‌دهد
    reader.onerror = () => {
      toast.error('پرونده اکسل خوانده نشد؛ دوباره انتخابش کنید.');
      if (e.target) e.target.value = '';
    };
    reader.onload = async (evt) => {
      try {
        const [xlsx, all] = await Promise.all([import('xlsx'), fetchAllForExcel(false)]);
        const bstr = evt.target?.result;
        const wb = xlsx.read(bstr, { type: 'binary' });
        const wsName = wb.SheetNames[0];
        const ws = wb.Sheets[wsName];
        const rawData = xlsx.utils.sheet_to_json<any>(ws);

        if (!rawData || rawData.length === 0) {
          toast.error('فایل اکسل خالی است یا قالب آن خوانده نشد.');
          return;
        }

        // v9.0.152 (TD-647): فقط ستون‌های فهرست‌های قیمت تنظیم‌شده؛ ستون دیگرِ «قیمت …» نادیده گرفته و گزارش می‌شود
        const { updates, unknownColumns, invalidCells, invalidStarts } = buildQuickPriceUpdates(rawData, all.data, all.strategies.map(formatStrategyDisplayTitle).filter(Boolean));
        if (unknownColumns.length > 0) {
          toast.error(`این ستون‌ها نه فهرست قیمت تنظیم‌شده‌اند و نه «از تاریخ»، و نادیده گرفته شدند: ${unknownColumns.join('، ')}`);
        }
        // v9.0.176 (TD-657): قیمت صفر، منفی یا نامعتبر و ارز ناشناخته فرستاده نمی‌شوند و گزارش می‌شوند
        if (invalidCells.length > 0) {
          const sample = invalidCells.slice(0, 3).map(c => `${codeInText(c.code)} «${c.title}»: ${c.value} ${c.currency}`).join('، ');
          // v11 phase 6.3b: the message names the bound of a price (14 whole digits, 4 decimals, v11 phase 6.1a)
          toast.error(`${formatPersianNumber(invalidCells.length)} قیمت عدد بزرگ‌تر از صفر (حداکثر ${formatPersianNumber(DECIMAL_INPUT_MAX_WHOLE_DIGITS)} رقم صحیح و ${formatPersianNumber(DECIMAL_INPUT_MAX_SCALE)} رقم اعشار) یا ارز پشتیبانی‌شده نداشت و ثبت نشد: ${sample}`);
        }

        if (invalidStarts.length > 0) {
          toast.error(`${PRICE_START_MESSAGE}. قیمت ${formatPersianNumber(invalidStarts.length)} ردیف ثبت نشد: ${invalidStarts.slice(0, 3).join('، ')}`);
        }

        if (updates.length === 0) {
          if (invalidStarts.length === 0) toast.error('هیچ کالایی مطابقت پیدا نکرد یا ستون‌های قیمت اکسل شناسایی نشدند.');
          return;
        }

        const res = await fetchJson('/items/prices/batch-update', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ updates })
        });

        // v12 (request 26): it said every price of the file was updated, also when none differed from the saved one
        const changed = Number(res.changed ?? updates.length);
        toast.success(changed === 0
          ? `هر ${formatPersianNumber(updates.length)} قیمت خوانده‌شده از فایل با قیمت ذخیره‌شده یکی بود و چیزی عوض نشد.`
          : updates.some(u => u.effectiveFrom)
            // v12 (request 25): a dated price may start before a later one or on a coming day
            ? `${formatPersianNumber(changed)} قیمت از ${formatPersianNumber(updates.length)} قیمت خوانده‌شده از فایل با تاریخ شروع خودش ثبت شد؛ قیمت امروز ${formatPersianNumber(Number(res.current ?? 0))} فهرست عوض شد.`
            : `${formatPersianNumber(changed)} قیمت از ${formatPersianNumber(updates.length)} قیمت خوانده‌شده از فایل عوض شد.`);
        await loadData();
      } catch (err: any) {
        console.error(err);
        toast.error('خطا در پردازش فایل اکسل: ' + (err.message || 'قالب نامعتبر'));
      } finally {
        if (e.target) e.target.value = '';
      }
    };
    reader.readAsBinaryString(file);
  };

  // v10.0.220 (OBS-R1-78): تاریخچه قیمت کالای پیشین با باز شدن کالای دیگر یا بستن پنجره لغو می‌شود و پاسخ دیررس نمی‌نشیند
  const historyAbortRef = useRef<AbortController | null>(null);
  useEffect(() => () => historyAbortRef.current?.abort(), []);
  const handleOpenHistory = async (item: Item) => {
    historyAbortRef.current?.abort();
    const controller = new AbortController();
    historyAbortRef.current = controller;
    setHistoryItem(item);
    setLoadingHistory(true);
    setHistoryData([]);
    setHistoryStrategyFilter('all');
    try {
      const data = await fetchJson(`/items/${item.id}/prices/history`, { signal: controller.signal });
      if (controller.signal.aborted) return;
      setHistoryData(Array.isArray(data) ? data : []);
    } catch (err) {
      if (controller.signal.aborted) return;
      toast.error(errorMessageOf(err) || 'خطا در دریافت تاریخچه قیمت');
    }
    setLoadingHistory(false);
  };
  const closeHistory = () => {
    historyAbortRef.current?.abort();
    setHistoryItem(null);
    setLoadingHistory(false);
  };
  /** v12 (request 25): a correction of the history, then the history and the prices of the item read again */
  const correctHistory = async (row: PriceHistoryRow, action: 'start-day' | 'withdraw', body: object, done: string): Promise<boolean> => {
    if (!historyItem) return false;
    const opened = historyAbortRef.current;
    setCorrectingHistory(true);
    try {
      const { currentChanged } = await fetchJson<{ currentChanged?: boolean }>(`/items/${historyItem.id}/prices/${row.id}/${action}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      toast.success(currentChanged ? `${done}؛ قیمت امروز «${formatStrategyDisplayTitle(row.title)}» هم عوض شد.` : `${done}؛ قیمت امروز عوض نشد.`);
      await readAgain(async () => {
        const [data] = await Promise.all([fetchJson(`/items/${historyItem.id}/prices/history`), refreshItemPrices(historyItem.id)]);
        if (!opened?.signal.aborted) setHistoryData(Array.isArray(data) ? data : []);
      });
      return true;
    } catch (err) {
      toast.error(errorMessageOf(err) || 'اصلاح قیمت انجام نشد');
      return false;
    } finally {
      setCorrectingHistory(false);
    }
  };

  // Calculate profit margin % relative to WAC
  const getMarginBadge = (priceStr: string, currency: string, wacNum?: number) => {
    const margin = priceMarginPercent(priceStr, currency, wacNum);
    if (margin === null) return null;

    if (margin > 0) {
      return (
        <span className="text-[10px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 rounded dir-ltr shrink-0" title="حاشیه سود نسبت به قیمت خرید">
          +{formatPersianNumber(margin)}٪ سود
        </span>
      );
    } else if (margin < 0) {
      return (
        <span className="text-[10px] font-bold text-rose-700 bg-rose-50 border border-rose-200 px-1.5 py-0.5 rounded dir-ltr shrink-0" title="قیمت زیر قیمت تمام‌شده خرید است!">
          {formatPersianNumber(Math.abs(margin))}٪ زیان
        </span>
      );
    } else {
      return (
        <span className="text-[10px] font-bold text-amber-700 bg-amber-50 border border-amber-200 px-1.5 py-0.5 rounded dir-ltr shrink-0">
          سربرسر (۰٪)
        </span>
      );
    }
  };

  const totalLocalEditsCount = Object.values(localEdits).reduce<number>((sum, map) => sum + Object.keys(map).length, 0);

  return (
    <div className="flex flex-col h-full bg-slate-50/50 space-y-6 p-4 md:p-6 max-w-[1700px] mx-auto text-right font-farsi">
      <ReadNotice read={pageRead} title="کالاها و فهرست‌های قیمت از سرور خوانده نشد" />
      {/* Top Header Banner */}
      <div className="bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 text-white rounded-2xl p-6 shadow-lg relative overflow-hidden shrink-0">
        <div className="absolute top-0 left-0 w-64 h-64 bg-indigo-500/10 rounded-full blur-3xl pointer-events-none" />
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 relative z-10">
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 bg-indigo-600/30 border border-indigo-400/30 rounded-2xl flex items-center justify-center text-amber-400 shadow-inner shrink-0">
              <Tag size={26} />
            </div>
            <div className="min-w-0">
              <h1 className="text-xl font-black text-white flex items-center gap-2">
                مدیریت و تعیین قیمت کالاها
              </h1>
              <p className="text-xs text-slate-300 mt-1 wrap-anywhere">
                تعیین سطوح و سیاست‌های قیمتی ({strategies.join('، ')})، ورود/خروج اکسل و ثبت چند ارزی
              </p>
            </div>
          </div>
          
          <div className="flex flex-wrap gap-2.5 items-center">
            {/* Tab Switcher */}
            <div className="flex bg-slate-800/80 backdrop-blur-xs p-1 rounded-xl border border-slate-700/80">
              <button 
                onClick={() => setTab('product')} 
                className={cn("px-4 py-2 rounded-lg text-xs font-bold transition-all cursor-pointer", tab === 'product' ? "bg-blue-600 text-white shadow-md shadow-blue-600/30" : "text-slate-300 hover:text-white")}
              >
                محصولات نهایی
              </button>
              <button 
                onClick={() => setTab('raw_material')} 
                className={cn("px-4 py-2 rounded-lg text-xs font-bold transition-all cursor-pointer", tab === 'raw_material' ? "bg-blue-600 text-white shadow-md shadow-blue-600/30" : "text-slate-300 hover:text-white")}
              >
                مواد اولیه
              </button>
            </div>

            {/* Fast Excel Export & Import */}
            <button
              onClick={handleExportExcel}
              className="text-xs bg-slate-800 hover:bg-slate-700 text-slate-200 hover:text-white font-bold px-3 py-2.5 rounded-xl border border-slate-700 transition-all flex items-center gap-1.5 shadow-sm cursor-pointer"
              title="خروجی سریع اکسل قیمت‌های فعلی"
            >
              <Download size={15} className="text-emerald-400" />
              خروجی اکسل قیمت‌ها
            </button>

            {canEditPrices && (
              <label title="ستون اختیاری «از تاریخ» روز شروع قیمت‌های هر ردیف است؛ خالی یعنی از امروز" className="text-xs bg-slate-800 hover:bg-slate-700 text-slate-200 hover:text-white font-bold px-3 py-2.5 rounded-xl border border-slate-700 transition-all flex items-center gap-1.5 shadow-sm cursor-pointer">
                <Upload size={15} className="text-blue-400" />
                ورود سریع اکسل قیمت
                <input
                  ref={excelInputRef}
                  type="file"
                  accept=".xlsx, .xls"
                  className="hidden"
                  onChange={handleImportExcel}
                />
              </label>
            )}

            {/* Unified Excel Button */}
            <button
              onClick={() => setShowExcelModal(true)}
              className="text-xs bg-emerald-700 hover:bg-emerald-600 text-white font-bold px-4 py-2.5 rounded-xl transition-all flex items-center gap-1.5 shadow-md shadow-emerald-600/20 active:scale-95 cursor-pointer"
              title="مدیریت پیشرفته اکسل، ورود و خروجی قیمت‌ها و محصولات"
            >
              <FileSpreadsheet size={16} />
              مدیریت جامع اکسل
            </button>
          </div>
        </div>

        {/* Stats Summary row in Hero */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5 mt-5 pt-5 border-t border-slate-800/80">
          <div className="bg-slate-800/50 backdrop-blur-xs border border-slate-700/60 rounded-xl p-3 flex items-center gap-3">
            <span className="text-xs text-slate-400 font-medium">کل اقلام فهرست:</span>
            <strong className="text-sm font-black text-white font-mono">{knownCount(pageRead, totalItems)} مورد</strong>
          </div>

          <div className="bg-slate-800/50 backdrop-blur-xs border border-slate-700/60 rounded-xl p-3 flex items-center gap-3">
            <span className="text-xs text-slate-400 font-medium">سیاست‌های قیمتی فعال:</span>
            {/* a price list name may be one long word: it breaks inside the card, on a phone too */}
            <strong className="min-w-0 wrap-anywhere text-sm font-black text-indigo-300">{knownCount(pageRead, strategies.length)} سطح{strategies.length > 0 && ` (${strategies.join('، ')})`}</strong>
          </div>

          {totalLocalEditsCount > 0 ? (
            <div className="bg-amber-500/20 border border-amber-500/40 rounded-xl p-3 flex items-center gap-2">
              <AlertCircle size={16} className="text-amber-400 shrink-0" />
              <span className="text-xs text-amber-200 font-bold">
                {formatPersianNumber(totalLocalEditsCount)} تغییر ذخیره‌نشده در فرم
              </span>
            </div>
          ) : (
            <div className="bg-slate-800/50 backdrop-blur-xs border border-slate-700/60 rounded-xl p-3 flex items-center gap-2">
              <Check size={16} className="text-emerald-400 shrink-0" />
              <span className="text-xs text-slate-300">همه قیمت‌ها با پایگاه داده همگام هستند</span>
            </div>
          )}
        </div>
      </div>

      {/* Search & Filter Toolbar */}
      <div className="p-3 bg-white rounded-2xl border border-slate-200 shadow-sm flex flex-col md:flex-row justify-between items-center gap-3 shrink-0">
        <div className="flex flex-wrap items-center gap-2 w-full md:w-auto">
          {/* Search Box */}
          <div className="relative w-full sm:w-64">
            <Search className="absolute right-3 top-2.5 text-slate-400" size={15} />
            <input 
              type="text" 
              placeholder="جست‌وجو بر اساس نام یا کد..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full pl-3 pr-9 py-1.5 rounded-xl border text-xs focus:outline-none focus:ring-1 focus:ring-blue-500 bg-slate-50 hover:bg-white"
            />
          </div>
          
          {/* Category Select */}
          <select
            value={selectedCategory}
            onChange={(e) => setSelectedCategory(e.target.value)}
            className="w-40 py-1.5 px-2.5 rounded-xl border text-xs focus:outline-none focus:ring-1 focus:ring-blue-500 bg-slate-50 hover:bg-white"
          >
            <option value="">همه دسته‌بندی‌ها</option>
            {categories.filter(c => c.type === tab).map((c, idx) => (
              <option key={`cat-pricing-${c.id || idx}-${idx}`} value={c.name}>{c.name}</option>
            ))}
          </select>

          {/* Missing Price Filter */}
          <select
            value={priceFilter}
            onChange={(e) => setPriceFilter(e.target.value as any)}
            className="w-44 py-1.5 px-2.5 rounded-xl border text-xs focus:outline-none focus:ring-1 focus:ring-blue-500 bg-slate-50 hover:bg-white font-bold text-slate-700"
          >
            <option value="all">همه اقلام</option>
            <option value="missing_price">اقلام فاقد قیمت کامل ⚠️</option>
            <option value="has_price">اقلام دارای قیمت کامل ✅</option>
          </select>
        </div>
        
        {/* Layout Toggle & Batch Save Button */}
        <div className="flex items-center gap-3 w-full md:w-auto justify-between md:justify-end">
          {totalLocalEditsCount > 0 && (
            <button
              onClick={handleSaveAllLocalEdits}
              disabled={isSavingAll}
              className="bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold px-3 py-1.5 rounded-xl transition-all shadow-xs flex items-center gap-1.5 animate-bounce"
            >
              {isSavingAll ? <RefreshCw size={14} className="animate-spin" /> : <Save size={14} />}
              ذخیره یکجای {formatPersianNumber(totalLocalEditsCount)} تغییر
            </button>
          )}

          <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-xl border border-slate-200">
            <button 
              onClick={() => setViewMode('grid')}
              className={cn("p-1.5 rounded-lg transition-all cursor-pointer", viewMode === 'grid' ? "bg-white text-slate-900 shadow-xs font-bold" : "text-slate-500 hover:text-slate-700")}
              title="نمایش کارتی"
            >
              <LayoutGrid size={15} />
            </button>
            <button 
              onClick={() => setViewMode('table')}
              className={cn("p-1.5 rounded-lg transition-all cursor-pointer", viewMode === 'table' ? "bg-white text-slate-900 shadow-xs font-bold" : "text-slate-500 hover:text-slate-700")}
              title="نمایش جدولی"
            >
              <List size={15} />
            </button>
          </div>
        </div>
      </div>

      {/* Main Content Area */}
      <div className="flex-1 overflow-auto pb-16">
        {viewMode === 'grid' ? (
          <PricingGridView
            items={items}
            strategies={strategies}
            upcoming={pageQuery.data?.upcoming ?? {}}
            localEdits={localEdits}
            savingId={savingId}
            canEditPrices={canEditPrices}
            getFieldValue={getFieldValue}
            handlePriceChange={handlePriceChange}
            handleCurrencyChange={handleCurrencyChange}
            getMarginBadge={getMarginBadge}
            handleSaveItemPrices={handleSaveItemPrices}
            handleOpenHistory={handleOpenHistory}
            formatStrategyDisplayTitle={formatStrategyDisplayTitle}
            getStrategyCanonicalKey={getStrategyCanonicalKey}
          />
        ) : (
          /* Table View */
          <PricingTableView
            items={items}
            strategies={strategies}
            upcoming={pageQuery.data?.upcoming ?? {}}
            localEdits={localEdits}
            savingId={savingId}
            canEditPrices={canEditPrices}
            getFieldValue={getFieldValue}
            handlePriceChange={handlePriceChange}
            handleCurrencyChange={handleCurrencyChange}
            getMarginBadge={getMarginBadge}
            handleSaveItemPrices={handleSaveItemPrices}
            handleOpenHistory={handleOpenHistory}
            formatStrategyDisplayTitle={formatStrategyDisplayTitle}
            getStrategyCanonicalKey={getStrategyCanonicalKey}
          />
        )}

        {/* Pagination Controls */}
        {totalPages > 1 && (
          <div className="mt-6 flex justify-center items-center gap-2">
            <button
              disabled={currentPage === 1}
              onClick={() => setCurrentPage(prev => prev - 1)}
              className="px-3 py-1.5 border rounded-xl text-xs font-bold disabled:opacity-40 hover:bg-slate-100 cursor-pointer"
            >
              قبلی
            </button>
            <span className="text-xs font-bold text-slate-600">
              صفحه {formatPersianNumber(currentPage)} از {formatPersianNumber(totalPages)}
            </span>
            <button
              disabled={currentPage === totalPages}
              onClick={() => setCurrentPage(prev => prev + 1)}
              className="px-3 py-1.5 border rounded-xl text-xs font-bold disabled:opacity-40 hover:bg-slate-100 cursor-pointer"
            >
              بعدی
            </button>
          </div>
        )}
      </div>

      {/* v10.0.142 (TD-1201): نوار تغییرات ذخیره‌نشده در جریان صفحه، نه روی کارت‌ها */}
      {canEditPrices && (
        <UnsavedPriceEditsBar
          count={totalLocalEditsCount}
          isSaving={isSavingAll}
          onCancel={() => setLocalEdits({})}
          onSaveAll={handleSaveAllLocalEdits}
        />
      )}

      {/* V9 Phase 5.2: مودال تاریخچه قیمت استخراج‌شده */}
      <PriceHistoryModal
        historyItem={historyItem}
        onClose={closeHistory}
        historyData={historyData}
        loadingHistory={loadingHistory}
        strategyFilter={historyStrategyFilter}
        onStrategyFilterChange={setHistoryStrategyFilter}
        getStrategyCanonicalKey={getStrategyCanonicalKey}
        formatStrategyDisplayTitle={formatStrategyDisplayTitle}
        canEdit={canEditPrices}
        correcting={correctingHistory}
        onCorrect={(row, effectiveFrom) => correctHistory(row, 'start-day', { effectiveFrom }, 'تاریخ شروع قیمت اصلاح شد')}
        onWithdraw={row => correctHistory(row, 'withdraw', {}, 'قیمت برداشته شد')}
      />

      {pendingSave && (
        <PriceSaveDialog updates={pendingSave.updates} saving={isSavingAll || savingId !== null} onClose={() => setPendingSave(null)} onSave={savePending} />
      )}


      {showExcelModal && (
        <Suspense fallback={null}>
          <UnifiedExcelModal
            isOpen={showExcelModal}
            onClose={() => setShowExcelModal(false)}
            onSuccess={loadData}
            typeFilter={tab}
            title="مدیریت اکسل قیمت‌گذاری‌ها و کالاها"
          />
        </Suspense>
      )}
    </div>
  );
}
