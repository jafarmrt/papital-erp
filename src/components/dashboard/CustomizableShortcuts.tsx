import { useState, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { Settings2, Package, Box, FileText, Target, CalendarCheck, Layers, CheckSquare, FileInput, Warehouse, UsersRound, DollarSign, Sparkles, AlertTriangle, Users, Calculator, Landmark, ClipboardList, Check, X, ArrowUpRight, ShoppingBag, Hammer, BookOpen, Building2, CreditCard, ShoppingCart, Inbox, Star, Handshake, Wallet } from 'lucide-react';
import { User } from '../../types';
import { canOpenPage, type ViewerAccess } from '../../lib/permissions/pageAccess';
import { worksOf } from '../../lib/dashboard/roleWork';
import { formatPersianNumber } from '../../utils';
import { DialogLayer } from '../common/DialogLayer';

export interface ShortcutItemDef {
  id: string;
  title: string;
  description: string;
  path: string;
  icon: any;
  color: string;
  bgColor: string;
  borderColor: string;
  /** v10.0.134 (TD-1223): میانبری که کاری را ثبت می‌کند، افزون بر صفحه یکی از این مجوزها را می‌خواهد */
  requiresAnyOf?: readonly string[];
}

export const ALL_SHORTCUTS: ShortcutItemDef[] = [
  {
    id: 'crm',
    title: 'ارتباط با مشتری و فروش',
    description: 'پیگیری فرصت‌ها و ارتباط با مشتریان',
    path: '/crm',
    icon: Target,
    color: 'text-rose-600',
    bgColor: 'bg-rose-50 hover:bg-rose-100/80',
    borderColor: 'border-rose-200/80',
  },
  {
    id: 'daily_logs',
    title: 'ثبت کار روزانه',
    description: 'گزارش عملکرد و ساعات کاری روزانه',
    path: '/daily-logs',
    icon: CalendarCheck,
    color: 'text-blue-600',
    bgColor: 'bg-blue-50 hover:bg-blue-100/80',
    borderColor: 'border-blue-200/80',
    requiresAnyOf: ['daily_logs.create'],
  },
  {
    id: 'approval_inbox',
    title: 'کارتابل تأییدها (گردش کار)',
    description: 'بررسی اسناد و تأییدهای معوق',
    path: '/approval-inbox',
    icon: CheckSquare,
    color: 'text-purple-600',
    bgColor: 'bg-purple-50 hover:bg-purple-100/80',
    borderColor: 'border-purple-200/80',
  },
  {
    id: 'create_invoice',
    title: 'صدور فاکتور / پیش‌فاکتور',
    description: 'ثبت فروش و صدور اسناد خروج',
    path: '/invoices/create',
    icon: FileText,
    color: 'text-emerald-600',
    bgColor: 'bg-emerald-50 hover:bg-emerald-100/80',
    borderColor: 'border-emerald-200/80',
  },
  {
    id: 'products',
    title: 'محصولات و کالاها',
    description: 'تعریف و مدیریت فهرست محصولات',
    path: '/products',
    icon: Package,
    color: 'text-indigo-600',
    bgColor: 'bg-indigo-50 hover:bg-indigo-100/80',
    borderColor: 'border-indigo-200/80',
  },
  {
    id: 'raw_materials',
    title: 'مواد اولیه',
    description: 'مدیریت و موجودی مواد اولیه',
    path: '/products?type=raw_material',
    icon: Box,
    color: 'text-amber-600',
    bgColor: 'bg-amber-50 hover:bg-amber-100/80',
    borderColor: 'border-amber-200/80',
  },
  {
    id: 'projects',
    title: 'کنترل پروژه‌های تولید',
    description: 'برنامه‌ریزی، مراحل و سفارشات تولید',
    path: '/projects',
    icon: Layers,
    color: 'text-cyan-600',
    bgColor: 'bg-cyan-50 hover:bg-cyan-100/80',
    borderColor: 'border-cyan-200/80',
  },
  {
    id: 'procurement',
    title: 'میز کار تدارکات و خرید',
    description: 'کارتابل درخواست‌های خرید و تامین کالا',
    path: '/procurement',
    icon: ShoppingBag,
    color: 'text-amber-600',
    bgColor: 'bg-amber-50 hover:bg-amber-100/80',
    borderColor: 'border-amber-200/80',
  },
  {
    id: 'inventory_status',
    title: 'دیده‌بان وضعیت انبار',
    description: 'گزارش ارزش، جابجایی‌ها و هوش تجاری',
    path: '/inventory-status',
    icon: Warehouse,
    color: 'text-slate-700',
    bgColor: 'bg-slate-100 hover:bg-slate-200/80',
    borderColor: 'border-slate-300/80',
  },
  {
    id: 'receipts',
    title: 'ورود و خروج انبار',
    description: 'حواله‌ها و رسیدهای انبار',
    path: '/receipts',
    icon: FileInput,
    color: 'text-teal-600',
    bgColor: 'bg-teal-50 hover:bg-teal-100/80',
    borderColor: 'border-teal-200/80',
  },
  {
    id: 'customers',
    title: 'طرفین حساب',
    description: 'دفترچه مخاطبان و پرونده طرفین حساب',
    path: '/customers',
    icon: UsersRound,
    color: 'text-sky-600',
    bgColor: 'bg-sky-50 hover:bg-sky-100/80',
    borderColor: 'border-sky-200/80',
  },
  {
    id: 'pricing',
    title: 'قیمت‌گذاری اقلام',
    description: 'راهبردهای قیمت و کدهای ترنسفر',
    path: '/pricing',
    icon: DollarSign,
    color: 'text-emerald-700',
    bgColor: 'bg-emerald-50 hover:bg-emerald-100/80',
    borderColor: 'border-emerald-300/80',
  },
  {
    id: 'transfers',
    title: 'کدهای ترنسفر',
    description: 'مدیریت و تصاویر ترنسفر محصولات',
    path: '/transfers',
    icon: Sparkles,
    color: 'text-purple-600',
    bgColor: 'bg-purple-50 hover:bg-purple-100/80',
    borderColor: 'border-purple-200/80',
  },
  {
    id: 'reorder_alerts',
    title: 'هشدار نقطه سفارش',
    description: 'کنترل کسری‌ها و هشدارهای تامین',
    path: '/reorder-alerts',
    icon: AlertTriangle,
    color: 'text-rose-600',
    bgColor: 'bg-rose-50 hover:bg-rose-100/80',
    borderColor: 'border-rose-200/80',
  },
  {
    id: 'personnel',
    title: 'مشخصات پرسنل',
    description: 'فهرست و سوابق اعضای تیم',
    path: '/personnel',
    icon: Users,
    color: 'text-blue-700',
    bgColor: 'bg-blue-50 hover:bg-blue-100/80',
    borderColor: 'border-blue-200/80',
  },
  {
    id: 'piecework',
    title: 'حقوق و دستمزد کارمزدی',
    description: 'ثبت و محاسبه کارکرد پرسنل',
    path: '/piecework',
    icon: Calculator,
    color: 'text-amber-700',
    bgColor: 'bg-amber-50 hover:bg-amber-100/80',
    borderColor: 'border-amber-300/80',
  },
  {
    id: 'accounting',
    title: 'حسابداری و مالی',
    description: 'اسناد حسابداری، ترازنامه و مرور حساب‌ها',
    path: '/accounting/dashboard',
    icon: Landmark,
    color: 'text-violet-700',
    bgColor: 'bg-violet-50 hover:bg-violet-100/80',
    borderColor: 'border-violet-200/80',
  },
  {
    id: 'audit',
    title: 'انبارگردانی دوره‌ای',
    description: 'شمارش موجودی و تطبیق انبار',
    path: '/audit',
    icon: ClipboardList,
    color: 'text-slate-600',
    bgColor: 'bg-slate-50 hover:bg-slate-100/80',
    borderColor: 'border-slate-200/80',
  },
  {
    id: 'workshop',
    title: 'کارتابل کارگاه',
    description: 'کارهای سپرده‌شده و گزارش پایان کار',
    path: '/workshop',
    icon: Hammer,
    color: 'text-orange-600',
    bgColor: 'bg-orange-50 hover:bg-orange-100/80',
    borderColor: 'border-orange-200/80',
  },
  {
    id: 'vouchers',
    title: 'اسناد حسابداری',
    description: 'ثبت، بررسی و تأیید سندها',
    path: '/accounting/vouchers',
    icon: BookOpen,
    color: 'text-violet-600',
    bgColor: 'bg-violet-50 hover:bg-violet-100/80',
    borderColor: 'border-violet-200/80',
  },
  {
    id: 'treasury',
    title: 'خزانه و حساب‌های بانکی',
    description: 'دریافت، پرداخت و مانده حساب‌ها',
    path: '/accounting/treasury',
    icon: Building2,
    color: 'text-emerald-600',
    bgColor: 'bg-emerald-50 hover:bg-emerald-100/80',
    borderColor: 'border-emerald-200/80',
  },
  {
    id: 'cheques',
    title: 'چک‌ها',
    description: 'چک‌های دریافتی و پرداختی و سررسیدها',
    path: '/accounting/cheques',
    icon: CreditCard,
    color: 'text-amber-600',
    bgColor: 'bg-amber-50 hover:bg-amber-100/80',
    borderColor: 'border-amber-200/80',
  },
  {
    id: 'site_orders',
    title: 'سفارش‌های سایت',
    description: 'رسیدگی و ارسال سفارش خریداران سایت',
    path: '/site-orders',
    icon: ShoppingCart,
    color: 'text-blue-600',
    bgColor: 'bg-blue-50 hover:bg-blue-100/80',
    borderColor: 'border-blue-200/80',
  },
  {
    id: 'site_messages',
    title: 'پیام‌های سایت',
    description: 'پیام‌هایی که از فرم‌های سایت رسیده است',
    path: '/site-messages',
    icon: Inbox,
    color: 'text-sky-600',
    bgColor: 'bg-sky-50 hover:bg-sky-100/80',
    borderColor: 'border-sky-200/80',
  },
  {
    id: 'site_reviews',
    title: 'نظرهای خریداران',
    description: 'پذیرفتن و پاسخ دادن به نظرها',
    path: '/site-reviews',
    icon: Star,
    color: 'text-amber-600',
    bgColor: 'bg-amber-50 hover:bg-amber-100/80',
    borderColor: 'border-amber-200/80',
  },
  {
    id: 'site_buyers',
    title: 'خریداران سایت',
    description: 'حساب خریداران و درخواست‌های خرید عمده',
    path: '/site-buyers',
    icon: Handshake,
    color: 'text-teal-600',
    bgColor: 'bg-teal-50 hover:bg-teal-100/80',
    borderColor: 'border-teal-200/80',
  },
  {
    id: 'my_payslips',
    title: 'فیش‌های حقوقی من',
    description: 'فیش‌های حقوقی خودتان',
    path: '/my-payslips',
    icon: Wallet,
    color: 'text-slate-600',
    bgColor: 'bg-slate-50 hover:bg-slate-100/80',
    borderColor: 'border-slate-200/80',
  },
];

/**
 * v9.0.131 (TD-668، ت۲ بسته ۱۶): میانبری که صفحه‌اش برای کاربر باز است، از همان جدول دسترسی منو و مسیر
 * (v12: کارگاه برای مسئول پروژه صفحه بررسی گزارش‌ها را باز می‌کند)
 */
export function accessibleShortcutsFor(viewer: ViewerAccess): ShortcutItemDef[] {
  const held = (keys: readonly string[]) => viewer.isAdmin === true || keys.some(k => (viewer.permissions ?? []).includes(k));
  return ALL_SHORTCUTS
    .map(s => (s.path === '/workshop' && !canOpenPage(s.path, viewer) ? { ...s, path: '/workshop/review' } : s))
    .filter((s) => canOpenPage(s.path, viewer) && (!s.requiresAnyOf || held(s.requiresAnyOf)));
}

const DEFAULT_SHORTCUT_COUNT = 6;

/** v12: until a person picks their own, the shortcuts are their own works, in the order of the phone bar (`roleWork.ts`) */
export function defaultShortcutsFor(viewer: ViewerAccess): ShortcutItemDef[] {
  const accessible = accessibleShortcutsFor(viewer);
  return worksOf(viewer).flatMap(work => accessible.find(s => s.id === work.id) ?? []).slice(0, DEFAULT_SHORTCUT_COUNT);
}

interface CustomizableShortcutsProps {
  user: User;
  userPermissions?: { permissions?: string[]; isAdmin?: boolean };
}

export function CustomizableShortcuts({ user, userPermissions }: CustomizableShortcutsProps) {
  const navigate = useNavigate();

  // Filter shortcuts allowed for this specific user
  const { accessibleShortcuts, defaultShortcuts } = useMemo(() => {
    const viewer = { permissions: userPermissions?.permissions, isAdmin: userPermissions?.isAdmin, role: user?.role };
    return { accessibleShortcuts: accessibleShortcutsFor(viewer), defaultShortcuts: defaultShortcutsFor(viewer) };
  }, [userPermissions, user?.role]);

  const storageKey = `user_shortcuts_${user?.id || 'default'}`;

  /** the person's own choice; null while they have not picked any */
  const [selectedIds, setSelectedIds] = useState<string[] | null>(() => {
    try {
      const saved = localStorage.getItem(storageKey);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          return parsed;
        }
      }
    } catch (e) {
      console.error('Failed to load shortcuts:', e);
    }
    return null;
  });

  const [isCustomizeOpen, setIsCustomizeOpen] = useState<boolean>(false);
  const [tempSelectedIds, setTempSelectedIds] = useState<string[]>([]);

  const activeShortcuts = useMemo(() => {
    const valid = accessibleShortcuts.filter((s) => selectedIds?.includes(s.id));
    return valid.length > 0 ? valid : defaultShortcuts;
  }, [accessibleShortcuts, defaultShortcuts, selectedIds]);

  const handleOpenCustomize = () => {
    setTempSelectedIds(activeShortcuts.map(s => s.id));
    setIsCustomizeOpen(true);
  };

  const handleToggleShortcut = (id: string) => {
    setTempSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((i) => i !== id) : [...prev, id]
    );
  };

  const handleSaveCustomize = () => {
    const shown = activeShortcuts.map(s => s.id);
    // saved without a change: what the person had (or had not) picked stays as it is
    if (shown.length === tempSelectedIds.length && shown.every(id => tempSelectedIds.includes(id))) {
      setIsCustomizeOpen(false);
      return;
    }
    // a pick whose page is closed to them for now is not in the window, so it is kept for the day the page opens again
    const closed = (selectedIds ?? []).filter(id => !accessibleShortcuts.some(s => s.id === id));
    // nothing picked: back to the works of the person's role, also when that role changes later
    const toSave = tempSelectedIds.length > 0 ? [...tempSelectedIds, ...closed] : null;
    setSelectedIds(toSave);
    try {
      if (toSave) localStorage.setItem(storageKey, JSON.stringify(toSave));
      else localStorage.removeItem(storageKey);
    } catch (e) {
      console.error('Failed to save shortcuts:', e);
    }
    setIsCustomizeOpen(false);
  };

  return (
    <div className="bg-white border border-slate-200/80 rounded-3xl p-5 shadow-xs">
      <div className="flex items-center justify-between gap-3 mb-4">
        <div>
          <h2 className="text-base font-extrabold text-slate-800 flex items-center gap-2">
            <span>⚡ دسترسی‌های سریع و میز کار من</span>
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">میانبرهای پرکاربرد سفارشی‌شده مطابق دسترسی‌های شغلی شما</p>
        </div>

        <button
          onClick={handleOpenCustomize}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 text-slate-600 hover:text-blue-600 hover:bg-blue-50/70 text-xs font-bold transition-all shadow-2xs"
          title="تغییر میانبرهای میز کار"
        >
          <Settings2 size={14} />
          <span>سفارشی‌سازی میانبرها</span>
        </button>
      </div>

      {/* Grid of Active Shortcuts */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        {activeShortcuts.map((shortcut) => {
          const IconComp = shortcut.icon;
          return (
            <button
              key={shortcut.id}
              onClick={() => navigate(shortcut.path)}
              className={`group p-3.5 rounded-2xl border transition-all text-right flex flex-col justify-between h-28 relative overflow-hidden ${shortcut.bgColor} ${shortcut.borderColor} hover:shadow-sm hover:-translate-y-0.5`}
            >
              <div className="flex items-start justify-between">
                <div className={`w-9 h-9 rounded-xl bg-white/90 shadow-2xs flex items-center justify-center ${shortcut.color}`}>
                  <IconComp size={18} />
                </div>
                <ArrowUpRight size={14} className="text-slate-500 opacity-0 group-hover:opacity-100 transition-opacity" />
              </div>

              <div>
                <h3 className="font-extrabold text-xs text-slate-800 line-clamp-1 group-hover:text-blue-600 transition-colors">
                  {shortcut.title}
                </h3>
                <p className="text-[11px] text-slate-500 line-clamp-1 mt-0.5">
                  {shortcut.description}
                </p>
              </div>
            </button>
          );
        })}
      </div>

      {/* Customize Modal */}
      {isCustomizeOpen && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4 z-50 animate-in fade-in duration-150">
          <DialogLayer onClose={() => setIsCustomizeOpen(false)} />
          <div className="bg-white rounded-3xl border border-slate-200 shadow-xl max-w-xl w-full p-6 space-y-4 max-h-[90vh] flex flex-col">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-800 flex items-center gap-2">
                  <Settings2 size={18} className="text-blue-600" />
                  انتخاب میانبرهای میز کار
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  بخش‌های مورد نظرتان را برای دسترسی فوری انتخاب کنید (بر اساس مجوزهای شما):
                </p>
              </div>
              <button aria-label="بستن"
                onClick={() => setIsCustomizeOpen(false)}
                className="p-1.5 text-slate-500 hover:text-slate-700 hover:bg-slate-100 rounded-xl"
              >
                <X size={18} />
              </button>
            </div>

            {/* List of Available Shortcuts */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 overflow-y-auto flex-1 p-1">
              {accessibleShortcuts.map((s) => {
                const IconComp = s.icon;
                const isChecked = tempSelectedIds.includes(s.id);
                return (
                  <div
                    key={s.id}
                    onClick={() => handleToggleShortcut(s.id)}
                    className={`p-3 rounded-2xl border transition-all cursor-pointer flex items-center justify-between gap-3 ${
                      isChecked
                        ? 'bg-blue-50/70 border-blue-300 text-blue-900 shadow-2xs'
                        : 'bg-slate-50 hover:bg-slate-100 border-slate-200 text-slate-700'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className={`w-8 h-8 rounded-xl bg-white flex items-center justify-center shadow-2xs ${s.color}`}>
                        <IconComp size={16} />
                      </div>
                      <div className="truncate">
                        <p className="text-xs font-bold truncate">{s.title}</p>
                        <p className="text-[11px] text-slate-600 truncate">{s.description}</p>
                      </div>
                    </div>

                    <div className={`w-5 h-5 rounded-lg border flex items-center justify-center transition-colors shrink-0 ${
                      isChecked ? 'bg-blue-600 border-blue-600 text-white' : 'border-slate-300 bg-white'
                    }`}>
                      {isChecked && <Check size={12} strokeWidth={3} />}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Footer actions */}
            <div className="flex items-center justify-between border-t border-slate-100 pt-3">
              <span className="text-xs text-slate-500">
                {formatPersianNumber(tempSelectedIds.length)} مورد انتخاب‌شده
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setIsCustomizeOpen(false)}
                  className="px-4 py-2 border border-slate-200 hover:bg-slate-50 rounded-xl text-xs font-semibold text-slate-600"
                >
                  انصراف
                </button>
                <button
                  type="button"
                  onClick={handleSaveCustomize}
                  className="px-5 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold shadow-xs transition-colors"
                >
                  ذخیره میانبرها
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
