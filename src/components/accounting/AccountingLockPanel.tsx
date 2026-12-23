import { useId, useState } from 'react';
import { CalendarCheck2 } from 'lucide-react';
import toast from 'react-hot-toast';
import { useHasPermission } from '../../contexts/AuthContext';
import { useAccountingLock, useChangeAccountingLock } from '../../hooks/accounting/useAccountingLock';
import {
  ACCOUNTING_LOCK_PERMISSION, ACCOUNTING_UNLOCK_PERMISSION, LOCK_REASON_MAX, type AccountingLockState,
} from '../../lib/accounting/accountingLock';
import { errorMessageOf, formatPersianDate, isoToJalaliDate, toPersianDigits } from '../../utils';
import { readStateOf } from '../../lib/readState';
import { confirmAction } from '../ConfirmDialogHost';
import { JalaliDateInput } from '../common/JalaliDateInput';
import { ReadGate, ReadNotice, REFRESH_FAILED_TITLE } from '../common/ListState';

interface WaitingDraft { id: number; voucherNumber: string | number; date: string; description: string | null }

const faDay = (iso: string) => toPersianDigits(isoToJalaliDate(iso) || iso);

/** The drafts that keep the accounts from being locked, from the server's refusal */
function waitingDraftsOf(error: unknown): { count: number; drafts: WaitingDraft[] } | null {
  const refusal = error as { code?: string; details?: { count?: number; drafts?: WaitingDraft[] } } | null;
  if (refusal?.code !== 'ACCOUNTING_LOCK_HAS_DRAFTS') return null;
  const { count, drafts } = refusal.details ?? {};
  return Array.isArray(drafts) ? { count: Number(count) || drafts.length, drafts } : null;
}

/**
 * v12: the lock date of the accounts. After a month or a quarter is reported, its days are locked here; from then on nothing
 * is recorded on them, except by a user with a permission of its own who writes why.
 */
export function AccountingLockPanel() {
  const query = useAccountingLock();
  const lock = query.data;
  const read = readStateOf(query);
  return (
    <section aria-label="تاریخ قفل حساب‌ها" className="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200/80 dark:border-slate-700/80 p-6 shadow-sm space-y-4">
      <div>
        <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
          <CalendarCheck2 className="w-5 h-5 text-amber-600" />
          تاریخ قفل حساب‌ها
        </h3>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
          پس از دادن گزارش ماه یا اظهارنامهٔ فصل، حساب‌ها را تا آخرین روز همان دوره قفل کنید تا عددهای گزارش‌شده عوض نشوند. سند، دریافت و
          پرداخت و گردش انبار با تاریخ آن روزها دیگر ثبت نمی‌شود.
        </p>
      </div>
      <ReadGate read={read} failedTitle="تاریخ قفل خوانده نشد">
        <ReadNotice read={read} title={REFRESH_FAILED_TITLE} />
        {lock && <LockState lock={lock} />}
        {lock && <LockForm key={lock.version} lock={lock} />}
      </ReadGate>
    </section>
  );
}

function LockState({ lock }: { lock: AccountingLockState }) {
  if (!lock.lockDate) return <p className="text-sm font-bold text-slate-700 dark:text-slate-200">اکنون هیچ روزی قفل نیست.</p>;
  return (
    <div className="space-y-1">
      <p className="text-sm font-bold text-slate-900 dark:text-white">حساب‌ها تا پایان {faDay(lock.lockDate)} قفل است.</p>
      <p className="text-[11px] text-slate-500 dark:text-slate-400">
        {[lock.updatedByName, lock.updatedAt ? formatPersianDate(lock.updatedAt) : '', lock.reason].filter(Boolean).join('، ')}
      </p>
    </div>
  );
}

