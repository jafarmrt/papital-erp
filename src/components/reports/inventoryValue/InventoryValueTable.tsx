import type { ReportMoney } from '../../../hooks/reports/useReportMoney';
import { fin } from '../../../lib/financialDecimal';
import { inventoryCostText, inventoryLastOutText, type InventoryValueReport, type InventoryValueRow } from '../../../lib/reports/inventoryValueReport';
import { formatPersianNumber } from '../../../utils';
import { CodeText } from '../../common/CodeText';
import { ReportPager } from '../ReportPager';

/**
 * v12: the list of «ارزش انبار», one page of the server's rows with the total of all of them; the print holds every row. An
 * item in more than one warehouse names its stock in each under the quantity. The total is one row at the end of the print,
 * not one on each sheet.
 */

interface InventoryValueTableProps {
  report: InventoryValueReport;
  money: ReportMoney;
  onPage: (page: number) => void;
}

// on paper the cells wrap, so a long amount or name never pushes the last column off the page
const TH = 'px-3 py-2 text-[11px] font-black text-slate-600 dark:text-slate-300 whitespace-nowrap print:whitespace-normal print:px-1.5';
const TD = 'px-3 py-2 text-xs text-slate-800 dark:text-slate-100 whitespace-nowrap align-top print:whitespace-normal print:px-1.5 print:text-[11px]';
const SMALL = 'block text-[11px] font-normal text-slate-500 dark:text-slate-400';

function ItemCell({ row }: { row: InventoryValueRow }) {
  return (
    <td className="px-3 py-2 text-xs text-slate-800 dark:text-slate-100 min-w-[10rem] align-top print:min-w-0 print:px-1.5 print:text-[11px]">
      <span className="font-bold">{row.name}</span>
      {row.deleted && <span className="mr-1 text-[11px] text-rose-600 dark:text-rose-400">(حذف‌شده)</span>}
      <span className={SMALL}>
        <span className="font-mono"><CodeText value={row.code} /></span>
        {row.category && `، ${row.category}`}
      </span>
    </td>
  );
}

const NEGATIVE = 'text-rose-700 dark:text-rose-300 font-black';

function QuantityCell({ row }: { row: InventoryValueRow }) {
  return (
    <td className={TD}>
      <span className={`font-mono ${fin(row.quantity).isNegative() ? NEGATIVE : ''}`}>{formatPersianNumber(row.quantity, 4)}</span>
      {row.unit && ` ${row.unit}`}
      {row.warehouses.length > 1 && row.warehouses.map(w => (
        <span key={w.code ?? ''} className={SMALL}>{w.name}: <span className={fin(w.quantity).isNegative() ? NEGATIVE : ''}>{formatPersianNumber(w.quantity, 4)}</span></span>
      ))}
    </td>
  );
}

export function InventoryValueTable({ report, money, onPage }: InventoryValueTableProps) {
  return (
    <div className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200/80 dark:border-slate-700/80 shadow-sm overflow-hidden">
      <div className="overflow-x-auto">
        <table className="w-full text-right" aria-label="ارزش انبار به تفکیک کالا">
          <thead className="bg-slate-50 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-700">
            <tr>
              <th className={TH}>کالا</th>
              <th className={TH}>مقدار</th>
              <th className={TH}>بهای هر واحد ({money.label})</th>
              <th className={TH}>ارزش ({money.label})</th>
              <th className={TH}>آخرین بها از</th>
              <th className={TH}>آخرین خروج</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-700">
            {report.rows.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-3 py-10 text-center text-sm text-slate-500">در این روز و با این شرط‌ها کالایی موجود نیست.</td>
              </tr>
            ) : report.rows.map(row => (
              <tr key={row.itemId} className="hover:bg-slate-50/70 dark:hover:bg-slate-700/40">
                <ItemCell row={row} />
                <QuantityCell row={row} />
                <td className={`${TD} font-mono`}>{money.format(row.unitCost)}</td>
                <td className={`${TD} font-mono font-black text-indigo-700 dark:text-indigo-300`}>{money.format(row.value)}</td>
                <td className={TD}>
                  <span className={row.lastCost ? '' : 'font-bold text-amber-700 dark:text-amber-300'}>{inventoryCostText(row)}</span>
                </td>
                <td className={TD}>
                  {inventoryLastOutText(row)}
                  {row.idleDays !== null && row.idleDays > 0 && <span className={SMALL}>{formatPersianNumber(row.idleDays)} روز بی خروج</span>}
                </td>
              </tr>
            ))}
          </tbody>
          {report.rows.length > 0 && (
            <tfoot className="print:table-row-group bg-indigo-50/60 dark:bg-indigo-900/20 border-t-2 border-indigo-200 dark:border-indigo-800">
              <tr>
                <td className={`${TD} font-black`} colSpan={3}>جمع همه ردیف‌ها ({formatPersianNumber(report.totals.itemCount)} کالا)</td>
                <td className={`${TD} font-mono font-black text-indigo-700 dark:text-indigo-300`}>{money.format(report.totals.value)}</td>
                <td className={TD} colSpan={2} />
              </tr>
            </tfoot>
          )}
        </table>
      </div>
      <ReportPager total={report.total} page={report.page} limit={report.limit} onPage={onPage} />
    </div>
  );
}
