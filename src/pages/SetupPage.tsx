import React, { useEffect, useState, useId } from 'react';
import { fetchJson } from '../api';
import { User } from '../types';
import { Shield, Building2, User as UserIcon, Lock, KeyRound, CheckCircle2, ArrowRight, ArrowLeft, Upload, Image as ImageIcon, Phone, MapPin, DollarSign, Eye, EyeOff } from 'lucide-react';
import { toast } from 'react-hot-toast';
import { compressTo300KB } from '../utils/imageCompression';
import { newPasswordError } from '../lib/auth/passwordPolicy';
import { FULL_NAME_MAX_LENGTH } from '../lib/users/profileFields';
import { RIAL_DISPLAY_UNITS, RIAL_DISPLAY_UNIT_LABELS } from '../lib/rialDisplay';
import { SETUP_TOKEN_REQUIRED_MESSAGE, setupCompanyNameError } from '../lib/auth/setupRules';
import { USERNAME_MAX_LENGTH, usernameFormatError } from '../lib/users/usernameRules';
import { errorMessageOf } from '../utils';
import { persianRequired } from '../lib/ui/persianRequired';

interface SetupPageProps {
  onLogin: (user: User, token: string) => void;
}

const ADDRESS_TOKEN_PARAMS = ['token', 'setupToken'];

/** Removes a setup token sent as `?token=` / `?setupToken=` from the address bar, so it stays out of the browser history */
function removeSetupTokenFromAddress(): void {
  try {
    const url = new URL(window.location.href);
    if (!ADDRESS_TOKEN_PARAMS.some(p => url.searchParams.has(p))) return;
    for (const p of ADDRESS_TOKEN_PARAMS) url.searchParams.delete(p);
    window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
  } catch {
    // an address that cannot be read leaves nothing to remove
  }
}

