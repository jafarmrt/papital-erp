import type { ReactNode } from 'react';
import { ArrowLeft, Box, ClipboardList, Landmark, Layers, Package, ReceiptText, ScrollText, UsersRound, UserRound, Wallet, type LucideIcon } from 'lucide-react';
import { useShownRial } from '../../contexts/RialDisplayContext';
import { documentTypeName } from '../../lib/documents/documentTypeName';
import { projectStatusLabel } from '../../lib/projects/projectStatus';
import type { RialDisplay } from '../../lib/rialDisplay';
import {
  GLOBAL_SEARCH_SECTIONS, GLOBAL_SEARCH_SECTION_LABELS, type GlobalSearchResult, type GlobalSearchSection, type GlobalSearchSections,
} from '../../lib/search/globalSearchResult';
import type { GlobalSearchHit } from '../../lib/search/globalSearchTarget';
import { CASH_FLOW_ACCOUNT_TYPES } from '../../lib/treasury/cashFlowReport';
import { codeInText, formatPersianCode, formatPersianDate, formatPersianNumber } from '../../utils';
import { ListState } from '../common/ListState';
import { CodeText } from '../common/CodeText';
import { SafeImage } from '../SafeImage';

/** one line of the result list */
interface ResultRow {
  hit: GlobalSearchHit;
  title: ReactNode;
  detail: ReactNode;
  badge?: ReactNode;
  /** in place of the section's icon */
  picture?: ReactNode;
}

interface SectionView<S extends GlobalSearchSection> {
  icon: LucideIcon;
  tone: { icon: string; tile: string; row: string; title: string; arrow: string };
  row: (record: GlobalSearchSections[S][number], rial: RialDisplay) => ResultRow;
}

const TONES = {
  blue: { icon: 'text-blue-500', tile: 'bg-blue-100 text-blue-700', row: 'hover:bg-blue-50/70', title: 'group-hover:text-blue-600', arrow: 'group-hover:text-blue-500' },
  emerald: { icon: 'text-emerald-500', tile: 'bg-emerald-100 text-emerald-700', row: 'hover:bg-emerald-50/70', title: 'group-hover:text-emerald-600', arrow: 'group-hover:text-emerald-500' },
  purple: { icon: 'text-purple-500', tile: 'bg-purple-100 text-purple-700', row: 'hover:bg-purple-50/70', title: 'group-hover:text-purple-600', arrow: 'group-hover:text-purple-500' },
  amber: { icon: 'text-amber-500', tile: 'bg-amber-100 text-amber-700', row: 'hover:bg-amber-50/70', title: 'group-hover:text-amber-600', arrow: 'group-hover:text-amber-500' },
  indigo: { icon: 'text-indigo-500', tile: 'bg-indigo-100 text-indigo-700', row: 'hover:bg-indigo-50/70', title: 'group-hover:text-indigo-600', arrow: 'group-hover:text-indigo-500' },
};

const joined = (...parts: Array<string | null | undefined | false>): string => parts.filter(Boolean).join(' • ');

const VIEWS: { [S in GlobalSearchSection]: SectionView<S> } = {
  items: {
    icon: Package, tone: TONES.blue,
    row: item => ({
      hit: { kind: 'item', code: item.code || '', type: item.type === 'raw_material' ? 'raw_material' : 'product' },
      title: item.name,
      detail: <>کد: <CodeText value={item.code} />{item.category ? ` • دسته‌بندی: ${item.category}` : ''}</>,
      badge: `موجودی: ${formatPersianNumber(item.currentStock || 0)} ${item.unit || ''}`,
      picture: item.thumbnail
        ? <SafeImage src={item.thumbnail} alt={item.name} className="w-8 h-8 rounded-lg object-cover border shrink-0" fallbackIcon={<Package size={14} />} />
        : item.type === 'raw_material' ? <Tile icon={Box} tone="bg-blue-100 text-blue-700" /> : undefined,
    }),
  },
  customers: {
    icon: UsersRound, tone: TONES.emerald,
    row: customer => ({
      hit: { kind: 'customer', name: customer.name || '' },
      title: customer.name,
      detail: [customer.province, customer.city, customer.address].filter(Boolean).join(' - ') || 'بدون آدرس',
    }),
  },
  documents: {
    icon: ClipboardList, tone: TONES.purple,
    row: doc => ({
      hit: { kind: 'document', refNumber: doc.ref_number || '' },
      title: `${documentTypeName(doc.type)} شمارهٔ ${formatPersianCode(doc.ref_number)}`,
      detail: joined(`طرف حساب: ${doc.buyer_name || 'ثبت نشده'}`, doc.date && `تاریخ: ${formatPersianDate(doc.date)}`),
    }),
  },
  projects: {
    icon: Layers, tone: TONES.amber,
    row: project => ({
      hit: { kind: 'project', code: project.project_code || '' },
      title: <>[<CodeText value={project.project_code} />] {project.title}</>,
      detail: joined(`مشتری: ${project.customer_name || 'عام'}`, `وضعیت: ${projectStatusLabel(project.status)}`),
    }),
  },
  personnel: {
    icon: UserRound, tone: TONES.emerald,
    row: person => ({
      hit: { kind: 'personnel', name: person.fullName || '' },
      title: person.fullName,
      detail: joined(person.personnelCode && `کد: ${codeInText(person.personnelCode)}`, person.jobTitle, person.employmentStatus) || 'همکار',
    }),
  },
  vouchers: {
    icon: ScrollText, tone: TONES.indigo,
    row: (voucher, rial) => ({
      hit: { kind: 'voucher', number: voucher.voucherNumber, date: voucher.date },
      title: `سند شمارهٔ ${formatPersianCode(voucher.voucherNumber)}`,
      detail: joined(formatPersianDate(voucher.date), voucher.description),
      badge: rial.money(voucher.amount, voucher.currency),
    }),
  },
  treasury: {
    icon: Wallet, tone: TONES.indigo,
    row: (row, rial) => ({
      hit: { kind: 'treasury', number: row.transactionNumber || '' },
      title: `${row.type === 'receipt' ? 'دریافت از' : 'پرداخت به'} ${row.partyName || 'ثبت نشده'}`,
      detail: <>{joined(formatPersianDate(row.date), row.status === 'voided' && 'باطل‌شده')} • <CodeText value={row.transactionNumber} /></>,
      badge: rial.money(row.amount, row.currency),
    }),
  },
  payslips: {
    icon: ReceiptText, tone: TONES.amber,
    row: (payslip, rial) => ({
      hit: { kind: 'payslip', id: payslip.id },
      title: <>فیش <CodeText value={payslip.payrollNumber} /></>,
      detail: joined(payslip.personnelName, payslip.title),
      badge: rial.amount(payslip.netPayable),
    }),
  },
  bankAccounts: {
    icon: Landmark, tone: TONES.blue,
    row: account => ({
      hit: { kind: 'bankAccount', id: account.id },
      title: account.title,
      detail: <>{joined(CASH_FLOW_ACCOUNT_TYPES[account.type], account.bankName)}{account.accountNumber ? <> • <CodeText value={account.accountNumber} /></> : null}</>,
    }),
  },
};

