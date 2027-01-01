import React, { useState, useEffect, useCallback, useId } from 'react';
import { RefreshCw, Sparkles, Filter } from 'lucide-react';
import { AccountSearchSelect } from '../AccountSearchSelect';
import { formatCurrencyLabel, getIranianBankFromCard, getIranianBankFromSheba } from '../../../utils';
import { BankCardInput, ShebaInput, FinancialAmountInput } from '../../common';
import { fetchJson } from '../../../api';
import type { BankAccount, BankAccountType, Account } from '../../../types';
import { sameTreasuryCurrency, TREASURY_CURRENCIES } from '../../../lib/treasury/treasuryCurrency';
import { DialogLayer } from '../../common/DialogLayer';
import { useAskBeforeClose } from '../../../hooks/useAskBeforeClose';
import { JalaliDateInput } from '../../common/JalaliDateInput';
import { getTodayIsoDate } from '../../../utils/dateUtils';
import { isForeignTreasuryCurrency, isOpeningRate, OPENING_RATE_REQUIRED_MESSAGE, openingToCorrect } from '../../../lib/treasury/openingRate';
import { OpeningRateField } from './OpeningRateField';
import { PETTY_CASH_CURRENCY, PETTY_CASH_RIAL_ONLY_MESSAGE } from '../../../lib/treasury/pettyCash';
import { defaultTreasuryLedger, defaultTreasuryLedgerCode, TREASURY_LEDGER_REQUIRED_MESSAGE } from '../../../lib/treasury/treasuryLedgerDefault';

interface BankAccountModalProps {
  isOpen: boolean;
  onClose: () => void;
  editingBank: BankAccount | null;
  accounts: Account[];
  /** واحد نمایش مبالغ ریالی؛ موجودی اولیه همیشه به ارز خود حساب وارد می‌شود */
  appCurrency: string;
  onSave: (data: any, editingId?: number) => Promise<void>;
}

