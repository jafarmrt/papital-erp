import React, { useState, useEffect, useEffectEvent, useRef, useId } from 'react';
import { 
  User as UserIcon, Lock, Camera, Check, X, Eye, EyeOff, ShieldCheck, KeyRound, 
  UploadCloud, AlertCircle, RefreshCw, MessageCircle, PartyPopper, MonitorSmartphone, Smartphone
} from 'lucide-react';
import { User } from '../types';
import { fetchJson } from '../api';
import { compressTo300KB } from '../utils/imageCompression';
import toast from 'react-hot-toast';
import { errorMessageOf } from '../utils';
import { PASSWORD_HINT, newPasswordError } from '../lib/auth/passwordPolicy';
import { mustChangePassword } from '../lib/auth/passwordReset';
import { FULL_NAME_MAX_LENGTH, isProfileImageType, PROFILE_IMAGE_ACCEPT, PROFILE_IMAGE_HINT, PROFILE_IMAGE_TYPE_MESSAGE } from '../lib/users/profileFields';
import { DialogLayer } from './common/DialogLayer';
import { confirmLeaveUnsaved } from '../hooks/useUnsavedChangesGuard';
import { useAskBeforeClose } from '../hooks/useAskBeforeClose';
import { MessengerLinksPanel } from './messenger/MessengerLinksPanel';
import { SocialPreferencesPanel } from './dashboard/social/SocialPreferencesPanel';
import { UserSessionsPanel } from './users/UserSessionsPanel';
import { SecondStepPanel } from './users/SecondStepPanel';

interface UserProfileModalProps {
  user: User;
  isOpen: boolean;
  onClose: () => void;
  onUserUpdate: (updatedUser: User) => void;
  /** v9.0.149 (TD-894): نام ذخیره‌شده نقش کاربر از `/users/my-permissions`، نه برچسبی از روی کد نقش */
  roleName?: string;
  /** v9.0.219 (TD-523): با رمز موقت، تنها راه بیرون رفتن از برگه تغییر رمز */
  onLogout?: () => void;
}

