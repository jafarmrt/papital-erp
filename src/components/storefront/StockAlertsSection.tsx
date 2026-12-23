import { useRef } from 'react';
import { BellRing } from 'lucide-react';
import toast from 'react-hot-toast';
import { useStockAlertsOnSiteMutation, useStockAlertsQuery } from '../../hooks/queries/useStorefrontStockAlertQueries';
import {
  STOCK_ALERT_CHECK_MINUTES, STOCK_ALERT_SMS_PER_DAY, STOCK_ALERT_SMS_PER_PHONE_DAY, STOCK_ALERT_STATUS_TITLES, STOCK_ALERT_WAIT_DAYS,
  STOCK_ALERTS_WAITING_MAX, type StockAlertStatus,
} from '../../lib/storefront/storefrontStockAlertContracts';
import { formatPersianCode, formatPersianNumber } from '../../utils/persianNumber';
import { CodeText } from '../common/CodeText';
import { formatPersianDateTime } from '../../utils/dateUtils';
import { errorMessageOf } from '../../utils';

/**
 * v12 phase 12d (start plan V12_SITE_NEXT_START_PLAN.md §9.5): «خبر موجود شدن», a section of «کالاها و تنظیمات سایت».
 * The switch «خبر موجود شدن روی سایت باشد» (sent the state it should take; a second click on its way does nothing), how
 * many buyer accounts wait for each product (no account is named), and the latest messages, the phone or email hidden in
 * part. `storefront.view` reads; `storefront.manage` turns the switch.
 */
const TONE: Readonly<Record<StockAlertStatus, string>> = {
  waiting: 'bg-slate-100 text-slate-700',
  queued: 'bg-sky-50 text-sky-700',
  sent: 'bg-emerald-50 text-emerald-700',
  failed: 'bg-rose-50 text-rose-700',
  cancelled: 'bg-slate-100 text-slate-500',
  expired: 'bg-amber-50 text-amber-800',
};

function StockAlertsOnSite({ enabled, canManage }: { enabled: boolean; canManage: boolean }) {
  const change = useStockAlertsOnSiteMutation();
  const sending = useRef(false);
  const set = (next: boolean) => {
    if (sending.current) return;
    sending.current = true;
    change.mutate(next, {
      onSuccess: now => toast.success(now.enabled ? 'خبر موجود شدن روی سایت روشن شد.' : 'خبر موجود شدن روی سایت خاموش شد.'),
      onError: err => toast.error(errorMessageOf(err)),
      onSettled: () => { sending.current = false; },
    });
  };
  return (
    <div aria-label="خبر موجود شدن روی سایت" role="group" className="space-y-1 rounded-xl border border-slate-200 bg-slate-50 p-3">
      <label className="flex items-center gap-2 text-sm font-bold text-slate-800">
        <input type="checkbox" checked={enabled} disabled={!canManage || change.isPending} onChange={e => set(e.target.checked)} />
        <BellRing className="w-4 h-4 text-violet-600" aria-hidden />
        خبر موجود شدن روی سایت باشد («موجود شد خبرم کن»)
      </label>
      <p className="text-xs leading-6 text-slate-500">
        {enabled
          ? `خریداری که حساب دارد، در صفحهٔ کالای ناموجود دکمهٔ «موجود شد خبرم کن» را می‌بیند. هر ${formatPersianNumber(STOCK_ALERT_CHECK_MINUTES)} دقیقه موجودی کالاهای درخواست‌شده خوانده می‌شود و وقتی کالا دوباره موجود شد، به هر درخواست یک پیام می‌رود: پیامک به شماره‌ای که خریدار تأیید کرده (اگر پیامک سایت روشن است و الگوی «موجود شدن کالا» در بخش «پیامک» گذاشته شده)، وگرنه ایمیل. هر حساب حداکثر ${formatPersianNumber(STOCK_ALERTS_WAITING_MAX)} درخواست منتظر دارد و درخواستی که ${formatPersianNumber(STOCK_ALERT_WAIT_DAYS)} روز بماند منقضی می‌شود. در روز حداکثر ${formatPersianNumber(STOCK_ALERT_SMS_PER_DAY)} پیامک «موجود شد» برای همهٔ سایت و ${formatPersianNumber(STOCK_ALERT_SMS_PER_PHONE_DAY)} پیامک برای هر شماره می‌رود (بقیه بعداً) و از سقف پیامک سفارش‌ها کم نمی‌شود.`
          : 'تا این کلید خاموش است، سایت دکمهٔ «موجود شد خبرم کن» را نشان نمی‌دهد و پیامی فرستاده نمی‌شود.'}
      </p>
      {/* site review fix 2 (owner decision 1) */}
      <p className="text-xs leading-6 text-slate-500" data-alerts-proven-only>
        خبر فقط به شماره یا ایمیلی می‌رود که خریدار با کد تأیید کرده است. وقتی هیچ کدی فرستاده نمی‌شود (مثلاً «ورود و خرید بدون کد تأیید» در بخش «پیامک» روشن است، یا نه الگوی «موجود شدن کالا» با کد ورود پیامکی آماده است و نه ایمیل سایت)، حساب‌های تازه خبر نمی‌گیرند و سایت دکمه را به آن‌ها و به مهمان نشان نمی‌دهد.
      </p>
    </div>
  );
}

