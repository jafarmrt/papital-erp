import type React from 'react';
import { Activity, Layers, TrendingUp, ShieldCheck, CheckCircle2, AlertTriangle, RefreshCw, BarChart2, Wallet, type LucideIcon } from 'lucide-react';
import { formatPersianDate, formatPersianNumber, formatCurrencyLabel } from '../../../utils';
import { TREASURY_CURRENCIES } from '../../../lib/treasury/treasuryCurrency';
import type { FinancialRatiosReport } from '../../../types';
import { PillBadge, type PillBadgeVariant, type PillBadgeVariants } from '../../common/PillBadge';
import { AsOfDateField, asOfCaption } from './ReportDateFields';
import { CurrencyBalancesSection } from './CurrencyBalancesSection';
import { Money } from '../../Money';
import { ReadNotice } from '../../common/ListState';
import type { ReadState } from '../../../lib/readState';

// v7.0.86 (TD-108): نشان وضعیت نسبت‌های مالی؛ وضعیت نامشخص «بحرانی» نمایش داده می‌شود
const RATIO_BADGE_BASE = 'inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold border';
const RATIO_STATUS_BADGES: PillBadgeVariants = {
  excellent: { label: 'عالی', icon: CheckCircle2, iconClassName: 'w-3 h-3', className: `${RATIO_BADGE_BASE} bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800` },
  good: { label: 'مطلوب', icon: CheckCircle2, iconClassName: 'w-3 h-3', className: `${RATIO_BADGE_BASE} bg-blue-50 text-blue-700 dark:bg-blue-950/50 dark:text-blue-300 border-blue-200 dark:border-blue-800` },
  warning: { label: 'هشدار', icon: AlertTriangle, iconClassName: 'w-3 h-3', className: `${RATIO_BADGE_BASE} bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300 border-amber-200 dark:border-amber-800` },
};
const RATIO_STATUS_DANGER: PillBadgeVariant = { label: 'بحرانی', icon: AlertTriangle, iconClassName: 'w-3 h-3', className: `${RATIO_BADGE_BASE} bg-rose-50 text-rose-700 dark:bg-rose-950/50 dark:text-rose-300 border-rose-200 dark:border-rose-800` };

type RatioStatusKey = 'liquidity' | 'solvency' | 'profitability' | 'efficiency';

// v7.0.140: کارت‌ها و بخش‌های نسبت‌ها داده‌محورند (پیش‌تر ۱۵ کارت تقریباً یکسان تکرار شده بود)
const STATUS_TILES: Array<[string, RatioStatusKey]> = [
  ['نقدینگی', 'liquidity'], ['اهرم بدهی', 'solvency'], ['سودآوری', 'profitability'], ['کارایی', 'efficiency'],
];

interface RatioCardSpec {
  label: string;
  value: React.ReactNode;
  valueClassName: string;
  hint: string;
  statusKey?: RatioStatusKey;
}

interface RatioSectionSpec {
  title: string;
  icon: LucideIcon;
  iconClassName: string;
  gridClassName: string;
  cards: RatioCardSpec[];
}

const BIG = 'text-2xl font-black font-mono';
const NEUTRAL = 'text-slate-900 dark:text-white';
const AMOUNT = `text-lg font-bold font-mono ${NEUTRAL}`;
const INDIGO = 'text-indigo-600 dark:text-indigo-400';
const EMERALD = 'text-emerald-600 dark:text-emerald-400';

/** v9.0.119 (TD-575): پیش از رسیدن داده یا پس از خطا هیچ عدد، امتیاز یا وضعیتی ساخته نمی‌شود */
const NO_VALUE = '—';

