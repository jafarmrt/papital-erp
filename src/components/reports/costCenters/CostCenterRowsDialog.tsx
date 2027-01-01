import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { toast } from 'react-hot-toast';
import { useCostCenters } from '../../../hooks/accounting/useCostCenters';
import { useAssignCostCenter, useCostCenterRows } from '../../../hooks/reports/useCostCenterReport';
import type { ReportMoney } from '../../../hooks/reports/useReportMoney';
import { budgetMonthLabel } from '../../../lib/accounting/budget';
import { COST_CENTER_ROWS_LIMIT, COST_CENTER_TITLE, GENERAL_COST_CENTER, type CostCenterRow } from '../../../lib/accounting/costCenters';
import { VAT_VOUCHER_STATUS_LABELS } from '../../../lib/reports/vatReport';
import { withCodesInText, errorMessageOf, formatPersianDate, formatPersianNumber, toPersianDigits } from '../../../utils';
import { ErrorStateView } from '../../common/ErrorStateView';
import { Modal } from '../../common/Modal';
import { ReportPager } from '../ReportPager';
import { REPORT_LABEL_CLASS, REPORT_SELECT_CLASS } from '../reportFieldClasses';

/** one figure of the report: a centre (null = «عمومی»), a month (null = the year), and a kind of expense when one was chosen */
export interface CostCenterFigure {
  centerId: number | null;
  centerName: string;
  month: number | null;
  accountId: number | null;
  accountName?: string;
}

interface CostCenterRowsDialogProps {
  year: number;
  includeDrafts: boolean;
  figure: CostCenterFigure;
  mayAssign: boolean;
  money: ReportMoney;
  onClose: () => void;
}

const GENERAL = 'general';