export default function SetupPage({ onLogin }: SetupPageProps) {
  const fieldId = useId();
  const [step, setStep] = useState<1 | 2>(1);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState('');
  // v9.0.393 (TD-621، B01-41): خطای رمز راه‌اندازی زیر همان فیلد در گام ۱ نشان داده می‌شود
  const [tokenError, setTokenError] = useState('');

  // Step 1: Admin Account State & Setup Security Token (SEC-012)
  // v10.0.271 (OBS-R1-13): the token is typed into the form only; one sent in the address is removed from it
  const [setupToken, setSetupToken] = useState('');
  useEffect(() => { removeSetupTokenFromAddress(); }, []);
  const [fullName, setFullName] = useState('');
  const [username, setUsername] = useState('admin');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  // Step 2: Business & Invoice Details State
  // v9.0.392 (TD-622، تصمیم ت۸): نام شرکت روی سربرگ فاکتور چاپ می‌شود؛ پیش‌فرض ندارد و اجباری است
  const [companyName, setCompanyName] = useState('');
  const [warehouseName, setWarehouseName] = useState('انبار مرکزی');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [currency, setCurrency] = useState('IRR');
  const [logoPreview, setLogoPreview] = useState<string>('');

  // Logo file upload handler
  const handleLogoChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      if (!file.type.startsWith('image/')) {
        toast.error('لطفاً یک فایل تصویری برای لوگو انتخاب کنید');
        return;
      }
      try {
        // V10-2.3: استاندارد واحد فشرده‌سازی تصاویر (سقف ۳۰۰ کیلوبایت)
        const dataUrl = await compressTo300KB(file);
        setLogoPreview(dataUrl);
      } catch {
        toast.error('خطا در پردازش تصویر. لطفاً فایل دیگری انتخاب کنید.');
      }
    }
  };

  const handleNextStep = (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (!setupToken.trim()) {
      setTokenError(SETUP_TOKEN_REQUIRED_MESSAGE);
      return;
    }
    if (!fullName.trim()) {
      setError('لطفاً نام و نام خانوادگی مدیر را وارد کنید');
      return;
    }
    // OBS-R1-30 (ت۴۰): the server's rule of a new username
    const usernameError = usernameFormatError(username);
    if (usernameError) {
      setError(usernameError);
      return;
    }
    // v9.0.217 (TD-532): همان قاعده مشترک سرور
    const passwordError = newPasswordError(password, username);
    if (passwordError) {
      setError(passwordError);
      return;
    }
    if (password !== confirmPassword) {
      setError('رمز عبور و تکرار آن یکسان نیستند');
      return;
    }

    setStep(2);
  };

  const handleFinalSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const companyError = setupCompanyNameError(companyName);
    if (companyError) {
      setError(companyError);
      return;
    }
    setIsSaving(true);

    try {
      const body = {
        fullName: fullName.trim(),
        username: username.trim(),
        password,
        companyName: companyName.trim(),
        warehouseName: warehouseName.trim() || 'انبار مرکزی',
        phone: phone.trim(),
        address: address.trim(),
        currency,
        logo: logoPreview,
        setupToken: setupToken.trim()
      };

      const res = await fetchJson('/setup', {
        method: 'POST',
        headers: {
          'x-setup-token': setupToken.trim()
        },
        body: JSON.stringify(body)
      });

      if (res.success) {
        toast.success('سامانه راه‌اندازی شد. خوش آمدید.');
        onLogin(res.user, res.token);
      }
    } catch (err) {
      const message = errorMessageOf(err) || 'راه‌اندازی اولیه انجام نشد. دوباره تلاش کنید.';
      // رمز راه‌اندازی نادرست یا تعیین‌نشده (۴۰۱): بازگشت به گام ۱ و پیام زیر فیلد رمز، نه در گامی که این فیلد را ندارد
      if ((err as { status?: unknown } | null)?.status === 401) {
        setTokenError(message);
        setStep(1);
      } else {
        setError(message);
      }
    } finally {
      setIsSaving(false);
    }
  };

  // Password strength checker helper
  const getPasswordStrength = () => {
    if (!password) return { score: 0, label: '', color: '' };
    if (newPasswordError(password, username)) return { score: 1, label: 'ضعیف', color: 'bg-red-500' };
    if (password.length < 10 || !/\d/.test(password)) return { score: 2, label: 'متوسط', color: 'bg-amber-500' };
    return { score: 3, label: 'قوی', color: 'bg-emerald-500' };
  };

  const passwordStrength = getPasswordStrength();

  return (
    <div className="min-h-screen bg-slate-900 flex flex-col justify-center items-center p-4 font-sans text-slate-800" dir="rtl">
      {/* Container */}
      <div className="w-full max-w-2xl bg-white rounded-2xl shadow-2xl overflow-hidden border border-slate-200">
        
        {/* Header Banner */}
        <div className="bg-slate-900 text-white p-6 md:p-8 text-center relative overflow-hidden border-b border-slate-800">
          <div className="absolute -left-10 -bottom-10 w-40 h-40 bg-blue-600/20 rounded-full blur-2xl pointer-events-none" />
          <div className="absolute -right-10 -top-10 w-40 h-40 bg-indigo-600/20 rounded-full blur-2xl pointer-events-none" />
          
          <div className="relative z-10 flex flex-col items-center">
            <div className="w-14 h-14 bg-blue-600 rounded-xl flex items-center justify-center text-white shadow-lg mb-3">
              <Shield size={28} />
            </div>
            <h1 className="text-2xl font-bold">راه‌اندازی اولیه سامانه جامع مدیریت پاپیتال</h1>
            <p className="text-slate-400 text-sm mt-1">پیکربندی حساب مدیر ارشد و اطلاعات کارگاه / سازمان</p>
          </div>

          {/* Stepper Header */}
          <div className="flex items-center justify-center gap-4 mt-8 max-w-md mx-auto">
            {/* Step 1 Indicator */}
            <div className={`flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-bold transition-all ${
              step === 1 ? 'bg-blue-600 text-white shadow-md' : 'bg-slate-800 text-slate-300'
            }`}>
              <UserIcon size={16} />
              <span>۱. حساب مدیریت</span>
            </div>

            <div className="w-8 h-0.5 bg-slate-700" />

            {/* Step 2 Indicator */}
            <div className={`flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-bold transition-all ${
              step === 2 ? 'bg-blue-600 text-white shadow-md' : 'bg-slate-800 text-slate-300'
            }`}>
              <Building2 size={16} />
              <span>۲. اطلاعات فروشگاه / کارگاه</span>
            </div>
          </div>
        </div>

        {/* Form Body */}
        <div className="p-6 md:p-8 bg-slate-50">
          {error && (
            <div className="mb-6 p-4 bg-red-50 border border-red-200 text-red-700 text-sm rounded-xl font-medium flex items-center gap-2">
              <span>⚠️</span>
              <span>{error}</span>
            </div>
          )}

          {step === 1 ? (
            /* STEP 1 FORM: ADMIN ACCOUNT */
            <form onSubmit={handleNextStep} className="space-y-5">
              <div className="border-b pb-3 mb-4">
                <h2 className="text-base font-bold text-slate-800 flex items-center gap-2">
                  <UserIcon size={20} className="text-blue-600" />
                  تعیین مشخصات مدیر ارشد سامانه
                </h2>
                <p className="text-xs text-slate-500 mt-1">اطلاعات ورود مدیر برای دسترسی کامل به تمامی امکانات مدیریت، انبار، تولید و مالی</p>
              </div>

              <div>
                <label htmlFor={`${fieldId}-setup-token`} className="block text-sm font-medium text-slate-700 mb-1">
                  رمز راه‌اندازی <span className="text-red-500">*</span>
                </label>
                <div className="relative">
                  <KeyRound className="absolute right-3 top-3 text-slate-400" size={18} />
                  <input
                    id={`${fieldId}-setup-token`}
                    {...persianRequired('رمز راه‌اندازی')}
                    autoComplete="off"
                    type="text"
                    value={setupToken}
                    onChange={e => { setSetupToken(e.target.value); setTokenError(''); }}
                    dir="ltr"
                    placeholder="رمزی که در سرور تعیین شده است"
                    aria-invalid={tokenError ? true : undefined}
                    aria-describedby={tokenError ? 'setup-token-error' : undefined}
                    className={`w-full pr-10 pl-3 py-2.5 bg-white border rounded-xl text-sm font-mono text-left focus:outline-none focus:ring-2 focus:ring-blue-500/50 ${
                      tokenError ? 'border-red-400' : 'border-slate-300'
                    }`}
                  />
                </div>
                {tokenError && (
                  <p id="setup-token-error" role="alert" className="text-xs text-red-700 font-medium mt-1">{tokenError}</p>
                )}
                <p className="text-xs text-slate-600 mt-1">
                  برای حفاظت از راه‌اندازی اولیه، رمزی را که در سرور تعیین شده است وارد کنید. این رمز مقدار{' '}
                  <code dir="ltr" className="font-mono bg-slate-100 px-1 rounded">ERP_SETUP_TOKEN</code> در پرونده{' '}
                  <code dir="ltr" className="font-mono bg-slate-100 px-1 rounded">.env</code> سرور است.
                </p>
              </div>

              <div>
                <label htmlFor={`${fieldId}-full-name`} className="block text-sm font-medium text-slate-700 mb-1">نام و نام خانوادگی مدیر <span className="text-red-500">*</span></label>
                <div className="relative">
                  <UserIcon className="absolute right-3 top-3 text-slate-400" size={18} />
                  <input
                    id={`${fieldId}-full-name`}
                    {...persianRequired('نام و نام خانوادگی مدیر')}
                    autoComplete="name"
                    type="text"
                    value={fullName}
                    maxLength={FULL_NAME_MAX_LENGTH}
                    onChange={e => setFullName(e.target.value)}
                    placeholder="مثال: علی رضایی"
                    className="w-full pr-10 pl-3 py-2.5 bg-white border border-slate-300 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/50"
                  />
                </div>
              </div>

              <div>
                <label htmlFor={`${fieldId}-username`} className="block text-sm font-medium text-slate-700 mb-1">نام کاربری اختصاصی <span className="text-red-500">*</span></label>
                <div className="relative">
                  <UserIcon className="absolute right-3 top-3 text-slate-400" size={18} />
                  <input
                    id={`${fieldId}-username`}
                    {...persianRequired('نام کاربری')}
                    autoComplete="username"
                    type="text"
                    value={username}
                    onChange={e => setUsername(e.target.value)}
                    dir="ltr"
                    maxLength={USERNAME_MAX_LENGTH}
                    placeholder="به حروف لاتین"
                    className="w-full pr-10 pl-3 py-2.5 bg-white border border-slate-300 rounded-xl text-sm font-mono text-left focus:outline-none focus:ring-2 focus:ring-blue-500/50"
                  />
                </div>
                <p className="text-xs text-slate-500 mt-1">نام کاربری ورود به سامانه، ۳ تا ۵۰ نویسه: حرف و رقم لاتین، نقطه، زیرخط یا خط تیره</p>
              </div>

              <div className="grid md:grid-cols-2 gap-4">
                <div>
                  <label htmlFor={`${fieldId}-password`} className="block text-sm font-medium text-slate-700 mb-1">رمز عبور اختصاصی <span className="text-red-500">*</span></label>
                  <div className="relative">
                    <Lock className="absolute right-3 top-3 text-slate-400" size={18} />
                    <input
                      id={`${fieldId}-password`}
                      {...persianRequired('رمز عبور')}
                      autoComplete="new-password"
                      type={showPassword ? 'text' : 'password'}
                      value={password}
                      onChange={e => setPassword(e.target.value)}
                      dir="ltr"
                      placeholder="••••••••"
                      className="w-full pr-10 pl-10 py-2.5 bg-white border border-slate-300 rounded-xl text-sm font-mono text-left focus:outline-none focus:ring-2 focus:ring-blue-500/50"
                    />
                    <button aria-label={showPassword ? 'مخفی کردن رمز عبور' : 'نمایش رمز عبور'}
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      className="absolute left-1 md:left-3 inset-y-0 my-auto h-fit flex items-center justify-center text-slate-400 hover:text-slate-600"
                    >
                      {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                    </button>
                  </div>
                  
                  {/* Strength Bar */}
                  {password && (
                    <div className="mt-2 flex items-center gap-2">
                      <div className="flex-1 h-1.5 bg-slate-200 rounded-full overflow-hidden">
                        <div
                          className={`h-full transition-all ${passwordStrength.color}`}
                          style={{ width: `${(passwordStrength.score / 3) * 100}%` }}
                        />
                      </div>
                      <span className="text-[11px] font-bold text-slate-500">{passwordStrength.label}</span>
                    </div>
                  )}
                </div>

                <div>
                  <label htmlFor={`${fieldId}-confirm-password`} className="block text-sm font-medium text-slate-700 mb-1">تکرار رمز عبور <span className="text-red-500">*</span></label>
                  <div className="relative">
                    <Lock className="absolute right-3 top-3 text-slate-400" size={18} />
                    <input
                      id={`${fieldId}-confirm-password`}
                      {...persianRequired('تکرار رمز عبور')}
                      autoComplete="new-password"
                      type={showPassword ? 'text' : 'password'}
                      value={confirmPassword}
                      onChange={e => setConfirmPassword(e.target.value)}
                      dir="ltr"
                      placeholder="••••••••"
                      className="w-full pr-10 pl-3 py-2.5 bg-white border border-slate-300 rounded-xl text-sm font-mono text-left focus:outline-none focus:ring-2 focus:ring-blue-500/50"
                    />
                  </div>
                </div>
              </div>

              <div className="pt-4 flex justify-end">
                <button
                  type="submit"
                  className="bg-blue-600 hover:bg-blue-700 text-white px-6 py-2.5 rounded-xl font-medium text-sm flex items-center gap-2 shadow-md hover:shadow-lg transition-all"
                >
                  <span>گام بعدی: اطلاعات کسب‌وکار</span>
                  <ArrowLeft size={18} />
                </button>
              </div>
            </form>
          ) : (
            /* STEP 2 FORM: BUSINESS DETAILS */
            <form onSubmit={handleFinalSubmit} className="space-y-5">
              <div className="border-b pb-3 mb-4">
                <h2 className="text-base font-bold text-slate-800 flex items-center gap-2">
                  <Building2 size={20} className="text-blue-600" />
                  اطلاعات فروشگاه / شرکت جهت درج در سربرگ فاکتور
                </h2>
                <p className="text-xs text-slate-500 mt-1">این اطلاعات روی فاکتورها، پیش‌فاکتورها و حواله‌های چاپی نمایش داده می‌شود.</p>
              </div>

              <div className="grid md:grid-cols-2 gap-4">
                <div>
                  <label htmlFor={`${fieldId}-company-name`} className="block text-sm font-medium text-slate-700 mb-1">نام فروشگاه / شرکت <span className="text-red-500">*</span></label>
                  <div className="relative">
                    <Building2 className="absolute right-3 top-3 text-slate-400" size={18} />
                    <input
                      id={`${fieldId}-company-name`}
                      {...persianRequired('نام فروشگاه یا شرکت')}
                      autoComplete="organization"
                      type="text"
                      value={companyName}
                      onChange={e => setCompanyName(e.target.value)}
                      placeholder="مثال: فروشگاه مرکزی انبار"
                      className="w-full pr-10 pl-3 py-2.5 bg-white border border-slate-300 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/50"
                    />
                  </div>
                </div>

                <div>
                  <label htmlFor={`${fieldId}-phone`} className="block text-sm font-medium text-slate-700 mb-1">شماره تماس پشتیبانی / دفتر</label>
                  <div className="relative">
                    <Phone className="absolute right-3 top-3 text-slate-400" size={18} />
                    <input
                      id={`${fieldId}-phone`}
                      autoComplete="tel"
                      type="text"
                      value={phone}
                      onChange={e => setPhone(e.target.value)}
                      placeholder="مثال: ۰۲۱۸۸۸۸۸۸۸۸"
                      className="w-full pr-10 pl-3 py-2.5 bg-white border border-slate-300 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/50"
                    />
                  </div>
                </div>
              </div>

              <div>
                <label htmlFor={`${fieldId}-address`} className="block text-sm font-medium text-slate-700 mb-1">آدرس فروشگاه / انبار مرکزی</label>
                <div className="relative">
                  <MapPin className="absolute right-3 top-3 text-slate-400" size={18} />
                  <input
                    id={`${fieldId}-address`}
                    autoComplete="street-address"
                    type="text"
                    value={address}
                    onChange={e => setAddress(e.target.value)}
                    placeholder="مثال: تهران، خیابان آزادی، پلاک ۱۲"
                    className="w-full pr-10 pl-3 py-2.5 bg-white border border-slate-300 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/50"
                  />
                </div>
              </div>

              <div className="grid md:grid-cols-2 gap-4 items-start">
                <div>
                  <label htmlFor={`${fieldId}-warehouse-name`} className="block text-sm font-medium text-slate-700 mb-1">نام انبار پیش‌فرض <span className="text-red-500">*</span></label>
                  <div className="relative">
                    <Building2 className="absolute right-3 top-3 text-slate-400" size={18} />
                    <input
                      id={`${fieldId}-warehouse-name`}
                      {...persianRequired('نام انبار پیش‌فرض')}
                      autoComplete="off"
                      type="text"
                      value={warehouseName}
                      onChange={e => setWarehouseName(e.target.value)}
                      placeholder="مثال: انبار مرکزی"
                      className="w-full pr-10 pl-3 py-2.5 bg-white border border-slate-300 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/50"
                    />
                  </div>
                </div>

                <div>
                  <label htmlFor={`${fieldId}-currency`} className="block text-sm font-medium text-slate-700 mb-1">واحد نمایش مبالغ ریالی</label>
                  <div className="relative">
                    <DollarSign className="absolute right-3 top-3 text-slate-400" size={18} />
                    <select
                      id={`${fieldId}-currency`}
                      value={currency}
                      onChange={e => setCurrency(e.target.value)}
                      className="w-full pr-10 pl-3 py-2.5 bg-white border border-slate-300 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/50"
                    >
                      {RIAL_DISPLAY_UNITS.map(unit => <option key={unit} value={unit}>{RIAL_DISPLAY_UNIT_LABELS[unit]}</option>)}
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">لوگوی برند / فروشگاه (اختیاری)</label>
                  <div className="flex items-center gap-3">
                    {logoPreview ? (
                      <div className="relative w-16 h-16 border rounded-xl overflow-hidden bg-white p-1 shrink-0 flex items-center justify-center">
                        <img src={logoPreview} alt="پیش‌نمایش لوگو" className="max-w-full max-h-full object-contain" />
                        <button aria-label="برداشتن لوگو" data-compact
                          type="button"
                          onClick={() => setLogoPreview('')}
                          className="absolute top-0 right-0 bg-red-600 text-white rounded-bl p-0.5 text-[10px]"
                        >
                          ✕
                        </button>
                      </div>
                    ) : (
                      <div className="w-16 h-16 border-2 border-dashed border-slate-300 rounded-xl flex flex-col items-center justify-center text-slate-400 shrink-0">
                        <ImageIcon size={20} />
                      </div>
                    )}
                    <label className="flex-1 cursor-pointer bg-white border border-slate-300 hover:bg-slate-50 px-4 py-2.5 rounded-xl text-xs font-medium text-slate-700 flex items-center justify-center gap-2 transition-colors">
                      <Upload size={16} />
                      <span>{logoPreview ? 'تغییر تصویر لوگو' : 'بارگذاری فایل لوگو'}</span>
                      <input type="file" accept="image/*" onChange={handleLogoChange} className="hidden" />
                    </label>
                  </div>
                </div>
              </div>

              <div className="pt-6 border-t flex justify-between items-center">
                <button
                  type="button"
                  onClick={() => setStep(1)}
                  className="bg-slate-200 hover:bg-slate-300 text-slate-700 px-5 py-2.5 rounded-xl font-medium text-sm flex items-center gap-2 transition-colors"
                >
                  <ArrowRight size={18} />
                  <span>بازگشت به گام ۱</span>
                </button>

                <button
                  type="submit"
                  disabled={isSaving}
                  className="bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white px-8 py-2.5 rounded-xl font-bold text-sm flex items-center gap-2 shadow-md hover:shadow-lg transition-all"
                >
                  <CheckCircle2 size={18} />
                  <span>{isSaving ? 'در حال راه‌اندازی سامانه…' : 'تکمیل و ورود به سامانه'}</span>
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
