import { useMemo, useState } from 'react';
import type { User } from '../../types';
import { errorMessageOf, formatPersianCode } from '../../utils';
import {
  auditCategories,
  bookStockMoved,
  buildAuditPayload,
  countOnRow,
  filterAuditItems,
  invalidAuditCounts,
  reviewRowsOf,
  summarizeAudit,
  withPhysicalStock,
  type AuditedItemsMap,
  type AuditItemRow,
  type AuditSummary,
} from '../../lib/inventoryAudit/auditSheet';
import { AUDIT_SHEET_PAGE_SIZE } from '../../lib/inventoryAudit/auditSheetPage';
import type { AuditSheetSource } from './useAuditSheetPage';
import { useInventoryAuditSave } from './useInventoryAuditSave';

/** کد خطای ۴۰۹ سرور وقتی موجودی دفتری برگه پس از بارگذاری تغییر کرده است (TD-480، ت۷ الف) */
const STALE_BOOK_STOCK_CODE = 'AUDIT_BOOK_STOCK_CHANGED';

/**
 * برگه شمارش انبارگردانی: مقادیر شمارش‌شده، خلاصه تأیید و ثبت نهایی.
 * اقلام از کش React Query می‌آیند و مقدار شمارش‌شده هر کالا روی آن‌ها سوار می‌شود؛ تایپ در برگه دیگر درخواستی به سرور نمی‌فرستد.
 *
 * v12: the count is blind and has two steps. While counting, the sheet shows a page of items without their book stock. «پایان
 * شمارش» reads the book stock of the counted items again and opens the review: the differences, and the items that moved since
 * they were counted, whose count is typed again or confirmed before the document is recorded.
 */
interface AuditSheetDeps {
  source: AuditSheetSource;
  /** کد انبار شمارش */
  selectedLocation: string;
  /** نام انبار شمارش برای متن‌ها */
  locationLabel: string;
  nextRef: string;
  user: User | null | undefined;
  onLocationChange: (code: string) => void;
}

