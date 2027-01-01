import React, { useState, useEffect, useMemo, useId } from 'react';
import { ArrowDownLeft, ArrowUpRight, X, ShieldCheck } from 'lucide-react';
import { toast } from 'react-hot-toast';
import { SearchableSelect } from '../../SearchableSelect';
import { FinancialAttachmentUploader } from '../FinancialAttachmentUploader';
import { FinancialAmountInput } from '../../common/FinancialAmountInput';
import { HelpBadge } from '../../common/HelpBadge';
import { codeInText, getTodayIsoDate } from '../../../utils';
import { CodeText } from '../../common/CodeText';
import { rialDisplayOf } from '../../../lib/rialDisplay';
import { JalaliDateInput } from '../../common/JalaliDateInput';
import { fetchJson } from '../../../api';
import { useHasPermission } from '../../../contexts/AuthContext';
import { NO_VOUCHER_TREASURY_PERMISSION } from '../../../lib/noVoucherPermission';
import { needsChosenContraAccount, type PersonnelPurpose } from '../../../lib/treasury/partyPurpose';
import { PartyPurposeFields } from './PartyPurposeFields';
import { CostCenterSelect } from '../CostCenterSelect';
import { sentCostCenter } from '../../../lib/accounting/costCenters';
import { useContraAccountsQuery } from '../../../hooks/accounting/useTreasuryQueries';
import { useProjectPickQuery } from '../../../hooks/queries/useProjectQueries';
import { readTreasuryVoucherPreview, type TreasuryVoucherPreview } from '../../../lib/treasury/treasuryVoucherPreview';
import { personnelPartyName, personnelPartyOption } from '../../../lib/treasury/personnelPartyName';
import { personnelServerSearchUrl } from '../../../lib/personnel/personnelList';
import { PICK_LIST_URLS } from '../../../lib/permissions/pickLists';
import { pickListServerSearchUrl } from '../../../lib/permissions/pickListCap';
import { customerPartyOption, supplierPartyOption } from '../../../lib/treasury/partyPickOption';
import type { BankAccount, Customer, Personnel, FinancialAttachment } from '../../../types';
import { DecimalInput } from '../../common/DecimalInput';
import { RialEquivalent } from '../../common/RialEquivalent';
import { DialogLayer } from '../../common/DialogLayer';
import { useAskBeforeClose } from '../../../hooks/useAskBeforeClose';
import { SettlementAllocationField, useCanSettleOnDocuments, type SettlementFieldState } from './SettlementAllocationField';
import { PAYMENT_METHOD_LABELS } from '../../../lib/treasury/treasuryExport';
import { ForeignSettlementFields } from './ForeignSettlementFields';
import { foreignSettlementAmount } from '../../../lib/treasury/foreignSettlement';

interface TreasuryTransactionModalProps {
  isOpen: boolean;
  onClose: () => void;
  type: 'receipt' | 'payment';
  bankAccounts: BankAccount[];
  customers: Customer[];
  personnelList: Personnel[];
  appCurrency: string;
  onSave: (data: any) => Promise<void>;
}

