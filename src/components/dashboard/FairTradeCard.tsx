import { useState, type ElementType } from 'react';
import { RefreshCw, ShieldCheck, Scale, Leaf, HeartHandshake, Eye, Award, Users, HardHat, GraduationCap, Megaphone } from 'lucide-react';
import { toPersianDigits } from '../../utils';
import type { FairTradePrinciple } from '../../types';

export const FAIR_TRADE_PRINCIPLES: FairTradePrinciple[] = [
  {
    number: 1,
    title: 'ایجاد فرصت برای تولیدکنندگان محروم اقتصادی',
    description: 'حمایت و توانمندسازی کارگاه‌ها و سازندگان خرد برای دستیابی به استقلال مالی و امنیت پایدار شغلی.',
    icon: HeartHandshake,
    tag: 'حمایت و اشتغال',
  },
  {
    number: 2,
    title: 'شفافیت و پاسخگویی در تمام سطوح',
    description: 'مدیریت شفاف، ارتباط باز با همکاران و زنجیره تامین و مشارکت دادن اعضا در تصمیم‌گیری‌های کلیدی.',
    icon: Eye,
    tag: 'شفافیت سازمانی',
  },
  {
    number: 3,
    title: 'شیوه‌های تجاری منصفانه و تعهد بلندمدت',
    description: 'تعهد به همکاری پایدار، حفظ هویت فرهنگی محصولات و عدم بیشینه‌سازی سود به بهای تضعیف همکاران.',
    icon: Scale,
    tag: 'عدالت در دادوستد',
  },
  {
    number: 4,
    title: 'پرداخت دستمزد و بهای منصفانه',
    description: 'توافق بر سر قیمت و دستمزد عادلانه با مشارکت تولیدکننده که تامین‌کننده یک زندگی شایسته و شرافتمندانه باشد.',
    icon: Award,
    tag: 'دستمزد شایسته',
  },
  {
    number: 5,
    title: 'عدم استفاده از کار کودکان و کار اجباری',
    description: 'رعایت کامل حقوق و کرامت انسانی، پیشگیری از هرگونه استثمار و تضمین حق آموزش و رشد برای کودکان.',
    icon: ShieldCheck,
    tag: 'کرامت انسانی',
  },
  {
    number: 6,
    title: 'تعهد به عدم تبعیض، برابری جنسیتی و توانمندسازی زنان',
    description: 'فرصت‌های شغلی و دستمزد برابر، شایسته‌سالاری فارغ از جنسیت، قومیت یا عقیده و احترام به حق تشکل‌یابی.',
    icon: Users,
    tag: 'برابری و شایستگی',
  },
  {
    number: 7,
    title: 'تضمین شرایط کاری ایمن و محیط بهداشتی',
    description: 'فراهم‌سازی محیط کار سالم، تجهیزات حفاظت فردی، ارگونومی کارگاهی و ساعات کاری استاندارد.',
    icon: HardHat,
    tag: 'سلامت و ایمنی کار',
  },
  {
    number: 8,
    title: 'ارتقای ظرفیت‌ها و توانمندسازی مهارتی',
    description: 'آموزش پیوسته، رشد مهارت‌های فردی و مدیریتی همکاران و توسعه استعدادهای کارگاهی.',
    icon: GraduationCap,
    tag: 'آموزش و بالندگی',
  },
  {
    number: 9,
    title: 'ترویج و آگاهی‌بخشی درباره تجارت منصفانه',
    description: 'معرفی اهداف تجارت عادلانه به جامعه، آگاهی‌بخشی به مشتریان و ترویج الگوهای مصرف اخلاقی و مسئولانه.',
    icon: Megaphone,
    tag: 'ترویج فرهنگ انصاف',
  },
  {
    number: 10,
    title: 'حفاظت از محیط زیست و تولید پایدار',
    description: 'بهینه‌سازی مصرف مواد اولیه، کاهش ضایعات کارگاهی، استفاده از بسته‌بندی‌های تجدیدپذیر و انرژی پاک.',
    icon: Leaf,
    tag: 'پایداری زیست‌محیطی',
  },
];

/** v12: one of the ten principles of fair trade, at the foot of the dashboard: the top is for the day's numbers and work */
export function FairTradeCard() {
  const [principleIndex, setPrincipleIndex] = useState<number>(() => Math.floor(Math.random() * FAIR_TRADE_PRINCIPLES.length));
  const principle = FAIR_TRADE_PRINCIPLES[principleIndex] || FAIR_TRADE_PRINCIPLES[0]!;
  const PrincipleIcon = principle.icon as ElementType;

  return (
    <section aria-label="اصل‌های تجارت عادلانه" className="flex items-start gap-3 text-slate-600 leading-relaxed bg-white p-4 rounded-3xl border border-emerald-100 shadow-xs">
      <div className="w-9 h-9 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0 border border-emerald-200/60">
        <PrincipleIcon size={18} aria-hidden="true" />
      </div>
      <div className="flex-1 min-w-0">
        <div className="flex flex-wrap items-center gap-2 mb-1">
          <span className="text-[11px] font-extrabold px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-800">
            اصل {toPersianDigits(principle.number)} از ۱۰ تجارت عادلانه
          </span>
          <span className="text-xs font-extrabold text-slate-800">{principle.title}</span>
        </div>
        <p className="text-xs text-slate-600 font-medium">{principle.description}</p>
      </div>
      <button
        type="button"
        onClick={() => setPrincipleIndex(prev => (prev + 1) % FAIR_TRADE_PRINCIPLES.length)}
        title="اصل بعدی تجارت عادلانه"
        className="flex items-center gap-1 p-2 text-slate-500 hover:text-emerald-700 hover:bg-emerald-50 rounded-xl transition-colors shrink-0 border border-slate-200/60 bg-white"
      >
        <RefreshCw size={13} aria-hidden="true" />
        <span className="text-[11px] font-bold hidden sm:inline">اصل بعدی</span>
      </button>
    </section>
  );
}
