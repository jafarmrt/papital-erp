import { AlertTriangle } from 'lucide-react';
import type { ReportMoney } from '../../../hooks/reports/useReportMoney';
import { fin } from '../../../lib/financialDecimal';
import {
  PROJECT_PROFIT_GAP_NOTES, isZeroAmount, projectCostLines, projectProfitExplanations, projectProfitWarnings, projectSingleProduct,
  type ProjectProfitProduct, type ProjectProfitRow, type WagePair,
} from '../../../lib/reports/projectProfitReport';
import { formatPersianNumber } from '../../../utils';
import { CodeText } from '../../common/CodeText';

/**
 * v12: the cost, sales and profit of one project, on its own page and under its row in «سود پروژه‌ها». Each table adds up from
 * top to bottom, so a figure can be followed to what it is made of.
 */

const TABLE = 'w-full text-right text-xs';
const HEAD = 'border-b border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 text-slate-600 dark:text-slate-300 font-semibold';
const CELL = 'p-2 align-top';
const NUMBER = `${CELL} font-mono whitespace-nowrap print:whitespace-normal`;
const STRONG = 'font-black text-slate-900 dark:text-white bg-slate-50/70 dark:bg-slate-900/40';
const SMALL = 'block text-[11px] font-normal text-slate-500 dark:text-slate-400';

const profitClass = (value: string) => (fin(value).isNegative() ? 'text-rose-700 dark:text-rose-300' : 'text-emerald-700 dark:text-emerald-300');

