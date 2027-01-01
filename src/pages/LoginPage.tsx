import React, { useState, useEffect, useCallback, useId, useRef } from 'react';
import toast from 'react-hot-toast';
import { useAppFavicon } from '../hooks/useAppFavicon';
import { ApiError, fetchJson } from '../api';
import { User } from '../types';
import { Lock, User as UserIcon, Shield, AlertTriangle, ShieldAlert, Eye, EyeOff } from 'lucide-react';
import SetupPage from './SetupPage';
import { useAppVersionLabel } from '../hooks/useAppVersionLabel';
import { formatLockoutCountdown, loginLockoutMinutes } from '../lib/auth/loginLockout';
import { errorMessageOf } from '../utils';
import { persianRequired } from '../lib/ui/persianRequired';
import { PASSWORD_NOTICE_ID, PASSWORD_SHOULD_CHANGE_NOTICE } from '../lib/auth/passwordPolicy';
import { mustChangePassword } from '../lib/auth/passwordReset';
import { SECOND_STEP_REQUIRED, SECOND_STEP_REQUIRED_MESSAGE, SECOND_STEP_WRONG } from '../lib/auth/secondStep';

interface LoginPageProps {
  onLogin: (user: User, token: string) => void;
  /** OBS-R1-33: why the user is back on the login page (session expired, logout not confirmed) */
  notice?: string | null;
}