/** v12: the voucher rows behind a figure, with a tick on each to move it to another centre; no amount or account changes */
export function CostCenterRowsDialog({ year, includeDrafts, figure, mayAssign, money, onClose }: CostCenterRowsDialogProps) {
  const [page, setPage] = useState(1);
  const [chosen, setChosen] = useState<ReadonlySet<number>>(new Set());
  const [target, setTarget] = useState('');
  const { data, error, isPlaceholderData, refetch } = useCostCenterRows({ year, month: figure.month, centerId: figure.centerId, accountId: figure.accountId, includeDrafts, page });
  const centers = useCostCenters().data ?? [];
  const assign = useAssignCostCenter();
  const rows = data?.rows ?? [];
  const movable = rows.filter(row => !row.follows);
  const toggle = (id: number) => setChosen(prev => {
    const next = new Set(prev);
    if (!next.delete(id)) next.add(id);
    return next;
  });
  const turn = (next: number) => { setPage(next); setChosen(new Set()); };

  const move = async () => {
    try {
      const { changed } = await assign.mutateAsync({ rowIds: [...chosen], from: figure.centerId, to: target === GENERAL ? null : Number(target) });
      toast.success(`مرکز ${formatPersianNumber(changed)} ردیف عوض شد`);
      turn(1);
    } catch (e) {
      toast.error(errorMessageOf(e) || 'مرکز این ردیف‌ها عوض نشد');
    }
  };

  const rowText = (row: CostCenterRow) => (
    <span className="flex-1 min-w-0">
      <span className="flex flex-wrap items-baseline justify-between gap-x-3">
        <span className="font-bold text-slate-800 dark:text-slate-100">{row.accountName}</span>
        <span className="font-mono font-bold">{money.format(row.amount)} <span className="font-sans text-[11px] font-normal">{money.label}</span></span>
      </span>
      <span className="block text-slate-600 dark:text-slate-300 break-words">{withCodesInText(row.description)}</span>
      <span className="block text-[11px] text-slate-500 dark:text-slate-400">
        سند {toPersianDigits(String(row.voucherNumber))}، {formatPersianDate(row.date)}{row.voucherStatus === 'draft' && `، ${VAT_VOUCHER_STATUS_LABELS.draft}`}
        {row.follows && '، سند برگشتی است و مرکز آن با سند اصلی عوض می‌شود'}
      </span>
    </span>
  );

  return (
    <Modal
      isOpen
      onClose={onClose}
      closeDisabled={assign.isPending}
      size="xl"
      title={`${COST_CENTER_TITLE}: ${figure.centerName}`}
      subtitle={`${figure.accountName ? `${figure.accountName}، ` : ''}${figure.month === null ? `همهٔ سال ${toPersianDigits(String(year))}` : budgetMonthLabel(year, figure.month)}`}
      footer={mayAssign ? (
        <div className="flex flex-wrap items-end justify-between gap-3">
          <label className={REPORT_LABEL_CLASS}>
            <span>مرکز تازهٔ ردیف‌های تیک‌خورده</span>
            <select value={target} onChange={e => setTarget(e.target.value)} className={REPORT_SELECT_CLASS}>
              <option value="">انتخاب کنید</option>
              {centers.filter(center => center.isActive && center.id !== figure.centerId).map(center => <option key={center.id} value={center.id}>{center.name}</option>)}
              {figure.centerId !== null && <option value={GENERAL}>{GENERAL_COST_CENTER}</option>}
            </select>
          </label>
          <button type="button" disabled={chosen.size === 0 || !target || assign.isPending || isPlaceholderData} onClick={() => void move()}
            className="px-4 py-2 rounded-xl text-xs font-bold bg-indigo-600 text-white hover:bg-indigo-700 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed">
            {assign.isPending ? 'در حال ذخیره…' : chosen.size > 0 ? `بردن ${formatPersianNumber(chosen.size)} ردیف به این مرکز` : 'بردن به این مرکز'}
          </button>
        </div>
      ) : undefined}
    >
      {error && !data ? (
        <ErrorStateView compact title="ردیف‌های سند خوانده نشد" error={error instanceof Error ? error : String(error)} onRetry={() => void refetch()} />
      ) : !data ? (
        <div className="flex justify-center py-8"><Loader2 className="w-5 h-5 animate-spin text-indigo-500" aria-label="در حال خواندن" /></div>
      ) : data.total === 0 ? (
        <p className="py-6 text-center text-sm text-slate-500">ردیفی در این مرکز و ماه نمانده است.</p>
      ) : (
        <div className={`space-y-3 text-xs ${isPlaceholderData ? 'opacity-50' : ''}`}>
          <div className="flex flex-wrap items-center justify-between gap-2 text-slate-700 dark:text-slate-200">
            {mayAssign && movable.length > 0 ? (
              <label className="flex items-center gap-2 font-bold cursor-pointer">
                <input type="checkbox" checked={movable.every(row => chosen.has(row.id))} onChange={e => setChosen(new Set(e.target.checked ? movable.map(row => row.id) : []))} className="w-4 h-4 rounded text-indigo-600" />
                همهٔ ردیف‌های این صفحه
              </label>
            ) : <span />}
            <span>{formatPersianNumber(data.total)} ردیف، جمع {money.format(data.amount)} {money.label}</span>
          </div>
          <ul className="divide-y divide-slate-100 dark:divide-slate-700 border border-slate-200 dark:border-slate-700 rounded-xl">
            {rows.map(row => (
              <li key={row.id}>
                {mayAssign && !row.follows ? (
                  <label className="flex items-start gap-3 px-3 py-2 cursor-pointer">
                    <input type="checkbox" checked={chosen.has(row.id)} onChange={() => toggle(row.id)} className="mt-0.5 w-4 h-4 rounded text-indigo-600" />
                    {rowText(row)}
                  </label>
                ) : <div className={`flex px-3 py-2 ${mayAssign ? 'pr-10' : ''}`}>{rowText(row)}</div>}
              </li>
            ))}
          </ul>
          <ReportPager total={data.total} page={page} limit={COST_CENTER_ROWS_LIMIT} onPage={turn} />
        </div>
      )}
    </Modal>
  );
}
