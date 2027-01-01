import { Target, Plus, Briefcase, TrendingUp, CheckCircle2, Clock } from 'lucide-react';
import { UNKNOWN_NUMBER, knownCount } from '../../lib/readState';
import type { CrmStats } from '../../lib/crm/leadCurrencyTotals';
import { CurrencyTotalsLines } from './CurrencyTotals';
import { PageHeader, PageStat } from '../common/PageHeader';
import { HEADER_PRIMARY_BUTTON } from '../common/pageHeaderStyles';

/** whose follow-ups the card counts, and of which files; nothing until the server says it */
const FOLLOWUPS_OF = { mine: ' شما', all: ' همه همکاران' };
const FILTERED_FOLLOWUPS_OF = { mine: ' شما در این پرونده‌ها', all: ' این پرونده‌ها' };
const followupsOf = (stats: Partial<CrmStats>) =>
  (stats.pendingFollowupsScope ? (stats.filtered ? FILTERED_FOLLOWUPS_OF : FOLLOWUPS_OF)[stats.pendingFollowupsScope] : '');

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
    <PageHeader icon={Target} title="ارتباط با مشتری و فروش"
      description="ثبت کلیه پیگیری‌ها، تماس‌های تلفنی و مراحل مذاکرات فروش در پرونده مشتریان و فرصت‌ها"
      actions={(
        <button type="button" onClick={onOpenLeadModal} className={HEADER_PRIMARY_BUTTON}>
          <Plus size={16} />
          ایجاد پرونده فروش جدید
        </button>
      )}>
      {/* v12 evaluation: the value takes the whole row until the screen is wide, so a long amount fits */}
      <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
        <PageStat icon={TrendingUp} tone="amber" label="ارزش کل قیف فروش" wide>
          {known
            ? <CurrencyTotalsLines totals={pipeline} className="text-base font-black text-slate-900" labelClassName="text-[11px] text-slate-500 font-normal" />
            : <p className="text-base font-black text-slate-900">{UNKNOWN_NUMBER}</p>}
        </PageStat>
        <PageStat icon={Briefcase} tone="blue" label="فرصت‌های فعال">
          <p className="text-base font-black text-slate-900">{knownCount({ known }, stats?.activeLeadsCount || 0)} مورد</p>
        </PageStat>
        <PageStat icon={CheckCircle2} tone="emerald" label="معاملات بسته شده (موفق)">
          <p className="text-base font-black text-emerald-700">{knownCount({ known }, stats?.wonLeadsCount || 0)} مورد</p>
        </PageStat>
        <PageStat icon={Clock} tone="rose" label={`پیگیری امروز و معوق${followupsOf(stats)}`} wide>
          <p className="text-base font-black text-rose-700">{knownCount({ known }, stats?.pendingFollowupsCount || 0)} کار</p>
        </PageStat>
      </div>
      {known && stats.filtered && (
        <p className="text-[11px] text-slate-600" role="status">این چهار عدد فقط از پرونده‌هایی است که با شرط‌های جست‌وجوی صفحه پیدا می‌شوند.</p>
      )}
    </PageHeader>
  );
}

export default CRMStatsCards;
