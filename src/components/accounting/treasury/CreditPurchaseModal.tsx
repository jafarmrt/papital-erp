import React, { useMemo, useRef, useState } from 'react';
import { ReceiptText } from 'lucide-react';
import { toast } from 'react-hot-toast';
import { useCreditPurchaseMutation, useCreditPurchasesQuery, usePurchaseAccountsQuery } from '../../../hooks/accounting/useCreditPurchaseQueries';
import { useProjectPickQuery } from '../../../hooks/queries/useProjectQueries';
import { useAskBeforeClose } from '../../../hooks/useAskBeforeClose';
import { useOnlineStatus } from '../../../lib/pwa/useOnlineStatus';
import { OFFLINE_SUBMIT_TITLE } from '../../../lib/pwa/phoneLayout';
import { sentCostCenter } from '../../../lib/accounting/costCenters';
import { readStateOf } from '../../../lib/readState';
import { rialDisplayOf } from '../../../lib/rialDisplay';
import { creditPurchaseProblem } from '../../../lib/treasury/creditPurchase';
import { postingAccountOption, takesProject } from '../../../lib/treasury/purchaseAccountOption';
import type { Customer, FinancialAttachment } from '../../../types';
import { codeInText, errorMessageOf, getTodayIsoDate } from '../../../utils';
import { DecimalInput, refuseInvalidDecimalInputs } from '../../common/DecimalInput';
import { JalaliDateInput } from '../../common/JalaliDateInput';
import { Modal } from '../../common/Modal';
import { RialEquivalent } from '../../common/RialEquivalent';
import { AccountSearchSelect } from '../AccountSearchSelect';
import { CostCenterSelect } from '../CostCenterSelect';
import { FinancialAttachmentUploader } from '../FinancialAttachmentUploader';
import { CreditPurchaseTable } from './CreditPurchaseTable';
import { SupplierPickField, type PickedSupplier } from './SupplierPickField';

const fieldClass = 'w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-700 border border-slate-300 dark:border-slate-600 rounded-xl';
const labelClass = 'block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1';
const emptyForm = () => ({ reference: '', accountId: null as number | null, projectId: null as number | null, costCenterId: null as number | null, amount: '', description: '' });

/**
 * v12 request 20: «خرید نسیه», a purchase on credit that does not come into the warehouse (freight, a service, equipment). The
 * draft voucher debits the account and credits the supplier; no bank account moves. The list shows what is left of each
 * purchase and the payments on it. Rendered only while it is open, so it starts empty each time.
 */
