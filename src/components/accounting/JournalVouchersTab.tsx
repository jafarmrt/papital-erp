import { COST_CENTER_TITLE } from '../../lib/accounting/costCenters';
import React, { useState, useRef, useEffect, useMemo } from 'react';
import { FileText, Plus, Printer, ChevronDown, ChevronRight, CheckCircle2, Clock, Lock, FileCheck, MoreVertical, CheckSquare, GitFork, X } from 'lucide-react';
import { formatPersianNumber, formatPersianDate, formatPersianCode } from '../../utils';
import { CodeText } from '../common/CodeText';
import { useRialDisplay } from '../../hooks/useAppCurrency';
import type { JournalVoucher, Account, Customer, Personnel, FinancialAttachment } from '../../types';
import { VoucherReversalModal } from './VoucherReversalModal';
import { VoucherCorrectionModal } from './VoucherCorrectionModal';
import { FinancialAttachmentBadge } from './FinancialAttachmentBadge';
import { FinancialAttachmentViewerModal } from './FinancialAttachmentViewerModal';
import { WorkflowStepperWidget } from '../workflow/WorkflowStepperWidget';
import ConfirmModal from '../ConfirmModal';
import toast from 'react-hot-toast';
import { VoucherAttachmentThumbnails } from './VoucherAttachmentThumbnails';
import { VoucherListPager, VoucherListToolbar, voucherTypeBadge } from './vouchers/VoucherListToolbar';
import { useVoucherPageQuery } from '../../hooks/accounting/useVoucherQueries';
import { useDebounce } from '../../hooks/useDebounce';
import { EMPTY_VOUCHER_FILTERS, EMPTY_VOUCHER_STATUS_COUNTS, VOUCHER_PAGE_SIZE, type VoucherListFilters } from '../../lib/accounting/voucherList';
import { voucherTypeLabel } from '../../lib/accounting/voucherTypes';
import { voucherConfirmTexts, type VoucherRowAction } from '../../lib/accounting/voucherRowActions';
import { VoucherRowMenu } from './vouchers/VoucherRowMenu';
import { ApproveListDrafts } from './vouchers/ApproveListDrafts';
import { SortDraftNumbers } from './vouchers/SortDraftNumbers';
import { VoucherAwaitingInvoice, VoucherPrimaryActionCell } from './vouchers/VoucherPrimaryActionCell';
import { voucherSourceLabel } from '../../lib/accounting/voucherSource';
import { voucherShownTotal } from '../../lib/accounting/voucherPrintAmounts';
import { isViewerVoucherMaker, voucherMakerName, voucherReferenceText } from '../../lib/accounting/voucherListViewer';
import { useHasPermission, useViewerIdentity } from '../../contexts/AuthContext';
import { RecordAttachmentsButton } from '../attachments/RecordAttachmentsButton';
import { RecordAttachmentsWindow } from '../attachments/RecordAttachmentsWindow';
import { DialogLayer } from '../common/DialogLayer';
import { useAskBeforeClose } from '../../hooks/useAskBeforeClose';
import { ListStateRow } from '../common/ListState';
import { readStateOf } from '../../lib/readState';

interface JournalVouchersTabProps {
  accounts?: Account[];
  customers?: Customer[];
  personnelList?: Personnel[];
  onRefresh: () => void;
  onOpenNewVoucher: () => void;
  onEditVoucher: (voucher: JournalVoucher) => void;
  onDeleteVoucher: (id: number) => Promise<void>;
  onPrintVoucher: (voucher: JournalVoucher) => void;
  onReverseVoucher?: (voucherId: number, reason: string, date: string) => Promise<void>;
  onCorrectVoucher?: (voucherId: number, data: { reason: string; newItems: any[]; newDescription?: string; date?: string }) => Promise<void>;
  onFinalizeVoucher?: (voucherId: number) => Promise<void>;
  onApproveVoucher?: (voucherId: number) => Promise<any>;
  onSetVoucherStatus?: (voucherId: number, status: 'draft' | 'approved' | 'permanent', reason?: string) => Promise<any>;
  onBatchFinalizeVouchers?: (ids: number[]) => Promise<any>;
  onBatchApproveVouchers?: (ids: number[]) => Promise<any>;
  /** v12: the filters of the page address, set when the list opens */
  initialFilters?: VoucherListFilters;
}

