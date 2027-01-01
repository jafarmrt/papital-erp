import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { useProjectPickQuery } from '../../../hooks/queries/useProjectQueries';
import { Plus, Wallet } from 'lucide-react';
import { toast } from 'react-hot-toast';
import { Modal } from '../../common/Modal';
import { useAskBeforeClose } from '../../../hooks/useAskBeforeClose';
import { JalaliDateInput } from '../../common/JalaliDateInput';
import { refuseInvalidDecimalInputs } from '../../common/DecimalInput';
import { FinancialAttachmentUploader } from '../FinancialAttachmentUploader';
import { PettyCashLineFields } from './PettyCashLineFields';
import { rialDisplayOf } from '../../../lib/rialDisplay';
import { useOnlineStatus } from '../../../lib/pwa/useOnlineStatus';
import { OFFLINE_SUBMIT_TITLE } from '../../../lib/pwa/phoneLayout';
import { allocationTotal } from '../../../lib/treasury/settlementAllocation';
import { errorMessageOf, formatPersianDate, getTodayIsoDate } from '../../../utils';
import { formatPersianCode } from '../../../utils/persianNumber';
import {
  emptyPettyCashLine, pettyCashExpensePayload, pettyCashLinesTotal, pettyCashStatementError,
  PETTY_CASH_MAX_LINES, type PettyCashLineDraft,
} from '../../../lib/treasury/pettyCash';
import {
  useColleagueExpenseMutation, useColleagueExpensesQuery, useVoidColleagueExpenseMutation,
} from '../../../hooks/accounting/usePettyCashQueries';
import { useColleaguePurchaseMutation, usePurchaseAccountsQuery } from '../../../hooks/accounting/useCreditPurchaseQueries';
import { postingAccountOption, takesProject } from '../../../lib/treasury/purchaseAccountOption';
import { ColleaguePurchaseFields, colleaguePurchaseProblem, emptyColleaguePurchase, type ColleaguePurchaseDraft } from './ColleaguePurchaseFields';
import { useCanSettleOnDocuments } from './SettlementAllocationField';
import { VoidWithReason } from './VoidWithReason';
import type { Customer, FinancialAttachment, Personnel } from '../../../types';

interface ColleagueExpenseModalProps {
  isOpen: boolean;
  personnel: Personnel[];
  parties: Customer[];
  appCurrency: string;
  onClose: () => void;
}

const fieldClass = 'w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-700 border border-slate-300 dark:border-slate-600 rounded-xl';

/**
 * v11 (the 1405 replay, tool 4; owner's decisions 7 Aban 1405): an expense a colleague paid for the company from their own
 * pocket. The lines are a petty cash statement's; the server records a draft voucher that debits each expense and credits
 * the colleague's running account («حساب جاری همکاران»). Petty cash given to a colleague, a payback, or money they hand back
 * are treasury payments and receipts of the personnel type «حساب جاری همکار». The list shows each colleague's running
 * account and the latest expenses, which are voided here (their voucher is not changed from the voucher page).
 *
 * v12 request 20: a line may be a fixed asset, and «خرید از تأمین‌کننده» is a purchase whose warehouse receipt already made the
 * debt: its amount goes on that receipt and on the colleague's running account.
 */