function buildRatioSections(r: FinancialRatiosReport | null): RatioSectionSpec[] {
  // a ratio without a divisor has no value (`financialRatiosOf`)
  const num = (v: number | null | undefined) => (typeof v === 'number' ? formatPersianNumber(v) : NO_VALUE);
  const pct = (v: number | null | undefined) => (typeof v === 'number' ? `${formatPersianNumber(v)}٪` : NO_VALUE);
  const price = (v: number | null | undefined) => (typeof v === 'number' ? <Money amount={v} currency={r?.currency ?? 'IRR'} /> : NO_VALUE);
  const withSuffix = (value: number | null | undefined, suffix: string) => (typeof value === 'number'
    ? <>{formatPersianNumber(value)} <span className="text-xs font-normal text-slate-400">{suffix}</span></>
    : NO_VALUE);
  const days = r && r.periodDays > 0 ? `${formatPersianNumber(r.periodDays)} روز دوره` : 'دوره';
  return [
    {
      title: '۱. نسبت‌های نقدینگی', icon: Wallet, iconClassName: 'text-indigo-600', gridClassName: 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-4',
      cards: [
        { label: 'نسبت جاری', value: num(r?.currentRatio), valueClassName: `${BIG} ${NEUTRAL}`, hint: 'دارایی جاری ÷ بدهی جاری (معیار: > ۱.۵)', statusKey: 'liquidity' },
        { label: 'نسبت آنی (سریع)', value: num(r?.quickRatio), valueClassName: `${BIG} ${INDIGO}`, hint: '(دارایی جاری - کالا - پیش‌پرداخت) ÷ بدهی جاری (معیار: > ۱.۰)' },
        { label: 'نسبت نقدی', value: num(r?.cashRatio), valueClassName: `${BIG} ${EMERALD}`, hint: 'موجودی نقد و بانک (بی چک‌ها) ÷ بدهی جاری' },
        { label: 'سرمایه در گردش خالص', value: price(r?.netWorkingCapital), valueClassName: `text-xl font-bold font-mono ${NEUTRAL}`, hint: 'دارایی جاری منهای بدهی جاری' },
      ],
    },
    {
      title: '۲. نسبت‌های اهرمی و ساختار سرمایه', icon: ShieldCheck, iconClassName: 'text-amber-600', gridClassName: 'grid-cols-1 sm:grid-cols-3',
      cards: [
        { label: 'نسبت بدهی', value: pct(r?.debtRatio), valueClassName: `${BIG} text-amber-600 dark:text-amber-400`, hint: 'کل بدهی‌ها به کل دارایی‌ها (معیار: < ۵۰٪)', statusKey: 'solvency' },
        { label: 'نسبت بدهی به حقوق صاحبان سهام', value: pct(r?.debtToEquityRatio), valueClassName: `${BIG} ${NEUTRAL}`, hint: 'میزان اتکا به استقراض نسبت به سرمایه سهامداران' },
        { label: 'نسبت مالکانه', value: pct(r?.equityRatio), valueClassName: `${BIG} ${INDIGO}`, hint: 'سهم حقوق مالکانه از کل دارایی‌های شرکت' },
      ],
    },
    {
      title: '۳. نسبت‌های سودآوری و بازدهی', icon: TrendingUp, iconClassName: 'text-emerald-600', gridClassName: 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-5',
      cards: [
        { label: 'حاشیه سود ناخالص', value: pct(r?.grossMargin), valueClassName: `${BIG} ${EMERALD}`, hint: 'سود ناخالص ÷ کل درآمد فروش' },
        { label: 'حاشیه سود عملیاتی', value: pct(r?.operatingMargin), valueClassName: `${BIG} ${INDIGO}`, hint: 'سود عملیاتی ÷ درآمد فروش' },
        { label: 'حاشیه سود خالص', value: pct(r?.netProfitMargin), valueClassName: `${BIG} ${EMERALD}`, hint: 'سود خالص ÷ درآمد فروش', statusKey: 'profitability' },
        { label: 'بازده دارایی‌ها', value: pct(r?.returnOnAssets), valueClassName: `${BIG} ${NEUTRAL}`, hint: 'سود خالص ÷ کل دارایی‌ها' },
        { label: 'بازده حقوق صاحبان سهام', value: pct(r?.returnOnEquity), valueClassName: `${BIG} ${INDIGO}`, hint: 'سود خالص ÷ کل حقوق مالکانه' },
      ],
    },
    {
      title: '۴. نسبت‌های کارایی و گردش دارایی‌ها', icon: BarChart2, iconClassName: 'text-blue-600', gridClassName: 'grid-cols-1 sm:grid-cols-3',
      cards: [
        { label: 'گردش کل دارایی‌ها', value: withSuffix(r?.assetTurnover, 'مرتبه'), valueClassName: `${BIG} ${NEUTRAL}`, hint: `درآمد فروش ${days} ÷ کل دارایی‌ها (نشان: با آهنگ یک سال)`, statusKey: 'efficiency' },
        { label: 'گردش حساب‌های دریافتنی', value: withSuffix(r?.receivablesTurnover, 'مرتبه'), valueClassName: `${BIG} text-blue-600 dark:text-blue-400`, hint: `درآمد فروش ${days} ÷ (مانده بدهکار مشتریان + چک‌های دریافتی)` },
        { label: 'دوره گردش کالا و انبار', value: withSuffix(r?.inventoryTurnoverDays, 'روز'), valueClassName: `${BIG} ${INDIGO}`, hint: `موجودی کالا با آهنگ فروش ${days} چند روز می‌ماند` },
      ],
    },
    {
      title: '۵. مبلغ‌هایی که نسبت‌ها از آن‌ها ساخته شده', icon: Layers, iconClassName: 'text-slate-500', gridClassName: 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-4',
      cards: [
        { label: 'نقد و بانک', value: price(r?.cashAndBankBalance), valueClassName: AMOUNT, hint: 'صندوق‌ها و حساب‌های بانکی، بی چک‌ها' },
        { label: 'چک‌های دریافتی', value: price(r?.chequesReceivableBalance), valueClassName: AMOUNT, hint: 'نزد صندوق، در جریان وصول و برگشتی' },
        { label: 'مانده بدهکار مشتریان', value: price(r?.receivablesBalance), valueClassName: AMOUNT, hint: 'همهٔ حساب‌های مشتریان، بی چک‌ها؛ پیش‌دریافت‌ها جزو بدهی‌هاست' },
        { label: 'موجودی کالا', value: price(r?.inventoryBalance), valueClassName: AMOUNT, hint: 'مواد اولیه، در جریان ساخت، نیمه‌ساخته و ساخته‌شده' },
      ],
    },
  ];
}