export function JournalVouchersTab({
  accounts = [],
  customers = [],
  personnelList = [],
  onRefresh,
  onOpenNewVoucher,
  onEditVoucher,
  onDeleteVoucher,
  onPrintVoucher,
  onReverseVoucher,
  onCorrectVoucher,
  onFinalizeVoucher,
  onApproveVoucher,
  onSetVoucherStatus,
  onBatchFinalizeVouchers,
  onBatchApproveVouchers,
  initialFilters = EMPTY_VOUCHER_FILTERS,
}: JournalVouchersTabProps) {
  const rial = useRialDisplay();
  const shownTotal = (voucher: JournalVoucher) => { const total = voucherShownTotal(voucher); return rial.money(total.amount, total.currency); };
  const viewer = useViewerIdentity();
  // v9.0.115 (TD-565): صفحه، جست‌وجو، نوع، وضعیت و تاریخ به سرور می‌روند و شمارنده‌ها و `total` از سرورند؛
  // پیش‌تر صفحه فقط ۲۰ سند آخر را داشت و همه صافی‌ها و شمارنده‌ها روی همان ۲۰ کار می‌کردند
  const [filters, setFilters] = useState<VoucherListFilters>(initialFilters);
  const [page, setPage] = useState(1);
  const debouncedSearch = useDebounce(filters.search, 350);
  const serverFilters = useMemo(() => ({ ...filters, search: debouncedSearch }), [filters, debouncedSearch]);
  const voucherPageQuery = useVoucherPageQuery(serverFilters, page, VOUCHER_PAGE_SIZE);
  const safeVouchers = useMemo(() => voucherPageQuery.data?.data ?? [], [voucherPageQuery.data]);
  const totalFiltered = voucherPageQuery.data?.total ?? 0;
  const statusCounts = voucherPageQuery.data?.statusCounts ?? EMPTY_VOUCHER_STATUS_COUNTS;
  const vouchersRead = readStateOf(voucherPageQuery);
  const changeFilters = (patch: Partial<VoucherListFilters>) => {
    setFilters(prev => ({ ...prev, ...patch }));
    setPage(1);
  };
  const [expandedVoucherIds, setExpandedVoucherIds] = useState<Record<number, boolean>>({});
  const [openMenuVoucherId, setOpenMenuVoucherId] = useState<number | null>(null);

  // Close dropdown menu on outside click
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (!(e.target as HTMLElement).closest('.voucher-action-menu-container')) {
        setOpenMenuVoucherId(null);
      }
    };
    document.addEventListener('click', handleClickOutside);
    return () => document.removeEventListener('click', handleClickOutside);
  }, []);

  // Reversal & Correction modal state
  const [reversalTargetVoucher, setReversalTargetVoucher] = useState<JournalVoucher | null>(null);
  const [correctionTargetVoucher, setCorrectionTargetVoucher] = useState<JournalVoucher | null>(null);
  const [workflowTargetVoucher, setWorkflowTargetVoucher] = useState<JournalVoucher | null>(null);
  const [workflowNote, setWorkflowNote] = useState('');
  const closeWorkflow = useAskBeforeClose(() => setWorkflowTargetVoucher(null), workflowNote, { open: workflowTargetVoucher !== null });
  const [viewingAttachments, setViewingAttachments] = useState<{ title: string; attachments: FinancialAttachment[] } | null>(null);
  // v11 «افزودن پیوست»: the files window of a voucher, for the holder of the voucher key
  const canWriteVouchers = useHasPermission('accounting.vouchers');
  const [attachmentsOf, setAttachmentsOf] = useState<{ id: number; number: number | string } | null>(null);

  // Multi-select & Batch Operations: انتخاب با وضعیت هر سند نگه داشته می‌شود تا در صفحه‌های دیگر هم بماند
  const [selectedStatuses, setSelectedStatuses] = useState<Record<number, JournalVoucher['status']>>({});
  const [isBatchOperating, setIsBatchOperating] = useState(false);
  const selectedVoucherIds = useMemo(() => Object.keys(selectedStatuses).map(Number), [selectedStatuses]);
  const clearSelection = () => setSelectedStatuses({});
  // وضعیت سند انتخاب‌شده‌ای که در همین صفحه تغییر کرده (تایید یا قطعی تکی) از داده تازه سرور خوانده می‌شود
  useEffect(() => {
    setSelectedStatuses(prev => {
      let changed = false;
      const next = { ...prev };
      for (const v of safeVouchers) {
        if (v.id in next && next[v.id] !== v.status) {
          next[v.id] = v.status;
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [safeVouchers]);

  const selectedDrafts = useMemo(() => selectedVoucherIds.filter(id => selectedStatuses[id] === 'draft'), [selectedVoucherIds, selectedStatuses]);
  const selectedApproved = useMemo(() => selectedVoucherIds.filter(id => selectedStatuses[id] === 'approved'), [selectedVoucherIds, selectedStatuses]);

  const handleSelectAllVisible = (checked: boolean) => {
    setSelectedStatuses(prev => {
      const next = { ...prev };
      for (const v of filteredVouchers) {
        if (checked) next[v.id] = v.status;
        else delete next[v.id];
      }
      return next;
    });
  };

  const handleToggleSelectOne = (voucher: JournalVoucher) => {
    setSelectedStatuses(prev => {
      const next = { ...prev };
      if (voucher.id in next) delete next[voucher.id];
      else next[voucher.id] = voucher.status;
      return next;
    });
  };

  const handleBatchApprove = async () => {
    if (selectedDrafts.length === 0 || !onBatchApproveVouchers || isBatchOperating) return;
    setIsBatchOperating(true);
    try {
      await onBatchApproveVouchers(selectedDrafts);
      clearSelection();
    } catch (err: any) {
      toast.error(err?.message || 'خطا در تأیید گروهی اسناد پیش‌نویس');
    } finally {
      setIsBatchOperating(false);
    }
  };

  const handleBatchFinalize = async () => {
    if (selectedApproved.length === 0 || !onBatchFinalizeVouchers || isBatchOperating) return;
    setIsBatchOperating(true);
    try {
      await onBatchFinalizeVouchers(selectedApproved);
      clearSelection();
    } catch (err: any) {
      toast.error(err?.message || 'خطا در قطعی‌سازی گروهی اسناد');
    } finally {
      setIsBatchOperating(false);
    }
  };

  // دیالوگ تایید یکدست — ConfirmModal استاندارد
  type ConfirmAction = { kind: 'finalize' | 'approve' | 'revert_to_draft' | 'delete'; voucher: JournalVoucher } | null;
  const [confirmAction, setConfirmAction] = useState<ConfirmAction>(null);
  const confirmBusy = useRef(false);

  // one at a time: a second Enter lands on the row's button while the first request runs
  const openConfirm = (action: ConfirmAction) => {
    if (confirmBusy.current) toast('کار سند پیشین هنوز تمام نشده است.');
    else setConfirmAction(action);
  };

  const executeConfirmAction = async () => {
    if (!confirmAction || confirmBusy.current) return;
    confirmBusy.current = true;
    const { kind, voucher } = confirmAction;
    // closed before the request: on a locked day the request asks for a reason, and this window would cover that question
    setConfirmAction(null);
    try {
      if (kind === 'delete') {
        await onDeleteVoucher(voucher.id);
        toast.success('سند حسابداری با موفقیت حذف شد');
      } else if (kind === 'finalize' && onFinalizeVoucher) {
        await onFinalizeVoucher(voucher.id);
      } else if (kind === 'approve' && onApproveVoucher) {
        await onApproveVoucher(voucher.id);
      } else if (kind === 'revert_to_draft' && onSetVoucherStatus) {
        await onSetVoucherStatus(voucher.id, 'draft', 'بازگشت به پیش‌نویس توسط کاربر');
      }
    } catch (err: any) {
      const labels = { finalize: 'قطعی‌سازی', approve: 'تأیید', revert_to_draft: 'بازگشت به پیش‌نویس', delete: 'حذف' } as const;
      toast.error(err?.message || `خطا در ${labels[kind]} سند`);
    } finally {
      confirmBusy.current = false;
    }
  };

  const toggleExpand = (id: number) => {
    setExpandedVoucherIds(prev => ({ ...prev, [id]: !prev[id] }));
  };

  const handleDelete = (voucher: JournalVoucher) => {
    if (voucher.status === 'permanent') {
      toast.error('اسناد دائم و قطعی‌شده قابل حذف مستقیم نیستند. لطفاً از گزینه «صدور سند برگشتی (ابطال سند)» استفاده فرمایید.');
      return;
    }
    if (voucher.status === 'approved') {
      toast.error('اسناد تأییدشده قابل حذف مستقیم نیستند. لطفاً ابتدا سند را به پیش‌نویس برگردانید.');
      return;
    }
    openConfirm({ kind: 'delete', voucher });
  };

  const handleFinalize = (voucher: JournalVoucher) => {
    if (voucher.status === 'permanent') return;
    openConfirm({ kind: 'finalize', voucher });
  };

  const handleApprove = (voucher: JournalVoucher) => {
    if (voucher.status === 'approved' || voucher.status === 'permanent') return;
    openConfirm({ kind: 'approve', voucher });
  };

  const handleRevertToDraft = (voucher: JournalVoucher) => {
    if (voucher.status === 'permanent') {
      toast.error('اسناد دائم و قطعی‌شده قابل تغییر وضعیت نیستند. لطفاً از گزینه «صدور سند برگشتی (ابطال سند)» استفاده فرمایید.');
      return;
    }
    setOpenMenuVoucherId(null);
    openConfirm({ kind: 'revert_to_draft', voucher });
  };

  // v9.0.298 (TD-568): کارهای منوی ردیف از voucherRowActions؛ همان قاعده سرور
  const handleRowAction = (action: VoucherRowAction, voucher: JournalVoucher) => {
    setOpenMenuVoucherId(null);
    if (action === 'edit') onEditVoucher(voucher);
    else if (action === 'delete') handleDelete(voucher);
    else if (action === 'revert_to_draft') handleRevertToDraft(voucher);
    else if (action === 'reverse') setReversalTargetVoucher(voucher);
    else if (action === 'correct') setCorrectionTargetVoucher(voucher);
    else setWorkflowTargetVoucher(voucher);
  };
  const confirmTexts = confirmAction ? voucherConfirmTexts(confirmAction.kind, confirmAction.voucher) : null;

  const statusBadge = (status?: string) => {
    switch (status) {
      case 'permanent':
        return (
          <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
            <Lock className="w-2.5 h-2.5" />
            <span>دائم و قطعی</span>
          </span>
        );
      case 'draft':
        return (
          <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 border border-amber-200 dark:border-amber-800">
            <Clock className="w-2.5 h-2.5" />
            <span>پیش‌نویس</span>
          </span>
        );
      case 'approved':
      default:
        return (
          <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-full bg-blue-100 text-blue-800 dark:bg-blue-950/60 dark:text-blue-300 border border-blue-200 dark:border-blue-800">
            <FileCheck className="w-2.5 h-2.5" />
            <span>تأیید شده</span>
          </span>
        );
    }
  };

  // سرور صافی‌ها را اعمال کرده است؛ جدول همان صفحه را نشان می‌دهد
  const filteredVouchers = safeVouchers;

  return (
    <div className="space-y-6">
      {/* Header Bar */}
      {/* v11 phase 6.3b (U14): on a phone the page title above already names the list, so only the button stays */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 bg-white dark:bg-slate-800 p-3 sm:p-5 rounded-2xl border border-slate-200/80 dark:border-slate-700/80 shadow-sm">
        <div className="hidden sm:block">
          <div className="flex items-center gap-2">
            <FileText className="w-5 h-5 text-indigo-600 dark:text-indigo-400" />
            <h3 className="font-bold text-slate-900 dark:text-white text-lg">دفتر ثبت اسناد حسابداری</h3>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            مشاهده، ثبت دستی، تأیید حسابرسی، قطعی‌سازی دفاتر، و صدور اسناد برگشتی و اصلاحی
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={onOpenNewVoucher}
            className="flex items-center gap-1.5 px-4 py-2.5 bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold rounded-xl transition shadow-md shadow-indigo-900/20 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>ثبت سند حسابداری جدید</span>
          </button>
        </div>
      </div>

      <VoucherListToolbar filters={filters} statusCounts={vouchersRead.known ? statusCounts : null} onChange={changeFilters} />

      {onBatchApproveVouchers && vouchersRead.known && (
        <div className="flex flex-wrap justify-end gap-2">
          <SortDraftNumbers />
          <ApproveListDrafts filters={serverFilters} drafts={statusCounts.draft} onApproved={clearSelection} />
        </div>
      )}

      {/* Batch Operations Bar */}
      {selectedVoucherIds.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 bg-indigo-50/90 dark:bg-indigo-950/50 border border-indigo-200 dark:border-indigo-800/80 rounded-xl shadow-xs animate-in fade-in duration-200">
          <div className="flex items-center gap-2">
            <CheckSquare className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
            <span className="text-xs font-bold text-indigo-950 dark:text-indigo-100">
              {formatPersianNumber(selectedVoucherIds.length)} سند انتخاب شده است
            </span>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {selectedDrafts.length > 0 && onBatchApproveVouchers && (
              <button
                disabled={isBatchOperating}
                onClick={handleBatchApprove}
                className="flex items-center gap-1.5 px-3 py-1.5 bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold rounded-lg shadow-xs transition cursor-pointer disabled:opacity-50"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>تأیید حسابداری ({formatPersianNumber(selectedDrafts.length)} سند پیش‌نویس)</span>
              </button>
            )}

            {selectedApproved.length > 0 && onBatchFinalizeVouchers && (
              <button
                disabled={isBatchOperating}
                onClick={handleBatchFinalize}
                className="flex items-center gap-1.5 px-3 py-1.5 bg-emerald-700 hover:bg-emerald-600 text-white text-xs font-bold rounded-lg shadow-xs transition cursor-pointer disabled:opacity-50"
              >
                <Lock className="w-3.5 h-3.5" />
                <span>قطعی‌سازی دفاتر ({formatPersianNumber(selectedApproved.length)} سند تأییدشده)</span>
              </button>
            )}

            <button
              onClick={clearSelection}
              className="px-2.5 py-1.5 text-xs text-slate-600 dark:text-slate-300 hover:bg-white/80 dark:hover:bg-slate-800 rounded-lg border border-slate-200 dark:border-slate-700 transition cursor-pointer"
            >
              لغو انتخاب
            </button>
          </div>
        </div>
      )}

      {/* Vouchers Table */}
      <div className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200/80 dark:border-slate-700/80 shadow-sm overflow-visible">
        <div className="overflow-x-auto overflow-y-visible">
          <table className="phone-cards w-full text-right border-collapse">
            <thead>
              <tr className="bg-slate-50 dark:bg-slate-700/50 border-b border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400 text-xs font-bold">
                <th className="py-3.5 px-3 w-10 text-center">
                  <input
                    type="checkbox"
                    checked={filteredVouchers.length > 0 && filteredVouchers.every(v => selectedVoucherIds.includes(v.id))}
                    onChange={(e) => handleSelectAllVisible(e.target.checked)}
                    className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 cursor-pointer"
                    title="انتخاب همه اسناد این صفحه"
                  />
                </th>
                <th className="py-3.5 px-3 w-10 text-center">#</th>
                <th className="py-3.5 px-3 w-28 text-center">شماره سند</th>
                <th className="py-3.5 px-3 w-28 text-center">تاریخ</th>
                <th className="py-3.5 px-3 w-32 text-center">وضعیت سند</th>
                <th className="py-3.5 px-3 w-32">نوع سند</th>
                <th className="py-3.5 px-4">شرح کلی سند</th>
                <th className="py-3.5 px-4 w-36 text-left">مبلغ کل (تراز)</th>
                <th className="py-3.5 px-3 w-28 text-center">ثبت‌کننده</th>
                <th className="py-3.5 px-4 w-48 text-center">عملیات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-700/60 text-xs">
              {filteredVouchers.length === 0 ? (
                <ListStateRow colSpan={10} read={vouchersRead} failedTitle="فهرست اسناد حسابداری از سرور خوانده نشد" empty={(
                  <div className="text-center py-10 text-slate-500">
                    سندی با این مشخصات یافت نشد
                  </div>
                )} />
              ) : (
                filteredVouchers.map(voucher => {
                  const isExpanded = !!expandedVoucherIds[voucher.id];
                  const isPermanent = voucher.status === 'permanent';

                  return (
                    <React.Fragment key={voucher.id}>
                      <tr className={`hover:bg-slate-50/80 dark:hover:bg-slate-700/30 transition ${isPermanent ? 'bg-emerald-50/20 dark:bg-emerald-950/10' : ''} ${selectedVoucherIds.includes(voucher.id) ? 'bg-indigo-50/30 dark:bg-indigo-950/20' : ''}`}>
                        <td className="py-3 px-3 text-center" onClick={(e) => e.stopPropagation()} data-label="انتخاب">
                          <input
                            type="checkbox"
                            checked={selectedVoucherIds.includes(voucher.id)}
                            onChange={() => handleToggleSelectOne(voucher)}
                            className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 cursor-pointer"
                          />
                        </td>

                        {/* v11 phase 6.3b review: on a phone too, the only way to the voucher's debit and credit rows */}
                        <td className="py-3 px-3 text-center" data-label="ردیف‌های سند">
                          <button
                            type="button"
                            onClick={() => toggleExpand(voucher.id)}
                            aria-expanded={isExpanded}
                            aria-label={isExpanded ? 'بستن ردیف‌های سند' : 'نمایش ردیف‌های سند'}
                            className="p-1 text-slate-500 hover:text-indigo-600 rounded transition cursor-pointer max-sm:min-h-11 max-sm:min-w-11 inline-flex items-center justify-center"
                          >
                            {isExpanded ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                          </button>
                        </td>

                        <td className="py-3 px-3 text-center font-mono font-black text-slate-900 dark:text-white" data-phone="title">
                          #{formatPersianNumber(voucher.voucherNumber)}
                        </td>

                        <td className="py-3 px-3 text-center font-mono text-slate-600 dark:text-slate-300" data-label="تاریخ">
                          {formatPersianDate(voucher.date)}
                        </td>

                        <td className="py-3 px-3 text-center" data-label="وضعیت سند">
                          {statusBadge(voucher.status)}<VoucherAwaitingInvoice invoice={voucher.awaitingInvoice} />
                        </td>

                        <td className="py-3 px-3" data-label="نوع سند">
                          <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-full ${voucherTypeBadge(voucher.voucherType)}`}>
                            {voucherTypeLabel(voucher.voucherType)}
                          </span>
                          {/* v9.0.294 (TD-552): منشأ سند خودکار؛ چنین سندی فقط از منشأ تغییر می‌کند */}
                          {voucherSourceLabel(voucher.sourceKind) && (
                            <span className="block mt-1 text-[11px] text-slate-500 dark:text-slate-400">منشأ: {voucherSourceLabel(voucher.sourceKind)}</span>
                          )}
                        </td>

                        <td className="py-3 px-4 font-medium text-slate-800 dark:text-slate-200" data-label="شرح">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span>{voucher.description}</span>
                            {canWriteVouchers ? (
                              <RecordAttachmentsButton count={voucher.attachments?.length ?? 0}
                                onClick={() => setAttachmentsOf({ id: voucher.id, number: voucher.voucherNumber })} />
                            ) : voucher.attachments && voucher.attachments.length > 0 && (
                              <FinancialAttachmentBadge
                                count={voucher.attachments.length}
                                onClick={() => setViewingAttachments({
                                  title: `اسناد و مدارک ضمیمه سند شماره #${formatPersianCode(voucher.voucherNumber)}`,
                                  attachments: voucher.attachments || []
                                })}
                              />
                            )}
                          </div>
                          {voucher.referenceNumber && (
                            <div className="text-[11px] text-slate-500 mt-0.5">
                              ارجاع: {voucherReferenceText(voucher.referenceModule, voucher.referenceNumber)}
                            </div>
                          )}
                          {/* v11 phase 6.1b (M3): a manual voucher on a control account shows its reason */}
                          {voucher.controlReason && (
                            <div className="text-[11px] text-amber-700 dark:text-amber-400 mt-0.5">
                              دلیل ثبت روی حساب کنترلی: {voucher.controlReason}
                            </div>
                          )}
                        </td>

                        <td className="py-3 px-4 text-left font-mono font-black text-slate-900 dark:text-white" data-label="مبلغ کل">
                          {shownTotal(voucher)}
                        </td>

                        <td className="py-3 px-3 text-center text-slate-500 dark:text-slate-400" data-phone="hide">
                          {voucherMakerName(voucher)}
                        </td>

                        {/* Decluttered Actions Column (قانون طلایی ۱: خلوت‌سازی دکمه‌ها و منوی کشویی) */}
                        <td className="py-3 px-4 text-center" data-phone="actions">
                          <div className="flex items-center justify-center gap-1.5">
                            {/* چاپ سریع */}
                            <button
                              onClick={() => onPrintVoucher(voucher)}
                              title="چاپ سند"
                              className="p-1.5 text-slate-500 hover:text-indigo-600 hover:bg-indigo-50 dark:text-slate-400 dark:hover:text-indigo-300 dark:hover:bg-indigo-950/40 rounded-lg transition cursor-pointer"
                            >
                              <Printer className="w-4 h-4" />
                            </button>

                            {/* اقدام متنی اصلی */}
                            <VoucherPrimaryActionCell
                              status={voucher.status}
                              makerOfVoucher={isViewerVoucherMaker(voucher, viewer)}
                              inWorkflow={Boolean(voucher.inWorkflow)} awaitingInvoice={voucher.awaitingInvoice}
                              onOpenWorkflow={() => setWorkflowTargetVoucher(voucher)}
                              onApprove={onApproveVoucher ? () => handleApprove(voucher) : undefined}
                              onFinalize={onFinalizeVoucher ? () => handleFinalize(voucher) : undefined}
                            />

                            {/* منوی عملیات تکمیلی («...») */}
                            <div className="relative voucher-action-menu-container">
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setOpenMenuVoucherId(openMenuVoucherId === voucher.id ? null : voucher.id);
                                }}
                                title="سایر عملیات سند"
                                className="p-1.5 text-slate-500 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 rounded-lg transition cursor-pointer"
                              >
                                <MoreVertical className="w-4 h-4" />
                              </button>

                              {openMenuVoucherId === voucher.id && (
                                <VoucherRowMenu voucher={voucher} onAction={handleRowAction} canApprove={Boolean(onSetVoucherStatus)} />
                              )}
                            </div>
                          </div>
                        </td>
                      </tr>

                      {/* Nested Expanded Articles */}
                      {isExpanded && voucher.items && (
                        <tr className="bg-slate-50/50 dark:bg-slate-850">
                          <td colSpan={10} className="p-3 pr-12">
                            <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-700 p-3 shadow-inner">
                              <div className="text-xs font-bold text-slate-700 dark:text-slate-300 mb-2">
                                ردیف‌های سند شماره #{formatPersianNumber(voucher.voucherNumber)}:
                              </div>
                              <table className="w-full text-right border-collapse text-xs">
                                <thead>
                                  <tr className="border-b border-slate-200 dark:border-slate-700 text-slate-500 text-[11px]">
                                    <th className="py-1 px-2 w-8 text-center">#</th>
                                    <th className="py-1 px-2 w-24 text-center">کد حساب</th>
                                    <th className="py-1 px-2">شرح حساب / تفصیلی</th>
                                    <th className="py-1 px-2">شرح ردیف</th>
                                    <th className="py-1 px-2 w-32 text-left">بدهکار</th>
                                    <th className="py-1 px-2 w-32 text-left">بستانکار</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                                  {(Array.isArray(voucher.items) ? voucher.items : []).map((item, idx) => (
                                    <tr key={item.id || idx}>
                                      <td className="py-1.5 px-2 text-center text-slate-500">{formatPersianNumber(idx + 1)}</td>
                                      <td className="py-1.5 px-2 text-center font-mono font-bold"><CodeText value={item.accountCode} fallback="-" /></td>
                                      <td className="py-1.5 px-2 font-medium">
                                        {item.accountName}
                                        {item.detailedName && (
                                          <span className="text-[11px] text-slate-500 mr-1.5">({item.detailedName})</span>
                                        )}
                                        {item.costCenterName && <span className="block text-[11px] text-slate-500">{COST_CENTER_TITLE}: {item.costCenterName}</span>}
                                      </td>
                                      <td className="py-1.5 px-2 text-slate-600 dark:text-slate-400">{item.description}</td>
                                      <td className="py-1.5 px-2 text-left font-mono font-bold text-slate-900 dark:text-white">
                                        {item.debit > 0 ? rial.money(item.debit, item.currency || voucher.currency) : '-'}
                                      </td>
                                      <td className="py-1.5 px-2 text-left font-mono font-bold text-slate-900 dark:text-white">
                                        {item.credit > 0 ? rial.money(item.credit, item.currency || voucher.currency) : '-'}
                                      </td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>

                              {/* پیوست‌های سند حسابداری در نمای بازشده */}
                              {voucher.attachments && voucher.attachments.length > 0 && (
                                <div className="mt-3 pt-3 border-t border-slate-100 dark:border-slate-800">
                                  <div className="flex items-center justify-between mb-2">
                                    <span className="text-[11px] font-bold text-slate-700 dark:text-slate-300">
                                      تصاویر فاکتور و اسناد مثبته پیوست ({formatPersianNumber(voucher.attachments.length)} فایل):
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => setViewingAttachments({
                                        title: `اسناد و مدارک ضمیمه سند شماره #${formatPersianCode(voucher.voucherNumber)}`,
                                        attachments: voucher.attachments || []
                                      })}
                                      className="text-[11px] text-indigo-600 dark:text-indigo-400 hover:underline font-semibold"
                                    >
                                      مشاهده و بزرگ‌نمایی همه
                                    </button>
                                  </div>
                                  <VoucherAttachmentThumbnails
                                    attachments={voucher.attachments}
                                    onOpen={() => setViewingAttachments({
                                      title: `اسناد و مدارک ضمیمه سند شماره #${formatPersianCode(voucher.voucherNumber)}`,
                                      attachments: voucher.attachments || []
                                    })}
                                  />
                                </div>
                              )}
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
        <VoucherListPager page={page} limit={VOUCHER_PAGE_SIZE} total={totalFiltered} onPageChange={setPage} />
      </div>

      {/* Reversal Modal */}
      {reversalTargetVoucher && (
        <VoucherReversalModal
          isOpen={!!reversalTargetVoucher}
          onClose={() => setReversalTargetVoucher(null)}
          voucher={reversalTargetVoucher}
          canApprove={Boolean(onSetVoucherStatus)}
          onConfirm={async (voucherId, reason, date) => {
            if (onReverseVoucher) {
              await onReverseVoucher(voucherId, reason, date);
            }
          }}
        />
      )}

      {/* Correction Modal */}
      {correctionTargetVoucher && (
        <VoucherCorrectionModal
          isOpen={!!correctionTargetVoucher}
          onClose={() => setCorrectionTargetVoucher(null)}
          voucher={correctionTargetVoucher}
          accounts={accounts}
          customers={customers}
          personnelList={personnelList}
          onCorrect={async (voucherId, data) => {
            if (onCorrectVoucher) {
              await onCorrectVoucher(voucherId, data);
            }
          }}
        />
      )}

      {/* دیالوگ تایید استاندارد برای قطعی‌سازی / تایید / بازگشت به پیش‌نویس / حذف سند */}
      <ConfirmModal
        isOpen={!!confirmAction}
        title={confirmTexts?.title ?? ''}
        message={confirmTexts?.message ?? ''}
        confirmText={confirmTexts?.confirmText}
        onConfirm={executeConfirmAction}
        onCancel={() => setConfirmAction(null)}
      />

      {attachmentsOf && (
        <RecordAttachmentsWindow entityType="journal_voucher" entityId={attachmentsOf.id} title={`پیوست‌های سند حسابداری ${formatPersianCode(attachmentsOf.number)}`}
          canWrite={canWriteVouchers} onClose={() => setAttachmentsOf(null)} />
      )}

      {/* مدال پیش‌نمایش و دانلود ضمائم و فاکتورها */}
      {viewingAttachments && (
        <FinancialAttachmentViewerModal
          isOpen={!!viewingAttachments}
          onClose={() => setViewingAttachments(null)}
          title={viewingAttachments?.title || 'اسناد و مدارک پیوست'}
          attachments={viewingAttachments?.attachments || []}
        />
      )}

      {/* مدال تعاملی چرخه تاییدات و گردش‌کار سند حسابداری */}
      {workflowTargetVoucher && (
        <div role="dialog" aria-modal="true" 
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-xs animate-in fade-in"
          onClick={closeWorkflow}
        >
          <DialogLayer onClose={closeWorkflow} />
          <div 
            className="bg-white dark:bg-slate-900 rounded-2xl max-w-2xl w-full border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden animate-in zoom-in-95"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-100 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-850">
              <div className="flex items-center gap-2">
                <div className="p-2 bg-indigo-50 dark:bg-indigo-950/50 text-indigo-600 dark:text-indigo-400 rounded-xl">
                  <GitFork className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-800 dark:text-slate-100">
                    گردش کار و چرخه تأییدات سند شماره #{formatPersianNumber(workflowTargetVoucher.voucherNumber)}
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                    {workflowTargetVoucher.description}
                  </p>
                </div>
              </div>
              <button aria-label="بستن"
                type="button"
                onClick={closeWorkflow}
                className="p-1.5 text-slate-500 hover:text-slate-700 dark:hover:text-slate-200 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Stepper Widget Body */}
            <div className="p-5 max-h-[75vh] overflow-y-auto">
              <WorkflowStepperWidget
                onNoteChange={setWorkflowNote}
                entityType="journal_voucher"
                entityId={workflowTargetVoucher.id}
                title="مراحل تأیید و گذار سند در کارگاه"
                onStateChange={() => {
                  onRefresh();
                }}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
