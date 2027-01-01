import type { ReportMoney } from '../../../hooks/reports/useReportMoney';
import { fin } from '../../../lib/financialDecimal';
import { gapPercentText, isNoAmount, type ProductionCostReport } from '../../../lib/reports/productionCostReport';

/** v12: the range of «هزینهٔ تولید» in three cards, one sentence that says what the gap means, and how the figures are counted */

const NOTE = 'text-xs leading-6 text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-slate-800/60 rounded-xl px-4 py-2 border border-slate-200/70 dark:border-slate-700/70';

function Card({ title, value, hint, tone = 'text-slate-900 dark:text-white' }: { title: string; value: string; hint?: string; tone?: string }) {
  return (
    <div className="bg-white dark:bg-slate-800 p-4 rounded-2xl border border-slate-200/80 dark:border-slate-700/80 shadow-sm">
      <p className="text-[11px] font-bold text-slate-500 dark:text-slate-400">{title}</p>
      <p className={`mt-1 text-base font-black font-mono [overflow-wrap:anywhere] ${tone}`}>{value}</p>
      {hint && <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">{hint}</p>}
    </div>
  );
}

/** a cost above the products' and one below it both ask for a look, so neither is green */
export function gapTone(gap: string): string {
  if (isNoAmount(gap)) return 'text-slate-900 dark:text-white';
  return fin(gap).isNegative() ? 'text-amber-700 dark:text-amber-300' : 'text-rose-700 dark:text-rose-300';
}

export function ProductionCostSummary({ report, money }: { report: ProductionCostReport; money: ReportMoney }) {
  const { totals } = report;
  const amount = (value: string) => `${money.format(value)} ${money.label}`;
  const absolute = (value: string) => amount(fin(value).abs().toString());
  const gap = fin(totals.gap);
  const wip = fin(totals.wipChange);
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <Card title="هزینهٔ کارگاه در این بازه" value={amount(totals.spent)} />
        <Card
          title="بهای محصول واردشده به انبار"
          value={amount(totals.products)}
          hint={wip.isZero() ? undefined : wip.isNegative()
            ? `${absolute(totals.wipChange)} آن هزینهٔ پیش از این بازهٔ پروژه‌هاست`
            : `${absolute(totals.wipChange)} هزینه هم در پروژه‌های ناتمام مانده است`}
        />
        <Card
          title="فاصله"
          value={amount(totals.gap)}
          hint={totals.gapPercent === null ? undefined : `${gapPercentText(totals.gapPercent)} بهای محصول`}
          tone={gapTone(totals.gap)}
        />
      </div>
      <p className="text-sm leading-7 font-bold text-slate-800 dark:text-slate-100" data-testid="production-cost-verdict">
        {gap.isZero()
          ? 'همهٔ هزینهٔ کارگاه در بهای محصول‌ها و پروژه‌ها نشسته است.'
          : gap.isNegative()
            ? `محصول‌ها ${absolute(totals.gap)} گران‌تر از هزینهٔ واقعی وارد انبار شده‌اند، یا بخشی از هزینه هنوز ثبت نشده است.`
            : `${absolute(totals.gap)} هزینه شده ولی در بهای هیچ محصولی نیامده است؛ یعنی بهای واقعی محصول‌ها از بهای ثبت‌شده بیشتر است.`}
      </p>
      {!isNoAmount(totals.unissuedWork) && (
        <p className="text-xs leading-6 text-amber-900 dark:text-amber-200 bg-amber-50 dark:bg-amber-950 rounded-xl px-4 py-2 border border-amber-300 dark:border-amber-700" role="note">
          {amount(totals.unissuedWork)} کارمزد این بازه هنوز فیش حقوق ندارد و در این عددها نیست. کارمزد و حقوق ثابت با صدور فیش به گزارش می‌آیند.
        </p>
      )}
      <p className={NOTE}>
        هزینهٔ کارگاه جمع مواد مصرفی، کارمزد، حقوق ثابت، ضایعات و هزینه‌های دیگری است که در حساب‌های تولید ثبت شده است. فاصله یعنی این
        هزینه، منهای بهای محصول واردشده و منهای آنچه در پروژه‌های ناتمام مانده است. موادی که این ماه مصرف و ماه بعد محصول می‌شوند فاصلهٔ یک ماه را جابه‌جا
        می‌کنند، پس بازهٔ چندماهه گویاتر است. حقوق ثابتِ همهٔ کسانی که حقوقشان در حساب تولید می‌نشیند شمرده می‌شود، و از «تبدیل کالا» فقط
        هزینهٔ جانبی آن.
      </p>
    </div>
  );
}
