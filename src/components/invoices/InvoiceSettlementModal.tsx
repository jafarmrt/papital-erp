import React, { useState, useEffect, useId, useRef } from 'react';
import { 
  X, 
  CreditCard, 
  CheckCircle2, 
  Clock, 
  Building2, 
  Calendar, 
  Hash, 
  Banknote, 
  ArrowDownLeft, 
  ArrowUpRight,
  ShieldCheck,
  AlertCircle
} from 'lucide-react';
import { fetchJson } from '../../api';
import { useHasPermission } from '../../contexts/AuthContext';
import { NO_VOUCHER_TREASURY_PERMISSION } from '../../lib/noVoucherPermission';
import { toast } from 'react-hot-toast';
import { 
  formatCurrencyLabel,
  codeInText, formatPersianCode,
  formatPersianDate,
  formatPersianPrice, 
  getTodayJalaliDate, 
  toPersianDigits, 
  toEnglishDigits 
} from '../../utils';
import { FinancialAmountInput } from '../common/FinancialAmountInput';
import { fin } from '../../lib/financialDecimal';
import { accountCurrencyOf, accountForMethod, defaultSettlementAccountId, settlementAccountsFor, halfRemainingAmount, type SettlementMethod } from '../../lib/invoices/settlementAccounts';
import { settlementDefaultDescription } from '../../lib/invoices/settlementDescription';
import { DialogLayer } from '../common/DialogLayer';
import { useAskBeforeClose } from '../../hooks/useAskBeforeClose';
import { SettlementRateField } from './SettlementRateField';
import { SettlementMoneyChoice } from './SettlementMoneyChoice';
import { rialAfterRate, rialSettlementUnits, settleAllWithRial } from '../../lib/invoices/rialSettlementForm';
import { rialForSettlement } from '../../lib/treasury/foreignSettlement';
import { isForeignTreasuryCurrency } from '../../lib/treasury/openingRate';
import { useShownRial } from '../../contexts/RialDisplayContext';
import { PAYMENT_METHOD_LABELS, treasuryMethodLabel } from '../../lib/treasury/treasuryExport';
import { useBankAccountOptionsQuery } from '../../hooks/accounting/useTreasuryQueries';
import { useOpeningRead } from '../../hooks/queries/readOnEveryOpening';
import type { BankAccountOption } from '../../types';
import { settlementSourceLabel, type SettlementAllocationView } from '../../lib/treasury/settlementAllocation';

const NO_ACCOUNTS: BankAccountOption[] = [];

interface SettlementItem {
  id: number;
  transactionNumber: string;
  type: string;
  method: string;
  amount: number;
  date: string;
  status: string;
  trackingNumber?: string | null;
  bankAccountId?: number | null;
  description?: string | null;
}

interface InvoiceSettlementModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
  document: {
    id: number;
    refNumber?: string;
    ref_number?: string;
    buyerName?: string | null;
    buyer_name?: string | null;
    /** v9.0.459 (TD-907): طرف حساب سند با شناسه (TD-778)؛ دریافت یا پرداخت با همین شناسه ثبت می‌شود */
    partyId?: number | null;
    type?: string;
    currency?: string;
    totalAmount?: number;
    total_amount?: number;
    /** v7.0.32 (TD-197): خالص اقلام + مالیات ساختاریافته */
    payableAmount?: number;
    paidAmount?: number;
    remainingAmount?: number;
    settlementStatus?: string;
    settlements?: SettlementItem[];
    /** v11 phase 6.1t (M11 / U2): parts of receipts and cheques put on this document */
    allocations?: SettlementAllocationView[];
  } | null;
}