export const ColleagueExpenseModal: React.FC<ColleagueExpenseModalProps> = ({ isOpen, personnel, parties, appCurrency, onClose }) => {
  const rial = useMemo(() => rialDisplayOf(appCurrency), [appCurrency]);
  const online = useOnlineStatus();
  const nextKey = useRef(2);
  const formRef = useRef<HTMLFormElement>(null);
  const dateId = useId();
  const personId = useId();
  const [personnelId, setPersonnelId] = useState('');
  const [date, setDate] = useState('');
  const [description, setDescription] = useState('');
  const [lines, setLines] = useState<PettyCashLineDraft[]>([emptyPettyCashLine(1)]);
  const [attachments, setAttachments] = useState<FinancialAttachment[]>([]);
  const [formError, setFormError] = useState('');
  const [voidReason, setVoidReason] = useState('');
  const canSettle = useCanSettleOnDocuments();
  const [mode, setMode] = useState<'expense' | 'supplier'>('expense');
  const [purchase, setPurchase] = useState(emptyColleaguePurchase);
  const accountsQuery = usePurchaseAccountsQuery(isOpen);
  // v11 tool 5: a line may name the production project it was spent on
  const projectsQuery = useProjectPickQuery();
  const projects = Array.isArray(projectsQuery.data) ? projectsQuery.data : [];
  const listQuery = useColleagueExpensesQuery(isOpen);
  const mutation = useColleagueExpenseMutation();
  const purchaseMutation = useColleaguePurchaseMutation();
  const voidMutation = useVoidColleagueExpenseMutation();
  const isSaving = mutation.isPending || purchaseMutation.isPending;

  useEffect(() => {
    if (!isOpen) return;
    nextKey.current = 2;
    setPersonnelId('');
    setDate(getTodayIsoDate());
    setDescription('');
    setLines([emptyPettyCashLine(1)]);
    setMode('expense');
    setPurchase(emptyColleaguePurchase());
    setAttachments([]);
    setFormError('');
  }, [isOpen]);

  const accounts = useMemo(() => (Array.isArray(accountsQuery.data) ? accountsQuery.data : []).map(postingAccountOption), [accountsQuery.data]);

  const changePurchase = useCallback((change: (draft: ColleaguePurchaseDraft) => ColleaguePurchaseDraft) => { setPurchase(change); setFormError(''); }, []);

  // the person and the day stay for the next expense after a save, so they are not counted as unsaved work
  const close = useAskBeforeClose(onClose, { description, lines, attachments, voidReason, supplier: purchase.supplier, amount: purchase.amount }, { open: isOpen });
  if (!isOpen) return null;
  const ofSupplier = mode === 'supplier';
  const total = ofSupplier ? allocationTotal(purchase.parts) : pettyCashLinesTotal(lines).toNumber();
  const rows = listQuery.data?.rows ?? [];
  const balances = listQuery.data?.owed ?? [];

  const changeLine = (key: number, change: Partial<PettyCashLineDraft>) => {
    setLines(prev => prev.map(line => {
      if (line.key !== key) return line;
      const next = { ...line, ...change };
      // an asset takes no project and no cost centre, so their selects are not shown and nothing is sent
      return takesProject(accounts.find(a => a.id === next.accountId)) ? next : { ...next, projectId: null, costCenterId: null };
    }));
    setFormError('');
  };
  const removeLine = (key: number) => setLines(prev => prev.filter(line => line.key !== key));
  const addLine = () => {
    if (refuseInvalidDecimalInputs(formRef.current)) return;
    setLines(prev => [...prev, emptyPettyCashLine(nextKey.current++)]);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const error = !personnelId ? 'همکاری را که هزینه را از جیب خود داده انتخاب کنید.' : ofSupplier ? colleaguePurchaseProblem(purchase) : pettyCashStatementError(lines);
    setFormError(error);
    if (error) return;
    try {
      if (ofSupplier && purchase.supplier) {
        await purchaseMutation.mutateAsync({ personnelId: Number(personnelId), supplierId: purchase.supplier.id, date, amount: purchase.amount, allocations: purchase.parts, description, attachments });
        toast.success('خرید با پول همکار ثبت شد و بدهی به تأمین‌کننده کم شد.');
        setPurchase(emptyColleaguePurchase());
      } else {
        await mutation.mutateAsync({ personnelId: Number(personnelId), ...pettyCashExpensePayload({ date, description, lines, attachments }) });
        toast.success('هزینهٔ پرداختی همکار با سند حسابداری ثبت شد.');
      }
      nextKey.current = 2;
      setLines([emptyPettyCashLine(1)]);
      setDescription('');
      setAttachments([]);
    } catch (err) {
      setFormError(errorMessageOf(err));
    }
  };

  const balanceText = (value: number) => (value > 0
    ? `شرکت ${rial.amount(value)} به او بدهکار است`
    : value < 0 ? `${rial.amount(-value)} از پول شرکت نزد اوست` : 'بی‌حساب');

  const footer = (
    <div className="flex flex-wrap items-center justify-between gap-2 w-full">
      <div className="text-[11px] text-slate-600 dark:text-slate-300"> {ofSupplier ? 'جمع روی رسیدها' : 'جمع هزینه'}: <span className="font-bold">{rial.amount(total)}</span></div>
      <div className="flex gap-2">
        <button type="button" onClick={close} disabled={isSaving}
          className="px-4 py-2 text-xs font-bold border border-slate-200 dark:border-slate-600 rounded-xl hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50">
          بستن
        </button>
        <button type="submit" form="colleague-expense-form" disabled={isSaving || !online}
          title={online ? undefined : OFFLINE_SUBMIT_TITLE}
          className="px-4 py-2 text-xs font-bold bg-amber-600 hover:bg-amber-500 text-white rounded-xl disabled:opacity-50">
          {isSaving ? 'در حال ثبت...' : ofSupplier ? 'ثبت خرید با سند حسابداری' : 'ثبت هزینه با سند حسابداری'}
        </button>
      </div>
    </div>
  );

  return (
    <Modal
      isOpen={isOpen}
      onClose={close}
      title="هزینهٔ پرداختی همکار"
      subtitle="هزینه، تجهیزات یا خرید از تأمین‌کننده که همکار از جیب خودش پولش را داده است"
      icon={<Wallet className="w-5 h-5 text-amber-600" />}
      size="2xl"
      footer={footer}
      closeOnEscape={!isSaving}
      closeOnBackdropClick={false}
    >
      <form id="colleague-expense-form" ref={formRef} onSubmit={handleSubmit} className="space-y-3" noValidate>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label htmlFor={personId} className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">همکار *</label>
            <select id={personId} value={personnelId} onChange={e => { setPersonnelId(e.target.value); setFormError(''); }} className={`${fieldClass} font-bold`}>
              <option value="">انتخاب کنید...</option>
              {personnel.map(p => <option key={p.id} value={p.id}>{p.fullName}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor={dateId} className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">تاریخ *</label>
            <JalaliDateInput
              id={dateId}
              value={date}
              onChange={iso => { setDate(iso); setFormError(''); }}
              calendarPosition="bottom-right"
              className={`${fieldClass} text-center`}
              containerClassName="w-full"
            />
          </div>
          <div>
            <label htmlFor="colleague-expense-description" className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">شرح</label>
            <input id="colleague-expense-description" type="text" value={description} onChange={e => setDescription(e.target.value)}
              className={fieldClass} placeholder="پیش‌فرض: هزینهٔ پرداختی همکار از جیب خود" />
          </div>
        </div>

        {canSettle && (
          <div role="radiogroup" aria-label="همکار پول چه چیزی را داده" className="inline-flex rounded-lg border border-amber-300 dark:border-amber-800 overflow-hidden">
            {([['expense', 'هزینه یا تجهیزات'], ['supplier', 'خرید از تأمین‌کننده']] as const).map(([value, label]) => (
              <button key={value} type="button" role="radio" aria-checked={mode === value} onClick={() => { setMode(value); setFormError(''); }}
                className={`px-3 py-1.5 text-[11px] font-bold ${mode === value ? 'bg-amber-600 text-white' : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300'}`}>
                {label}
              </button>
            ))}
          </div>
        )}

        <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-6">
          {ofSupplier
            ? 'رسید انبار این خرید بدهی به تأمین‌کننده را ساخته است؛ سند پیش‌نویس این ثبت، همان بدهی را کم و «حساب جاری همکاران» را با نام همین همکار بستانکار می‌کند.'
            : 'سند این هزینه حساب هزینه یا دارایی را بدهکار و «حساب جاری همکاران» را با نام همین همکار بستانکار می‌کند و پیش‌نویس است.'} تنخواهی که به همکار داده می‌شود یا بازپرداخت این هزینه، در خزانه با «پرداخت» به پرسنل و نوع «حساب جاری همکار» ثبت می‌شود.
        </p>

        {ofSupplier && <ColleaguePurchaseFields draft={purchase} parties={parties} appCurrency={appCurrency} onChange={changePurchase} />}
        {!ofSupplier && <div className="space-y-2">
          {lines.map((line, index) => (
            <PettyCashLineFields
              key={line.key}
              line={line}
              lineNo={index + 1}
              accounts={accounts}
              accountsLoading={accountsQuery.isLoading}
              canRemove={lines.length > 1}
              projects={takesProject(accounts.find(a => a.id === line.accountId)) ? projects : []}
              accountLabel="حساب هزینه یا دارایی"
              onChange={change => changeLine(line.key, change)}
              onRemove={() => removeLine(line.key)}
            />
          ))}
        </div>}

        {!ofSupplier && lines.length < PETTY_CASH_MAX_LINES && (
          <button type="button" onClick={addLine}
            className="flex items-center gap-1.5 px-3 py-2 text-xs font-bold text-amber-700 dark:text-amber-300 border border-dashed border-amber-400 rounded-xl hover:bg-amber-50 dark:hover:bg-amber-900/20">
            <Plus size={14} />
            افزودن ردیف
          </button>
        )}

        <FinancialAttachmentUploader attachments={attachments} onChange={setAttachments} title="تصویر فاکتورها و رسیدها" />

        {formError && <p role="alert" className="text-[11px] font-bold text-rose-600 dark:text-rose-400">{formError}</p>}
      </form>

      <section className="mt-5 space-y-2" aria-label="حساب جاری همکاران">
        <h3 className="text-xs font-bold text-slate-700 dark:text-slate-200">حساب جاری همکاران</h3>
        {balances.length === 0 && !listQuery.isLoading && <p className="text-[11px] text-slate-500">هنوز هزینه‌ای ثبت نشده است.</p>}
        <ul className="grid grid-cols-1 sm:grid-cols-2 gap-1 text-[11px]">
          {balances.map(b => (
            <li key={b.personnelId} className="flex justify-between gap-2 rounded-lg bg-slate-50 dark:bg-slate-800 px-2 py-1">
              <span className="font-bold">{b.personnelName}</span>
              <span>{balanceText(b.owed)}</span>
            </li>
          ))}
        </ul>
        {rows.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-[11px]">
              <thead>
                <tr className="text-slate-500">
                  <th className="text-right p-1">تاریخ</th><th className="text-right p-1">همکار</th><th className="text-right p-1">مبلغ</th>
                  <th className="text-right p-1">سند</th><th className="p-1" />
                </tr>
              </thead>
              <tbody>
                {rows.map(r => (
                  <tr key={r.id} className={`border-t border-slate-100 dark:border-slate-700 ${r.status === 'voided' ? 'opacity-50 line-through' : ''}`}>
                    <td className="p-1">{formatPersianDate(r.date)}</td>
                    <td className="p-1">{r.personnelName}{r.supplierName && <span className="block text-slate-500">خرید از {r.supplierName}</span>}</td>
                    <td className="p-1">{rial.amount(r.total)}</td>
                    <td className="p-1">{r.voucherNumber ? formatPersianCode(String(r.voucherNumber)) : '—'}</td>
                    <td className="p-1 text-left">
                      {r.status === 'active' && (
                        <VoidWithReason name={`${r.supplierName ? 'خرید' : 'هزینهٔ'} ${r.personnelName}`} isPending={voidMutation.isPending} onTyping={setVoidReason}
                          onVoid={async reason => { await voidMutation.mutateAsync({ id: r.id, reason }); toast.success('هزینهٔ پرداختی همکار ابطال شد.'); }} />
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </Modal>
  );
};