export default function UserProfileModal({ user, isOpen, onClose, onUserUpdate, roleName, onLogout }: UserProfileModalProps) {
  const fieldId = useId();
  const [activeTab, setActiveTab] = useState<'profile' | 'password' | 'messenger' | 'social' | 'devices' | 'secondStep'>('profile');
  const [socialSaving, setSocialSaving] = useState(false);
  const [sessionsBusy, setSessionsBusy] = useState(false);
  const [stepUnfinished, setStepUnfinished] = useState(false);
  const [fullName, setFullName] = useState<string>(user.full_name || '');
  const [openedName, setOpenedName] = useState<string>(user.full_name || '');
  const [avatarPreview, setAvatarPreview] = useState<string>(user.avatar_url || '');
  const [isNewAvatarSelected, setIsNewAvatarSelected] = useState<boolean>(false);

  // Password fields
  const [currentPassword, setCurrentPassword] = useState<string>('');
  const [newPassword, setNewPassword] = useState<string>('');
  const [confirmPassword, setConfirmPassword] = useState<string>('');
  const [showCurrentPassword, setShowCurrentPassword] = useState<boolean>(false);
  const [showNewPassword, setShowNewPassword] = useState<boolean>(false);

  const [saving, setSaving] = useState<boolean>(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // v9.0.219 (TD-523، ت۵ الف): با رمز موقت فقط برگه تغییر رمز است؛ نه ×، نه «انصراف» و نه برگه مشخصات، فقط «خروج»
  const requiresPasswordReset = mustChangePassword(user);

  // v11 phase 6.3b: the form is filled when the window opens, from the user of that render; a new `user` object while it is
  // open (a refreshed session) no longer clears the typed name and passwords
  const fillForm = useEffectEvent(() => {
    setFullName(user.full_name || '');
    setOpenedName(user.full_name || '');
    setAvatarPreview(user.avatar_url || '');
    setIsNewAvatarSelected(false);
    setCurrentPassword('');
    setNewPassword('');
    setConfirmPassword('');
    if (requiresPasswordReset) {
      setActiveTab('password');
    }
  });
  useEffect(() => {
    if (isOpen) fillForm();
  }, [isOpen]);

  // a tab that was saved stays open when the other one has text, so what counts is what differs from the last save
  const unsavedName = fullName.trim() !== openedName.trim() ? fullName : '';
  const close = useAskBeforeClose(onClose, [unsavedName, isNewAvatarSelected, currentPassword, newPassword, confirmPassword, stepUnfinished], { open: isOpen && !requiresPasswordReset });
  // the panel of the second step keeps nothing when another tab is opened, its key included
  const openTab = async (tab: typeof activeTab) => {
    if (tab !== activeTab && (!stepUnfinished || await confirmLeaveUnsaved())) setActiveTab(tab);
  };
  if (!isOpen) return null;

  const handleImageChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!isProfileImageType(file.type)) {
      toast.error(PROFILE_IMAGE_TYPE_MESSAGE);
      return;
    }

    try {
      // V10-2.3: استاندارد واحد فشرده‌سازی تصاویر (سقف ۳۰۰ کیلوبایت)
      const dataUrl = await compressTo300KB(file);
      setAvatarPreview(dataUrl);
      setIsNewAvatarSelected(true);
    } catch {
      toast.error('خطا در پردازش تصویر. لطفاً فایل دیگری انتخاب کنید.');
    }
  };

  const handleRemoveAvatar = () => {
    setAvatarPreview('');
    setIsNewAvatarSelected(true);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleSubmitProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;

    if (!fullName.trim()) {
      toast.error('نام و نام خانوادگی نمی‌تواند خالی باشد');
      return;
    }

    setSaving(true);
    try {
      const payload: { full_name?: string; avatar?: string } = {};
      // only a name the user changed is sent, so saving a picture keeps a name an admin corrected meanwhile
      if (fullName.trim() !== openedName.trim()) payload.full_name = fullName.trim();

      if (isNewAvatarSelected) {
        payload.avatar = avatarPreview; // base64 or empty string
      }

      const res = await fetchJson('/users/profile', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });

      if (res && res.user) {
        toast.success('نمایه ذخیره شد');
        onUserUpdate(res.user);
        // a password typed on the other tab is not saved by this button
        if (currentPassword || newPassword || confirmPassword) {
          setOpenedName(fullName);
          setIsNewAvatarSelected(false);
          setActiveTab('password');
        } else onClose();
      } else {
        toast.error(res?.error || 'ذخیره نمایه انجام نشد؛ دوباره تلاش کنید.');
      }
    } catch (err) {
      toast.error(errorMessageOf(err) || 'خطا در برقراری ارتباط با سرور');
    } finally {
      setSaving(false);
    }
  };

  const handleSubmitPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;

    if (!currentPassword) {
      toast.error('وارد کردن رمز عبور فعلی الزامی است');
      return;
    }

    if (!newPassword) {
      toast.error('وارد کردن رمز عبور جدید الزامی است');
      return;
    }

    // v9.0.217 (TD-532): the server's own rule
    const passwordError = newPasswordError(newPassword, user.username);
    if (passwordError) {
      toast.error(passwordError);
      return;
    }

    if (newPassword !== confirmPassword) {
      toast.error('رمز عبور جدید و تکرار آن یکسان نیستند');
      return;
    }

    setSaving(true);
    try {
      const res = await fetchJson('/users/profile', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          current_password: currentPassword,
          new_password: newPassword
        })
      });

      if (res && res.success) {
        toast.success('رمز عبور شما با موفقیت تغییر یافت');
        setCurrentPassword('');
        setNewPassword('');
        setConfirmPassword('');
        if (res.user) onUserUpdate(res.user);
        // a name or picture changed on the other tab is not saved by this button
        if (!requiresPasswordReset && (isNewAvatarSelected || fullName.trim() !== openedName.trim())) setActiveTab('profile');
        else onClose();
      } else {
        toast.error(res?.error || 'خطا در تغییر رمز عبور');
      }
    } catch (err) {
      toast.error(errorMessageOf(err) || 'خطا در تغییر رمز عبور');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div role="dialog" aria-modal="true" className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 z-50 animate-fadeIn">
      <DialogLayer onClose={close} disabled={saving || socialSaving || sessionsBusy} />
      <div className="bg-white rounded-3xl max-w-lg w-full overflow-hidden shadow-2xl border border-slate-200 max-h-[90vh] flex flex-col">
        {/* Modal Header */}
        <div className="bg-slate-900 text-white p-6 relative">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-2xl bg-amber-400 text-slate-950 font-bold flex items-center justify-center shadow-md">
                <UserIcon className="w-5 h-5" />
              </div>
              <div>
                <h2 className="text-lg font-bold">تنظیمات حساب کاربری</h2>
                <p className="text-xs text-slate-400">ویرایش مشخصات، تصویر نمایه، رمز عبور، پیام‌رسان، پیشخوان گروهی، دستگاه‌ها و ورود دومرحله‌ای</p>
              </div>
            </div>
            {!requiresPasswordReset && (
              <button
                onClick={close}
                aria-label="بستن"
                className="w-8 h-8 rounded-full bg-slate-800 hover:bg-slate-700 text-slate-300 flex items-center justify-center transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          {/* Navigation Tabs */}
          {!requiresPasswordReset && (
          <div className="flex flex-wrap items-center gap-2 mt-6 bg-slate-800/80 p-1 rounded-xl text-xs *:whitespace-nowrap *:px-3">
            <button
              onClick={() => void openTab('profile')}
              className={`flex-1 py-2 rounded-lg font-bold transition-all flex items-center justify-center gap-2 ${
                activeTab === 'profile'
                  ? 'bg-amber-400 text-slate-950 shadow-sm'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <UserIcon className="w-4 h-4" />
              مشخصات و تصویر نمایه
            </button>
            <button
              onClick={() => void openTab('password')}
              className={`flex-1 py-2 rounded-lg font-bold transition-all flex items-center justify-center gap-2 ${
                activeTab === 'password'
                  ? 'bg-amber-400 text-slate-950 shadow-sm'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <KeyRound className="w-4 h-4" />
              تغییر رمز عبور
            </button>
            <button
              onClick={() => void openTab('messenger')}
              className={`flex-1 py-2 rounded-lg font-bold transition-all flex items-center justify-center gap-2 ${
                activeTab === 'messenger'
                  ? 'bg-amber-400 text-slate-950 shadow-sm'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <MessageCircle className="w-4 h-4" />
              پیام‌رسان
            </button>
            <button
              onClick={() => void openTab('social')}
              className={`flex-1 py-2 rounded-lg font-bold transition-all flex items-center justify-center gap-2 ${
                activeTab === 'social'
                  ? 'bg-amber-400 text-slate-950 shadow-sm'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <PartyPopper className="w-4 h-4" />
              پیشخوان گروهی
            </button>
            <button
              onClick={() => void openTab('devices')}
              className={`flex-1 py-2 rounded-lg font-bold transition-all flex items-center justify-center gap-2 ${
                activeTab === 'devices'
                  ? 'bg-amber-400 text-slate-950 shadow-sm'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <MonitorSmartphone className="w-4 h-4" />
              دستگاه‌ها
            </button>
            <button
              onClick={() => void openTab('secondStep')}
              className={`flex-1 py-2 rounded-lg font-bold transition-all flex items-center justify-center gap-2 ${
                activeTab === 'secondStep'
                  ? 'bg-amber-400 text-slate-950 shadow-sm'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <Smartphone className="w-4 h-4" />
              ورود دومرحله‌ای
            </button>
          </div>
          )}
        </div>

        {/* Modal Body */}
        <div className="p-6 overflow-y-auto">
          {activeTab === 'messenger' && !requiresPasswordReset ? (
            <MessengerLinksPanel />
          ) : activeTab === 'social' && !requiresPasswordReset ? (
            <SocialPreferencesPanel onBusyChange={setSocialSaving} />
          ) : activeTab === 'devices' && !requiresPasswordReset ? (
            <UserSessionsPanel onBusyChange={setSessionsBusy} />
          ) : activeTab === 'secondStep' && !requiresPasswordReset ? (
            <SecondStepPanel onBusyChange={setSessionsBusy} onUnfinishedChange={setStepUnfinished} />
          ) : activeTab === 'profile' && !requiresPasswordReset ? (
            <form onSubmit={handleSubmitProfile} className="space-y-6">
              {/* Avatar Upload Box */}
              <div className="flex flex-col items-center justify-center gap-3">
                <div className="relative group">
                  <div className="w-24 h-24 rounded-full border-4 border-slate-100 shadow-lg overflow-hidden bg-slate-100 flex items-center justify-center">
                    {avatarPreview ? (
                      <img
                        src={avatarPreview}
                        alt="User Avatar"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div className="w-full h-full bg-gradient-to-br from-blue-600 to-indigo-700 text-white text-3xl font-black flex items-center justify-center">
                        {(fullName || user.username || '?').charAt(0)}
                      </div>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="absolute bottom-0 right-0 w-8 h-8 rounded-full bg-slate-900 hover:bg-slate-800 text-amber-400 border-2 border-white flex items-center justify-center shadow-md transition-all hover:scale-110"
                    title="تغییر تصویر نمایه"
                  >
                    <Camera className="w-4 h-4" />
                  </button>
                </div>

                <input
                  ref={fileInputRef}
                  type="file"
                  accept={PROFILE_IMAGE_ACCEPT}
                  onChange={handleImageChange}
                  className="hidden"
                />

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="text-xs text-blue-600 hover:text-blue-800 font-bold flex items-center gap-1"
                  >
                    <UploadCloud className="w-3.5 h-3.5" />
                    انتخاب تصویر جدید
                  </button>
                  {avatarPreview && (
                    <button
                      type="button"
                      onClick={handleRemoveAvatar}
                      className="text-xs text-rose-600 hover:text-rose-800 font-bold flex items-center gap-1 border-r border-slate-200 pr-2 mr-2"
                    >
                      <X className="w-3.5 h-3.5" />
                      حذف تصویر نمایه
                    </button>
                  )}
                </div>
                <p className="text-[11px] text-slate-500">{PROFILE_IMAGE_HINT}</p>
              </div>

              {/* Form Inputs */}
              <div className="space-y-4 text-xs">
                <div>
                  <label htmlFor={`${fieldId}-username`} className="block text-slate-700 font-bold mb-1">نام کاربری (غیرقابل تغییر):</label>
                  <input
                    id={`${fieldId}-username`}
                    type="text"
                    value={user.username}
                    disabled
                    className="w-full px-3.5 py-2.5 bg-slate-100 border border-slate-200 rounded-xl font-mono text-slate-500 font-bold cursor-not-allowed"
                  />
                </div>

                <div>
                  <label htmlFor={`${fieldId}-full-name`} className="block text-slate-700 font-bold mb-1">نام و نام خانوادگی:</label>
                  <input
                    id={`${fieldId}-full-name`}
                    type="text"
                    value={fullName}
                    maxLength={FULL_NAME_MAX_LENGTH}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="نام کامل خود را وارد کنید..."
                    className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500 font-semibold"
                  />
                </div>

                <div>
                  <label className="block text-slate-700 font-bold mb-1">نقش و سطح دسترسی:</label>
                  <div className="px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl flex items-center justify-between text-slate-700 font-semibold">
                    <span>{roleName ?? ''}</span>
                    <span className="px-2 py-0.5 rounded-full bg-slate-200 text-slate-700 font-bold text-[10px]">
                      فعال
                    </span>
                  </div>
                </div>
              </div>

              {/* Action Buttons */}
              <div className="pt-3 border-t border-slate-100 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={close}
                  className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-xl transition-colors"
                >
                  انصراف
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2 text-xs font-bold text-slate-950 bg-amber-400 hover:bg-amber-500 rounded-xl transition-all shadow-sm flex items-center gap-1.5 disabled:opacity-50"
                >
                  {saving ? (
                    <>
                      <RefreshCw className="w-4 h-4 animate-spin" />
                      در حال ذخیره‌سازی...
                    </>
                  ) : (
                    <>
                      <Check className="w-4 h-4" />
                      ذخیره تغییرات
                    </>
                  )}
                </button>
              </div>
            </form>
          ) : (
            <form onSubmit={handleSubmitPassword} className="space-y-4 text-xs">
              {requiresPasswordReset ? (
                <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-2xl flex items-start gap-2.5 text-rose-900 animate-pulse">
                  <AlertCircle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
                  <div className="leading-relaxed">
                    <p className="font-bold">رمز عبور شما موقت است</p>
                    <p className="text-[11px] text-rose-800 mt-0.5">
                      این رمز عبور را مدیر سامانه گذاشته است. تا رمز عبور تازه‌ای نگذارید، بخش‌های دیگر سامانه باز نمی‌شوند.
                    </p>
                  </div>
                </div>
              ) : (
                <div className="p-3.5 bg-amber-50 border border-amber-200 rounded-2xl flex items-start gap-2.5 text-amber-900">
                  <ShieldCheck className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
                  <div className="leading-relaxed">
                    <p className="font-bold">امنیت حساب کاربری</p>
                    <p className="text-[11px] text-amber-800 mt-0.5">
                      پس از تغییر موفق رمز عبور، تغییرات بلافاصله در تمام سیستم اعمال می‌گردد.
                    </p>
                  </div>
                </div>
              )}

              <div>
                <label htmlFor={`${fieldId}-current-password`} className="block text-slate-700 font-bold mb-1">رمز عبور فعلی:</label>
                <div className="relative">
                  <input
                    id={`${fieldId}-current-password`}
                    type={showCurrentPassword ? 'text' : 'password'}
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    placeholder="رمز عبور فعلی خود را وارد کنید..."
                    className="w-full pr-3.5 pl-10 py-2.5 border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500 font-mono text-left ltr"
                  />
                  <button aria-label={showCurrentPassword ? 'مخفی کردن رمز کنونی' : 'نمایش رمز کنونی'}
                    type="button"
                    onClick={() => setShowCurrentPassword(!showCurrentPassword)}
                    className="absolute left-1 md:left-3 inset-y-0 my-auto h-fit flex items-center justify-center text-slate-400 hover:text-slate-600"
                  >
                    {showCurrentPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div>
                <label htmlFor={`${fieldId}-new-password`} className="block text-slate-700 font-bold mb-1">رمز عبور جدید:</label>
                <div className="relative">
                  <input
                    id={`${fieldId}-new-password`}
                    type={showNewPassword ? 'text' : 'password'}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder={PASSWORD_HINT}
                    className="w-full pr-3.5 pl-10 py-2.5 border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500 font-mono text-left ltr"
                  />
                  <button aria-label={showNewPassword ? 'مخفی کردن رمز تازه' : 'نمایش رمز تازه'}
                    type="button"
                    onClick={() => setShowNewPassword(!showNewPassword)}
                    className="absolute left-1 md:left-3 inset-y-0 my-auto h-fit flex items-center justify-center text-slate-400 hover:text-slate-600"
                  >
                    {showNewPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div>
                <label htmlFor={`${fieldId}-confirm-password`} className="block text-slate-700 font-bold mb-1">تکرار رمز عبور جدید:</label>
                <input
                  id={`${fieldId}-confirm-password`}
                  type="password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="تکرار رمز عبور جدید..."
                  className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500 font-mono text-left ltr"
                />
              </div>

              {/* Action Buttons */}
              <div className="pt-4 border-t border-slate-100 flex items-center justify-end gap-2">
                {requiresPasswordReset ? (
                  onLogout && (
                    <button
                      type="button"
                      onClick={onLogout}
                      className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-xl transition-colors"
                    >
                      خروج
                    </button>
                  )
                ) : (
                  <button
                    type="button"
                    onClick={close}
                    className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-xl transition-colors"
                  >
                    انصراف
                  </button>
                )}
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2 text-xs font-bold text-slate-950 bg-amber-400 hover:bg-amber-500 rounded-xl transition-all shadow-sm flex items-center gap-1.5 disabled:opacity-50"
                >
                  {saving ? (
                    <>
                      <RefreshCw className="w-4 h-4 animate-spin" />
                      در حال به‌روزرسانی...
                    </>
                  ) : (
                    <>
                      <Lock className="w-4 h-4" />
                      تغییر رمز عبور
                    </>
                  )}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
