import React, { useState, useRef, useMemo } from 'react';
import toast from 'react-hot-toast';
import { itemImportOutcome } from '../../lib/items/itemImportOutcome';
import { fetchJson } from '../../api';
import { formatPersianNumber, errorMessageOf } from '../../utils';
import { Category, Item } from '../../types';
import { PreviewRow, ImportResult, PreviewFilterMode } from './types';
import { validateExcelRows, ParsedExcelItem } from './excelImportValidation';
import { exportCompleteExcel, downloadExcelTemplate } from './excelExportHelpers';
import { importFailureMessage } from './importFailureMessage';
import { searchMatches } from '../../lib/search/searchText';
import { itemImportPreviewCounts } from '../../lib/items/itemImportPreview';
import { importFileBody, isBlockedRow, previewRowProblems, useItemImportPreview } from './useItemImportPreview';

export function useUnifiedExcelImport({
  typeFilter = '',
  onSuccess,
  onClose
}: {
  typeFilter?: 'product' | 'raw_material' | '';
  onSuccess: () => void;
  onClose: () => void;
}) {
  const [step, setStep] = useState<'upload' | 'preview' | 'result'>('upload');
  const [isExporting, setIsExporting] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  const [isLoadingMetadata, setIsLoadingMetadata] = useState(false);

  const [categories, setCategories] = useState<Category[]>([]);
  const [existingItems, setExistingItems] = useState<Item[]>([]);
  const [previewRows, setPreviewRows] = useState<PreviewRow[]>([]);
  const [filterMode, setFilterMode] = useState<PreviewFilterMode>('all');
  /** v12 full review, package 5: the stock of existing items changes only when the user asks for it, file by file */
  const [applyStock, setApplyStock] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [importResult, setImportResult] = useState<ImportResult | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  // v10.0.220 (OBS-R1-78): دریافت داده‌های پایه با بستن پنجره یا انتخاب پرونده تازه لغو می‌شود
  const metadataAbortRef = useRef<AbortController | null>(null);

  const { preview, previewError, retryPreview } = useItemImportPreview(previewRows, typeFilter, applyStock, step === 'preview');
  const serverRows = useMemo(() => new Map((preview?.rows ?? []).map((r, i) => [i, r])), [preview]);

  const filteredPreviewRows = useMemo(() => previewRows.filter((r) => {
    if (!searchMatches(searchQuery, r.name, r.code, r.category)) return false;
    const server = serverRows.get(r.index);
    if (filterMode === 'issues') return previewRowProblems(r, server).length > 0;
    return filterMode === 'all' || (server?.changes.length ?? 0) > 0;
  }), [previewRows, serverRows, filterMode, searchQuery]);

  const handleResetModal = () => {
    metadataAbortRef.current?.abort();
    metadataAbortRef.current = null;
    setIsLoadingMetadata(false);
    setStep('upload');
    setPreviewRows([]);
    setImportResult(null);
    setSearchQuery('');
    setFilterMode('all');
    setApplyStock(false);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleClose = () => {
    handleResetModal();
    onClose();
  };

  const handleDownloadExport = async () => {
    setIsExporting(true);
    try {
      await exportCompleteExcel(typeFilter);
    } catch (err) {
      toast.error('خطا در دریافت خروجی اکسل: ' + (errorMessageOf(err) || 'خطای شبکه'));
    } finally {
      setIsExporting(false);
    }
  };

  const handleDownloadTemplate = async () => {
    try {
      await downloadExcelTemplate();
    } catch (err) {
      toast.error('خطا در دانلود الگوی اکسل: ' + errorMessageOf(err));
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    metadataAbortRef.current?.abort();
    const controller = new AbortController();
    metadataAbortRef.current = controller;
    const { signal } = controller;
    setIsLoadingMetadata(true);
    try {
      const [catsRes, itemsRes] = await Promise.all([
        fetchJson('/categories', { signal }),
        fetchJson('/items?limit=0', { signal })
      ]);
      if (signal.aborted) return;

      const loadedCats: Category[] = Array.isArray(catsRes) ? catsRes : (catsRes?.data && Array.isArray(catsRes.data) ? catsRes.data : []);
      const loadedItems: Item[] = Array.isArray(itemsRes) ? itemsRes : (itemsRes?.data && Array.isArray(itemsRes.data) ? itemsRes.data : []);
      setCategories(loadedCats);
      setExistingItems(loadedItems);

      const reader = new FileReader();
      // v10.0.220 (OBS-R1-78): پرونده‌ای که خوانده نشود پیام می‌دهد و پنجره در حال بارگذاری نمی‌ماند
      reader.onerror = () => {
        if (signal.aborted) return;
        toast.error('پرونده اکسل خوانده نشد؛ دوباره انتخابش کنید.');
        setIsLoadingMetadata(false);
      };
      reader.onload = async (evt) => {
        if (signal.aborted) return;
        try {
          const xlsx = await import('xlsx');
          const bstr = evt.target?.result;
          const wb = xlsx.read(bstr, { type: 'binary' });
          const ws = wb.Sheets[wb.SheetNames[0]];
          const rawRows = xlsx.utils.sheet_to_json<Record<string, unknown>>(ws);

          if (!rawRows || rawRows.length === 0) {
            toast.error('فایل اکسل خالی است یا قالب آن پشتیبانی نمی‌شود.');
            setIsLoadingMetadata(false);
            return;
          }

          const parsedList: ParsedExcelItem[] = rawRows.map((row, idx) => ({
            index: idx,
            // the library leaves out empty rows and keeps each row's place in the sheet (0-based) here
            sheetRow: Number((row as { __rowNum__?: number }).__rowNum__ ?? idx + 1) + 1,
            raw: row,
            code: String(row['کد کالا'] || row['کد'] || row['code'] || row['Code'] || '').trim(),
            name: String(row['نام محصول'] || row['نام کالا'] || row['نام'] || row['name'] || row['Name'] || '').trim(),
            category: String(row['دسته‌بندی'] || row['دسته'] || row['category'] || '').trim(),
            type: String(row['نوع کالا'] || row['نوع'] || row['type'] || '').trim()
          }));

          const validated = validateExcelRows(parsedList, loadedCats, loadedItems, typeFilter);
          setPreviewRows(validated);
          setStep('preview');
          toast.success(`${formatPersianNumber(validated.length)} ردیف آماده بررسی و ثبت است.`);
        } catch (err) {
          toast.error('خطا در خواندن فایل اکسل: ' + errorMessageOf(err));
        } finally {
          setIsLoadingMetadata(false);
        }
      };

      reader.readAsBinaryString(file);
    } catch (err) {
      if (signal.aborted) return;
      toast.error('خطا در دریافت اطلاعات پایه سامانه: ' + errorMessageOf(err));
      setIsLoadingMetadata(false);
    }
  };

  const handleCellEdit = (index: number, field: 'code' | 'name' | 'category', value: string) => {
    setPreviewRows(prev => {
      const updated = prev.map(r => {
        if (r.index === index) {
          const newRaw = { ...r.raw };
          if (field === 'code') newRaw['کد کالا'] = value;
          if (field === 'name') newRaw['نام محصول'] = value;
          if (field === 'category') newRaw['دسته‌بندی'] = value;

          return { ...r, raw: newRaw, [field]: value };
        }
        return r;
      });

      return validateExcelRows(updated, categories, existingItems, typeFilter);
    });
  };

  const handleConfirmImport = async () => {
    if (!preview) return;
    setIsImporting(true);
    setImportResult(null);

    try {
      const res = await fetchJson('/items/unified-import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...importFileBody(previewRows), typeFilter, applyStock, previewed: preview.rows.map(r => r.fingerprint) })
      });

      if (res && res.success) {
        const result = {
          createdCount: res.createdCount || 0,
          updatedCount: res.updatedCount || 0,
          unchangedCount: res.unchangedCount || 0,
          pricesCount: res.pricesCount || 0,
          errors: Array.isArray(res.errors) ? res.errors : []
        };
        setImportResult(result);
        setStep('result');
        // v10.0.82 (TD-1139): a row error is never reported as a plain success
        const outcome = itemImportOutcome(result);
        if (outcome.tone === 'success') toast.success(outcome.message);
        else if (outcome.tone === 'error') toast.error(outcome.message);
        else toast(outcome.message, { icon: '⚠️' });
        onSuccess();
      } else {
        // v10.0.220 (OBS-R1-78): پاسخ ناموفق بی‌پیام نمی‌ماند
        toast.error(importFailureMessage(res));
      }
    } catch (err) {
      toast.error('خطا در ورود اطلاعات: ' + (errorMessageOf(err) || 'خطای غیرمنتظره'));
    } finally {
      setIsImporting(false);
    }
  };

  return {
    step,
    setStep,
    isExporting,
    isImporting,
    isLoadingMetadata,
    previewRows,
    filteredPreviewRows,
    filterMode,
    setFilterMode,
    searchQuery,
    setSearchQuery,
    importResult,
    fileInputRef,
    applyStock,
    setApplyStock,
    preview,
    previewError,
    retryPreview,
    serverRows,
    counts: itemImportPreviewCounts(preview),
    blockedCount: previewRows.filter(isBlockedRow).length,
    problemCount: previewRows.filter(r => previewRowProblems(r, serverRows.get(r.index)).length > 0).length,
    handleClose,
    handleResetModal,
    handleDownloadExport,
    handleDownloadTemplate,
    handleFileChange,
    handleCellEdit,
    handleConfirmImport
  };
}
