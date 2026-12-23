import type { ReportMoney } from '../../../hooks/reports/useReportMoney';
import { fin } from '../../../lib/financialDecimal';
import { isZeroAmount, type ProjectProfitReport } from '../../../lib/reports/projectProfitReport';
import { formatPersianNumber } from '../../../utils';

/**
 * v12: the totals of the projects the choices of «سود پروژه‌ها» leave, over all pages. The profit is only that of the finished
 * projects that sold something, and its card says how many those are, so nobody takes it off the cost beside it.
 */

function Card({ title, value, hint, tone = 'text-slate-900 dark:text-white' }: { title: string; value: string; hint?: string; tone?: string }) {
  return (
    <div className="bg-white dark:bg-slate-800 p-4 rounded-2xl border border-slate-200/80 dark:border-slate-700/80 shadow-sm">
      <p className="text-[11px] font-bold text-slate-500 dark:text-slate-400">{title}</p>
      <p className={`mt-1 text-base font-black font-mono [overflow-wrap:anywhere] ${tone}`}>{value}</p>
      {hint && <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">{hint}</p>}
    </div>
  );
}

const profitTone = (value: string) => (fin(value).isNegative() ? 'text-rose-700 dark:text-rose-300' : 'text-emerald-700 dark:text-emerald-300');

export function ProjectProfitSummary({ report, money }: { report: ProjectProfitReport; money: ReportMoney }) {
  const { totals } = report;
  const amount = (value: string) => `${money.format(value)} ${money.label}`;
  const ofProjects = `از ${formatPersianNumber(totals.withProfit)} پروژهٔ تمام‌شده که فروش دارد`;
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Card title="هزینه، با دستمزد" value={amount(totals.cost.withWages)} hint={`${amount(totals.wages)} آن کارمزد است`} />
        <Card title="فروش" value={amount(totals.sales)} hint={isZeroAmount(totals.estimatedSales) ? undefined : `${amount(totals.estimatedSales)} آن برآورد است`} />
        {totals.withProfit > 0 && (
          <>
            <Card title="سود بی دستمزد" value={amount(totals.profit.withoutWages)} hint={ofProjects} tone={profitTone(totals.profit.withoutWages)} />
            <Card title="سود با دستمزد" value={amount(totals.profit.withWages)} hint={ofProjects} tone={profitTone(totals.profit.withWages)} />
          </>
        )}
      </div>
      <p className="text-xs leading-6 text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-slate-800/60 rounded-xl px-4 py-2 border border-slate-200/70 dark:border-slate-700/70">
        هزینهٔ هر پروژه، مواد و ضایعاتی است که از انبار به نام آن بیرون رفته، هزینه‌هایی که با نام آن در حسابداری ثبت شده و کارمزدی
        که با نام آن ثبت شده است. حقوق ثابت، عیدی و بیمه در هزینهٔ هیچ پروژه‌ای نیست. سود یعنی فروش منهای بهای همان مقداری که فروخته
        شده و بهای محصولی که ضایع شده است، و فقط برای پروژهٔ تمام‌شده حساب می‌شود. «برآورد» فروش کالایی است که برای انبار ساخته شده: کالایی که زودتر وارد انبار
        شده، زودتر فروخته‌شده به حساب می‌آید.
      </p>
    </div>
  );
}
