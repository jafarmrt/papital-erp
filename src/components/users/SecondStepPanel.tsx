import { useEffect, useId, useState, type FormEvent } from 'react';
import { Copy, ShieldCheck, Smartphone } from 'lucide-react';
import toast from 'react-hot-toast';
import { useConfirmSecondStepMutation, useSecondStepQuery, useStartSecondStepMutation, useTurnOffSecondStepMutation } from '../../hooks/queries/useSecondStepQueries';
import { groupedKey } from '../../lib/auth/secondStep';
import { copyToClipboard } from '../../utils/clipboard';
import { formatPersianDate } from '../../utils/dateUtils';
import { errorMessageOf } from '../../utils';
import { useAuth } from '../../contexts/AuthContext';
import { persianRequired } from '../../lib/ui/persianRequired';
import { isSystemAdminRole } from '../../lib/permissions/permissionCatalog';

const field = 'w-full px-3.5 py-2.5 border border-slate-300 rounded-xl text-left focus:outline-none focus:ring-2 focus:ring-blue-500';
const label = 'block text-slate-700 font-bold mb-1';
const primary = 'w-full rounded-xl bg-amber-400 px-4 py-2.5 text-xs font-bold text-slate-950 hover:bg-amber-500 disabled:opacity-50 min-h-[44px]';

/**
 * «ورود دومرحله‌ای» of the profile (full review, package 1): off until the user turns it on with their password and the first
 * right code of an authenticator app. The key is shown as text and as a link that opens the app on the same phone.
 */
