import React, { useState } from 'react';
import { toast } from 'react-hot-toast';
import { useDepreciation, useMakeDepreciation, useVoidDepreciation } from '../../../hooks/accounting/useFixedAssetQueries';
import { useRialDisplay } from '../../../hooks/useAppCurrency';
import { useAskBeforeClose } from '../../../hooks/useAskBeforeClose';
import { FIXED_ASSET_TEXT_MAX, type DepreciationRun, type FixedAssetSetup } from '../../../lib/accounting/fixedAssets';
import { readStateOf } from '../../../lib/readState';
import { errorMessageOf, formatPersianNumber, jalaliMonthLabel } from '../../../utils';
import { CodeText } from '../../common/CodeText';
import { ListPager } from '../../common/ListPager';
import { ListState, ListStateRow } from '../../common/ListState';
import { Modal } from '../../common/Modal';
import { FormError, VoucherNumber, cardClass, fieldClass, headClass, labelClass, plainClass, primaryClass } from './fixedAssetParts';

const PAGE_SIZE = 24;
const monthsText = (months: readonly string[]) => months.map(jalaliMonthLabel).join('، ');

/** v12 evaluation: «استهلاک ماهانه»: the months that still wait for their voucher, one button for all of them, and the vouchers made */
export const DepreciationPanel: React.FC<{ setup?: FixedAssetSetup }> = ({ setup }) => {
  const rial = useRialDisplay();
  const [page, setPage] = useState(1);
  const [voiding, setVoiding] = useState<DepreciationRun | null>(null);
  const query = useDepreciation({ page, limit: PAGE_SIZE });
  const make = useMakeDepreciation();
  const data = query.data;
  const pending = data?.pending ?? [];
  const expense = setup?.expenseAccount;

  const makeAll = async () => {
    try {
      const { vouchers } = await make.mutateAsync();
      toast.success(`${formatPersianNumber(vouchers.length)} سند پیش‌نویس استهلاک ساخته شد.`);
    } catch (err) {
      toast.error(errorMessageOf(err));
    }
  };

  return (
    <div className="space-y-4">
      <section aria-label="ماه‌های بی سند" className={`${cardClass} space-y-3`}>
        <p className="text-xs leading-6 text-slate-600 dark:text-slate-300">
          اول هر ماه، سند استهلاک ماه قبل خودکار به‌صورت پیش‌نویس ساخته می‌شود تا حسابدار تأییدش کند. ماه‌هایی که جا مانده، با دکمهٔ زیر یک‌جا ساخته می‌شود.
          {expense && <> هزینه‌اش در حساب «<CodeText value={expense.code} /> {expense.name}» می‌نشیند و به بهای محصول اضافه نمی‌شود.</>}
        </p>
        {setup && !expense && <FormError text="سرفصل «هزینه استهلاک» پیدا نشد؛ آن را در تنظیمات، «نگاشت حساب‌ها» تعیین کنید." />}
        {pending.length === 0 ? <ListState read={readStateOf(query)} empty="همهٔ ماه‌های تمام‌شده سند استهلاک دارند." className="text-xs" /> : (
          <>
            <ul className="text-xs divide-y divide-slate-100 dark:divide-slate-700 max-h-64 overflow-y-auto">
              {pending.map(p => (
                <li key={p.month} className="py-2 flex flex-wrap items-center justify-between gap-2">
                  <span><b>{jalaliMonthLabel(p.month)}</b>، {formatPersianNumber(p.assetCount)} دارایی{p.otherMonths.length > 0 && <span className="text-slate-500 dark:text-slate-400"> (با {monthsText(p.otherMonths)} که حساب‌هایش قفل یا بسته است)</span>}</span>
                  <span className="font-bold whitespace-nowrap">{rial.amount(p.amount)}</span>
                </li>
              ))}
            </ul>
            <button type="button" onClick={() => void makeAll()} disabled={make.isPending} className={primaryClass}>{make.isPending ? 'در حال ساختن...' : `ساختن ${formatPersianNumber(pending.length)} سند استهلاک`}</button>
          </>
        )}
        {(data?.waitingMonths.length ?? 0) > 0 && (
          <p className="text-[11px] leading-6 text-slate-500 dark:text-slate-400">حساب‌های {monthsText(data?.waitingMonths ?? [])} قفل یا بسته است؛ استهلاکش در سند اولین ماه بازِ بعد از آن می‌آید، وقتی آن ماه تمام شود.</p>
        )}
      </section>

      <section aria-label="سندهای استهلاک" className={`${cardClass} space-y-3`}>
        <h3 className="text-sm font-bold text-slate-900 dark:text-white">سندهای استهلاک</h3>
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-right">
            <thead className={headClass}><tr><th className="p-2.5">ماه</th><th className="p-2.5">دارایی‌ها</th><th className="p-2.5">مبلغ</th><th className="p-2.5">سند</th><th className="p-2.5"><span className="sr-only">کار</span></th></tr></thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-700">
              {(data?.runs.length ?? 0) === 0 && <ListStateRow colSpan={5} read={readStateOf(query)} empty="هنوز سند استهلاکی ساخته نشده است." />}
              {data?.runs.map(r => (
                <tr key={r.id}>
                  <td className="p-2.5">
                    <span className="font-bold whitespace-nowrap">{jalaliMonthLabel(r.month)}</span>
                    {r.otherMonths.length > 0 && <span className="block text-[11px] text-slate-500 dark:text-slate-400">با {monthsText(r.otherMonths)}</span>}
                    {r.isAutomatic && <span className="block text-[11px] text-slate-500 dark:text-slate-400">خودکار</span>}
                  </td>
                  <td className="p-2.5">{formatPersianNumber(r.assetCount)}</td>
                  <td className="p-2.5 whitespace-nowrap font-bold">{rial.amount(r.amount)}</td>
                  <td className="p-2.5"><VoucherNumber number={r.voucherNumber} status={r.voucherStatus} /></td>
                  <td className="p-2.5 text-end"><button type="button" aria-label={`لغو استهلاک ${jalaliMonthLabel(r.month)}`} onClick={() => setVoiding(r)} className="text-[11px] font-bold text-rose-700 dark:text-rose-300">لغو</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {data && <ListPager page={page} totalPages={Math.max(1, Math.ceil(data.totalRuns / PAGE_SIZE))} total={data.totalRuns} limit={PAGE_SIZE} onPage={setPage} />}
      </section>
      {voiding && <VoidRunModal run={voiding} onClose={() => setVoiding(null)} />}
    </div>
  );
};

const VoidRunModal: React.FC<{ run: DepreciationRun; onClose: () => void }> = ({ run, onClose }) => {
  const [reason, setReason] = useState('');
  const [includeLater, setIncludeLater] = useState(false);
  const [error, setError] = useState('');
  const mutation = useVoidDepreciation();
  const close = useAskBeforeClose(onClose, { reason, includeLater });
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reason.trim()) { setError('دلیل لغو را بنویسید.'); return; }
    try {
      const { months } = await mutation.mutateAsync({ id: run.id, reason: reason.trim(), includeLater });
      toast.success(`استهلاک ${monthsText(months)} لغو شد.`);
      onClose();
    } catch (err) {
      setError(errorMessageOf(err));
    }
  };
  return (
    <Modal isOpen onClose={close} size="md" title={`لغو استهلاک ${jalaliMonthLabel(run.month)}`} closeOnEscape={!mutation.isPending}
      footer={(
        <div className="flex justify-end gap-2 w-full">
          <button type="button" onClick={close} disabled={mutation.isPending} className={plainClass}>انصراف</button>
          <button type="submit" form="void-depreciation-form" disabled={mutation.isPending} className="px-4 py-2 text-xs font-bold bg-rose-600 hover:bg-rose-500 text-white rounded-xl disabled:opacity-50">لغو سند</button>
        </div>
      )}>
      <form id="void-depreciation-form" onSubmit={submit} className="space-y-3" noValidate>
        <p className="text-xs leading-6 text-slate-600 dark:text-slate-300">سند پیش‌نویس حذف می‌شود و سند تأییدشده سند برگشت می‌گیرد. سند این ماه دیگر خودکار ساخته نمی‌شود؛ هر وقت آماده بود، دکمهٔ «ساختن سند استهلاک» را بزنید.</p>
        <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
          <input type="checkbox" checked={includeLater} onChange={e => setIncludeLater(e.target.checked)} />سند ماه‌های بعد از آن هم لغو شود
        </label>
        <div>
          <label htmlFor="void-depreciation-reason" className={labelClass}>دلیل *</label>
          <input id="void-depreciation-reason" type="text" value={reason} maxLength={FIXED_ASSET_TEXT_MAX} onChange={e => { setReason(e.target.value); setError(''); }} className={fieldClass} />
        </div>
        <FormError text={error} />
      </form>
    </Modal>
  );
};
