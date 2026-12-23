import { useMemo, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { toast } from 'react-hot-toast';
import { ErrorStateView } from '../../common/ErrorStateView';
import { ReportActions } from '../ReportActions';
import { ReportPrintHeader } from '../ReportPrintHeader';
import { InventoryValueFilters } from './InventoryValueFilters';
import { InventoryValueSummary } from './InventoryValueSummary';
import { InventoryValueTable } from './InventoryValueTable';
import { fetchInventoryValueRows, useInventoryValueReport } from '../../../hooks/reports/useInventoryValueReport';
import { useReportMoney } from '../../../hooks/reports/useReportMoney';
import { usePrintSnapshot } from '../../../hooks/usePrintSnapshot';
import {
  INVENTORY_VALUE_TITLE, defaultInventoryValueParams, inventoryValueFileName, inventoryValueMeta, inventoryValueSheet, inventoryWarehouseSheets,
  type InventoryValueParams, type InventoryValueReport,
} from '../../../lib/reports/inventoryValueReport';
import { voidedLedgerSheets } from '../../../lib/reports/ledgerCheck';
import { downloadReportWorkbook } from '../../../lib/reports/reportWorkbook';
import { getTodayIsoDate } from '../../../utils';

/**
 * v12: the tab «ارزش انبار» of «گزارش‌های مدیریتی»: the stock of each item at the end of a day with its cost and value, and the
 * goods nothing has left of for long. A list of the end of a year goes to the accountant, so the Excel file and the print
 * hold every row, not only the page on the screen.
 */

/** what the server says about a refused request (a day to come); a lost connection keeps the general text of the error view */
function refusalOf(error: unknown): string | undefined {
  const status = error instanceof Error && 'status' in error ? Number(error.status) : 0;
  return error instanceof Error && status >= 400 && status < 500 ? error.message : undefined;
}

export function InventoryValueTab() {
  const todayIso = useMemo(() => getTodayIsoDate(), []);
  const [params, setParams] = useState<InventoryValueParams>(() => defaultInventoryValueParams(todayIso));
  const { data, error, isLoading, isFetching, isPlaceholderData, refetch } = useInventoryValueReport(params);
  const print = usePrintSnapshot<InventoryValueReport>(JSON.stringify(params));
  const report = print.data ?? data;
  // the last answer with its own choice: its warehouses stay on screen while another day loads or is refused, and its rows
  // never stand under the choice that is still loading
  const [last, setLast] = useState<{ report: InventoryValueReport; params: InventoryValueParams } | null>(null);
  if (data && !isPlaceholderData && data !== last?.report) setLast({ report: data, params });
  const shownParams = print.data || !isPlaceholderData || !last ? params : last.params;
  const money = useReportMoney('all');

  const change = (patch: Partial<InventoryValueParams>) => setParams(prev => ({ ...prev, ...patch, page: patch.page ?? 1 }));

  const exportExcel = async () => {
    const full = await fetchInventoryValueRows(params);
    await downloadReportWorkbook(
      [inventoryValueSheet(full, params), ...inventoryWarehouseSheets(full, params), ...voidedLedgerSheets({ asOf: full.asOf }, 'ریال', full.ledger)],
      inventoryValueFileName(full.asOf),
    );
  };
  const printAll = async () => {
    // the rows of the choice before never print under the new one
    if (data && !isPlaceholderData && data.total <= data.rows.length) {
      window.print();
      return;
    }
    const printed = await print.start(() => fetchInventoryValueRows(params)).catch(() => false);
    if (!printed) toast.error('همه ردیف‌ها برای چاپ گرفته نشد؛ دوباره تلاش کنید.');
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 no-print">
        <div>
          <h2 className="text-base font-black text-slate-900 dark:text-white">{INVENTORY_VALUE_TITLE}</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">موجودی و ارزش هر کالا در پایان هر روزی که بخواهید، و کالاهایی که مدتی است خروجی نداشته‌اند.</p>
        </div>
        <div className="flex items-center gap-2">
          {isFetching && !isLoading && <Loader2 className="w-4 h-4 animate-spin text-indigo-500" aria-label="در حال به‌روزرسانی" />}
          <ReportActions onExport={exportExcel} onPrint={() => void printAll()} printing={print.loading} disabled={!report} />
        </div>
      </div>
      <InventoryValueFilters params={params} report={last?.report ?? null} todayIso={todayIso} onChange={change} />
      <ReportPrintHeader wide title={INVENTORY_VALUE_TITLE} meta={report ? inventoryValueMeta(report, shownParams) : []} />
      {isLoading ? (
        <div className="flex items-center justify-center gap-2 py-16 text-sm text-slate-500">
          <Loader2 className="w-5 h-5 animate-spin" />
          در حال ساخت گزارش…
        </div>
      ) : error && !report ? (
        <ErrorStateView title="ارزش انبار حساب نشد" description={refusalOf(error)} error={error instanceof Error ? error : String(error)} onRetry={() => void refetch()} />
      ) : report ? (
        <>
          {error && <ErrorStateView compact title="به‌روزرسانی گزارش ناموفق بود" error={error instanceof Error ? error : String(error)} onRetry={() => void refetch()} />}
          <InventoryValueSummary report={report} money={money} />
          <InventoryValueTable report={report} money={money} onPage={page => change({ page })} />
        </>
      ) : null}
    </div>
  );
}