function CostTable({ row, money }: { row: ProjectProfitRow; money: ReportMoney }) {
  const single = projectSingleProduct(row);
  return (
    <table className={TABLE} aria-label="هزینهٔ پروژه">
      <thead>
        <tr className={HEAD}>
          <th className={CELL}>هزینه</th>
          <th className={CELL}>جمع ({money.label})</th>
          {single && <th className={CELL}>هر {single.unit ?? 'واحد'} ({money.label})</th>}
        </tr>
      </thead>
      <tbody className="divide-y divide-slate-100 dark:divide-slate-700">
        {projectCostLines(row).map(line => (
          <tr key={line.label} className={line.strong ? STRONG : ''}>
            <td className={CELL}>{line.label}</td>
            <td className={NUMBER}>{money.format(line.amount)}</td>
            {single && <td className={NUMBER}>{money.format(line.perUnit)}</td>}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function SalesTable({ row, money }: { row: ProjectProfitRow; money: ReportMoney }) {
  const { sales } = row;
  return (
    <table className={TABLE} aria-label="فروش پروژه">
      <thead>
        <tr className={HEAD}>
          <th className={CELL}>فروش</th>
          <th className={CELL}>مبلغ ({money.label})</th>
        </tr>
      </thead>
      <tbody className="divide-y divide-slate-100 dark:divide-slate-700">
        <tr>
          <td className={CELL}>
            فاکتورهای همین پروژه
            {!isZeroAmount(sales.otherGoods) && <span className={SMALL}>{money.format(sales.otherGoods)} آن کالایی است که این پروژه نساخته است</span>}
          </td>
          <td className={NUMBER}>{money.format(sales.linked)}</td>
        </tr>
        <tr>
          <td className={CELL}>فروش از انبار (برآورد)</td>
          <td className={NUMBER}>{money.format(sales.estimated)}</td>
        </tr>
        <tr className={STRONG}>
          <td className={CELL}>{row.finished ? 'جمع فروش' : 'جمع فروش تا امروز'}</td>
          <td className={NUMBER}>{money.format(sales.total)}</td>
        </tr>
      </tbody>
    </table>
  );
}

function ProfitTable({ row, money }: { row: ProjectProfitRow; money: ReportMoney }) {
  const { profit, soldCost, wastedCost, otherOutCost, inStockCost } = row;
  if (!soldCost || !wastedCost || !otherOutCost || !inStockCost) return null;
  const isZero = (value: WagePair) => isZeroAmount(value.withoutWages) && isZeroAmount(value.withWages);
  const line = (label: string, value: WagePair, strong = false) => (
    <tr className={strong ? STRONG : ''}>
      <td className={CELL}>{label}</td>
      <td className={`${NUMBER} ${strong ? profitClass(value.withoutWages) : ''}`}>{money.format(value.withoutWages)}</td>
      <td className={`${NUMBER} ${strong ? profitClass(value.withWages) : ''}`}>{money.format(value.withWages)}</td>
    </tr>
  );
  return (
    <table className={TABLE} aria-label={profit ? 'سود پروژه' : 'بهای محصول‌های پروژه'}>
      <thead>
        <tr className={HEAD}>
          <th className={CELL}>{profit ? 'سود' : 'بهای محصول‌ها'}</th>
          <th className={CELL}>بی دستمزد ({money.label})</th>
          <th className={CELL}>با دستمزد ({money.label})</th>
        </tr>
      </thead>
      <tbody className="divide-y divide-slate-100 dark:divide-slate-700">
        {profit && line('جمع فروش', { withoutWages: row.sales.total, withWages: row.sales.total })}
        {profit && line('منهای بهای کالای فروخته‌شده', soldCost)}
        {!isZero(wastedCost) && line(profit ? 'منهای بهای محصولی که ضایع شد' : 'محصولی که ضایع شد', wastedCost)}
        {profit && line('سود یا زیان', profit, true)}
        {!isZero(otherOutCost) && line('خروج دیگر، به بهای تمام‌شده', otherOutCost)}
        {line('مانده در انبار، به بهای تمام‌شده', inStockCost)}
      </tbody>
    </table>
  );
}

function ProductRow({ product, money }: { product: ProjectProfitProduct; money: ReportMoney }) {
  const number = (value: string) => formatPersianNumber(value, 4);
  const pair = (value: WagePair | null, colored: boolean) => (value ? (
    <>
      <span className={`block ${colored ? profitClass(value.withoutWages) : ''}`}>{money.format(value.withoutWages)} <span className="font-sans text-[11px] text-slate-500 dark:text-slate-400">بی دستمزد</span></span>
      <span className={`block ${colored ? profitClass(value.withWages) : ''}`}>{money.format(value.withWages)} <span className="font-sans text-[11px] text-slate-500 dark:text-slate-400">با دستمزد</span></span>
    </>
  ) : '—');
  return (
    <tr>
      <td className={`${CELL} min-w-[9rem] print:min-w-0`}>
        <span className="font-bold">{product.name}</span>
        {product.code && <span className={`${SMALL} font-mono`}><CodeText value={product.code} /></span>}
      </td>
      <td className={NUMBER}>
        {number(product.delivered)}
        <span className={`${SMALL} font-sans`}>از {number(product.planned)} {product.unit ?? ''}</span>
        {!isZeroAmount(product.sentBack) && <span className={`${SMALL} font-sans`}>پس از کسر {number(product.sentBack)} برگشت به کارگاه</span>}
      </td>
      <td className={NUMBER}>
        {number(fin(product.soldLinked).add(product.soldEstimated).toString())}
        {!isZeroAmount(product.soldEstimated) && <span className={`${SMALL} font-sans`}>برآورد: {number(product.soldEstimated)}</span>}
      </td>
      <td className={NUMBER}>
        {number(product.inStock)}
        {!isZeroAmount(product.wasted) && <span className={`${SMALL} font-sans`}>ضایعات: {number(product.wasted)}{!isZeroAmount(product.wastedEstimated) && ' (برآورد)'}</span>}
        {!isZeroAmount(product.otherOut) && <span className={`${SMALL} font-sans`}>خروج دیگر: {number(product.otherOut)}</span>}
      </td>
      <td className={NUMBER}>{pair(product.unitCost, false)}</td>
      <td className={NUMBER}>{pair(product.profit, true)}</td>
    </tr>
  );
}

export function ProjectProfitFigures({ row, money }: { row: ProjectProfitRow; money: ReportMoney }) {
  const warnings = projectProfitWarnings(row, value => `${money.format(value)} ${money.label}`);
  return (
    <div className="space-y-3 text-xs text-slate-800 dark:text-slate-100">
      {row.gap && (
        <p className="text-slate-700 dark:text-slate-200 bg-slate-50 dark:bg-slate-900/50 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 leading-6">{PROJECT_PROFIT_GAP_NOTES[row.gap]}</p>
      )}
      {warnings.map(text => (
        <p key={text} className="flex items-start gap-2 font-bold leading-6 text-amber-800 dark:text-amber-200 bg-amber-50 dark:bg-amber-900/30 border border-amber-200 dark:border-amber-800 rounded-xl px-3 py-2">
          <AlertTriangle className="w-4 h-4 mt-1 shrink-0" aria-hidden="true" />
          {text}
        </p>
      ))}
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="overflow-x-auto"><CostTable row={row} money={money} /></div>
        <div className="overflow-x-auto space-y-4">
          <SalesTable row={row} money={money} />
          <ProfitTable row={row} money={money} />
        </div>
      </div>
      {row.products.length > 0 && (
        <div className="overflow-x-auto">
          <table className={TABLE} aria-label="محصول‌های پروژه">
            <thead>
              <tr className={HEAD}>
                <th className={CELL}>محصول</th>
                <th className={CELL}>واردشده به انبار</th>
                <th className={CELL}>فروخته‌شده</th>
                <th className={CELL}>مانده در انبار</th>
                <th className={CELL}>بهای هر واحد ({money.label})</th>
                <th className={CELL}>سود ({money.label})</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-700">
              {row.products.map(product => <ProductRow key={product.itemId} product={product} money={money} />)}
            </tbody>
          </table>
        </div>
      )}
      <ul className="list-disc pr-5 space-y-1 leading-6 text-slate-600 dark:text-slate-300">
        {projectProfitExplanations(row).map(text => <li key={text}>{text}</li>)}
      </ul>
    </div>
  );
}