export function StockAlertsSection({ canManage }: { canManage: boolean }) {
  const view = useStockAlertsQuery();
  if (view.isLoading) return <p className="text-xs text-slate-500">در حال خواندن…</p>;
  if (view.isError || !view.data) return <p className="text-xs text-rose-700">{errorMessageOf(view.error)}</p>;
  const { enabled, products, messages } = view.data;
  return (
    <div className="space-y-5">
      <StockAlertsOnSite enabled={enabled} canManage={canManage} />
      <section aria-label="کالاهای منتظر" className="rounded-2xl border border-slate-200 bg-white p-5 space-y-3">
        <h3 className="text-sm font-black text-slate-800">کالاهای منتظر موجود شدن</h3>
        <p className="text-xs leading-6 text-slate-500">شمار خریدارانی که منتظر موجود شدن هر کالا هستند؛ نام هیچ خریداری این‌جا دیده نمی‌شود.</p>
        {products.length === 0 ? <p className="text-xs text-slate-500">اکنون درخواست منتظری نیست.</p> : (
          <ul className="divide-y divide-slate-100">
            {products.map(p => (
              <li key={p.itemId} className="flex items-center justify-between gap-2 py-2 text-xs">
                <span className="font-bold text-slate-800">{p.name} <span className="font-normal text-slate-500" dir="ltr"><CodeText value={p.sku} /></span></span>
                <span className="rounded-full bg-violet-50 px-2 py-0.5 font-bold text-violet-700">{formatPersianNumber(p.waiting)} منتظر</span>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section aria-label="گزارش پیام‌های موجود شدن" className="rounded-2xl border border-slate-200 bg-white p-5 space-y-3">
        <h3 className="text-sm font-black text-slate-800">گزارش پیام‌ها</h3>
        {messages.length === 0 ? <p className="text-xs text-slate-500">هنوز پیامی فرستاده نشده است.</p> : (
          <ul className="divide-y divide-slate-100">
            {messages.map(m => (
              <li key={m.id} className="flex flex-col gap-1 py-2 text-xs sm:flex-row sm:items-center sm:justify-between">
                <div className="space-y-0.5">
                  <p className="font-bold text-slate-800">{m.name} <span className="font-normal text-slate-500" dir="ltr"><CodeText value={m.sku} /></span></p>
                  <p className="text-slate-500">
                    {m.channel === 'sms' ? 'پیامک' : 'ایمیل'} به <span dir="ltr">{m.channel === 'sms' ? formatPersianCode(m.to) : m.to}</span>
                    {m.notifiedAt ? ` · ${formatPersianDateTime(m.notifiedAt)}` : ''}
                  </p>
                  {m.error && <p className="text-rose-700">{m.error}</p>}
                </div>
                <span className={`self-start rounded-full px-2 py-0.5 font-bold sm:self-center ${TONE[m.status]}`}>{STOCK_ALERT_STATUS_TITLES[m.status]}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