export function useAuditSheet({ source, selectedLocation, locationLabel, nextRef, user, onLocationChange }: AuditSheetDeps) {
  const { search, category } = source;
  const [notes, setNotes] = useState('');
  const [auditedItemsMap, setAuditedItemsMap] = useState<AuditedItemsMap>({});
  /** the counted items with the book stock of the end of the count; null while counting */
  const [review, setReview] = useState<AuditItemRow[] | null>(null);
  const [reviewPage, setReviewPage] = useState(1);
  const [finishing, setFinishing] = useState(false);
  // V10-3.4: خلاصه شمارش برای مودال تأیید پیش از ثبت نهایی انبارگردانی
  const [pendingAuditSummary, setPendingAuditSummary] = useState<AuditSummary | null>(null);
  // v9.0.56 (TD-484): انبار تازه‌ای که کاربر انتخاب کرده و منتظر تأیید پاک شدن شمارش‌های برگه است
  const [pendingLocation, setPendingLocation] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const saveMutation = useInventoryAuditSave();

  // v12 (request 7): the unit a count is typed in is chosen before the count too, so it is kept beside the counted items
  const [countUnits, setCountUnits] = useState<Record<number, string>>({});
  const items = useMemo(
    () => withPhysicalStock(review ?? source.rows, auditedItemsMap).map(i => (countUnits[i.id] ? { ...i, enteredUnit: countUnits[i.id] } : i)),
    [review, source.rows, auditedItemsMap, countUnits],
  );
  const reviewed = useMemo(() => (review ? filterAuditItems(items, category, search) : []), [review, items, category, search]);
  const reviewPages = Math.max(1, Math.ceil(reviewed.length / AUDIT_SHEET_PAGE_SIZE));
  const shownReviewPage = Math.min(reviewPage, reviewPages);

  /** item id → the book stock its count was typed beside, for the counted items that moved since */
  const movedItems = useMemo(() => {
    const moved: Record<number, number> = {};
    for (const row of review ?? []) {
      const counted = auditedItemsMap[row.id];
      if (counted && bookStockMoved(counted, row)) moved[row.id] = counted.system_stock_computed;
    }
    return moved;
  }, [review, auditedItemsMap]);

  const clearFilters = () => {
    source.setSearch('');
    source.setCategory('');
  };

  const clearCounts = () => {
    setAuditedItemsMap({});
    setCountUnits({});
    setPendingAuditSummary(null);
    setReview(null);
  };

  const handlePhysicalChange = (itemId: number, value: string) => {
    const targetItem = items.find(i => i.id === itemId);
    if (!targetItem) return;
    const updatedItem = { ...targetItem, physical_stock: value };
    setAuditedItemsMap(prev => {
      if (value.trim() === '') {
        const copy = { ...prev };
        delete copy[itemId];
        return copy;
      }
      return { ...prev, [itemId]: updatedItem };
    });
  };

  const handleCountUnitChange = (itemId: number, enteredUnit: string) => {
    setCountUnits(prev => ({ ...prev, [itemId]: enteredUnit }));
    setAuditedItemsMap(prev => (prev[itemId] ? { ...prev, [itemId]: { ...prev[itemId], enteredUnit: enteredUnit || undefined } } : prev));
  };

  /** The count of an item that moved since is right for the book stock of now */
  const handleConfirmMoved = (itemId: number) => {
    const row = review?.find(r => r.id === itemId);
    if (!row) return;
    setAuditedItemsMap(prev => (prev[itemId] ? { ...prev, [itemId]: countOnRow(prev[itemId], row) } : prev));
  };

  /** The counted items, or null with its reason when there is none or one is not a number */
  const countedList = (counted: AuditedItemsMap) => {
    const list = Object.values(counted);
    if (list.length === 0) {
      setErrorMsg('هیچ کالایی جهت ثبت انبارگردانی مقداردهی نشده است.');
      return null;
    }
    // v10.0.19 (D-11): شماری که عدد نیست هرگز صفر شمرده و ثبت نمی‌شود
    const invalid = invalidAuditCounts(list);
    if (invalid.length > 0) {
      setErrorMsg(`شمار این کالاها عدد نیست: ${invalid.map(i => i.name || i.code).join('، ')}`);
      return null;
    }
    return list;
  };

  const readReview = async (counted: AuditedItemsMap) => {
    setFinishing(true);
    try {
      const fresh = await source.readRows(Object.keys(counted).map(Number));
      setReview(reviewRowsOf(counted, fresh));
      setReviewPage(1);
      clearFilters();
      return true;
    } catch (err: unknown) {
      setErrorMsg(errorMessageOf(err) || 'موجودی دفتری کالاهای شمرده‌شده خوانده نشد؛ دوباره تلاش کنید.');
      return false;
    } finally {
      setFinishing(false);
    }
  };

  const handleFinishCount = () => {
    setSuccessMsg(null);
    if (!countedList(auditedItemsMap)) return;
    setErrorMsg(null);
    void readReview(auditedItemsMap);
  };

  const handleBackToCount = () => {
    setReview(null);
    setErrorMsg(null);
    clearFilters();
  };

  const switchLocation = (code: string) => {
    clearCounts();
    setErrorMsg(null);
    setSuccessMsg(null);
    onLocationChange(code);
  };

  /** v9.0.56 (TD-484): شمارش‌های یک انبار هرگز برای انبار دیگر فرستاده نمی‌شوند؛ اگر شمارشی وارد شده، اول تأیید */
  const requestLocationChange = (code: string) => {
    if (code === selectedLocation) return;
    if (Object.keys(auditedItemsMap).length === 0) {
      switchLocation(code);
      return;
    }
    setPendingLocation(code);
  };

  const confirmLocationChange = () => {
    if (pendingLocation === null) return;
    const code = pendingLocation;
    setPendingLocation(null);
    switchLocation(code);
  };

  const handleSubmitAudit = () => {
    if (!review) return;
    const list = countedList(auditedItemsMap);
    if (!list) return;
    if (Object.keys(movedItems).length > 0) {
      setErrorMsg('موجودی دفتری بعضی کالاها در طول شمارش تغییر کرده است. شمار آن‌ها را دوباره بنویسید یا تأیید کنید.');
      return;
    }
    setErrorMsg(null);
    // V10-3.4: نمایش مودال تأیید — ثبت واقعی فقط پس از تأیید کاربر
    setPendingAuditSummary(summarizeAudit(list));
  };

  /** V10-3.4: اجرای ثبت نهایی پس از تأیید در مودال خلاصه */
  const confirmSubmitAudit = () => {
    if (!pendingAuditSummary || pendingAuditSummary.list.length === 0) return;
    setErrorMsg(null);
    setSuccessMsg(null);
    const payload = buildAuditPayload(pendingAuditSummary.list, { location: selectedLocation, locationLabel, notes, user });
    saveMutation.mutate(payload, {
      onSuccess: (created) => {
        // v9.0.327 (TD-783): شماره‌ای که سرور ذخیره کرد، نه شماره پیشنهادی برگه
        setSuccessMsg(`سند انبارگردانی با شماره ${formatPersianCode(created?.refNumber || nextRef)} با موفقیت ثبت و موجودی انبار به‌روزرسانی شد.`);
        clearCounts();
        clearFilters();
        setNotes('');
      },
      onError: (err) => {
        setErrorMsg(errorMessageOf(err) || 'خطا در ثبت سند انبارگردانی');
        // ت۷ الف: موجودی دفتری پس از بارگذاری تغییر کرده؛ مودال بسته و موجودی تازه کالاهای شمرده‌شده دوباره خوانده می‌شود
        // (شمارش‌های واردشده می‌مانند تا کاربر آن‌ها را با موجودی تازه بسنجد)
        if ((err as { code?: unknown } | null)?.code === STALE_BOOK_STOCK_CODE) {
          setPendingAuditSummary(null);
          void readReview(auditedItemsMap);
        }
      },
    });
  };

  return {
    notes,
    setNotes,
    searchQuery: search,
    setSearchQuery: source.setSearch,
    categoryFilter: category,
    setCategoryFilter: source.setCategory,
    categories: review ? auditCategories(items) : source.categories,
    reviewing: review !== null,
    filteredItems: review ? reviewed.slice((shownReviewPage - 1) * AUDIT_SHEET_PAGE_SIZE, shownReviewPage * AUDIT_SHEET_PAGE_SIZE) : items,
    pager: review
      ? { page: shownReviewPage, totalPages: reviewPages, total: reviewed.length, limit: AUDIT_SHEET_PAGE_SIZE, onPage: setReviewPage }
      : source.pager,
    auditedItemsMap,
    movedItems,
    finishing,
    submitting: saveMutation.isPending,
    errorMsg,
    successMsg,
    pendingAuditSummary,
    cancelPendingAudit: () => setPendingAuditSummary(null),
    pendingLocation,
    requestLocationChange,
    confirmLocationChange,
    cancelLocationChange: () => setPendingLocation(null),
    handlePhysicalChange,
    handleCountUnitChange,
    handleConfirmMoved,
    handleFinishCount,
    handleBackToCount,
    handleSubmitAudit,
    confirmSubmitAudit,
  };
}