export const TreasuryTransactionModal: React.FC<TreasuryTransactionModalProps> = ({
  isOpen,
  onClose,
  type,
  bankAccounts,
  customers,
  personnelList,
  appCurrency,
  onSave,
}) => {
  const fieldId = useId();
  const rial = useMemo(() => rialDisplayOf(appCurrency), [appCurrency]);
  const canSkipVoucher = useHasPermission(NO_VOUCHER_TREASURY_PERMISSION);
  const canSettleOnDocuments = useCanSettleOnDocuments();
  const projectsQuery = useProjectPickQuery();
  const projects = Array.isArray(projectsQuery.data) ? projectsQuery.data : [];
  const [formData, setFormData] = useState({
    type,
    date: '',
    bankAccountId: null as number | null,
    partyType: 'customer' as 'customer' | 'supplier' | 'personnel' | 'other',
    partyId: null as number | null,
    partyName: '',
    // v9.0.82 (TD-507، ت۴ الف): هدف پرسنل پیش‌فرض ندارد و الزامی است؛ «متفرقه» و «سایر» سرفصل طرف مقابل می‌خواهند
    purpose: '' as PersonnelPurpose | '',
    contraAccountId: null as number | null,
    // v11 tool 5: a miscellaneous expense may name the production project it was spent on
    projectId: null as number | null,
    // v12: and the part of the business it was for
    costCenterId: null as number | null,
    // v8.0.26 (TD-278، تصمیم مالک محصول): روش «چک» حذف شد؛ چک فقط از «مدیریت چک‌های صیادی» ثبت می‌شود
    method: 'bank_transfer' as 'bank_transfer' | 'pos' | 'cash',
    amount: 0,
    // v8.0.20 (TD-274): نرخ تسعیر تراکنش حساب ارزی (ریال برای هر واحد)
    exchangeRate: 0,
    // v12 colleague sales part B2: rials per euro of a rial «حساب جاری شریک» row
    partnerEuroRate: 0,
    // v12: the foreign balance of a customer or supplier a rial row settles, at the agreed rials per unit
    settlementCurrency: '',
    settlementRate: 0,
    trackingNumber: '',
    description: '',
    createVoucher: true,
    attachments: [] as FinancialAttachment[],
  });
  // a miscellaneous expense with a voucher, as for the project
  const takesCenter = formData.partyType === 'other' && formData.createVoucher;
  const contraQuery = useContraAccountsQuery(isOpen && takesCenter);
  const contraAccounts = Array.isArray(contraQuery.data) ? contraQuery.data : [];

  const [isSaving, setIsSaving] = useState(false);
  // v11 phase 6.1t (M11 / U2): the documents a customer receipt or supplier payment settles
  const [settlement, setSettlement] = useState<SettlementFieldState>({ parts: [], problem: null });
  const [voucherPreview, setVoucherPreview] = useState<TreasuryVoucherPreview | null>(null);
  const [isPreviewLoading, setIsPreviewLoading] = useState(false);

  // TD-105: تاریخ پیش‌فرض از سرور (ساعت توافقی) — نه ساعت مرورگر کلاینت
  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    fetchJson<{ success: boolean; data: { today: string } }>('/api/system/business-date')
      .then(res => {
        const today = res?.data?.today;
        if (!cancelled && today) {
          setFormData(prev => ({ ...prev, date: today }));
        }
      })
      .catch(() => {
        // fallback در خطای شبکه: امروزِ منطقه زمانی توافقی (v8.0.49، TD-312؛ پیش‌تر روز UTC)
        if (!cancelled) {
          setFormData(prev => (prev.date ? prev : { ...prev, date: getTodayIsoDate() }));
        }
      });
    return () => { cancelled = true; };
  }, [isOpen]);

  // Sync type when modal opens
  useEffect(() => {
    if (isOpen) {
      setFormData(prev => ({
        ...prev,
        type,
        amount: 0,
        trackingNumber: '',
        description: '',
        projectId: null,
        costCenterId: null,
        settlementCurrency: '',
        settlementRate: 0,
        attachments: [],
      }));
    }
  }, [isOpen, type]);

  const chosenBank = (Array.isArray(bankAccounts) ? bankAccounts : []).find(b => b.id === formData.bankAccountId);
  const recordsVoucher = canSkipVoucher ? formData.createVoucher : true;
  // rials of a rial account that go to or come from a chosen customer or supplier may settle a foreign balance
  const maySettleForeign = Boolean(chosenBank && formData.partyId) && recordsVoucher && (chosenBank?.currency || 'IRR').toUpperCase() === 'IRR'
    && (formData.partyType === 'customer' || formData.partyType === 'supplier');
  const settlesForeign = maySettleForeign && formData.settlementCurrency !== '';

  // Live Double-Entry Voucher Preview with debounce and AbortController
  useEffect(() => {
    if (!isOpen || !formData.createVoucher || !formData.bankAccountId || !formData.amount || formData.amount <= 0) {
      setVoucherPreview(null);
      return;
    }

    const controller = new AbortController();
    // the preview catches its own errors; the timer only starts it (10.3, ARCH review finding 4)
    const loadPreview = async () => {
      setIsPreviewLoading(true);
      try {
        // v10.0.x (TD-1237): سرور خود پیش‌نمایش را می‌فرستد، نه { success, data }
        const res = await fetchJson<unknown>(
          '/api/accounting/treasury/preview-voucher',
          {
            method: 'POST',
            body: JSON.stringify({
              type: formData.type,
              method: formData.method,
              bankAccountId: formData.bankAccountId,
              amount: formData.amount,
              partyType: formData.partyType,
              partyId: formData.partyId,
              partyName: formData.partyName,
              purpose: formData.partyType === 'personnel' ? (formData.purpose || undefined) : undefined,
              contraAccountId: needsChosenContraAccount(formData.partyType, formData.purpose) ? formData.contraAccountId : null,
              settlementCurrency: settlesForeign ? formData.settlementCurrency : undefined,
            }),
            signal: controller.signal,
          }
        );
        setVoucherPreview(readTreasuryVoucherPreview(res));
      } catch (err: any) {
        if (err.name !== 'AbortError') {
          setVoucherPreview(null);
        }
      } finally {
        setIsPreviewLoading(false);
      }
    };
    const timer = setTimeout(() => { void loadPreview(); }, 400);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [
    isOpen,
    formData.createVoucher,
    formData.bankAccountId,
    formData.amount,
    formData.type,
    formData.method,
    formData.partyType,
    formData.partyId,
    formData.partyName,
    formData.purpose,
    formData.contraAccountId,
    formData.settlementCurrency,
    settlesForeign,
  ]);

  const close = useAskBeforeClose(onClose, formData, { open: isOpen });
  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (bankWithoutLedger) return;
    const needsContra = needsChosenContraAccount(formData.partyType, formData.purpose);
    if (needsContra && !formData.contraAccountId) {
      toast.error('سرفصل طرف مقابل را انتخاب کنید.');
      return;
    }
    if (settlementQuery && settlement.problem) {
      toast.error(settlement.problem);
      return;
    }
    setIsSaving(true);
    try {
      // v8.0.20 (TD-274): ارز تراکنش همان ارز حساب انتخاب‌شده است و تراکنش ارزی نرخ تسعیر می‌فرستد
      const bankCurrency = (safeBankAccounts.find(b => b.id === formData.bankAccountId)?.currency || 'IRR').toUpperCase();
      await onSave({
        ...formData,
        purpose: formData.partyType === 'personnel' ? formData.purpose : undefined,
        contraAccountId: needsContra ? formData.contraAccountId : null,
        projectId: formData.partyType === 'other' && formData.createVoucher && formData.projectId ? formData.projectId : undefined,
        costCenterId: takesCenter ? sentCostCenter(contraAccounts, { accountId: formData.contraAccountId, costCenterId: formData.costCenterId }) ?? undefined : undefined,
        currency: bankCurrency,
        exchangeRate: bankCurrency !== 'IRR' && formData.exchangeRate > 0 ? formData.exchangeRate : undefined,
        partnerEuroRate: formData.partyType === 'personnel' && formData.purpose === 'partner_account' && bankCurrency === 'IRR' && formData.partnerEuroRate > 0
          ? formData.partnerEuroRate : undefined,
        settlementCurrency: settlesForeign ? formData.settlementCurrency : undefined,
        settlementRate: settlesForeign && formData.settlementRate > 0 ? formData.settlementRate : undefined,
        createVoucher: canSkipVoucher ? formData.createVoucher : true,
        allocations: settlementQuery ? settlement.parts : undefined,
      });
      onClose();
    } catch {
      // Handled in parent
    } finally {
      setIsSaving(false);
    }
  };

  const safeBankAccounts = Array.isArray(bankAccounts) ? bankAccounts : [];
  const safeCustomers = Array.isArray(customers) ? customers : [];
  const safePersonnelList = Array.isArray(personnelList) ? personnelList : [];

  const customerList = safeCustomers.filter(c => {
    const pt = c.partyType || (c as any).party_type || 'customer';
    return pt === 'customer' || pt === 'both';
  });

  const supplierList = safeCustomers.filter(c => {
    const pt = c.partyType || (c as any).party_type;
    return pt === 'supplier' || pt === 'both';
  });
  // v9.0.83 (TD-501): سرور فقط تأمین‌کننده (یا «هر دو») را برای این نوع می‌پذیرد؛ پیش‌تر نبود تأمین‌کننده همه مشتریان را فهرست می‌کرد
  const actualSupplierList = supplierList;

  const isReceipt = formData.type === 'receipt';
  const selectedBank = safeBankAccounts.find(b => b.id === formData.bankAccountId);
  // v9.0.106 (TD-515): سرور ثبت با حساب بی سرفصل را رد می‌کند (۴۲۲)، پس فرم هم ثبت را نمی‌پذیرد
  const bankWithoutLedger = Boolean(formData.bankAccountId) && !selectedBank?.accountId;
  const isForeignBank = (selectedBank?.currency || 'IRR').toUpperCase() !== 'IRR';
  // مبلغ به ارز خود حساب (ریال برای حساب ریالی) وارد و ذخیره می‌شود
  const inputCurrency = isForeignBank ? String(selectedBank?.currency).toUpperCase() : 'IRR';
  // a receipt from a chosen customer or a payment to a chosen supplier may settle its open documents
  const settlementQuery = canSettleOnDocuments && formData.partyId && (isReceipt ? formData.partyType === 'customer' : formData.partyType === 'supplier')
    ? { direction: formData.type, partyType: formData.partyType, partyId: formData.partyId, partyName: formData.partyName, currency: settlesForeign ? formData.settlementCurrency : inputCurrency }
    : null;
  // what the documents take: the amount itself, or the foreign units the rials come to
  const settlementAmount = settlesForeign ? foreignSettlementAmount(formData.amount || 0, formData.settlementRate).toNumber() : formData.amount;

  return (
    <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3 sm:p-4 backdrop-blur-xs">
      <DialogLayer onClose={close} disabled={isSaving} />
      <div className="bg-white dark:bg-slate-800 rounded-2xl shadow-2xl max-w-xl w-full border border-slate-200 dark:border-slate-700 max-h-[90vh] flex flex-col overflow-hidden animate-in fade-in zoom-in-95 duration-200">
        {/* Modal Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-slate-700 bg-slate-50/80 dark:bg-slate-800/80 shrink-0">
          <div className="flex items-center gap-2.5">
            <span
              className={`p-1.5 rounded-lg ${
                isReceipt
                  ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300'
                  : 'bg-rose-100 text-rose-700 dark:bg-rose-900/40 dark:text-rose-300'
              }`}
            >
              {isReceipt ? <ArrowDownLeft size={18} /> : <ArrowUpRight size={18} />}
            </span>
            <div>
              <h3 className="font-bold text-slate-900 dark:text-white text-base">
                {isReceipt ? 'ثبت رسید دریافت وجه' : 'ثبت اعلام پرداخت وجه'}
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                {isReceipt
                  ? 'دریافت نقدی / حواله / پایا / کارت‌خوان از مشتریان یا متفرقه'
                  : 'پرداخت وجه به تأمین‌کنندگان، پرسنل یا تسویه هزینه‌ها'}
              </p>
            </div>
          </div>
          <button aria-label="بستن"
            type="button"
            onClick={close}
            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-200/60 dark:hover:bg-slate-700 transition cursor-pointer"
          >
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 flex flex-col min-h-0 overflow-hidden">
          <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor={`${fieldId}-date`} className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                  تاریخ تراکنش *
                </label>
                <JalaliDateInput
                  id={`${fieldId}-date`}
                  value={formData.date}
                  onChange={iso => setFormData({ ...formData, date: iso })}
                  calendarPosition="bottom-right"
                  className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-700 border border-slate-300 dark:border-slate-600 rounded-xl font-mono focus:ring-2 focus:ring-indigo-500 outline-none"
                  containerClassName="w-full"
                />
              </div>

              <div>
                <label htmlFor={`${fieldId}-method`} className="flex items-center gap-1.5 text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                  <span>{isReceipt ? 'روش دریافت' : 'روش پرداخت'}</span>
                  <HelpBadge text="روش جابجایی وجه: حواله بین‌بانکی، کارت‌خوان فروشگاهی یا نقد صندوق. چک از «مدیریت چک‌های صیادی» ثبت می‌شود." />
                </label>
                <select
                  id={`${fieldId}-method`}
                  value={formData.method}
                  onChange={e => setFormData({ ...formData, method: e.target.value as any })}
                  className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-700 border border-slate-300 dark:border-slate-600 rounded-xl"
                >
                  {(['bank_transfer', 'pos', 'cash'] as const).map(m => <option key={m} value={m}>{PAYMENT_METHOD_LABELS[m]}</option>)}
                </select>
              </div>
            </div>

            <div>
              <label htmlFor={`${fieldId}-bank-account-id`} className="flex items-center gap-1.5 text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                <span>حساب بانکی / صندوق مرتبط *</span>
                <HelpBadge text="حساب یا صندوقی که وجه از آن کسر یا به آن واریز می‌شود. برای صدور سند حسابداری باید به یک حساب معین در درخت حساب‌ها متصل باشد." />
              </label>
              <select
                id={`${fieldId}-bank-account-id`}
                required
                value={formData.bankAccountId || ''}
                onChange={e => setFormData({ ...formData, bankAccountId: Number(e.target.value) || null })}
                className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-700 border border-slate-300 dark:border-slate-600 rounded-xl"
              >
                <option value="">انتخاب حساب...</option>
                {safeBankAccounts.map(b => (
                  <option key={b.id} value={b.id}>
                    {b.title} (موجودی: {rial.money(b.currentBalance, b.currency)})
                  </option>
                ))}
              </select>
              {bankWithoutLedger && (
                <p className="text-[11px] font-bold text-amber-700 dark:text-amber-300 mt-1 leading-5">
                  ⚠️ این حساب به درخت حساب‌ها متصل نیست و ثبت دریافت یا پرداخت با آن ممکن نیست. از ویرایش حساب، «اتصال به حساب معین» را تکمیل کنید.
                </p>
              )}
            </div>

            {isForeignBank && (
              <div>
                <label htmlFor={`${fieldId}-exchange-rate`} className="flex items-center gap-1.5 text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                  <span>نرخ تسعیر {selectedBank?.currency} (ریال برای هر واحد) *</span>
                  <HelpBadge text="تراکنش حساب ارزی بدون نرخ تسعیر ثبت نمی‌شود؛ سند حسابداری با همین نرخ به ریال تسعیر می‌شود و اگر با نرخ ماندهٔ مشتری یا تأمین‌کننده فرق داشته باشد، تفاوت به سود یا زیان تسعیر ارز می‌رود." />
                </label>
                <DecimalInput
                  id={`${fieldId}-exchange-rate`}
                  required
                  min={1}
                  step="any"
                  value={formData.exchangeRate || ''}
                  onValueChange={(v) => setFormData({ ...formData, exchangeRate: Number(v) || 0 })}
                  className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-700 border border-slate-300 dark:border-slate-600 rounded-xl font-mono"
                />
                <RialEquivalent value={formData.exchangeRate || ''} />
              </div>
            )}

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor={`${fieldId}-party-type`} className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                  طرف حساب
                </label>
                <select
                  id={`${fieldId}-party-type`}
                  value={formData.partyType}
                  onChange={e => setFormData({
                    ...formData,
                    partyType: e.target.value as any,
                    partyId: null,
                    partyName: '',
                    contraAccountId: null,
                  })}
                  className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-700 border border-slate-300 dark:border-slate-600 rounded-xl"
                >
                  <option value="customer">مشتری</option>
                  <option value="supplier">تأمین‌کننده</option>
                  <option value="personnel">پرسنل</option>
                  <option value="other">متفرقه</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                  نام طرف حساب *
                </label>
                {formData.partyType === 'customer' ? (
                  <SearchableSelect ariaLabel="نام طرف حساب"
                    options={customerList.map(customerPartyOption)}
                    // v11 phase 6.1ch (C13): a party list cut at the cap also searches on the server; the chosen row comes as `raw`
                    serverSearchUrl={pickListServerSearchUrl(safeCustomers, `${PICK_LIST_URLS.customers}?partyType=customer`)}
                    mapResultToOption={customerPartyOption}
                    valueLabel={formData.partyName || undefined}
                    value={formData.partyId ? String(formData.partyId) : ''}
                    onChange={(val, raw?: Customer) => {
                      const c = customerList.find(x => String(x.id) === val) || safeCustomers.find(x => String(x.id) === val)
                        || (raw && String(raw.id) === val ? raw : undefined);
                      setFormData({ ...formData, partyId: c ? c.id : null, partyName: c ? c.name : '' });
                    }}
                    placeholder="جست‌وجو و انتخاب مشتری..."
                    maxResults={50}
                    className="w-full"
                  />
                ) : formData.partyType === 'supplier' ? (
                  <SearchableSelect ariaLabel="نام طرف حساب"
                    options={actualSupplierList.map(supplierPartyOption)}
                    serverSearchUrl={pickListServerSearchUrl(safeCustomers, `${PICK_LIST_URLS.customers}?partyType=supplier`)}
                    mapResultToOption={supplierPartyOption}
                    valueLabel={formData.partyName || undefined}
                    value={formData.partyId ? String(formData.partyId) : ''}
                    onChange={(val, raw?: Customer) => {
                      const s = actualSupplierList.find(x => String(x.id) === val) || safeCustomers.find(x => String(x.id) === val)
                        || (raw && String(raw.id) === val ? raw : undefined);
                      setFormData({ ...formData, partyId: s ? s.id : null, partyName: s ? s.name : '' });
                    }}
                    placeholder="جست‌وجو و انتخاب تأمین‌کننده..."
                    maxResults={50}
                    className="w-full"
                  />
                ) : formData.partyType === 'personnel' ? (
                  <SearchableSelect ariaLabel="نام طرف حساب"
                    options={safePersonnelList.map(personnelPartyOption)}
                    // 10.3 package 6 (TD-1362): a list cut at the cap also searches on the server; the chosen row comes as `raw`
                    serverSearchUrl={personnelServerSearchUrl(safePersonnelList)}
                    mapResultToOption={personnelPartyOption}
                    valueLabel={formData.partyName || undefined}
                    value={formData.partyId ? String(formData.partyId) : ''}
                    onChange={(val, raw?: Personnel) => {
                      const p = safePersonnelList.find(x => String(x.id) === val) ?? (raw && String(raw.id) === val ? raw : undefined);
                      setFormData({ ...formData, partyId: p ? p.id : null, partyName: p ? personnelPartyName(p) : '' });
                    }}
                    placeholder="جست‌وجو و انتخاب پرسنل..."
                    maxResults={50}
                    className="w-full"
                  />
                ) : (
                  <input
                    type="text"
                    required
                    placeholder="نام شخص یا شرکت متفرقه..."
                    value={formData.partyName}
                    onChange={e => setFormData({ ...formData, partyName: e.target.value })}
                    className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-700 border border-slate-300 dark:border-slate-600 rounded-xl"
                  />
                )}
              </div>
            </div>

            {/* Purpose for personnel payment; counter account for «other» (TD-507) */}
            <PartyPurposeFields
              partyType={formData.partyType}
              purpose={formData.purpose}
              contraAccountId={formData.contraAccountId}
              isReceipt={isReceipt}
              settlementViaPayslipOnly
              onChange={patch => setFormData(prev => ({ ...prev, ...patch }))}
              partnerAccount={{
                bankCurrency: (selectedBank?.currency || 'IRR').toUpperCase(), euroRate: formData.partnerEuroRate,
                onEuroRateChange: rate => setFormData(prev => ({ ...prev, partnerEuroRate: rate })),
              }}
            />
            {formData.partyType === 'other' && formData.createVoucher && projects.length > 0 && (
              <div>
                <label htmlFor={`${fieldId}-project`} className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">پروژه (اختیاری)</label>
                <select
                  id={`${fieldId}-project`}
                  value={formData.projectId ?? ''}
                  onChange={e => setFormData(prev => ({ ...prev, projectId: e.target.value ? Number(e.target.value) : null }))}
                  className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-700 border border-slate-300 dark:border-slate-600 rounded-xl"
                >
                  <option value="">بدون پروژه</option>
                  {projects.map(p => <option key={p.id} value={p.id}>{codeInText(p.projectCode || p.project_code)} - {p.title}</option>)}
                </select>
                <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">فقط وقتی حساب مقابل حساب هزینه یا بهای تمام‌شده است.</p>
              </div>
            )}
            {takesCenter && (
              <CostCenterSelect
                id={`${fieldId}-cost-center`}
                accountType={contraAccounts.find(a => a.id === formData.contraAccountId)?.accountType}
                value={formData.costCenterId}
                onChange={costCenterId => setFormData(prev => ({ ...prev, costCenterId }))}
                labelClassName="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1"
                className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-700 border border-slate-300 dark:border-slate-600 rounded-xl"
              />
            )}

            <div className="grid grid-cols-2 gap-3 items-start">
              <div>
                <FinancialAmountInput
                  label="مبلغ تراکنش"
                  required
                  min={1}
                  value={formData.amount}
                  currency={inputCurrency}
                  onChange={val => setFormData({ ...formData, amount: val })}
                  placeholder="۱٬۰۰۰٬۰۰۰"
                  showWordsBadge={true}
                  showTomanEquivalent={true}
                />
                {/* Overdraft warning */}
                {!isReceipt && selectedBank && formData.amount > Number(selectedBank.currentBalance) && (
                  <p className="text-[11px] font-bold text-amber-700 dark:text-amber-300 mt-1">
                    ⚠️ مبلغ بیشتر از مانده «{selectedBank.title}» ({rial.money(selectedBank.currentBalance, selectedBank.currency)}) است — ثبت با خطا مواجه خواهد شد.
                  </p>
                )}
              </div>

              <div>
                <label htmlFor={`${fieldId}-tracking-number`} className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                  شماره پیگیری / ارجاع
                </label>
                <input
                  id={`${fieldId}-tracking-number`}
                  type="text"
                  placeholder="کد پیگیری تراکنش..."
                  value={formData.trackingNumber}
                  onChange={e => setFormData({ ...formData, trackingNumber: e.target.value })}
                  className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-700 border border-slate-300 dark:border-slate-600 rounded-xl font-mono"
                />
              </div>
            </div>

            {maySettleForeign && (
              <ForeignSettlementFields
                currency={formData.settlementCurrency}
                rate={formData.settlementRate}
                amount={formData.amount}
                isCustomer={formData.partyType === 'customer'}
                onChange={patch => setFormData(prev => ({ ...prev, ...patch }))}
              />
            )}

            {settlementQuery && (
              <SettlementAllocationField
                key={`${settlementQuery.direction}-${settlementQuery.partyId}-${settlementQuery.currency}`}
                query={settlementQuery}
                reference={isReceipt ? '' : formData.trackingNumber}
                amount={settlementAmount}
                currency={settlementQuery.currency}
                appCurrency={appCurrency}
                partyLabel={isReceipt ? 'مشتری' : 'تأمین‌کننده'}
                onChange={setSettlement}
                disabled={isSaving}
              />
            )}

            <div>
              <label htmlFor={`${fieldId}-description`} className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                شرح و توضیحات
              </label>
              <input
                id={`${fieldId}-description`}
                type="text"
                placeholder="بابت تسویه فاکتور / واریزی علی‌الحساب..."
                value={formData.description}
                onChange={e => setFormData({ ...formData, description: e.target.value })}
                className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-700 border border-slate-300 dark:border-slate-600 rounded-xl"
              />
            </div>

            {/* v8.0.118 (TD-409): گزینه «بدون سند» فقط برای دارنده مجوز جدا دیده می‌شود؛ سرور هم می‌سنجد */}
            {canSkipVoucher && (
            <div className="flex items-center gap-2 pt-1">
              <input
                type="checkbox"
                id="createVoucher"
                checked={formData.createVoucher}
                onChange={e => setFormData({ ...formData, createVoucher: e.target.checked })}
                className="w-4 h-4 text-indigo-600 rounded border-slate-300 focus:ring-indigo-500"
              />
              <label htmlFor="createVoucher" className="text-xs text-slate-700 dark:text-slate-300 font-medium cursor-pointer flex items-center gap-1.5">
                <span>صدور خودکار سند حسابداری برای این تراکنش</span>
                <HelpBadge text="با فعال بودن این گزینه، یک سند حسابداری متوازن با سرفصل بانک/صندوق و طرف‌حساب ایجاد می‌گردد. بدون سند فقط برای مانده‌های افتتاحیه است و در بررسی سلامت مالی فهرست می‌شود." />
              </label>
            </div>
            )}

            {/* Attachments */}
            <div className="pt-2 border-t border-slate-200 dark:border-slate-700">
              <FinancialAttachmentUploader
                attachments={formData.attachments}
                onChange={(atts) => setFormData(p => ({ ...p, attachments: atts }))}
                title="پیوست تصویر فیش واریز / رسید پرداخت / اسناد مثبته"
                description="امکان الصاق تصاویر با فشرده‌سازی خودکار هوشمند تا سقف ۳۰۰ کیلوبایت و PDF"
              />
            </div>

            {/* Live Voucher Preview */}
            {formData.createVoucher && formData.bankAccountId && formData.amount > 0 && (
              <div className="rounded-xl border border-indigo-200 dark:border-indigo-800 bg-indigo-50/50 dark:bg-indigo-900/20 p-3">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-[11px] font-black text-indigo-800 dark:text-indigo-300 flex items-center gap-1">
                    <ShieldCheck size={13} />
                    پیش‌نمایش سند حسابداری (همان چیزی که صادر می‌شود)
                  </span>
                  {isPreviewLoading && <span className="text-[11px] text-slate-600">در حال محاسبه...</span>}
                </div>
                {voucherPreview?.debit && voucherPreview?.credit ? (
                  <table className="w-full text-[11px] border-collapse">
                    <thead>
                      <tr className="text-indigo-700 dark:text-indigo-300 border-b border-indigo-200 dark:border-indigo-800">
                        <th className="py-1 text-right">شرح</th>
                        <th className="py-1 text-right">حساب معین</th>
                        <th className="py-1 text-left">بدهکار</th>
                        <th className="py-1 text-left">بستانکار</th>
                      </tr>
                    </thead>
                    <tbody className="font-mono">
                      <tr className="border-b border-indigo-100 dark:border-indigo-900/50">
                        <td className="py-1.5 font-sans font-bold text-slate-800 dark:text-slate-200">{voucherPreview.debit.detailedName}</td>
                        <td className="py-1.5 text-slate-600 dark:text-slate-300"><CodeText value={voucherPreview.debit.accountCode} /> — {voucherPreview.debit.accountName}</td>
                        <td className="py-1.5 text-left font-bold text-slate-900 dark:text-white">{rial.money(voucherPreview.debit.amount, selectedBank?.currency)}</td>
                        <td className="py-1.5 text-left text-slate-300">—</td>
                      </tr>
                      <tr>
                        <td className="py-1.5 font-sans font-bold text-slate-800 dark:text-slate-200">{voucherPreview.credit.detailedName}</td>
                        <td className="py-1.5 text-slate-600 dark:text-slate-300"><CodeText value={voucherPreview.credit.accountCode} /> — {voucherPreview.credit.accountName}</td>
                        <td className="py-1.5 text-left text-slate-300">—</td>
                        <td className="py-1.5 text-left font-bold text-slate-900 dark:text-white">{rial.money(voucherPreview.credit.amount, selectedBank?.currency)}</td>
                      </tr>
                    </tbody>
                  </table>
                ) : !isPreviewLoading ? (
                  <p className="text-[11px] font-bold text-slate-600">برای مشاهده پیش‌نمایش، مبلغ را وارد کنید.</p>
                ) : null}
                {voucherPreview?.debit && voucherPreview?.credit && (
                  <p className="mt-2 text-[11px] text-slate-600 dark:text-slate-300">این سند پیش‌نویس ثبت می‌شود و باید در حسابداری تأیید شود.</p>
                )}
                {voucherPreview && voucherPreview.warnings.length > 0 && (
                  <div className="mt-2 space-y-1">
                    {voucherPreview.warnings.map((w, i) => (
                      <p key={i} className="text-[11px] font-bold text-amber-700 dark:text-amber-300 leading-5">⚠️ {w}</p>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Modal Footer */}
          <div className="flex items-center justify-end gap-2 px-6 py-3.5 border-t border-slate-200 dark:border-slate-700 bg-slate-50/80 dark:bg-slate-800/80 shrink-0">
            <button
              type="button"
              onClick={close}
              className="px-4 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-200/60 dark:hover:bg-slate-700 rounded-xl transition cursor-pointer"
            >
              انصراف
            </button>
            <button
              type="submit"
              disabled={isSaving || bankWithoutLedger}
              className="px-5 py-2 text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-500 rounded-xl shadow-sm disabled:opacity-50 transition cursor-pointer"
            >
              {isSaving ? 'در حال ثبت...' : (isReceipt ? 'ثبت دریافت' : 'ثبت پرداخت')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
