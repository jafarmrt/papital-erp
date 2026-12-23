import { AlertTriangle } from 'lucide-react';
import type { ReportMoney } from '../../../hooks/reports/useReportMoney';
import { fin } from '../../../lib/financialDecimal';
import { INVENTORY_LAST_OUT_NOTE, INVENTORY_WORK_IN_PROGRESS_LABEL, type InventoryValueReport } from '../../../lib/reports/inventoryValueReport';
import { formatPersianCode, formatPersianNumber } from '../../../utils';
import { LedgerCheckPanel } from '../LedgerCheckPanel';

/**
 * v12: the total of «ارزش انبار» with the value in each warehouse, what is with the projects (work in progress, in no
 * warehouse), the ledger's stock accounts of the same day, and the stock a total is wrong for: without a cost or below zero.
 */

function Card({ title, value, hint, strong = false }: { title: string; value: string; hint?: string; strong?: boolean }) {
  return (
    <div className="bg-white dark:bg-slate-800 p-4 rounded-2xl border border-slate-200/80 dark:border-slate-700/80 shadow-sm">
      <p className="text-[11px] font-bold text-slate-500 dark:text-slate-400">{title}</p>
      <p className={`mt-1 text-base font-black font-mono [overflow-wrap:anywhere] ${strong ? 'text-indigo-700 dark:text-indigo-300' : 'text-slate-900 dark:text-white'}`}>{value}</p>
      {hint && <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">{hint}</p>}
    </div>
  );
}

function Warning({ children }: { children: string }) {
  return (
    <p className="flex items-center gap-2 text-xs font-bold text-amber-800 dark:text-amber-200 bg-amber-50 dark:bg-amber-900/30 border border-amber-200 dark:border-amber-800 rounded-xl px-4 py-2">
      <AlertTriangle className="w-4 h-4 shrink-0" />
      {children}
    </p>
  );
}

export function InventoryValueSummary({ report, money }: { report: InventoryValueReport; money: ReportMoney }) {
  const { totals, workInProgress } = report;
  const unit = ` ${money.label}`;
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Card title="ارزش موجودی" value={money.format(totals.value) + unit} strong hint={`${formatPersianNumber(totals.itemCount)} کالا`} />
        {!report.warehouse && report.warehouses.length > 1 && report.warehouses.map(w => (
          <Card key={w.code ?? ''} title={w.name} value={money.format(w.value) + unit} hint={`${formatPersianNumber(w.itemCount)} کالا`} />
        ))}
        {workInProgress && !fin(workInProgress.total).isZero() && (
          <Card
            title={INVENTORY_WORK_IN_PROGRESS_LABEL}
            value={money.format(workInProgress.total) + unit}
            hint={`بیرون از انبار و جدا از جمع؛ حساب ${workInProgress.account.name} (${formatPersianCode(workInProgress.account.code)})`}
          />
        )}
      </div>
      <p className="text-xs text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-slate-800/60 rounded-xl px-4 py-2 border border-slate-200/70 dark:border-slate-700/70">
        موجودی از کاردکس تا پایان همین روز است و سند باطل‌شده شمرده نمی‌شود، مگر سندی که پس از قفل شدن حساب‌های روزش باطل شده باشد؛ آن تا روز پیش از ابطال شمرده می‌شود. بهای هر واحد، میانگین موزون بهای کالا در همان روز است؛ ستون
        «آخرین بها از» می‌گوید این بها آخرین بار از کجا آمده است.
        {report.warehouse && ` در «آخرین خروج» و روزهای بی خروج، ${INVENTORY_LAST_OUT_NOTE}.`}
      </p>
      {totals.withoutCost > 0 && <Warning>{`${formatPersianNumber(totals.withoutCost)} کالای موجود بهایی ندارد و با ارزش صفر شمرده شده است.`}</Warning>}
      {totals.negative > 0 && <Warning>{`${formatPersianNumber(totals.negative)} کالا در این روز، در جمع یا در یک انبار، موجودی منفی دارد و همان مقدار از ارزش کم شده است؛ کاردکس آن را بررسی کنید. اگر سندی از روزهای قفل‌شده باطل و با تاریخی پیش از روز ابطال دوباره ثبت شده، هر دو تا روز پیش از ابطال شمرده می‌شوند.`}</Warning>}
      {totals.costDiffers > 0 && (
        <Warning>
          {`بهای ${formatPersianNumber(totals.costDiffers)} کالا در کارت کالا با بهایی که کاردکس می‌سازد یکی نیست. این فهرست بهای کاردکس را نشان می‌دهد؛ «بررسی سلامت و تطبیق موجودی» این کالاها را نام می‌برد.`}
        </Warning>
      )}
      <LedgerCheckPanel
        ledger={report.ledger}
        unavailable={report.ledgerUnavailable}
        money={money}
        ofDay
        texts={{
          matched: 'ارزش این فهرست با حساب‌های موجودی کالا در دفتر کل همین روز برابر است.',
          otherReasons: 'سندی دستی روی حساب موجودی کالا ثبت شده، بهای کالایی جز با سند انبار عوض شده، سند حسابداری یک ورود یا خروج صادر نشده، یا خروجی در دفتر کل بهایی جز بهای آن روز دارد. این آخری وقتی پیش می‌آید که سندی با تاریخ گذشته ثبت شود، یا سندی باطل شود که پس از آن از همان کالا خروجی ثبت شده است. مغایرت‌های امروز در «بازرس سلامت مالی و ممیزی دفاتر» است.',
          filtered: 'مقایسه با دفتر کل فقط برای فهرست کامل است، بی پالایه انبار، دسته و کالای بی خروج.',
        }}
      />
    </div>
  );
}