function Tile({ icon: Icon, tone }: { icon: LucideIcon; tone: string }) {
  return <div className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${tone}`}><Icon size={16} /></div>;
}

function ResultSection<S extends GlobalSearchSection>({ section, records, rial, onSelect }: {
  section: S; records: GlobalSearchSections[S]; rial: RialDisplay; onSelect: (hit: GlobalSearchHit) => void;
}) {
  const { icon: Icon, tone, row } = VIEWS[section];
  const rows = records as Array<GlobalSearchSections[S][number]>;
  return (
    <div className="border-t first:border-t-0 pt-2 first:pt-0">
      <div className="px-2 py-1 text-[11px] font-bold text-slate-500 flex items-center gap-1">
        <Icon size={13} className={tone.icon} />
        {GLOBAL_SEARCH_SECTION_LABELS[section]} ({formatPersianNumber(rows.length)})
      </div>
      <div className="space-y-1 mt-1">
        {rows.map(record => {
          const { hit, title, detail, badge, picture } = row(record, rial);
          return (
            <button
              key={record.id}
              type="button"
              onClick={() => onSelect(hit)}
              className={`w-full text-right p-2 rounded-xl transition-colors flex items-center justify-between gap-2 group ${tone.row}`}
            >
              {/* on a phone the badge goes under the title, which it would leave no room for beside it */}
              <div className="flex items-center gap-2.5 min-w-0 flex-1">
                {picture ?? <Tile icon={Icon} tone={tone.tile} />}
                <div className="min-w-0 flex-1 flex flex-col items-start sm:flex-row sm:items-center sm:justify-between gap-1 sm:gap-2">
                  <div className="min-w-0 max-w-full">
                    <p className={`text-xs font-bold text-slate-800 truncate ${tone.title}`}>{title}</p>
                    <p className="text-[10px] text-slate-500 truncate">{detail}</p>
                  </div>
                  {badge && <span className="text-[10px] px-2 py-0.5 rounded-full font-bold bg-slate-100 text-slate-600 shrink-0">{badge}</span>}
                </div>
              </div>
              <ArrowLeft size={14} className={`shrink-0 text-slate-300 transition-transform group-hover:-translate-x-1 ${tone.arrow}`} />
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** the results of the header search, one block for each section that found something */
export function GlobalSearchResultList({ results, loading, onSelect }: {
  results: GlobalSearchResult; loading: boolean; onSelect: (hit: GlobalSearchHit) => void;
}) {
  const rial = useShownRial();
  const found = GLOBAL_SEARCH_SECTIONS.filter(section => results[section].length > 0);
  return (
    <>
      {!loading && results.failedSections.length > 0 && (
        <div role="alert" className="mx-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-900">
          جست‌وجو در {results.failedSections.map(section => GLOBAL_SEARCH_SECTION_LABELS[section]).join('، ')} انجام نشد. دوباره جست‌وجو کنید.
        </div>
      )}
      {!loading && found.length === 0 && results.failedSections.length === 0 && (
        // the wait and a failed section are said by the search itself
        <ListState read="local" empty="هیچ موردی متناسب با جست‌وجوی شما یافت نشد." />
      )}
      {found.map(section => (
        <ResultSection key={section} section={section} records={results[section]} rial={rial} onSelect={onSelect} />
      ))}
    </>
  );
}