export const BankAccountModal: React.FC<BankAccountModalProps> = ({
  isOpen,
  onClose,
  editingBank,
  accounts,
  onSave,
}) => {
  const fieldId = useId();
  const [formData, setFormData] = useState({
    code: '',
    title: '',
    type: 'bank' as BankAccountType,
    bankName: '',
    branch: '',
    accountNumber: '',
    cardNumber: '',
    shebaNumber: '',
    initialBalance: 0,
    currency: 'IRR' as string,
    accountId: null as number | null,
    openingDate: '',
    openingExchangeRate: 0,
  });
  const [isSaving, setIsSaving] = useState(false);
  const [isLoadingCode, setIsLoadingCode] = useState(false);
  const [autoCodeGenerated, setAutoCodeGenerated] = useState(false);
  /** آخرین کد پیشنهادی سرور؛ اگر کاربر تغییرش ندهد کد نهایی هنگام ثبت از شمارنده سرور گرفته می‌شود (v8.0.78، TD-325) */
  const [suggestedCode, setSuggestedCode] = useState('');
  const [showAllAccounts, setShowAllAccounts] = useState(false);
  /** v11 phase 6.3b (U19): the user picked the ledger, so a change of type or currency keeps it */
  const [ledgerPickedByUser, setLedgerPickedByUser] = useState(false);
  const [ledgerError, setLedgerError] = useState('');
  const [rateError, setRateError] = useState('');

  // واکشی کد خودکار پیشنهادی برای حساب جدید بر اساس نوع
  const fetchNextCode = useCallback(async (accountType: BankAccountType) => {
    try {
      setIsLoadingCode(true);
      const res = await fetchJson<{ code: string }>(`/accounting/banks/next-code?type=${accountType}`);
      if (res && res.code) {
        setFormData(prev => ({ ...prev, code: res.code }));
        setSuggestedCode(res.code);
        setAutoCodeGenerated(true);
      }
    } catch {
      // در صورت بروز خطا در شبکه، تولید کد محلی بر اساس پیشوند
      const prefix = accountType === 'cash' || accountType === 'petty_cash' ? 'CASH' : accountType === 'pos' ? 'POS' : 'BANK';
      setFormData(prev => ({ ...prev, code: `${prefix}-01` }));
      setAutoCodeGenerated(true);
    } finally {
      setIsLoadingCode(false);
    }
  }, []);

  useEffect(() => {
    if (editingBank) {
      setFormData({
        code: editingBank.code || '',
        title: editingBank.title || '',
        type: (editingBank.type as any) || 'bank',
        bankName: editingBank.bankName || '',
        branch: editingBank.branch || '',
        accountNumber: editingBank.accountNumber || '',
        cardNumber: editingBank.cardNumber || '',
        shebaNumber: editingBank.shebaNumber || '',
        initialBalance: editingBank.initialBalance || 0,
        currency: (editingBank.currency || 'IRR').toUpperCase(),
        accountId: editingBank.accountId || null,
        openingDate: editingBank.openingDate || '',
        openingExchangeRate: editingBank.openingExchangeRate || 0,
      });
      setAutoCodeGenerated(false);
      setShowAllAccounts(false);
      setLedgerPickedByUser(true);
      setLedgerError('');
      setRateError('');
    } else if (isOpen) {
      setFormData({
        code: '',
        title: '',
        type: 'bank',
        bankName: '',
        branch: '',
        accountNumber: '',
        cardNumber: '',
        shebaNumber: '',
        initialBalance: 0,
        currency: 'IRR',
        accountId: null,
        openingDate: getTodayIsoDate(),
        openingExchangeRate: 0,
      });
      setAutoCodeGenerated(false);
      setShowAllAccounts(false);
      setLedgerPickedByUser(false);
      setLedgerError('');
      setRateError('');
      void fetchNextCode('bank');
    }
  }, [editingBank, isOpen, fetchNextCode]);

  // v11 phase 6.3b (U19): a new account takes the standard ledger of its type and currency until the user picks one
  useEffect(() => {
    if (!isOpen || editingBank || ledgerPickedByUser) return;
    // no standard ledger for the new type or currency clears the earlier automatic one instead of keeping a wrong ledger
    const suggestedId = defaultTreasuryLedger(Array.isArray(accounts) ? accounts : [], formData.type, formData.currency)?.id ?? null;
    if (suggestedId !== formData.accountId) setFormData(prev => ({ ...prev, accountId: suggestedId }));
  }, [isOpen, editingBank, ledgerPickedByUser, accounts, formData.type, formData.currency, formData.accountId]);

  // هر بار که کاربر نوع حساب را تغییر داد و در حالت ایجاد بود، کد جدید متناسب واکشی شود
  // v10.1.32 (D-16): تنخواه‌گردان ریالی است و سرفصل ۱۰۰۶ را پیش‌فرض می‌گیرد
  const handleTypeChange = (newType: BankAccountType) => {
    const pettyLedger = defaultTreasuryLedger(Array.isArray(accounts) ? accounts : [], 'petty_cash', PETTY_CASH_CURRENCY);
    setFormData(prev => newType === 'petty_cash'
      ? { ...prev, type: newType, currency: PETTY_CASH_CURRENCY, openingExchangeRate: 0, accountId: prev.accountId ?? pettyLedger?.id ?? null }
      : { ...prev, type: newType });
    if (!editingBank) {
      void fetchNextCode(newType);
    }
  };

  const close = useAskBeforeClose(onClose, formData, { open: isOpen });
  if (!isOpen) return null;

  const balanceIsNew = !editingBank || Number(formData.initialBalance) !== Number(editingBank.initialBalance || 0);
  const rateChanged = formData.openingExchangeRate !== (editingBank?.openingExchangeRate || 0);
  // v12: a foreign balance needs the rate of the start date, also to lower it to zero; an older account can still be renamed without one
  const rateRequired = isForeignTreasuryCurrency(formData.currency)
    && (Number(formData.initialBalance) !== 0 ? balanceIsNew || rateChanged : Boolean(editingBank) && balanceIsNew);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    // only a new balance needs the ledger: an older account with a balance and no ledger can still be renamed (as the server allows)
    if (balanceIsNew && Number(formData.initialBalance) !== 0 && !formData.accountId) {
      setLedgerError(TREASURY_LEDGER_REQUIRED_MESSAGE);
      return;
    }
    if (rateRequired && !isOpeningRate(formData.openingExchangeRate)) {
      setRateError(OPENING_RATE_REQUIRED_MESSAGE);
      return;
    }
    setIsSaving(true);
    try {
      const serverAssignsCode = !editingBank && autoCodeGenerated && formData.code.trim() === suggestedCode;
      // 10.3 package 4 (OBS-R1-65): an edit sends the start date only when the user changed it
      const { openingDate, openingExchangeRate, ...rest } = formData;
      const sendsOpeningDate = !editingBank || openingDate !== (editingBank.openingDate || '');
      const currencyChanged = !sameTreasuryCurrency(formData.currency, editingBank?.currency);
      const sendsRate = isForeignTreasuryCurrency(formData.currency)
        && (!editingBank || rateChanged || currencyChanged || Boolean(openingToCorrect(editingBank, formData.currency, openingExchangeRate)));
      const payload = { ...rest, ...(sendsOpeningDate ? { openingDate } : {}), ...(sendsRate ? { openingExchangeRate: openingExchangeRate || null } : {}) };
      await onSave(serverAssignsCode ? { ...payload, code: '' } : payload, editingBank?.id);
      onClose();
    } catch {
      // Error handled in parent
    } finally {
      setIsSaving(false);
    }
  };

  const safeAccounts = Array.isArray(accounts) ? accounts : [];

  // فیلتر هوشمند سرفصل‌های معین حسابداری متناسب با نوع حساب خزانه
  const treasuryAccountFilter = (acc: Account): boolean => {
    if (showAllAccounts) return true;
    const c = String(acc.code || '').trim();

    // اگر حساب انتخابی فعلی باشد، همیشه نمایش داده شود تا انتخاب کاربر حفظ شود
    if (formData.accountId && acc.id === formData.accountId) {
      return true;
    }

    if (formData.type === 'petty_cash') {
      return c.startsWith(defaultTreasuryLedgerCode('petty_cash', PETTY_CASH_CURRENCY)) || (c.startsWith('10') && acc.name.includes('تنخواه'));
    } else if (formData.type === 'cash') {
      // سرفصل‌های صندوق و تنخواه‌گردان (1001، 1002، 1006) یا هر معینی زیر کل 10 که نام صندوق/نقد داشته باشد
      return c.startsWith('1001') || c.startsWith('1002') || c.startsWith('1006') || 
        (c.startsWith('10') && (acc.name.includes('صندوق') || acc.name.includes('نقد') || acc.name.includes('تنخواه')));
    } else if (formData.type === 'pos') {
      // دستگاه‌های کارتخوان (1005) یا زیرمجموعه کل 10 مرتبط با کارتخوان یا بانک
      return c.startsWith('1005') || c.startsWith('1003') || 
        (c.startsWith('10') && (acc.name.includes('کارتخوان') || acc.name.includes('POS') || acc.name.includes('بانک')));
    } else {
      // حساب‌های بانکی ریالی و ارزی (1003، 1004) یا زیرمجموعه کل 10 مرتبط با بانک
      return c.startsWith('1003') || c.startsWith('1004') || 
        (c.startsWith('10') && (acc.name.includes('بانک') || acc.name.includes('جاری') || acc.name.includes('سپرده')));
    }
  };

  return (
    <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <DialogLayer onClose={close} disabled={isSaving} />
      <div className="bg-white dark:bg-slate-800 rounded-2xl shadow-2xl max-w-md w-full p-6 border border-slate-200 dark:border-slate-700 max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between mb-4">
          <h3 className="font-bold text-slate-900 dark:text-white text-base">
            {editingBank ? `ویرایش ${editingBank.title}` : 'تعریف حساب بانکی یا صندوق جدید'}
          </h3>
          {!editingBank && autoCodeGenerated && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
              <Sparkles className="w-3 h-3" />
              کدگذاری خودکار
            </span>
          )}
        </div>

        <form onSubmit={handleSubmit} className="space-y-3.5">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400">
                  کد حساب *
                </label>
                {!editingBank && (
                  <button
                    type="button"
                    onClick={() => fetchNextCode(formData.type)}
                    disabled={isLoadingCode}
                    title="تولید مجدد کد خودکار"
                    className="text-[11px] text-indigo-600 dark:text-indigo-400 hover:underline flex items-center gap-0.5 cursor-pointer disabled:opacity-50"
                  >
                    <RefreshCw className={`w-2.5 h-2.5 ${isLoadingCode ? 'animate-spin' : ''}`} />
                    کد جدید
                  </button>
                )}
              </div>
              <input
                type="text"
                required
                value={formData.code}
                onChange={e => setFormData({ ...formData, code: e.target.value })}
                placeholder={isLoadingCode ? 'در حال دریافت...' : 'مثال: BANK-01'}
                className="w-full px-3 py-1.5 text-xs bg-slate-50 dark:bg-slate-700 border border-slate-300 dark:border-slate-600 rounded-xl font-mono"
              />
            </div>

            <div>
              <label htmlFor={`${fieldId}-type`} className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                نوع حساب
              </label>
              <select
                id={`${fieldId}-type`}
                value={formData.type}
                onChange={e => handleTypeChange(e.target.value as BankAccountType)}
                className="w-full px-3 py-1.5 text-xs bg-slate-50 dark:bg-slate-700 border border-slate-300 dark:border-slate-600 rounded-xl"
              >
                <option value="bank">حساب بانکی</option>
                <option value="cash">صندوق نقد کارگاه</option>
                <option value="pos">دستگاه کارتخوان (POS)</option>
                <option value="petty_cash">تنخواه‌گردان</option>
              </select>
            </div>
          </div>

          <div>
            <label htmlFor={`${fieldId}-title`} className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
              عنوان حساب / صندوق *
            </label>
            <input
              id={`${fieldId}-title`}
              type="text"
              required
              placeholder={formData.type === 'petty_cash' ? 'مثال: تنخواه کارگاه - نام تنخواه‌دار' : 'مثال: حساب جاری ملت - کارگاه'}
              value={formData.title}
              onChange={e => setFormData({ ...formData, title: e.target.value })}
              className="w-full px-3 py-1.5 text-xs bg-slate-50 dark:bg-slate-700 border border-slate-300 dark:border-slate-600 rounded-xl"
            />
          </div>

          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400">
                اتصال به سرفصل کدینگ حسابداری (معین)
                {formData.initialBalance !== 0 && (
                  <span className="text-rose-500 mr-1">* (الزامی برای موجودی اولیه)</span>
                )}
              </label>
              <button
                type="button"
                onClick={() => setShowAllAccounts(!showAllAccounts)}
                className="text-[11px] text-slate-500 hover:text-indigo-600 dark:hover:text-indigo-400 flex items-center gap-1 cursor-pointer"
                title="تغییر محدوده نمایش حساب‌ها"
              >
                <Filter className="w-2.5 h-2.5" />
                {showAllAccounts ? 'فیلتر حساب‌های مرتبط خزانه' : 'نمایش همه سرفصل‌ها'}
              </button>
            </div>
            <AccountSearchSelect ariaLabel="حساب معین دفتر"
              accounts={safeAccounts}
              value={formData.accountId || ''}
              onChange={(val) => {
                setFormData({ ...formData, accountId: val ? Number(val) : null });
                setLedgerPickedByUser(true);
                setLedgerError('');
              }}
              filterFn={treasuryAccountFilter}
              placeholder={
                formData.type === 'petty_cash'
                  ? 'جست‌وجو در سرفصل‌های تنخواه‌گردان (کد ۱۰۰۶)...'
                  : formData.type === 'cash'
                  ? 'جست‌وجو در سرفصل‌های صندوق و نقد (کد ۱۰)...'
                  : formData.type === 'pos'
                  ? 'جست‌وجو در سرفصل‌های پوز و کارتخوان (کد ۱۰)...'
                  : 'جست‌وجو در سرفصل‌های بانک‌های ریالی/ارزی (کد ۱۰)...'
              }
            />
            {ledgerError && <p role="alert" className="text-xs font-bold text-rose-600 dark:text-rose-400 mt-1">{ledgerError}</p>}
            <p className="text-[11px] text-slate-500 mt-1">
              {showAllAccounts
                ? 'در حال حاضر همه سرفصل‌های کدینگ نمایش داده می‌شوند.'
                : `فهرست به سرفصل‌های مرتبط با ${formData.type === 'petty_cash' ? 'تنخواه‌گردان' : formData.type === 'cash' ? 'صندوق و نقد' : formData.type === 'pos' ? 'کارتخوان' : 'بانک'} (کل ۱۰) محدود شده است.`}
            </p>
          </div>

          {formData.type !== 'cash' && formData.type !== 'petty_cash' && (
            <>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor={`${fieldId}-bank-name`} className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                    نام بانک
                  </label>
                  <input
                    id={`${fieldId}-bank-name`}
                    type="text"
                    placeholder="ملت، ملی، سامان..."
                    value={formData.bankName}
                    onChange={e => setFormData({ ...formData, bankName: e.target.value })}
                    className="w-full px-3 py-1.5 text-xs bg-slate-50 dark:bg-slate-700 border border-slate-300 dark:border-slate-600 rounded-xl"
                  />
                </div>
                <div>
                  <label htmlFor={`${fieldId}-branch`} className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                    شعبه
                  </label>
                  <input
                    id={`${fieldId}-branch`}
                    type="text"
                    placeholder="مثال: شعبه مرکزی"
                    value={formData.branch}
                    onChange={e => setFormData({ ...formData, branch: e.target.value })}
                    className="w-full px-3 py-1.5 text-xs bg-slate-50 dark:bg-slate-700 border border-slate-300 dark:border-slate-600 rounded-xl"
                  />
                </div>
              </div>

              <div>
                <BankCardInput
                  label="شماره کارت ۱۶ رقمی"
                  value={formData.cardNumber}
                  onChange={val => {
                    setFormData(prev => {
                      const updates: any = { cardNumber: val };
                      if (!prev.bankName) {
                        const detected = getIranianBankFromCard(val);
                        if (detected) updates.bankName = detected.name;
                      }
                      return { ...prev, ...updates };
                    });
                  }}
                  inputClassName="!py-1.5 !text-xs"
                />
              </div>

              <div>
                <ShebaInput
                  label="شماره شبا (IR)"
                  value={formData.shebaNumber}
                  onChange={val => {
                    setFormData(prev => {
                      const updates: any = { shebaNumber: val };
                      if (!prev.bankName) {
                        const detected = getIranianBankFromSheba(val);
                        if (detected) updates.bankName = detected.name;
                      }
                      return { ...prev, ...updates };
                    });
                  }}
                  inputClassName="!py-1.5 !text-xs"
                />
              </div>
            </>
          )}

          {/* v9.0.99 (TD-508، ت۵ الف): ارز حساب؛ پس از نخستین گردش ثابت است و سرور تغییرش را با پیام فارسی رد می‌کند */}
          <div>
            <label htmlFor={`${fieldId}-currency`} className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
              ارز حساب
            </label>
            <select
              id={`${fieldId}-currency`}
              value={formData.currency}
              disabled={formData.type === 'petty_cash'}
              onChange={e => { setFormData({ ...formData, currency: e.target.value, openingExchangeRate: 0 }); setRateError(''); }}
              className="w-full px-3 py-1.5 text-xs bg-slate-50 dark:bg-slate-700 border border-slate-300 dark:border-slate-600 rounded-xl"
            >
              {TREASURY_CURRENCIES.map(code => (
                <option key={code} value={code}>{formatCurrencyLabel(code)}</option>
              ))}
            </select>
            {formData.type === 'petty_cash' ? (
              <p className="text-[11px] text-slate-500 mt-1">{PETTY_CASH_RIAL_ONLY_MESSAGE}</p>
            ) : editingBank && (
              <p className="text-[11px] text-slate-500 mt-1">ارز حساب پس از نخستین تراکنش، چک یا مانده اول دوره تغییر نمی‌کند.</p>
            )}
          </div>

          <div>
            <FinancialAmountInput
              label="موجودی اولیه"
              value={formData.initialBalance}
              currency={formData.currency || 'IRR'}
              onChange={val => setFormData({ ...formData, initialBalance: val })}
              placeholder="۰"
              showWordsBadge={true}
              showTomanEquivalent={true}
              inputClassName="!py-1.5 !text-xs"
            />
          </div>

          <OpeningRateField
            currency={formData.currency}
            initialBalance={formData.initialBalance}
            value={formData.openingExchangeRate}
            onChange={rate => { setFormData(prev => ({ ...prev, openingExchangeRate: rate })); setRateError(''); }}
            error={rateError}
            required={rateRequired}
            editingBank={editingBank}
          />

          {/* 10.3 package 4 (OBS-R1-65, decision ت۴۷ item 2): the opening voucher is dated with the account's start date */}
          <div>
            <label htmlFor={`${fieldId}-opening-date`} className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
              تاریخ آغاز حساب
            </label>
            <JalaliDateInput
              id={`${fieldId}-opening-date`}
              value={formData.openingDate}
              onChange={iso => setFormData(prev => ({ ...prev, openingDate: iso }))}
              disabled={Boolean(editingBank?.openingDateLocked)}
              placeholder="امروز"
              className="w-full px-3 py-1.5 text-xs bg-slate-50 dark:bg-slate-700 border border-slate-300 dark:border-slate-600 rounded-xl"
            />
            <p className="text-[11px] text-slate-500 mt-1">
              {editingBank?.openingDateLocked
                ? 'سند افتتاحیهٔ این حساب تأیید شده است و تاریخ آغاز آن دیگر تغییر نمی‌کند.'
                : editingBank?.openingVoucherIssued
                  ? 'سند افتتاحیهٔ این حساب پیش‌نویس است و با تاریخ آغاز جابه‌جا می‌شود.'
                  : 'سند افتتاحیهٔ موجودی اولیه با همین تاریخ صادر می‌شود؛ خالی یعنی امروز.'}
            </p>
          </div>

          <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-700">
            <button
              type="button"
              onClick={close}
              className="px-4 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 rounded-xl cursor-pointer"
            >
              انصراف
            </button>
            <button
              type="submit"
              disabled={isSaving}
              className="px-5 py-2 text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-500 rounded-xl shadow-sm cursor-pointer disabled:opacity-50"
            >
              {isSaving ? 'در حال ثبت...' : 'ذخیره حساب'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
