import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Banknote, Loader2, TrendingDown, TrendingUp, Wallet } from 'lucide-react';
import { ReadAgainButton, ReadNotice } from '../common/ListState';
import { OpenBalanceLines } from '../reports/aging/OpenBalanceLines';
import { useDashboardSummary } from '../../hooks/reports/useReportCharts';
import { useRialDisplay } from '../../hooks/useAppCurrency';
import { fin } from '../../lib/financialDecimal';
import { canOpenPage, type ViewerAccess } from '../../lib/permissions/pageAccess';
import { readStateOf } from '../../lib/readState';
import { AGING_KIND_LABELS, AGING_PAST_DUE_LABEL } from '../../lib/reports/agingReport';
import { managementReportPath } from '../../lib/reports/managementReportTabs';
import { openBalancePath } from '../../lib/reports/openBalance';
import { sparklinePoints, type DashboardSalesSummary, type DashboardSummaryPart } from '../../lib/reports/reportCharts';
import { formatPersianNumber } from '../../utils';

/**
 * v12: «عددهای مهم» at the top of the dashboard: the sales of this month against the same days of last month, what customers
 * paid this month, the money on hand, and what customers owe with its overdue part. Each number comes from the server only for
 * the holder of its own key (`GET /reports/dashboard-summary`) and is counted by the rule of the report behind its tile (the
 * collections by the cash flow report, which the treasury page opens); a tile whose page the user may not open is no link. Foreign money stands apart in its own currency.
 */

const SPARK_WIDTH = 96;
const SPARK_HEIGHT = 32;
const ICON = 'w-3.5 h-3.5 shrink-0';

function changeText(percent: number | null): string {
  if (percent === null) return 'ماه قبل فروشی نبود';
  return `${percent > 0 ? '+' : ''}${formatPersianNumber(percent, 1)}٪ نسبت به همان روزهای ماه قبل`;
}

function SalesTrendLine({ sales }: { sales: DashboardSalesSummary }) {
  const trend = Array.isArray(sales.trend) ? sales.trend : [];
  const points = sparklinePoints(trend.map(b => Number(b.value)), SPARK_WIDTH, SPARK_HEIGHT);
  if (points.length < 2) return null;
  const last = points[points.length - 1];
  const title = `روند فروش شش ماه: ${trend.map(b => b.label).join('، ')}`;
  return (
    <svg width={SPARK_WIDTH} height={SPARK_HEIGHT} viewBox={`0 0 ${SPARK_WIDTH} ${SPARK_HEIGHT}`} role="img" aria-label={title} className="text-indigo-600 dark:text-indigo-300">
      <title>{title}</title>
      <polyline points={points.map(p => `${p.x},${p.y}`).join(' ')} fill="none" stroke="currentColor" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
      {last && <circle cx={last.x} cy={last.y} r={3} fill="currentColor" />}
    </svg>
  );
}

interface TileProps {
  label: string;
  icon: ReactNode;
  value: string;
  /** null: the number is shown, its page is not this user's */
  to: string | null;
  children?: ReactNode;
}

function Tile({ label, icon, value, to, children }: TileProps) {
  const look = 'block h-full min-w-0 text-right rounded-2xl border border-slate-200 dark:border-slate-700 p-3 sm:p-4 space-y-1';
  const body = (
    <>
      <span className="flex items-center gap-1.5 text-xs font-bold text-slate-600 dark:text-slate-300">{icon}{label}</span>
      <span className="block text-lg font-black font-mono text-slate-900 dark:text-white break-words">{value}</span>
      {children}
    </>
  );
  return to
    ? <Link to={to} className={`${look} hover:bg-slate-50 hover:border-blue-300 dark:hover:bg-slate-900/40`}>{body}</Link>
    : <div className={look}>{body}</div>;
}

/** no tile is left alone in a row: four stand two by two, or in one row on a wide screen */
const TILE_COLUMNS = ['', '', 'sm:grid-cols-2', 'md:grid-cols-3', 'sm:grid-cols-2 2xl:grid-cols-4'];
const PART_NAMES: Record<DashboardSummaryPart, string> = { sales: 'فروش ماه', money: 'وصول و موجودی نقد', receivables: 'مطالبات' };
const isRial = (row: { currency: string }) => row.currency === 'IRR';
const hasAmount = (amount: string) => !fin(amount).isZero();
const NOTE = 'block text-[11px] leading-5 text-slate-600 dark:text-slate-300';