export const InvoiceSettlementModal: React.FC<InvoiceSettlementModalProps> = ({
  isOpen,
  onClose,
  onSuccess,
  document: doc
}) => {
  const fieldId = useId();
  // 10.3 (ARCH review finding 3): the accounts come from the shared cache (v9.0.97, TD-505, t7: pick list without account
  // number or balance), so an account added or changed in the treasury shows here; each opening reads them again
  const showing = isOpen && doc !== null;
  const accountsQuery = useBankAccountOptionsQuery({ enabled: showing, readOnEveryOpening: true });
  const accountsRead = useOpeningRead(accountsQuery, showing);
  const accounts = accountsRead.data;
  const bankAccounts = accounts ?? NO_ACCOUNTS;
  const isLoadingAccounts = showing && accounts === undefined && accountsQuery.isFetching;
  /** each opening picks its default account once, when the accounts are there; a later refresh keeps the user's choice */
  const defaultAccountPending = useRef(false);
  const [selectedAccountId, setSelectedAccountId] = useState<number | ''>('');
  const [amountStr, setAmountStr] = useState<string>('');
  const [exchangeRate, setExchangeRate] = useState<string>('');
  // v12: rials paid for a foreign document, at an agreed rate
  const [paysRial, setPaysRial] = useState<boolean>(false);
  const [date, setDate] = useState<string>(getTodayJalaliDate());
  // v8.0.26 (TD-278، تصمیم مالک محصول): تسویه با چک از «مدیریت چک‌های صیادی» ثبت می‌شود، نه از این فرم
  // v12: a bank transfer until the user picks another; what they picked stays for the next document while the page is open
  const [method, setMethod] = useState<SettlementMethod>('bank_transfer');
  const [trackingNumber, setTrackingNumber] = useState<string>('');
  const [description, setDescription] = useState<string>('');
  const [createVoucher, setCreateVoucher] = useState<boolean>(true);
  // v8.0.118 (TD-409): تسویه بدون سند حسابداری فقط برای دارنده مجوز جدا (سرور هم می‌سنجد)
  const canSkipVoucher = useHasPermission(NO_VOUCHER_TREASURY_PERMISSION);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);

  // Initialize or reset form when modal opens
  useEffect(() => {
    if (!isOpen || !doc) return;

    const totalAmt = Number(doc.payableAmount ?? doc.totalAmount ?? doc.total_amount ?? 0);
    const paidAmt = Number(doc.paidAmount ?? 0);
    const remain = Math.max(0, doc.remainingAmount !== undefined ? doc.remainingAmount : fin(totalAmt).subtract(paidAmt).toNumber());
    
    setAmountStr(remain > 0 ? String(remain) : '');
    setExchangeRate('');
    setPaysRial(false);
    setDate(getTodayJalaliDate());
    setTrackingNumber('');
    
    const docRef = doc.refNumber || doc.ref_number || '';
    const buyer = doc.buyerName || doc.buyer_name || '';
    const isPurchase = ['receipt', 'production_receipt', 'purchase'].includes(doc.type || '');
    
    setDescription(settlementDefaultDescription({ refNumber: docRef, buyerName: buyer, isPurchase }));
    setSelectedAccountId('');
    defaultAccountPending.current = true;
  }, [isOpen, doc]);

  useEffect(() => {
    if (!doc || !accounts || !defaultAccountPending.current) return;
    defaultAccountPending.current = false;
    // v9.0.345 (TD-802): پیش‌فرض از حساب‌های هم‌ارز فاکتور، هم‌نوع روش انتخابی
    setSelectedAccountId(defaultSettlementAccountId(accounts, paysRial ? 'IRR' : doc.currency || 'IRR', method));
  }, [doc, accounts, paysRial, method]);

  // each failed read of this opening says so once; a closed window and an earlier opening's error stay quiet
  const accountsFailedAt = accountsRead.failedAt;
  useEffect(() => {
    if (accountsFailedAt) toast.error('خطا در دریافت فهرست حساب‌های بانکی و صندوق‌ها');
  }, [accountsFailedAt]);

  // v11 phase 6.3 (U3): the figures of the invoice read in the display unit; the amount field stays in rial with its toman equivalent
  const shown = useShownRial();

  const close = useAskBeforeClose(onClose, { selectedAccountId, amountStr, exchangeRate, paysRial, date, method, trackingNumber, description, createVoucher }, { open: isOpen });
  if (!isOpen || !doc) return null;

  const totalAmount = Number(doc.payableAmount ?? doc.totalAmount ?? doc.total_amount ?? 0);
  const paidAmount = Number(doc.paidAmount ?? 0);
  const remainingAmount = Math.max(0, doc.remainingAmount !== undefined ? doc.remainingAmount : fin(totalAmount).subtract(paidAmount).toNumber());
  const currency = doc.currency || 'IRR';
  const isForeign = isForeignTreasuryCurrency(currency);
  // the money that moves: the document's own currency, or rials
  const moneyCurrency = paysRial ? 'IRR' : currency;
  const usableAccounts = settlementAccountsFor(bankAccounts, moneyCurrency);
  const isPurchase = ['receipt', 'production_receipt', 'purchase'].includes(doc.type || '');
  const docRef = doc.refNumber || doc.ref_number || '';
  const partyName = doc.buyerName || doc.buyer_name || (isPurchase ? 'تامین‌کننده' : 'مشتری');

  const parsedAmount = Number(toEnglishDigits(amountStr).replace(/,/g, '')) || 0;
  const rialUnits = paysRial ? rialSettlementUnits(parsedAmount, exchangeRate, remainingAmount) : null;
  const settledUnits = rialUnits ? rialUnits.units : parsedAmount;

  const handleMethodChange = (next: SettlementMethod) => {
    setMethod(next);
    setSelectedAccountId(chosen => accountForMethod(bankAccounts, paysRial ? 'IRR' : currency, next, chosen));
  };
  const handleMoneyChange = (rial: boolean) => {
    if (rial === paysRial) return;
    setPaysRial(rial);
    setSelectedAccountId(defaultSettlementAccountId(bankAccounts, rial ? 'IRR' : currency, method));
    setAmountStr(rial ? rialAfterRate('', '', exchangeRate, remainingAmount) : (remainingAmount > 0 ? String(remainingAmount) : ''));
  };
  const handleRateChange = (rate: string) => {
    if (paysRial) setAmountStr(rialAfterRate(amountStr, exchangeRate, rate, remainingAmount));
    setExchangeRate(rate);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (parsedAmount <= 0) {
      toast.error('لطفاً مبلغ تسویه را به درستی وارد کنید.');
      return;
    }

    if (isForeign && !(Number(exchangeRate) > 1)) {
      toast.error(paysRial ? 'لطفاً نرخ توافقی (ریال برای هر واحد ارز) را وارد کنید.' : 'لطفاً نرخ روز ارز (ریال برای هر واحد) را وارد کنید.');
      return;
    }

    if (!selectedAccountId) {
      toast.error('لطفاً حساب بانکی یا صندوق دریافت/پرداخت را انتخاب کنید.');
      return;
    }

    if (!date.trim()) {
      toast.error('تاریخ تسویه الزامی است.');
      return;
    }

    setIsSubmitting(true);
    try {
      const payload = {
        type: isPurchase ? 'payment' : 'receipt',
        date: date.trim(),
        method,
        amount: parsedAmount,
        currency: moneyCurrency,
        exchangeRate: isForeign && !paysRial ? exchangeRate : undefined,
        bankAccountId: Number(selectedAccountId),
        partyType: isPurchase ? 'supplier' : 'customer',
        // v9.0.459 (TD-907): شناسه طرف حساب سند تا ردیف سند حسابداری با تغییر نام طرف حساب از کارت او بیرون نیفتد
        partyId: doc.partyId ?? undefined,
        partyName: partyName.trim() || (isPurchase ? 'تامین‌کننده' : 'مشتری'),
        trackingNumber: trackingNumber.trim() || undefined,
        // rials are put on a foreign document in its currency, and what is beyond its remaining stays on account
        ...(rialUnits
          ? { settlementCurrency: currency, settlementRate: exchangeRate, allocations: rialUnits.onDocument > 0 ? [{ documentId: doc.id, amount: rialUnits.onDocument }] : [] }
          : { documentId: doc.id }),
        description: description.trim() || undefined,
        createVoucher: canSkipVoucher && !paysRial ? createVoucher : true,
      };

      await fetchJson('/accounting/treasury', {
        method: 'POST',
        body: JSON.stringify(payload),
      });

      // the toast repeats the amount just typed in the rial field, so it stays in rial (U3)
      toast.success(
        isPurchase 
          ? `پرداخت به مبلغ ${formatPersianPrice(parsedAmount, moneyCurrency)} با موفقیت ثبت شد.`
          : `تسویه و دریافت وجه به مبلغ ${formatPersianPrice(parsedAmount, moneyCurrency)} با موفقیت ثبت گردید.`
      );
      onSuccess();
      onClose();
    } catch (err: any) {
      toast.error(err?.message || 'خطا در ثبت تسویه فاکتور');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSetFullRemaining = () => {
    if (!paysRial) { setAmountStr(String(remainingAmount)); return; }
    const all = settleAllWithRial(parsedAmount, exchangeRate, remainingAmount);
    if (!all) { toast.error('نخست نرخ توافقی یا مبلغ ریالی را وارد کنید.'); return; }
    setAmountStr(all.rial);
    setExchangeRate(all.rate);
  };

  const handleSetHalfRemaining = () => {
    const half = halfRemainingAmount(remainingAmount, currency);
    if (!paysRial) { setAmountStr(half); return; }
    const rial = rialForSettlement(half, exchangeRate);
    if (!rial.isPositive()) { toast.error('نخست نرخ توافقی را وارد کنید.'); return; }
    setAmountStr(rial.toString());
  };

  return (
    <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm animate-in fade-in duration-200">
      <DialogLayer onClose={close} disabled={isSubmitting} />
      <div 
        className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-xl overflow-hidden flex flex-col max-h-[92vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="px-6 py-4 bg-gradient-to-r from-slate-50 to-slate-100/80 border-b border-slate-200 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className={`w-10 h-10 rounded-xl flex items-center justify-center ${
              isPurchase ? 'bg-amber-100 text-amber-700' : 'bg-emerald-100 text-emerald-700'
            }`}>
              {isPurchase ? <ArrowUpRight size={22} /> : <ArrowDownLeft size={22} />}
            </div>
            <div>
              <h3 className="font-bold text-slate-800 text-base flex items-center gap-2">
                <span>{isPurchase ? 'پرداخت و تسویه فاکتور خرید' : 'دریافت و تسویه سریع فاکتور'}</span>
                <span className="font-mono text-xs bg-white px-2 py-0.5 rounded-md border border-slate-200 text-slate-600">
                  {toPersianDigits(docRef)}
                </span>
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                طرف حساب: <strong className="text-slate-700">{partyName}</strong>
              </p>
            </div>
          </div>
          <button aria-label="بستن"
            onClick={close}
            disabled={isSubmitting}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-200/60 transition-colors"
          >
            <X size={20} />
          </button>
        </div>

        {/* Modal Body */}
        <form onSubmit={handleSubmit} className="p-6 overflow-y-auto space-y-5 flex-1">
          {/* Balance Overview Card */}
          <div className="bg-slate-50 rounded-xl p-4 border border-slate-200/80 grid grid-cols-3 gap-3 text-center">
            <div className="p-2 bg-white rounded-lg border border-slate-100">
              <span className="block text-[11px] text-slate-500 font-medium">مبلغ کل فاکتور</span>
              <span className="font-bold text-sm text-slate-800 mt-1 block">
                {shown.money(totalAmount, currency)}
              </span>
            </div>

            <div className="p-2 bg-white rounded-lg border border-slate-100">
              <span className="block text-[11px] text-slate-500 font-medium">پرداخت‌شده قبلی</span>
              <span className="font-bold text-sm text-emerald-700 mt-1 block">
                {shown.money(paidAmount, currency)}
              </span>
            </div>

            <div className={`p-2 rounded-lg border ${
              remainingAmount > 0 
                ? 'bg-amber-50/70 border-amber-200/80' 
                : 'bg-emerald-50/70 border-emerald-200/80'
            }`}>
              <span className="block text-[11px] text-slate-600 font-medium">مانده قابل تسویه</span>
              <span className={`font-black text-sm mt-1 block ${
                remainingAmount > 0 ? 'text-amber-700' : 'text-emerald-700'
              }`}>
                {shown.money(remainingAmount, currency)}
              </span>
            </div>
          </div>

          {isForeign && (
            <SettlementMoneyChoice currency={currency} paysRial={paysRial} onChange={handleMoneyChange} isPurchase={isPurchase} hasParty={Boolean(doc.partyId)} />
          )}

          {/* Amount Field with Quick Buttons */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
                <Banknote size={15} className="text-emerald-600" />
                <span>مبلغ پرداختی این نوبت ({formatCurrencyLabel(moneyCurrency)})</span>
                <span className="text-rose-500">*</span>
              </label>

              {remainingAmount > 0 && (
                <div className="flex items-center gap-1.5 text-xs">
                  <button
                    type="button"
                    onClick={handleSetFullRemaining}
                    className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 hover:bg-emerald-100 text-[11px] transition-colors"
                  >
                    تسویه کل مانده
                  </button>
                  {remainingAmount > 1000 && (
                    <button
                      type="button"
                      onClick={handleSetHalfRemaining}
                      className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 hover:bg-slate-200 text-[11px] transition-colors"
                    >
                      نصف مبلغ
                    </button>
                  )}
                </div>
              )}
            </div>

            <FinancialAmountInput
              value={amountStr}
              currency={moneyCurrency}
              onChange={(val) => setAmountStr(val > 0 ? String(val) : '')}
              placeholder="مبلغ را وارد کنید..."
              required
              showWordsBadge={true}
              showTomanEquivalent={true}
            />
            
            {rialUnits && rialUnits.units > 0 && (
              <p data-testid="rial-settlement-units" className="text-[11px] text-slate-600 mt-1">
                این مبلغ با نرخ توافقی معادل <strong>{formatPersianPrice(rialUnits.units, currency, 4)}</strong> است و همین مقدار از حساب ارزی طرف کم می‌شود.
              </p>
            )}
            {settledUnits > remainingAmount && remainingAmount > 0 && (
              <p className="text-[11px] text-amber-700 mt-1 flex items-center gap-1">
                <AlertCircle size={12} />
                <span>توجه: مبلغ وارد شده بیش از مانده فاکتور است و مابه‌التفاوت به عنوان بستانکاری طرف‌حساب منظور می‌گردد.</span>
              </p>
            )}
          </div>

          {isForeign && <SettlementRateField currency={currency} value={exchangeRate} onChange={handleRateChange} isPurchase={isPurchase} agreed={paysRial} />}

          {/* Payment Method Selector */}
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-2">روش پرداخت / دریافت</label>
            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => handleMethodChange('pos')}
                className={`flex flex-col items-center justify-center p-2.5 rounded-xl border text-xs font-medium transition-all ${
                  method === 'pos'
                    ? 'border-emerald-500 bg-emerald-50/50 text-emerald-800 shadow-sm ring-1 ring-emerald-500'
                    : 'border-slate-200 hover:border-slate-300 bg-white text-slate-600'
                }`}
              >
                <CreditCard size={18} className={method === 'pos' ? 'text-emerald-600 mb-1' : 'text-slate-400 mb-1'} />
                <span>{PAYMENT_METHOD_LABELS.pos}</span>
              </button>

              <button
                type="button"
                onClick={() => handleMethodChange('bank_transfer')}
                className={`flex flex-col items-center justify-center p-2.5 rounded-xl border text-xs font-medium transition-all ${
                  method === 'bank_transfer'
                    ? 'border-emerald-500 bg-emerald-50/50 text-emerald-800 shadow-sm ring-1 ring-emerald-500'
                    : 'border-slate-200 hover:border-slate-300 bg-white text-slate-600'
                }`}
              >
                <Building2 size={18} className={method === 'bank_transfer' ? 'text-emerald-600 mb-1' : 'text-slate-400 mb-1'} />
                <span>{PAYMENT_METHOD_LABELS.bank_transfer}</span>
              </button>

              <button
                type="button"
                onClick={() => handleMethodChange('cash')}
                className={`flex flex-col items-center justify-center p-2.5 rounded-xl border text-xs font-medium transition-all ${
                  method === 'cash'
                    ? 'border-emerald-500 bg-emerald-50/50 text-emerald-800 shadow-sm ring-1 ring-emerald-500'
                    : 'border-slate-200 hover:border-slate-300 bg-white text-slate-600'
                }`}
              >
                <Banknote size={18} className={method === 'cash' ? 'text-emerald-600 mb-1' : 'text-slate-400 mb-1'} />
                <span>{PAYMENT_METHOD_LABELS.cash}</span>
              </button>

            </div>
          </div>

          {/* Account Selection & Date */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1.5">
                حساب بانکی یا صندوق مقصد <span className="text-rose-500">*</span>
              </label>
              {isLoadingAccounts ? (
                <div className="h-10 bg-slate-100 rounded-xl animate-pulse" />
              ) : (
                <select aria-label="حساب یا صندوق"
                  value={selectedAccountId}
                  onChange={(e) => setSelectedAccountId(Number(e.target.value))}
                  className="w-full text-xs font-medium text-slate-800 bg-white border border-slate-300 rounded-xl px-3 py-2.5 focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 outline-none"
                  required
                >
                  <option value="">انتخاب حساب / صندوق...</option>
                  {usableAccounts.map((acc) => (
                    <option key={acc.id} value={acc.id}>
                      {acc.title} {acc.bankName ? `(${acc.bankName})` : ''} - کد {codeInText(acc.code)} - {formatCurrencyLabel(accountCurrencyOf(acc))}
                    </option>
                  ))}
                </select>
              )}
              {!isLoadingAccounts && usableAccounts.length === 0 && (
                <p className="text-[11px] text-rose-600 mt-1.5">
                  حساب بانکی یا صندوقی با ارز {formatCurrencyLabel(moneyCurrency)} تعریف نشده است؛ نخست در خزانه حسابی با این ارز بسازید
                  {isForeign && !paysRial ? ' یا اگر پول آن ریالی جابه‌جا شده است، «ریال» را انتخاب کنید' : ''}.
                </p>
              )}
            </div>

            <div>
              <label htmlFor={`${fieldId}-date`} className="block text-xs font-bold text-slate-700 mb-1.5 flex items-center gap-1">
                <Calendar size={13} className="text-slate-400" />
                <span>تاریخ تسویه</span>
                <span className="text-rose-500">*</span>
              </label>
              <input
                id={`${fieldId}-date`}
                type="text"
                value={toPersianDigits(date)}
                onChange={(e) => setDate(toEnglishDigits(e.target.value))}
                placeholder="۱۴۰۴/۰۱/۰۱"
                className="w-full text-xs font-medium text-slate-800 bg-white border border-slate-300 rounded-xl px-3 py-2.5 focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 outline-none"
                required
              />
            </div>
          </div>

          {/* Tracking Number & Description */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor={`${fieldId}-tracking-number`} className="block text-xs font-bold text-slate-700 mb-1.5 flex items-center gap-1">
                <Hash size={13} className="text-slate-400" />
                <span>شماره پیگیری / ارجاع (اختیاری)</span>
              </label>
              <input
                id={`${fieldId}-tracking-number`}
                type="text"
                value={trackingNumber}
                onChange={(e) => setTrackingNumber(e.target.value)}
                placeholder="کد پیگیری تراکنش بانکی..."
                className="w-full text-xs text-slate-800 bg-white border border-slate-300 rounded-xl px-3 py-2.5 focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 outline-none placeholder:text-slate-400"
              />
            </div>

            <div>
              <label htmlFor={`${fieldId}-description`} className="block text-xs font-bold text-slate-700 mb-1.5">شرح پرداخت</label>
              <input
                id={`${fieldId}-description`}
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="شرح تسویه..."
                className="w-full text-xs text-slate-800 bg-white border border-slate-300 rounded-xl px-3 py-2.5 focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 outline-none placeholder:text-slate-400"
              />
            </div>
          </div>

          {/* Auto Journal Voucher Option */}
          {canSkipVoucher && !paysRial && (
          <div className="bg-slate-50 p-3 rounded-xl border border-slate-200 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <ShieldCheck size={18} className="text-emerald-600" />
              <div>
                <span className="text-xs font-bold text-slate-700 block">صدور خودکار سند حسابداری</span>
                <span className="text-[11px] text-slate-500">
                  ثبت همزمان سند بستانکاری مشتری/فروشنده و بدهکاری بانک یا صندوق
                </span>
              </div>
            </div>
            <label className="relative inline-flex items-center cursor-pointer">
              <input 
                type="checkbox" 
                checked={createVoucher} 
                onChange={(e) => setCreateVoucher(e.target.checked)}
                className="sr-only peer" 
              />
              <div className="w-9 h-5 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-emerald-600"></div>
            </label>
          </div>
          )}

          {/* Previous Settlement History (if any) */}
          {doc.settlements && doc.settlements.length > 0 && (
            <div className="pt-2 border-t border-slate-100">
              <span className="text-xs font-bold text-slate-700 mb-2 block flex items-center gap-1">
                <Clock size={13} className="text-slate-400" />
                <span>سوابق پرداخت‌های این فاکتور ({toPersianDigits(doc.settlements.length)} مورد)</span>
              </span>
              <div className="space-y-1.5 max-h-28 overflow-y-auto">
                {doc.settlements.map((st) => (
                  <div key={st.id} className="flex items-center justify-between text-[11px] bg-slate-50 px-2.5 py-1.5 rounded-lg border border-slate-200/60">
                    <div className="flex items-center gap-2 text-slate-600">
                      <span className="font-mono font-medium">{toPersianDigits(st.date)}</span>
                      <span>•</span>
                      <span className="text-slate-500">
                        {treasuryMethodLabel(st.method)}
                      </span>
                      {st.trackingNumber && (
                        <span className="text-slate-500 font-mono text-[10px]">({st.trackingNumber})</span>
                      )}
                    </div>
                    <span className="font-bold text-emerald-700">
                      {shown.money(st.amount, currency)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* v11 phase 6.1t (M11 / U2): receipts and cheques put on this document from the treasury or the cheque book */}
          {doc.allocations && doc.allocations.length > 0 && (
            <div className="pt-2 border-t border-slate-100">
              <span className="text-xs font-bold text-slate-700 mb-2 block flex items-center gap-1">
                <Clock size={13} className="text-slate-400" />
                <span>دریافت‌ها و چک‌های نشسته روی این فاکتور ({toPersianDigits(doc.allocations.length)} مورد)</span>
              </span>
              <div className="space-y-1.5 max-h-28 overflow-y-auto">
                {doc.allocations.map((part) => (
                  <div key={part.id} className="flex items-center justify-between text-[11px] bg-slate-50 px-2.5 py-1.5 rounded-lg border border-slate-200/60">
                    <div className="flex items-center gap-2 text-slate-600">
                      <span className="font-mono font-medium">{part.date ? formatPersianDate(part.date) : '—'}</span>
                      <span>•</span>
                      <span className="text-slate-500">{settlementSourceLabel(part.source)}</span>
                      <span className="text-slate-500 font-mono text-[10px]">({formatPersianCode(part.sourceNumber)})</span>
                    </div>
                    <span className="font-bold text-emerald-700">
                      {shown.money(part.amount, currency)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </form>

        {/* Modal Footer */}
        <div className="px-6 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between">
          <button
            type="button"
            onClick={close}
            disabled={isSubmitting}
            className="px-4 py-2 text-xs font-medium text-slate-600 hover:text-slate-800 hover:bg-slate-200/60 rounded-xl transition-colors"
          >
            انصراف
          </button>

          <button
            type="button"
            onClick={handleSubmit}
            disabled={isSubmitting || parsedAmount <= 0 || !selectedAccountId}
            className="px-5 py-2 text-xs font-bold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 disabled:hover:bg-emerald-600 rounded-xl shadow-sm hover:shadow transition-all flex items-center gap-2"
          >
            {isSubmitting ? (
              <>
                <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                <span>در حال ثبت...</span>
              </>
            ) : (
              <>
                <CheckCircle2 size={16} />
                <span>{isPurchase ? 'تأیید و ثبت پرداخت' : 'تأیید و ثبت تسویه'}</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
};

export default InvoiceSettlementModal;
