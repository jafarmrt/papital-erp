import { useState } from 'react';
import { ListOrdered } from 'lucide-react';
import { formatPersianDate, formatPersianNumber, getErrorMessage } from '../../../utils';
import { toPersianDigits } from '../../../utils/persianNumber';
import { useDraftNumbering } from '../../../hooks/accounting/useDraftNumbering';
import type { DraftNumberingPreview } from '../../../lib/accounting/draftNumbering';
import { readStateOf } from '../../../lib/readState';
import { ListState } from '../../common/ListState';
import { Modal, ModalFooterActions } from '../../common/Modal';

/** v12: «مرتب کردن شماره پیش‌نویس‌ها»: once before the drafts are approved, their own numbers are shared out by date */
export function SortDraftNumbers() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex items-center gap-1.5 px-3 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 text-xs font-bold rounded-xl transition cursor-pointer"
      >
        <ListOrdered className="w-4 h-4" />
        <span>مرتب کردن شماره پیش‌نویس‌ها</span>
      </button>
      {open && <SortDraftNumbersWindow onClose={() => setOpen(false)} />}
    </>
  );
}

function SortDraftNumbersWindow({ onClose }: { onClose: () => void }) {
  const { preview, run } = useDraftNumbering();
  const plan = preview.isFetching || preview.isError ? null : preview.data ?? null;
  const read = readStateOf(preview);
  const readAgain = () => { run.reset(); void preview.refetch(); };

  const footer = run.isSuccess ? <ModalFooterActions onCancel={onClose} cancelText="بستن" />
    : run.isError ? <ModalFooterActions onCancel={onClose} cancelText="بستن" onConfirm={readAgain} confirmText="دیدن دوباره خلاصه" />
      : (
        <ModalFooterActions onCancel={onClose} isLoading={run.isPending} confirmText={`تغییر شماره ${formatPersianNumber(plan?.moved ?? 0)} سند`}
          onConfirm={plan && plan.moved > 0 ? () => run.mutate(plan.fingerprint) : undefined} />
      );

  return (
    <Modal isOpen onClose={onClose} title="مرتب کردن شماره پیش‌نویس‌ها" icon={<ListOrdered className="w-5 h-5 text-slate-600" />} size="md"
      closeOnEscape={!run.isPending} closeOnBackdropClick={!run.isPending} closeDisabled={run.isPending} footer={footer}>
      <div className="space-y-3 text-sm text-slate-700 dark:text-slate-200 leading-7">
        {run.isSuccess ? <p role="status" className="font-bold">شماره {formatPersianNumber(run.data.moved)} سند پیش‌نویس به ترتیب تاریخ مرتب شد. شماره قبلی و تازه هر سند در گزارش فعالیت‌ها مانده است.</p>
          : run.isError ? <p role="alert" className="text-rose-700 dark:text-rose-300">{getErrorMessage(run.error)}</p>
            : plan ? <PlanReport plan={plan} /> : (
              <ListState read={{ ...read, loading: preview.isFetching, error: preview.isFetching ? null : read.error }} failedTitle="سندهای پیش‌نویس از سرور خوانده نشد" empty="" />
            )}
      </div>
    </Modal>
  );
}

function KeptDrafts({ kept: { closedDay, named } }: { kept: DraftNumberingPreview['kept'] }) {
  return (
    <>
      {closedDay > 0 && <p className="text-xs">{formatPersianNumber(closedDay)} پیش‌نویس روزهای قفل‌شده یا سال بسته شماره خودش را نگه می‌دارد.</p>}
      {named > 0 && <p className="text-xs">{formatPersianNumber(named)} پیش‌نویس که شماره‌اش در سندی دیگر یا در یک اعلان آمده شماره خودش را نگه می‌دارد.</p>}
    </>
  );
}

function PlanReport({ plan }: { plan: DraftNumberingPreview }) {
  if (plan.moved === 0) {
    return (
      <>
        <p className="font-bold">{plan.drafts > 0 ? 'شماره سندهای پیش‌نویس همین حالا به ترتیب تاریخ است.' : 'سند پیش‌نویسی که شماره‌اش مرتب شود نیست.'}</p>
        <KeptDrafts kept={plan.kept} />
      </>
    );
  }
  return (
    <>
      <p>{formatPersianNumber(plan.drafts)} سند پیش‌نویس، با هر صافی که روی فهرست باشد، همان شماره‌های خودشان را به ترتیب تاریخ میان خود تقسیم می‌کنند. شماره {formatPersianNumber(plan.moved)} سند عوض می‌شود.</p>
      <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700">
        <table className="w-full text-right text-xs">
          <thead className="bg-slate-50 dark:bg-slate-700/50 text-slate-500 dark:text-slate-400">
            <tr><th className="px-3 py-2">تاریخ</th><th className="px-3 py-2">شرح</th><th className="px-3 py-2">شماره حالا</th><th className="px-3 py-2">شماره تازه</th></tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-700">
            {plan.sample.map(row => (
              <tr key={row.id}>
                <td className="px-3 py-1.5 whitespace-nowrap">{formatPersianDate(row.date)}</td>
                <td className="px-3 py-1.5 max-w-40 truncate" title={row.description}>{row.description}</td>
                <td className="px-3 py-1.5">{toPersianDigits(String(row.from))}</td>
                <td className="px-3 py-1.5 font-bold">{toPersianDigits(String(row.to))}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {plan.moved > plan.sample.length && <p className="text-xs text-slate-500 dark:text-slate-400">و {formatPersianNumber(plan.moved - plan.sample.length)} سند دیگر.</p>}
      {plan.confirmed > 0 && <p className="text-xs">شماره {formatPersianNumber(plan.confirmed)} سند تأییدشده و دائم عوض نمی‌شود، پس ترتیب پیش‌نویس‌ها میان خودشان درست می‌شود.</p>}
      <KeptDrafts kept={plan.kept} />
      <p className="text-xs text-slate-500 dark:text-slate-400">تاریخ، مبلغ و ردیف هیچ سندی عوض نمی‌شود. اگر پیش‌نویسی را با شماره قبلی چاپ کرده‌اید، دوباره چاپ بگیرید. این کار را پیش از تأیید سندها انجام دهید، چون شماره سند تأییدشده دیگر عوض نمی‌شود.</p>
    </>
  );
}
