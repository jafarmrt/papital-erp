import React from 'react';
import { ShieldCheck, AlertTriangle } from 'lucide-react';
import { rialDisplayOf } from '../../../lib/rialDisplay';
import { formatPersianNumber } from '../../../utils';
import { BANK_PENDING_APPROVAL_LABEL } from '../../../lib/treasury/bankSyncStatus';
import { unexplainedDifference, type BankCurrencyTotals } from '../../../lib/treasury/bankTotals';

interface TreasuryHealthBannerProps {
  /** v12: one total per currency; amounts of two currencies are never added up */
  totals: BankCurrencyTotals[];
  syncedAccountsCount: number;
  discrepantAccountsCount: number;
  /** v10.1.66: accounts that differ only by a draft voucher (`pending_approval`) */
  pendingApprovalAccountsCount?: number;
  totalAccountsCount: number;
  appCurrency: string;
}

export const TreasuryHealthBanner: React.FC<TreasuryHealthBannerProps> = React.memo(({
  totals,
  syncedAccountsCount,
  discrepantAccountsCount,
  pendingApprovalAccountsCount = 0,
  totalAccountsCount,
  appCurrency,
}) => {
  const isHealthy = discrepantAccountsCount === 0;
  const waitsForApproval = isHealthy && pendingApprovalAccountsCount > 0;
  const rial = rialDisplayOf(appCurrency);
  // v12: a difference that only waits for a voucher's approval stands apart and is never in the red number
  const differing = totals.filter(t => unexplainedDifference(t) > 0);
  const waiting = totals.filter(t => (t.pendingApproval ?? 0) > 0);
  const lines = (list: BankCurrencyTotals[], amount: (t: BankCurrencyTotals) => number) =>
    list.map(t => <span key={t.currency} className="block">{rial.money(amount(t), t.currency)}</span>);

  // v11 phase 6.1t (U1): with no account there is nothing to compare; before, the banner claimed a full match of 0 of 0
  if (totalAccountsCount === 0) {
    return (
      <div className="p-4 sm:p-5 rounded-2xl border bg-slate-50/60 dark:bg-slate-900/30 border-slate-200 dark:border-slate-700" data-testid="treasury-health-empty">
        <h4 className="text-sm font-bold text-slate-800 dark:text-slate-200">هنوز حساب بانکی یا صندوقی تعریف نشده است</h4>
        <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">پس از تعریف نخستین حساب، مانده آن با دفاتر حسابداری سنجیده و این‌جا نشان داده می‌شود.</p>
      </div>
    );
  }

  return (
    <div
      className={`p-4 sm:p-5 rounded-2xl border transition-all ${
        isHealthy
          ? 'bg-emerald-50/60 dark:bg-emerald-950/20 border-emerald-200 dark:border-emerald-800/60'
          : 'bg-amber-50/60 dark:bg-amber-950/20 border-amber-200 dark:border-amber-800/60'
      }`}
    >
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-start sm:items-center gap-3">
          <div
            className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
              isHealthy
                ? 'bg-emerald-100 dark:bg-emerald-900/40 text-emerald-600 dark:text-emerald-400'
                : 'bg-amber-100 dark:bg-amber-900/40 text-amber-600 dark:text-amber-400'
            }`}
          >
            {isHealthy ? <ShieldCheck className="w-6 h-6" /> : <AlertTriangle className="w-6 h-6" />}
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                {!isHealthy
                  ? `هشدار مغایرت: ${formatPersianNumber(discrepantAccountsCount)} حساب نیازمند بررسی و تطبیق`
                  : waitsForApproval
                    ? `بی‌مغایرت؛ ${formatPersianNumber(pendingApprovalAccountsCount)} حساب ${BANK_PENDING_APPROVAL_LABEL}`
                    : 'وضعیت سلامت خزانه: انطباق ۱۰۰٪ کامل خزانه‌داری با دفاتر حسابداری'}
              </h4>
              <span
                className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${
                  isHealthy
                    ? 'bg-emerald-200/60 text-emerald-800 dark:bg-emerald-900/60 dark:text-emerald-300'
                    : 'bg-amber-200/60 text-amber-800 dark:bg-amber-900/60 dark:text-amber-300'
                }`}
              >
                {formatPersianNumber(syncedAccountsCount)} از {formatPersianNumber(totalAccountsCount)} حساب کاملاً همگام
              </span>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
              {waitsForApproval
                ? 'اختلاف این حساب‌ها فقط از سند حسابداری پیش‌نویس دریافت یا پرداخت است و با تأیید سند برطرف می‌شود.'
                : isHealthy
                ? 'تمامی مانده‌های صندوق‌ها و بانک‌ها مستقیماً با مجموع گردش اسناد حسابداری تأییدشده تراز هستند.'
                : pendingApprovalAccountsCount > 0
                ? `مغایرت معمولاً از این‌هاست: تراکنشی بی سند حسابداری ثبت شده، یا مانده اولیه در سند افتتاحیه نیامده است. ${formatPersianNumber(pendingApprovalAccountsCount)} حساب دیگر فقط ${BANK_PENDING_APPROVAL_LABEL} است و مغایرت ندارد.`
                : 'مغایرت معمولاً از این‌هاست: سند حسابداری دریافت یا پرداخت هنوز پیش‌نویس است و تا تأیید در دفاتر شمرده نمی‌شود؛ تراکنشی بی سند حسابداری ثبت شده؛ یا مانده اولیه در سند افتتاحیه نیامده است.'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-4 text-xs font-mono">
          <div className="bg-white/80 dark:bg-slate-800/80 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700">
            <span className="text-slate-500 block text-[11px]">مجموع مانده دفاتر حسابداری:</span>
            <span className="font-bold text-slate-800 dark:text-slate-200" data-testid="treasury-ledger-totals">{lines(totals, t => t.ledger)}</span>
          </div>
          <div className="bg-white/80 dark:bg-slate-800/80 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700">
            <span className="text-slate-500 block text-[11px]">مجموع گردش خزانه‌داری:</span>
            <span className="font-bold text-slate-800 dark:text-slate-200" data-testid="treasury-balance-totals">{lines(totals, t => t.treasury)}</span>
          </div>
          {waiting.length > 0 && (
            <div className="bg-amber-100/80 dark:bg-amber-900/40 px-3 py-2 rounded-xl border border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-300">
              <span className="block text-[11px]">{BANK_PENDING_APPROVAL_LABEL}:</span>
              <span className="font-bold" data-testid="treasury-waiting-totals">{lines(waiting, t => t.pendingApproval ?? 0)}</span>
            </div>
          )}
          {differing.length > 0 && (
            <div className="bg-rose-100/80 dark:bg-rose-900/40 px-3 py-2 rounded-xl border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300">
              <span className="block text-[11px]">میزان مغایرت کل:</span>
              <span className="font-bold" data-testid="treasury-discrepancy-totals">{lines(differing, unexplainedDifference)}</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
});

TreasuryHealthBanner.displayName = 'TreasuryHealthBanner';