export function SecondStepPanel({ onBusyChange, onUnfinishedChange }: {
  onBusyChange?: (busy: boolean) => void;
  /** true while a typed password or code, or a key that is shown only once, would be lost with the panel */
  onUnfinishedChange?: (unfinished: boolean) => void;
}) {
  const id = useId();
  const isAdmin = isSystemAdminRole(useAuth().user?.role);
  const query = useSecondStepQuery(null);
  const start = useStartSecondStepMutation();
  const confirm = useConfirmSecondStepMutation();
  const turnOff = useTurnOffSecondStepMutation();
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const busy = start.isPending || confirm.isPending || turnOff.isPending;
  useEffect(() => { onBusyChange?.(busy); }, [busy, onBusyChange]);
  useEffect(() => () => { onBusyChange?.(false); }, [onBusyChange]);
  const unfinished = password !== '' || code !== '' || start.data !== undefined;
  useEffect(() => {
    onUnfinishedChange?.(unfinished);
    return () => onUnfinishedChange?.(false);
  }, [unfinished, onUnfinishedChange]);

  if (query.isError) return <p className="rounded-xl bg-red-50 text-red-700 p-3 text-xs">{errorMessageOf(query.error)}</p>;
  if (!query.data) return <p className="text-slate-500 text-xs">در حال بارگذاری…</p>;

  const setup = start.data;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const failed = (err: unknown) => { toast.error(errorMessageOf(err)); };
    if (query.data.enabled) {
      turnOff.mutate({ password, code }, {
        onSuccess: () => { toast.success('ورود دومرحله‌ای خاموش شد.'); setPassword(''); setCode(''); }, onError: err => { failed(err); setCode(''); },
      });
    } else if (setup) {
      confirm.mutate(code, {
        onSuccess: () => { toast.success('ورود دومرحله‌ای روشن شد. از ورود بعدی کد هم پرسیده می‌شود.'); start.reset(); setCode(''); }, onError: err => { failed(err); setCode(''); },
      });
    } else {
      start.mutate(password, { onSuccess: () => setPassword(''), onError: failed });
    }
  };

  const passwordField = (
    <div>
      <label htmlFor={`${id}-password`} className={label}>رمز عبور:</label>
      <input id={`${id}-password`} type="password" autoComplete="current-password" dir="ltr" {...persianRequired('رمز عبور')} className={field} value={password} onChange={e => setPassword(e.target.value)} />
    </div>
  );
  const codeField = (
    <div>
      <label htmlFor={`${id}-code`} className={label}>کد شش‌رقمی برنامهٔ کدساز:</label>
      <input id={`${id}-code`} type="text" inputMode="numeric" autoComplete="one-time-code" maxLength={7} dir="ltr" {...persianRequired('کد شش‌رقمی')} className={`${field} text-center text-base tracking-widest`} value={code} onChange={e => setCode(e.target.value)} />
    </div>
  );

  return (
    <form onSubmit={submit} className="space-y-4 text-xs leading-6 text-slate-700" dir="rtl">
      <div className={`flex items-start gap-2.5 rounded-2xl border p-3.5 ${query.data.enabled ? 'border-emerald-200 bg-emerald-50 text-emerald-900' : 'border-slate-200 bg-slate-50'}`}>
        {query.data.enabled ? <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0" /> : <Smartphone className="mt-0.5 h-5 w-5 shrink-0" />}
        <div>
          <p className="font-bold">{query.data.enabled ? `ورود دومرحله‌ای روشن است${query.data.enabledAt ? ` (از ${formatPersianDate(query.data.enabledAt)})` : ''}` : 'ورود دومرحله‌ای خاموش است'}</p>
          <p>
            {query.data.enabled
              ? 'هنگام ورود، پس از رمز، کد شش‌رقمی گوشی هم پرسیده می‌شود. برای خاموش کردن، رمز و یک کد تازه را وارد کنید.'
              : 'اگر روشنش کنید، هنگام ورود پس از رمز یک کد شش‌رقمی هم پرسیده می‌شود که برنامهٔ کدساز گوشی شما می‌سازد. کسی که فقط رمز را بداند وارد نمی‌شود. به پیامک و اینترنت گوشی نیاز ندارد.'}
          </p>
        </div>
      </div>

      {query.data.enabled ? <>{passwordField}{codeField}</> : setup ? (
        <>
          <ol className="list-inside list-[persian] space-y-1">
            <li>در گوشی یک برنامهٔ کدساز نصب کنید، مانند «گوگل آتنتیکیتور».</li>
            <li>در آن «افزودن حساب» و سپس «وارد کردن کلید» را بزنید و این کلید را بنویسید.</li>
            <li>کد شش‌رقمی‌ای را که برنامه نشان می‌دهد پایین وارد کنید.</li>
          </ol>
          {/* not `font-mono`: that class draws Persian digits, and the key is typed into the app with Latin ones */}
          <div className="rounded-xl border border-slate-200 p-3">
            <p className="font-bold">کلید (فقط همین یک بار نشان داده می‌شود):</p>
            <p dir="ltr" data-testid="second-step-key" className="my-2 select-all break-words text-center text-base font-bold tracking-wider">{groupedKey(setup.secretKey)}</p>
            <div className="flex flex-wrap items-center justify-center gap-4">
              <button type="button" className="inline-flex min-h-[44px] items-center gap-1 font-bold text-blue-700 md:min-h-0"
                onClick={() => { void copyToClipboard(setup.secretKey).then(ok => (ok ? toast.success('کلید رونوشت شد.') : toast.error('رونوشت نشد؛ کلید را دستی بنویسید.'))); }}>
                <Copy className="h-4 w-4" /> رونوشت کلید
              </button>
              <a href={setup.link} className="inline-flex min-h-[44px] items-center font-bold text-blue-700 md:min-h-0">باز کردن در برنامهٔ کدساز همین گوشی</a>
            </div>
          </div>
          <p>
            این کلید را به کسی ندهید. {isAdmin
              ? 'اگر گوشی گم شود، یک مدیر سامانهٔ دیگر ورود دومرحله‌ای شما را از صفحهٔ «کاربران» خاموش می‌کند. اگر مدیر دیگری نیست، تنها راه، دستوری روی خود سرور است: راهنمای نصب سرور، بخش «مدیر سامانه‌ای که نمی‌تواند وارد شود».'
              : 'اگر گوشی گم شود، مدیر سامانه ورود دومرحله‌ای شما را از صفحهٔ «کاربران» خاموش می‌کند.'}
          </p>
          {codeField}
        </>
      ) : passwordField}

      <button type="submit" disabled={busy} className={primary}>
        {busy ? 'کمی صبر کنید…' : query.data.enabled ? 'خاموش کردن' : setup ? 'روشن کردن' : 'ساخت کلید'}
      </button>
    </form>
  );
}