export function KeyNumbersCard({ viewer }: { viewer: ViewerAccess }) {
  const rial = useRialDisplay();
  const query = useDashboardSummary(true);
  const { data } = query;
  const read = readStateOf(query);
  const amount = rial.amount;
  const firstOpen = (...paths: string[]) => paths.find(path => canOpenPage(path, viewer)) ?? null;
  const sales = data?.sales;
  const receivables = data?.receivables;
  const cash = Array.isArray(data?.money?.cash) ? data.money.cash : [];
  const collected = Array.isArray(data?.money?.collected) ? data.money.collected : [];
  const collectedRial = collected.find(isRial);

  const tiles = [sales, data?.money, data?.money, receivables].filter(Boolean).length;
  // the receivables of a shop whose account is not mapped yet are the only number of some roles
  const unread = Array.isArray(data?.unread) ? data.unread : [];
  if (data && !sales && !data.money && !receivables && unread.length === 0 && !read.error) return null;

  return (
    <section className="bg-white dark:bg-slate-800 rounded-3xl p-5 border border-slate-200/80 dark:border-slate-700/80 shadow-xs space-y-3" aria-labelledby="key-numbers-title">
      <h2 id="key-numbers-title" className="text-sm font-extrabold text-slate-900 dark:text-white">عددهای مهم</h2>
      {Boolean(read.error) && <ReadNotice read={read} title={data ? 'عددهای مهم به‌روز نشد' : 'عددهای مهم از سرور خوانده نشد'} />}
      {!data && !read.error && (
        <div className="flex items-center gap-2 text-xs text-slate-500 min-h-24"><Loader2 className="w-4 h-4 animate-spin" aria-hidden />در حال خواندن…</div>
      )}
      {unread.length > 0 && !read.error && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-2 text-xs text-amber-800 dark:text-amber-200">
          <span>{unread.map(part => PART_NAMES[part]).join('، ')} از سرور خوانده نشد.</span>
          <ReadAgainButton retry={() => query.refetch()} />
        </div>
      )}
      {data && (
        <div className={`grid gap-2 sm:gap-3 ${TILE_COLUMNS[tiles]}`}>
          {sales && (
            <Tile label="فروش این ماه تا امروز" icon={<TrendingUp className={ICON} aria-hidden />} value={amount(sales.netAfterReturns)} to={firstOpen(managementReportPath('sales'))}>
              <span className="flex items-center gap-1 text-[11px] text-slate-600 dark:text-slate-300">
                {sales.changePercent !== null && (sales.changePercent >= 0
                  ? <TrendingUp className={`${ICON} text-emerald-600`} aria-hidden />
                  : <TrendingDown className={`${ICON} text-rose-600`} aria-hidden />)}
                {changeText(sales.changePercent)}
              </span>
              <SalesTrendLine sales={sales} />
              {sales.unconvertedDocuments > 0 && (
                <span className="block text-[11px] leading-5 text-amber-700 dark:text-amber-300">
                  {formatPersianNumber(sales.unconvertedDocuments)} سند ارزی این ماه نرخ تبدیل ندارد و در جمع نیامده است.
                </span>
              )}
            </Tile>
          )}
          {data.money && (
            <Tile label="وصول از مشتریان، این ماه تا امروز" icon={<Banknote className={ICON} aria-hidden />} value={amount(collectedRial?.amount ?? '0')} to={firstOpen('/accounting/treasury')}>
              {collected.filter(c => !isRial(c) && hasAmount(c.amount)).map(c => <span key={c.currency} className={`${NOTE} font-bold`}>{rial.money(c.amount, c.currency)}</span>)}
              <span className={NOTE}>پولی که به حساب‌ها رسیده است؛ چک در روز وصول شمرده می‌شود</span>
              {collectedRial && !fin(collectedRial.allReceipts).equals(collectedRial.amount) && <span className={NOTE}>همه ورودی حساب‌ها: {amount(collectedRial.allReceipts)}</span>}
            </Tile>
          )}
          {data.money && (
            <Tile label="موجودی نقد و بانک‌ها" icon={<Wallet className={ICON} aria-hidden />} value={amount(cash.find(isRial)?.amount ?? '0')} to={firstOpen('/accounting/treasury', '/accounting/dashboard')}>
              {cash.filter(c => !isRial(c) && hasAmount(c.amount)).map(c => <span key={c.currency} className={`${NOTE} font-bold`}>{rial.money(c.amount, c.currency)}</span>)}
              <span className={NOTE}>مانده امروز همه صندوق‌ها و حساب‌های بانکی</span>
            </Tile>
          )}
          {receivables && (
            <Tile label={AGING_KIND_LABELS.receivable} icon={<Wallet className={ICON} aria-hidden />} value={amount(receivables.total)} to={firstOpen(openBalancePath('receivable'))}>
              {hasAmount(receivables.pastDue) && <span className="block text-xs font-bold text-rose-700 dark:text-rose-300">{AGING_PAST_DUE_LABEL}: {amount(receivables.pastDue)}</span>}
              <span className={hasAmount(receivables.over90) ? 'block text-[11px] leading-5 text-rose-700 dark:text-rose-300' : NOTE}>فاکتورهای بالای ۹۰ روز: {amount(receivables.over90)}</span>
              <OpenBalanceLines balance={receivables} amount={amount} />
            </Tile>
          )}
        </div>
      )}
    </section>
  );
}
