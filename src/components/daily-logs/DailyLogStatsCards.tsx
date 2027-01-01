import { Clock, Building2, Laptop, AtSign, Printer, Plus } from 'lucide-react';
import { knownCount, type ReadState } from '../../lib/readState';
import { User } from '../../types';
import { PageHeader } from '../common/PageHeader';
import { HEADER_BUTTON, HEADER_PRIMARY_BUTTON } from '../common/pageHeaderStyles';

interface DailyLogStatsCardsProps {
  user: User;
  stats: any;
  read: ReadState;
  onPrint: () => void;
  printDisabled?: boolean;
  /** TD-1156: given only to holders of daily_logs.create; without it the create button is not shown */
  onOpenCreateModal?: () => void;
}

export function DailyLogStatsCards({
  user,
  stats,
  read,
  onPrint,
  printDisabled = false,
  onOpenCreateModal
}: DailyLogStatsCardsProps) {
  return (
    <>
      <PageHeader icon={Clock} title="گزارش کار روزانه"
        description="ثبت سریع کارکرد روزانه، اشاره به همکاران، تقویم هجری شمسی و سطح دسترسی محرمانه"
        actions={(
          <>
            {onOpenCreateModal && (
              <button type="button" onClick={onOpenCreateModal} className={HEADER_PRIMARY_BUTTON}>
                <Plus className="w-4 h-4" />
                ثبت گزارش کار جدید
              </button>
            )}
            <button type="button" onClick={onPrint} disabled={printDisabled} className={HEADER_BUTTON}>
              <Printer className="w-4 h-4" />
              چاپ خروجی
            </button>
          </>
        )} />

      {/* Overview Stats Bar */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3.5 print:hidden">
        <div className="bg-white p-3.5 rounded-2xl border border-slate-200 shadow-2xs flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center font-bold shrink-0">
            <Clock className="w-4 h-4" />
          </div>
          <div>
            <p className="text-[11px] font-bold text-slate-500">کارکرد امروز من</p>
            <p className="text-base font-black text-slate-800">
              {knownCount(read, stats.today_hours)} <span className="text-[11px] font-normal text-slate-500">ساعت</span>
            </p>
          </div>
        </div>

        <div className="bg-white p-3.5 rounded-2xl border border-slate-200 shadow-2xs flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center font-bold shrink-0">
            <Building2 className="w-4 h-4" />
          </div>
          <div>
            <p className="text-[11px] font-bold text-slate-500">گزارش‌های حضوری</p>
            <p className="text-base font-black text-slate-800">
              {knownCount(read, stats.onsite_count)} <span className="text-[11px] font-normal text-slate-500">مورد</span>
            </p>
          </div>
        </div>

        <div className="bg-white p-3.5 rounded-2xl border border-slate-200 shadow-2xs flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center font-bold shrink-0">
            <Laptop className="w-4 h-4" />
          </div>
          <div>
            <p className="text-[11px] font-bold text-slate-500">گزارش‌های دورکاری</p>
            <p className="text-base font-black text-slate-800">
              {knownCount(read, stats.remote_count)} <span className="text-[11px] font-normal text-slate-500">مورد</span>
            </p>
          </div>
        </div>

        <div className="bg-white p-3.5 rounded-2xl border border-slate-200 shadow-2xs flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-purple-50 text-purple-600 flex items-center justify-center font-bold shrink-0">
            <AtSign className="w-4 h-4" />
          </div>
          <div>
            <p className="text-[11px] font-bold text-slate-500">اشاره‌های من</p>
            <p className="text-base font-black text-slate-800">
              {knownCount(read, stats.my_mentions_count)} <span className="text-[11px] font-normal text-slate-500">مورد</span>
            </p>
          </div>
        </div>
      </div>
    </>
  );
}