function LockForm({ lock }: { lock: AccountingLockState }) {
  const fieldId = useId();
  const mayLock = useHasPermission(ACCOUNTING_LOCK_PERMISSION);
  const mayUnlock = useHasPermission(ACCOUNTING_UNLOCK_PERMISSION);
  const change = useChangeAccountingLock();
  const [day, setDay] = useState(lock.lockDate ?? '');
  const [reason, setReason] = useState('');
  if (!mayLock && !(mayUnlock && lock.lockDate)) return null;

  const opensDays = lock.lockDate !== null && (!day || day < lock.lockDate);
  const unchanged = day === (lock.lockDate ?? '');
  const forbidden = !unchanged && (opensDays ? !mayUnlock : !mayLock);
  const waiting = waitingDraftsOf(change.error);

  const submit = async () => {
    const target = day ? `تا پایان ${faDay(day)}` : '';
    const ok = await confirmAction(opensDays ? {
      title: day ? 'عقب بردن تاریخ قفل' : 'برداشتن قفل حساب‌ها',
      message: `${day ? `روزهای پس از ${faDay(day)}` : 'همهٔ روزها'} باز می‌شود و عددهای گزارش‌شدهٔ آن روزها دوباره می‌تواند عوض شود.`,
      confirmText: 'باز کردن روزها',
    } : {
      title: 'قفل کردن حساب‌ها',
      message: `حساب‌ها ${target} قفل می‌شود. پس از آن، ثبت در آن روزها فقط با مجوز «ثبت پیش از تاریخ قفل» و نوشتن دلیل ممکن است.`,
      confirmText: 'قفل کردن',
    });
    if (!ok) return;
    try {
      await change.mutateAsync({ lockDate: day || null, reason: reason.trim() || undefined, version: lock.version });
      toast.success(day ? `حساب‌ها ${target} قفل شد.` : 'قفل حساب‌ها برداشته شد.');
    } catch (error) {
      if (!waitingDraftsOf(error)) toast.error(errorMessageOf(error) || 'تاریخ قفل عوض نشد.');
    }
  };

  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label htmlFor={`${fieldId}-day`} className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300">آخرین روز قفل‌شده</label>
          <JalaliDateInput
            id={`${fieldId}-day`}
            value={day}
            onChange={value => { setDay(value); change.reset(); }}
            placeholder="بدون قفل"
            className="mt-1 w-full bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-sm text-slate-800 dark:text-slate-200 focus:ring-2 focus:ring-amber-500 outline-none"
          />
        </div>
        <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
          {opensDays ? 'دلیل باز کردن روزها' : 'یادداشت (اختیاری)'}
          <input
            type="text"
            value={reason}
            onChange={e => setReason(e.target.value)}
            maxLength={LOCK_REASON_MAX}
            className="mt-1 w-full bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-sm text-slate-800 dark:text-slate-200 focus:ring-2 focus:ring-amber-500 outline-none"
          />
        </label>
      </div>
      {forbidden && (
        <p className="text-xs text-amber-800 dark:text-amber-300">
          {opensDays ? 'عقب بردن یا برداشتن قفل مجوز «بازگشایی سال مالی» می‌خواهد.' : 'جلو بردن قفل مجوز «اجرای بستن سال مالی» می‌خواهد.'}
        </p>
      )}
      {waiting && <WaitingDrafts {...waiting} />}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => void submit()}
          disabled={unchanged || forbidden || change.isPending || (opensDays && !reason.trim())}
          className="bg-amber-600 hover:bg-amber-700 text-white font-bold px-5 py-2.5 rounded-xl text-xs transition-all disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {opensDays ? (day ? 'عقب بردن قفل' : 'برداشتن قفل') : 'قفل کردن تا این روز'}
        </button>
        {lock.lockDate && day && (
          <button type="button" onClick={() => { setDay(''); change.reset(); }} className="px-4 py-2.5 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:underline">
            خالی کردن تاریخ
          </button>
        )}
      </div>
    </div>
  );
}

function WaitingDrafts({ count, drafts }: { count: number; drafts: WaitingDraft[] }) {
  return (
    <div role="alert" className="p-3 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 rounded-xl text-xs text-amber-900 dark:text-amber-200 space-y-2">
      <p className="font-bold leading-relaxed">
        {toPersianDigits(count)} سند پیش‌نویس تا این روز مانده است. پس از قفل نمی‌شود آن‌ها را تأیید کرد؛ اول در «اسناد حسابداری» تأیید یا
        حذفشان کنید.
      </p>
      <ul className="space-y-1">
        {drafts.map(d => (
          <li key={d.id}>سند {toPersianDigits(d.voucherNumber)}، {faDay(d.date)}{d.description ? `: ${d.description}` : ''}</li>
        ))}
      </ul>
      {count > drafts.length && <p>و {toPersianDigits(count - drafts.length)} سند دیگر.</p>}
    </div>
  );
}
