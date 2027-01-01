import type { ReactNode } from 'react';
import { Target, Plus, Briefcase, TrendingUp, CheckCircle2, Clock, type LucideIcon } from 'lucide-react';
import { UNKNOWN_NUMBER, knownCount } from '../../lib/readState';
import type { CrmStats } from '../../lib/crm/leadCurrencyTotals';
import { CurrencyTotalsLines } from './CurrencyTotals';

/** whose follow-ups the card counts, and of which files; nothing until the server says it */
const FOLLOWUPS_OF = { mine: ' شما', all: ' همه همکاران' };
const FILTERED_FOLLOWUPS_OF = { mine: ' شما در این پرونده‌ها', all: ' این پرونده‌ها' };
const followupsOf = (stats: Partial<CrmStats>) =>
  (stats.pendingFollowupsScope ? (stats.filtered ? FILTERED_FOLLOWUPS_OF : FOLLOWUPS_OF)[stats.pendingFollowupsScope] : '');

interface StatCardProps {
  icon: LucideIcon;
  iconClass: string;
  label: string;
  /** takes the whole row while two cards stand in one */
  wide?: boolean;
  children: ReactNode;
}

function StatCard({ icon: Icon, iconClass, label, wide = false, children }: StatCardProps) {
  return (
    <div className={`bg-slate-800/50 backdrop-blur-xs border border-slate-700/60 rounded-xl p-3 sm:p-3.5 flex items-center gap-3 min-w-0 ${wide ? 'col-span-2 xl:col-span-1' : ''}`}>
      <div className={`w-10 h-10 rounded-lg flex items-center justify-center shrink-0 ${iconClass}`}>
        <Icon size={20} />
      </div>
      <div className="min-w-0">
        <p className="text-[11px] text-slate-400">{label}</p>
        {children}
      </div>
    </div>
  );
}

interface CRMStatsCardsProps {
  stats: Partial<CrmStats>;
  /** false until the server answered: a number that was not read is «—», never zero */
  known: boolean;
  onOpenLeadModal: () => void;
}

export function CRMStatsCards({ stats, known, onOpenLeadModal }: CRMStatsCardsProps) {
  // v9.0.11 (TD-422): ارزش قیف به تفکیک ارز؛ مبلغ ارزی هرگز با ریال جمع نمی‌شود
  const pipeline = Array.isArray(stats?.pipelineByCurrency) ? stats.pipelineByCurrency : [];
  return (
    <div className="bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 text-white rounded-2xl p-6 shadow-lg relative overflow-hidden">
      <div className="absolute top-0 left-0 w-64 h-64 bg-indigo-500/10 rounded-full blur-3xl pointer-events-none" />
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 relative z-10">
        <div className="flex items-center gap-3">
          <div className="w-12 h-12 bg-indigo-600/30 border border-indigo-400/30 rounded-2xl flex items-center justify-center text-amber-400 shadow-inner shrink-0">
            <Target size={26} />
          </div>
          <div>
            <h1 className="text-xl font-black text-white flex items-center gap-2">
              ارتباط با مشتری و قیف فروش
            </h1>
            <p className="text-xs text-slate-300 mt-1">
              ثبت کلیه پیگیری‌ها، تماس‌های تلفنی و مراحل مذاکرات فروش در پرونده مشتریان و فرصت‌ها
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2.5 flex-wrap">
          <button
            onClick={onOpenLeadModal}
            className="px-4 py-2.5 bg-blue-600 hover:bg-blue-500 text-white rounded-xl text-xs font-bold transition-all flex items-center gap-2 shadow-md shadow-blue-600/30 active:scale-95 cursor-pointer"
          >
            <Plus size={18} />
            ایجاد پرونده فروش جدید
          </button>
        </div>
      </div>

      {/* Stats Cards Row. v12 evaluation: the value takes the whole row until the screen is wide, so a long amount fits */}
      <div className="grid grid-cols-2 xl:grid-cols-4 gap-3 sm:gap-4 mt-6 pt-6 border-t border-slate-800/80">
        <StatCard icon={TrendingUp} iconClass="bg-amber-500/20 text-amber-400" label="ارزش کل قیف فروش" wide>
          {known
            ? <CurrencyTotalsLines totals={pipeline} className="text-base sm:text-lg font-black text-amber-300" labelClassName="text-[10px] text-slate-400 font-normal" />
            : <p className="text-lg font-black text-amber-300">{UNKNOWN_NUMBER}</p>}
        </StatCard>
        <StatCard icon={Briefcase} iconClass="bg-blue-500/20 text-blue-400" label="فرصت‌های فعال">
          <p className="text-lg font-black text-white">{knownCount({ known }, stats?.activeLeadsCount || 0)} مورد</p>
        </StatCard>
        <StatCard icon={CheckCircle2} iconClass="bg-emerald-500/20 text-emerald-400" label="معاملات بسته شده (موفق)">
          <p className="text-lg font-black text-emerald-400">{knownCount({ known }, stats?.wonLeadsCount || 0)} مورد</p>
        </StatCard>
        <StatCard icon={Clock} iconClass="bg-rose-500/20 text-rose-400" label={`پیگیری امروز و معوق${followupsOf(stats)}`} wide>
          <p className="text-lg font-black text-rose-300">{knownCount({ known }, stats?.pendingFollowupsCount || 0)} کار</p>
        </StatCard>
      </div>
      {known && stats.filtered && (
        <p className="text-[11px] text-slate-300 mt-3" role="status">این چهار عدد فقط از پرونده‌هایی است که با شرط‌های جست‌وجوی صفحه پیدا می‌شوند.</p>
      )}
    </div>
  );
}

export default CRMStatsCards;