/** why there is no score: nothing asked yet, or every total is zero (in the chosen currency) */
function noScoreText(r: FinancialRatiosReport | null): string {
  if (!r) return 'هنوز محاسبه نشده است';
  return `جمع دارایی، بدهی، سرمایه و درآمد${r.currency ? ` به ${formatCurrencyLabel(r.currency)}` : ''} تا این تاریخ صفر است`;
}

function RatioCard({ card, status }: { card: RatioCardSpec; status?: string | null }) {
  return (
    <div className="bg-white dark:bg-slate-800 p-5 rounded-2xl border border-slate-200/80 dark:border-slate-700/80 shadow-xs space-y-2">
      {card.statusKey && status ? (
        <div className="flex justify-between items-center">
          <span className="text-xs font-semibold text-slate-500">{card.label}</span>
          <PillBadge variants={RATIO_STATUS_BADGES} value={status} fallback={RATIO_STATUS_DANGER} />
        </div>
      ) : (
        <span className="text-xs font-semibold text-slate-500">{card.label}</span>
      )}
      <div className={card.valueClassName}>{card.value}</div>
      <p className="text-[11px] text-slate-400">{card.hint}</p>
    </div>
  );
}

interface FinancialRatiosViewProps {
  ratiosData: FinancialRatiosReport | null;
  read: ReadState;
  /** ارز (خالی = همه ارزها) و تاریخ نسبت‌ها (ISO، خالی = تا امروز) */
  onFetchFinancialRatios: (currency?: string, asOfDate?: string) => void;
  /** the currency last asked for, held by the reports page; empty = all */
  currency?: string;
  /** v9.0.116 (TD-566): تاریخ نسبت‌ها در سرآیند همین صفحه */
  asOfDate?: string;
  onAsOfDateChange?: (iso: string) => void;
  /** درخواست نسبت‌ها در جریان است */
  loading?: boolean;
}

