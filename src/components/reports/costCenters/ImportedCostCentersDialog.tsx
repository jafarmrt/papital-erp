import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { toast } from 'react-hot-toast';
import { useCostCenters } from '../../../hooks/accounting/useCostCenters';
import { useApplyImportedCostCenters, useImportedCostCenters } from '../../../hooks/reports/useCostCenterReport';
import type { ReportMoney } from '../../../hooks/reports/useReportMoney';
import { useAskBeforeClose } from '../../../hooks/useAskBeforeClose';
import { withCodesInText, errorMessageOf, formatPersianNumber } from '../../../utils';
import { ErrorStateView } from '../../common/ErrorStateView';
import { Modal } from '../../common/Modal';
import { REPORT_SELECT_CLASS } from '../reportFieldClasses';

/**
 * v12: the cost centres of the old Excel files. Their import kept the name in the description of each row; here each name is
 * given one of today's centres, which goes on every row with that name that has no centre yet.
 */
export function ImportedCostCentersDialog({ money, onClose }: { money: ReportMoney; onClose: () => void }) {
  const { data: names, error, refetch } = useImportedCostCenters();
  const centers = (useCostCenters().data ?? []).filter(center => center.isActive);
  const apply = useApplyImportedCostCenters();
  const [picked, setPicked] = useState<Record<string, number>>({});
  const close = useAskBeforeClose(onClose, picked);
  const choices = (names ?? []).filter(name => picked[name.text]).map(name => ({ text: name.text, centerId: picked[name.text], rows: name.rows }));
  const rows = choices.reduce((sum, choice) => sum + choice.rows, 0);

  const fill = async () => {
    try {
      const { changed } = await apply.mutateAsync({ choices: choices.map(({ text, centerId }) => ({ text, centerId })) });
      toast.success(`مرکز هزینهٔ ${formatPersianNumber(changed)} ردیف پر شد`);
      setPicked({});
    } catch (e) {
      toast.error(errorMessageOf(e) || 'مرکز این ردیف‌ها پر نشد');
    }
  };

  return (
    <Modal
      isOpen
      onClose={close}
      closeDisabled={apply.isPending}
      size="lg"
      title="مرکزهای اکسل قدیمی"
      footer={names && names.length > 0 ? (
        <div className="flex justify-end">
          <button type="button" disabled={choices.length === 0 || apply.isPending} onClick={() => void fill()}
            className="px-4 py-2 rounded-xl text-xs font-bold bg-indigo-600 text-white hover:bg-indigo-700 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed">
            {apply.isPending ? 'در حال ذخیره…' : rows > 0 ? `پر کردن مرکز ${formatPersianNumber(rows)} ردیف` : 'پر کردن مرکز ردیف‌ها'}
          </button>
        </div>
      ) : undefined}
    >
      {error && !names ? (
        <ErrorStateView compact title="نام مرکزهای قدیمی خوانده نشد" error={error instanceof Error ? error : String(error)} onRetry={() => void refetch()} />
      ) : !names ? (
        <div className="flex justify-center py-8"><Loader2 className="w-5 h-5 animate-spin text-indigo-500" aria-label="در حال خواندن" /></div>
      ) : names.length === 0 ? (
        <p className="py-6 text-center text-sm text-slate-500">هزینه‌ای که از اکسل آمده و هنوز مرکز نداشته باشد نمانده است.</p>
      ) : (
        <div className="space-y-3 text-xs">
          <p className="leading-6 text-slate-600 dark:text-slate-300">
            این نام‌ها در شرح هزینه‌های واردشده از اکسل مانده است. جلوی هر نام بگویید امروز کدام مرکز است؛ نامی را که انتخاب نکنید دست نمی‌خورد و مبلغ هیچ سندی عوض نمی‌شود.
          </p>
          <ul className="divide-y divide-slate-100 dark:divide-slate-700 border border-slate-200 dark:border-slate-700 rounded-xl">
            {names.map(name => (
              <li key={name.text} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                <span className="min-w-0">
                  <span className="block font-bold text-slate-800 dark:text-slate-100 break-words">{withCodesInText(name.text)}</span>
                  <span className="block text-[11px] text-slate-500 dark:text-slate-400">{formatPersianNumber(name.rows)} ردیف، {money.format(name.amount)} {money.label}</span>
                </span>
                <select aria-label={`مرکز امروز برای ${name.text}`} value={picked[name.text] ?? ''} onChange={e => setPicked(prev => ({ ...prev, [name.text]: Number(e.target.value) }))} className={REPORT_SELECT_CLASS}>
                  <option value="">انتخاب نشده</option>
                  {centers.map(center => <option key={center.id} value={center.id}>{center.name}</option>)}
                </select>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Modal>
  );
}