export const CreditPurchaseModal: React.FC<{ parties: Customer[]; appCurrency: string; onClose: () => void }> = ({ parties, appCurrency, onClose }) => {
  const rial = useMemo(() => rialDisplayOf(appCurrency), [appCurrency]);
  const online = useOnlineStatus();
  const formRef = useRef<HTMLFormElement>(null);
  const [supplier, setSupplier] = useState<PickedSupplier | null>(null);
  const [date, setDate] = useState(getTodayIsoDate);
  const [form, setForm] = useState(emptyForm);
  const [attachments, setAttachments] = useState<FinancialAttachment[]>([]);
  const [formError, setFormError] = useState('');
  const [voidReason, setVoidReason] = useState('');
  const accountsQuery = usePurchaseAccountsQuery(true);
  const projectsQuery = useProjectPickQuery();
  const projects = Array.isArray(projectsQuery.data) ? projectsQuery.data : [];
  const listQuery = useCreditPurchasesQuery(true);
  const mutation = useCreditPurchaseMutation();
  const accounts = useMemo(() => (Array.isArray(accountsQuery.data) ? accountsQuery.data : []).map(postingAccountOption), [accountsQuery.data]);
  const account = accounts.find(a => a.id === form.accountId);
  const mayNameProject = takesProject(account);

  // the supplier and the day stay for the next purchase after a save, so they are not counted as unsaved work
  const close = useAskBeforeClose(onClose, { form, attachments, voidReason });
  const change = (part: Partial<ReturnType<typeof emptyForm>>) => { setForm(prev => ({ ...prev, ...part })); setFormError(''); };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (refuseInvalidDecimalInputs(formRef.current)) return;
    const problem = creditPurchaseProblem({ ...form, supplierId: supplier?.id ?? null });
    setFormError(problem);
    if (problem || !supplier || !form.accountId) return;
    try {
      const saved = await mutation.mutateAsync({ ...form, supplierId: supplier.id, accountId: form.accountId, projectId: mayNameProject ? form.projectId : null, costCenterId: sentCostCenter(accounts, form), date, attachments });
      toast.success(saved.settled > 0 ? `خرید نسیه ثبت شد و ${rial.amount(saved.settled)} از پرداخت‌های قبلی با همین شماره روی آن نشست.` : 'خرید نسیه با سند حسابداری ثبت شد.');
      setForm(emptyForm());
      setAttachments([]);
    } catch (err) {
      setFormError(errorMessageOf(err));
    }
  };

  return (
    <Modal isOpen onClose={close} size="4xl" title="خرید نسیه" subtitle="خریدی که به انبار نمی‌آید و پولش هنوز پرداخت نشده است (حمل، خدمات، تجهیزات)"
      icon={<ReceiptText className="w-5 h-5 text-amber-600" />} closeOnEscape={!mutation.isPending} closeOnBackdropClick={false}
      footer={(
        <div className="flex justify-end gap-2 w-full">
          <button type="button" onClick={close} disabled={mutation.isPending}
            className="px-4 py-2 text-xs font-bold border border-slate-200 dark:border-slate-600 rounded-xl hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50">بستن</button>
          <button type="submit" form="credit-purchase-form" disabled={mutation.isPending || !online} title={online ? undefined : OFFLINE_SUBMIT_TITLE}
            className="px-4 py-2 text-xs font-bold bg-amber-600 hover:bg-amber-500 text-white rounded-xl disabled:opacity-50">{mutation.isPending ? 'در حال ثبت...' : 'ثبت خرید نسیه'}</button>
        </div>
      )}>
      <form id="credit-purchase-form" ref={formRef} onSubmit={handleSubmit} className="space-y-3" noValidate>
        <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-6">
          سند پیش‌نویس این خرید، حساب خرید را بدهکار و تأمین‌کننده را بستانکار می‌کند و هیچ حساب بانکی کم نمی‌شود. کالایی که به انبار می‌آید اینجا
          ثبت نمی‌شود، چون رسید انبار خودش بدهی را ساخته است. پرداختی که «شماره پیگیری» آن همین شماره باشد، پیش از بدهی‌های دیگر روی این خرید می‌نشیند.
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          <div>
            <label htmlFor="credit-purchase-supplier" className={labelClass}>تأمین‌کننده *</label>
            <SupplierPickField id="credit-purchase-supplier" parties={parties} value={supplier} onChange={s => { setSupplier(s); setFormError(''); }} />
          </div>
          <div>
            <label htmlFor="credit-purchase-date" className={labelClass}>تاریخ *</label>
            <JalaliDateInput id="credit-purchase-date" value={date} onChange={setDate} calendarPosition="bottom-right" className={`${fieldClass} text-center`} containerClassName="w-full" />
          </div>
          <div>
            <label htmlFor="credit-purchase-reference" className={labelClass}>شماره فاکتور یا مرجع</label>
            <input id="credit-purchase-reference" type="text" value={form.reference} onChange={e => change({ reference: e.target.value })} className={fieldClass} placeholder="شمارهٔ پیگیری پرداختش هم همین باشد" />
          </div>
          <div>
            <label htmlFor="credit-purchase-account" className={labelClass}>حساب هزینه یا دارایی *</label>
            <AccountSearchSelect id="credit-purchase-account" accounts={accounts} value={form.accountId ?? ''} onChange={id => change({ accountId: id === '' ? null : Number(id) })}
              placeholder={accountsQuery.isLoading ? 'در حال بارگذاری حساب‌ها...' : 'جست‌وجو و انتخاب حساب...'} />
          </div>
          <div>
            <label htmlFor="credit-purchase-amount" className={labelClass}>مبلغ (ریال) *</label>
            <DecimalInput id="credit-purchase-amount" value={form.amount} min={0} onValueChange={amount => change({ amount })} className={fieldClass} placeholder="مثلاً ۲٬۵۰۰٬۰۰۰" />
            <RialEquivalent value={form.amount} />
          </div>
          {projects.length > 0 && mayNameProject && (
            <div>
              <label htmlFor="credit-purchase-project" className={labelClass}>پروژه</label>
              <select id="credit-purchase-project" value={form.projectId ?? ''} onChange={e => change({ projectId: e.target.value ? Number(e.target.value) : null })} className={fieldClass}>
                <option value="">بدون پروژه</option>
                {projects.map(p => <option key={p.id} value={p.id}>{codeInText(p.projectCode || p.project_code)} - {p.title}</option>)}
              </select>
            </div>
          )}
          <CostCenterSelect id="credit-purchase-cost-center" accountType={account?.accountType} value={form.costCenterId} onChange={costCenterId => change({ costCenterId })} className={fieldClass} labelClassName={labelClass} />
        </div>
        <div>
          <label htmlFor="credit-purchase-description" className={labelClass}>شرح</label>
          <input id="credit-purchase-description" type="text" value={form.description} onChange={e => change({ description: e.target.value })} className={fieldClass} placeholder="اختیاری" />
        </div>
        <FinancialAttachmentUploader attachments={attachments} onChange={setAttachments} title="تصویر فاکتور" />
        {formError && <p role="alert" className="text-[11px] font-bold text-rose-600 dark:text-rose-400">{formError}</p>}
      </form>
      <section className="mt-5 space-y-2" aria-label="خریدهای نسیه">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-bold text-slate-700 dark:text-slate-200">
          <h3>خریدهای نسیه</h3>
          {listQuery.data && <span>ماندهٔ همه: {rial.amount(listQuery.data.totalRemaining)}</span>}
        </div>
        <CreditPurchaseTable rows={listQuery.data?.rows ?? []} read={readStateOf(listQuery)} appCurrency={appCurrency} onVoidTyping={setVoidReason} />
      </section>
    </Modal>
  );
};