export function FinancialRatiosView({
  ratiosData,
  read,
  onFetchFinancialRatios,
  currency,
  asOfDate = '',
  onAsOfDateChange,
  loading = false,
}: FinancialRatiosViewProps) {
  const selectedCurrency = currency ?? 'all';
  const currencyParam = (cur: string) => (cur === 'all' ? undefined : cur);

  const handleCurrencyChange = (cur: string) => {
    onFetchFinancialRatios(currencyParam(cur), asOfDate);
  };

  const handleAsOfDateChange = (iso: string) => {
    onAsOfDateChange?.(iso);
    onFetchFinancialRatios(currencyParam(selectedCurrency), iso);
  };

  // v9.0.119 (TD-575): امتیاز فقط از پاسخ سرور؛ پیش‌تر بی داده یا پس از خطا «۷۵ از ۱۰۰» نشان داده می‌شد
  const overallScore = ratiosData?.status?.overallScore;
  const hasScore = typeof overallScore === 'number' && Number.isFinite(overallScore);

  return (
    <div className="space-y-6">
      {/* Top Bar: Title, Currency Filter & Action */}
      <div className="flex flex-wrap items-center justify-between gap-4 bg-white dark:bg-slate-800 p-5 rounded-2xl border border-slate-200/80 dark:border-slate-700/80 shadow-sm no-print">
        <div className="flex items-center gap-3">
          <div className="p-2.5 bg-indigo-50 dark:bg-indigo-950/50 rounded-xl text-indigo-600 dark:text-indigo-400">
            <Activity className="w-6 h-6" />
          </div>
          <div>
            <h4 className="font-bold text-slate-900 dark:text-white text-base">پیشخوان شاخص‌های سلامت مالی و نسبت‌ها</h4>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              تحلیل نقدینگی، اهرم مالی، سودآوری، کارایی و وضعیت تفکیکی ارزها
            </p>
            <p className="text-xs font-semibold text-indigo-700 dark:text-indigo-400 mt-0.5">
              {asOfCaption(asOfDate)}
              {ratiosData?.periodStart && `؛ درآمد و هزینه از ${formatPersianDate(ratiosData.periodStart)} تا ${formatPersianDate(ratiosData.periodEnd)}`}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3 flex-wrap">
          {onAsOfDateChange && <AsOfDateField value={asOfDate} onChange={handleAsOfDateChange} />}
          {/* Currency Selector */}
          <div className="flex items-center gap-1.5 bg-slate-100 dark:bg-slate-700/60 p-1 rounded-xl">
            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 px-2">ارز مبنا:</span>
            {['all', ...TREASURY_CURRENCIES].map((cur) => (
              <button
                key={cur}
                onClick={() => handleCurrencyChange(cur)}
                aria-pressed={selectedCurrency === cur}
                className={`px-2.5 py-1 text-xs font-bold rounded-lg transition ${
                  selectedCurrency === cur
                    ? 'bg-white dark:bg-slate-800 text-indigo-600 dark:text-indigo-400 shadow-xs'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900'
                }`}
              >
                {cur === 'all' ? 'همه ارزها' : formatCurrencyLabel(cur)}
              </button>
            ))}
          </div>

          <button
            onClick={() => onFetchFinancialRatios(currencyParam(selectedCurrency), asOfDate)}
            className="flex items-center gap-1.5 px-4 py-2 bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold rounded-xl transition shadow-sm"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>محاسبه مجدد</span>
          </button>
        </div>
      </div>

      <ReadNotice read={read} title="این گزارش از سرور خوانده نشد" />

      {(ratiosData || !read.error) && (
        <>
          {/* Health Score Banner */}
          <div className="bg-gradient-to-r from-indigo-900 via-indigo-800 to-slate-900 text-white p-6 rounded-2xl shadow-md flex flex-col md:flex-row items-center justify-between gap-6">
            <div className="space-y-1.5">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-5 h-5 text-emerald-400" />
                <span className="text-xs font-bold text-indigo-200">امتیاز سلامت و پایداری مالی شرکت</span>
              </div>
              {hasScore ? (
                <h3 className="text-2xl font-black font-mono">
                  {formatPersianNumber(overallScore)} <span className="text-sm font-normal text-indigo-200">از ۱۰۰</span>
                </h3>
              ) : (
                <h3 className="text-base font-bold text-indigo-100">{loading ? 'در حال محاسبه…' : noScoreText(ratiosData)}</h3>
              )}
              <p className="text-xs text-indigo-200/80 max-w-xl leading-relaxed">
                امتیاز از نسبت جاری، نسبت آنی، نسبت بدهی و حاشیه سود خالص ساخته می‌شود.
              </p>
            </div>

            {/* Status Badges Group */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 w-full md:w-auto">
              {STATUS_TILES.map(([label, key]) => (
                <div key={key} className="bg-white/10 backdrop-blur-xs p-3 rounded-xl text-center space-y-1">
                  <span className="text-[11px] text-indigo-200 block">{label}</span>
                  {ratiosData?.status?.[key]
                    ? <PillBadge variants={RATIO_STATUS_BADGES} value={ratiosData.status?.[key]} fallback={RATIO_STATUS_DANGER} />
                    : <span className="text-xs text-indigo-200">{NO_VALUE}</span>}
                </div>
              ))}
            </div>
          </div>

          {buildRatioSections(ratiosData).map((section) => (
            <div key={section.title} className="space-y-3">
              <div className="flex items-center gap-2">
                <section.icon className={`w-4 h-4 ${section.iconClassName}`} />
                <h5 className="font-bold text-slate-800 dark:text-white text-sm">{section.title}</h5>
              </div>
              <div className={`grid gap-4 ${section.gridClassName}`}>
                {section.cards.map((card) => (
                  <RatioCard key={card.label} card={card} status={card.statusKey ? ratiosData?.status?.[card.statusKey] : undefined} />
                ))}
              </div>
            </div>
          ))}

          <CurrencyBalancesSection balances={ratiosData?.currencyBalances ?? []} />
        </>
      )}
    </div>
  );
}