export default function LoginPage({ onLogin, notice }: LoginPageProps) {
  const fieldId = useId();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  // the second step: asked by the server after a right password, for an account that has turned it on
  const [codeAsked, setCodeAsked] = useState(false);
  const [code, setCode] = useState('');
  const codeField = useRef<HTMLInputElement>(null);
  const [error, setError] = useState('');
  const [isSetup, setIsSetup] = useState<boolean | null>(null);
  const versionLabel = useAppVersionLabel();
  const [isSaving, setIsSaving] = useState(false);
  const [companyLogo, setCompanyLogo] = useState('');
  const [companyName, setCompanyName] = useState('');
  // V9 Phase 4.3: شمارش معکوس زنده lockout + toggle نمایش رمز عبور
  const [lockoutSecondsLeft, setLockoutSecondsLeft] = useState<number | null>(null);
  const [showPassword, setShowPassword] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    fetchJson('/check-setup', { signal: controller.signal })
      .then(res => {
        setIsSetup(res.isSetup);
        if (res.companyLogo) setCompanyLogo(res.companyLogo);
        if (res.companyName) setCompanyName(res.companyName);
      })
      .catch(err => {
        if (err?.name === 'AbortError') return;
        console.error('Failed to check setup', err);
        setIsSetup(true); // Default to login on error
      });
    return () => controller.abort();
  }, []);

  // فاوآیکون برنامه = همان لوگوی شرکت (پیش‌فرض: نشان داخلی)
  useAppFavicon(companyLogo);

  // تایمر شمارش معکوس قفل حساب — هنگام رسیدن به صفر، فرم به‌طور خودکار باز می‌شود
  useEffect(() => {
    if (lockoutSecondsLeft === null) return;
    if (lockoutSecondsLeft <= 0) {
      setLockoutSecondsLeft(null);
      setError('');
      return;
    }
    const t = setTimeout(() => setLockoutSecondsLeft(prev => (prev !== null ? prev - 1 : null)), 1000);
    return () => clearTimeout(t);
  }, [lockoutSecondsLeft]);

  const startLockoutCountdown = useCallback((minutes: number) => {
    setLockoutSecondsLeft(minutes * 60);
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSaving(true);
    setError('');
    try {
      const res = await fetchJson('/login', {
        method: 'POST',
        body: JSON.stringify(codeAsked ? { username, password, code } : { username, password })
      });
      if (res.success) {
        onLogin(res.user, res.token);
        // the page that shows it is the application's, once it opens; a temporary password is changed there anyway
        if (res.passwordTooSimple && !mustChangePassword(res.user)) toast(PASSWORD_SHOULD_CHANGE_NOTICE, { id: PASSWORD_NOTICE_ID, duration: 15_000 });
      }
    } catch (err) {
      const reason = err instanceof ApiError ? err.code : null;
      if (reason === SECOND_STEP_REQUIRED) {
        setCodeAsked(true);
        return;
      }
      setCode('');
      if (reason === SECOND_STEP_WRONG) codeField.current?.focus();
      // a wrong code is typed again; any other refusal (a lock, a password changed meanwhile) starts from the password
      if (reason !== SECOND_STEP_WRONG) setCodeAsked(false);
      setError(errorMessageOf(err) || 'خطا در ارتباط با سرور');
      // v9.0.220 (TD-539): قفل فقط از `locked` و `remainingMinutes` پاسخ؛ ۴۲۹ عمومی درخواست‌ها قفل نیست و شمارشی ندارد
      const minutes = err instanceof ApiError && err.status === 429 ? loginLockoutMinutes(err.details) : null;
      if (minutes) startLockoutCountdown(minutes);
    } finally {
      setIsSaving(false);
    }
  };

  if (isSetup === null) {
    return <div className="min-h-screen flex items-center justify-center bg-slate-50 text-slate-500 font-sans" dir="rtl">در حال بررسی وضعیت سامانه...</div>;
  }

  if (isSetup === false) {
    return <SetupPage onLogin={onLogin} />;
  }

  const isLocked = lockoutSecondsLeft !== null && lockoutSecondsLeft > 0;

  return (
    <div className="min-h-screen flex flex-col items-center justify-center bg-slate-50 font-sans p-4" dir="rtl">
      <div className="bg-white p-8 rounded-xl shadow-sm border border-slate-200 w-full max-w-md">
        <div className="text-center mb-8">
          {companyLogo ? (
            <div className="w-16 h-16 bg-white border border-slate-200 rounded-2xl p-1.5 mx-auto mb-4 flex items-center justify-center shadow-sm">
              <img 
                src={companyLogo.startsWith('/') || companyLogo.startsWith('http') || companyLogo.startsWith('data:') ? companyLogo : '/' + companyLogo} 
                alt="Logo" 
                className="max-w-full max-h-full object-contain"
                onError={() => setCompanyLogo('')}
              />
            </div>
          ) : (
            <div className="w-12 h-12 bg-blue-600 rounded-lg flex items-center justify-center font-bold text-white text-xl mx-auto mb-4">
              <Shield size={24} />
            </div>
          )}
          <h1 className="text-2xl font-bold text-slate-800">
            {companyName ? `ورود به ${companyName}` : 'ورود به سامانه جامع ERP پاپیتال'}
          </h1>
          <p className="text-slate-500 mt-2 text-sm">
            لطفاً برای ورود به سامانه اطلاعات خود را وارد کنید.
          </p>
        </div>

        {notice && (
          <div role="status" className="bg-amber-50 border border-amber-200 text-amber-800 p-3 rounded-xl mb-5 text-xs leading-relaxed">
            {notice}
          </div>
        )}

        {isLocked ? (
          <div className="bg-rose-50 border border-rose-200 text-rose-800 p-4 rounded-xl mb-5 flex items-start gap-3 text-xs leading-relaxed">
            <ShieldAlert className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
            <div className="flex-1">
              <p className="font-bold text-rose-900">ورود موقتاً بسته است</p>
              <p className="mt-1 text-rose-700">{error}</p>
              <p className="mt-2 text-center font-mono font-black text-lg text-rose-900" dir="ltr" aria-live="polite" data-testid="lockout-countdown">
                {formatLockoutCountdown(lockoutSecondsLeft)}
              </p>
              <p className="text-center text-[10px] text-rose-700 mt-1">پس از پایان شمارش معکوس، فرم ورود دوباره باز می‌شود.</p>
            </div>
          </div>
        ) : error ? (
          <div role="alert" className="bg-amber-50 border border-amber-200 text-amber-800 p-3 rounded-lg mb-4 text-xs font-medium flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
            <span>{error}</span>
          </div>
        ) : null}

        <form onSubmit={handleSubmit} className="space-y-4">
          {codeAsked ? (
            <div>
              <p role="status" className="mb-3 rounded-lg bg-blue-50 p-3 text-xs leading-6 text-blue-900">{SECOND_STEP_REQUIRED_MESSAGE}</p>
              <label htmlFor={`${fieldId}-code`} className="block text-sm font-medium text-slate-700 mb-1">کد شش‌رقمی</label>
              <input id={`${fieldId}-code`} ref={codeField}
                {...persianRequired('کد شش‌رقمی')}
                autoFocus
                autoComplete="one-time-code"
                inputMode="numeric"
                maxLength={7}
                type="text"
                value={code}
                onChange={e => setCode(e.target.value)}
                className="w-full px-3 py-2 border rounded-lg text-center text-lg tracking-widest focus:outline-none focus:ring-2 focus:ring-blue-500"
                dir="ltr"
              />
              <button type="button" onClick={() => { setCodeAsked(false); setCode(''); setError(''); }} className="mt-3 min-h-[44px] text-xs text-slate-600 underline md:min-h-0">
                بازگشت به نام کاربری و رمز
              </button>
            </div>
          ) : (<>
          <div>
            <label htmlFor={`${fieldId}-username`} className="block text-sm font-medium text-slate-700 mb-1">نام کاربری</label>
            <div className="relative">
              <UserIcon className="absolute right-3 top-2.5 text-slate-400" size={18} />
              <input id={`${fieldId}-username`} 
                {...persianRequired('نام کاربری')}
                autoComplete="username"
                type="text" 
                value={username} 
                onChange={e => setUsername(e.target.value)} 
                disabled={isLocked}
                className="w-full pr-10 pl-3 py-2 border rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:bg-slate-100 disabled:text-slate-400" 
                dir="ltr"
                placeholder="نام کاربری"
              />
            </div>
          </div>
          
          <div>
            <label htmlFor={`${fieldId}-password`} className="block text-sm font-medium text-slate-700 mb-1">رمز عبور</label>
            <div className="relative">
              <Lock className="absolute right-3 top-2.5 text-slate-400" size={18} />
              <input id={`${fieldId}-password`} 
                {...persianRequired('رمز عبور')}
                autoComplete="current-password"
                type={showPassword ? 'text' : 'password'} 
                value={password} 
                onChange={e => setPassword(e.target.value)} 
                disabled={isLocked}
                className="w-full pr-10 pl-10 py-2 border rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:bg-slate-100 disabled:text-slate-400" 
                dir="ltr"
                placeholder="رمز عبور"
              />
              <button
                type="button"
                onClick={() => setShowPassword(prev => !prev)}
                className="absolute left-1 md:left-2.5 inset-y-0 my-auto h-fit p-0.5 flex items-center justify-center text-slate-400 hover:text-slate-700 rounded transition-colors cursor-pointer"
                title={showPassword ? 'مخفی کردن رمز عبور' : 'نمایش رمز عبور'}
                tabIndex={-1}
              >
                {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
          </div>
          </>)}

          <button 
            type="submit" 
            disabled={isSaving || isLocked} 
            className="w-full bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white font-medium py-2.5 rounded-lg transition-colors mt-4"
          >
            {isSaving ? 'در حال ورود...' : isLocked ? 'ورود موقتاً بسته است' : 'ورود به سامانه'}
          </button>
        </form>
      </div>

      {versionLabel && (
        <div className="mt-4 text-center text-xs text-slate-500 select-none" aria-label="شماره نسخه سامانه">
          {versionLabel}
        </div>
      )}
    </div>
  );
}
