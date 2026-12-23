import { CheckCircle2, Scale } from 'lucide-react';
import type { ReportMoney } from '../../hooks/reports/useReportMoney';
import {
  ledgerCheckDay, ledgerCheckVouchers, voidedDocumentTitle,
  type LedgerCheckUnavailable, type ReportLedgerCheck,
} from '../../lib/reports/ledgerCheck';
import { fin } from '../../lib/financialDecimal';
import { formatPersianCode, formatPersianNumber } from '../../utils';

/**
 * v10.1.8 (D-03، طرح گزارش‌های مدیریتی §۲.۴): سطر هم‌خوانی گزارش فروش و گزارش خرید با دفتر کل. v12: سندهای باطل‌شده‌ای که
 * در دفتر کل این بازه مبلغ دارند با شماره، روز ابطال و مبلغ فهرست می‌شوند و بقیهٔ تفاوت جدا گفته می‌شود.
 */

interface LedgerCheckTexts {
  matched: string;
  /** what makes a difference besides the voided documents, after «یعنی» */
  otherReasons: string;
  filtered: string;
}

interface LedgerCheckPanelProps {
  ledger: ReportLedgerCheck | null;
  unavailable: LedgerCheckUnavailable | null;
  money: ReportMoney;
  texts: LedgerCheckTexts;
  /** a foreign document without a rate is left out of the report; an old one may have a voucher */
  hasUnconverted?: boolean;
  /** the report is of the end of one day (the stock value), not of a range */
  ofDay?: boolean;
}

const TH = 'px-3 py-1.5 text-[11px] font-black whitespace-nowrap';
const TD = 'px-3 py-1.5 whitespace-nowrap';

function VoidedTable({ voided, title, place, money }: { voided: ReportLedgerCheck['voided']; title: string; place: string; money: ReportMoney }) {
  return (
    <div className="mt-2 rounded-lg border border-current/20 bg-white/70 dark:bg-slate-900/40">
      <p className="px-3 py-1.5 font-bold">
        {title}
        {voided.rowCount > voided.rows.length
          && ` (${formatPersianNumber(voided.rows.length)} سند بزرگ‌تر از ${formatPersianNumber(voided.rowCount)}؛ همه در خروجی اکسل)`}
      </p>
      <div className="overflow-x-auto">
        <table className="w-full text-right" aria-label={title} data-testid="ledger-check-voided">
          <thead className="border-y border-current/20">
            <tr>
              <th className={TH}>سند</th>
              <th className={TH}>{place} ({money.label})</th>
              <th className={TH}>طرف حساب</th>
              <th className={TH}>تاریخ سند</th>
              <th className={TH}>روز ابطال</th>
              <th className={TH}>سند حسابداری</th>
            </tr>
          </thead>
          <tbody>
            {voided.rows.map(row => (
              <tr key={row.id} className="border-b border-current/10 last:border-0">
                <td className={`${TD} font-bold`}>{voidedDocumentTitle(row)}</td>
                <td className={`${TD} font-mono font-bold`}>{money.format(row.ledger)}</td>
                <td className="px-3 py-1.5 min-w-[7rem] break-words">{row.party ?? '—'}</td>
                <td className={TD}>{ledgerCheckDay(row.date)}</td>
                <td className={TD}>{ledgerCheckDay(row.voidedOn)}</td>
                <td className={TD}>{ledgerCheckVouchers(row.vouchers)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function LedgerCheckPanel({ ledger, unavailable, money, texts, hasUnconverted, ofDay }: LedgerCheckPanelProps) {
  if (unavailable === 'filtered') {
    return (
      <p className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 px-1">
        <Scale className="w-4 h-4 shrink-0" />
        {texts.filtered}
      </p>
    );
  }
  if (!ledger) return null;
  const small = (value: string) => fin(value).abs().lessThanOrEqual(ledger.tolerance);
  // a voided document and another reason can cancel each other out: that is no match
  const matched = small(ledger.difference) && small(ledger.unexplained);
  const { voided } = ledger;
  const place = ofDay ? 'در دفتر کل تا این روز' : 'در دفتر کل این بازه';
  const accounts = ledger.accounts.map(a => `${formatPersianCode(a.code)} ${a.name}`).join('، ');
  return (
    <div className={`text-xs rounded-xl px-4 py-2 border ${matched
      ? 'bg-emerald-50 dark:bg-emerald-900/20 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
      : 'bg-amber-50 dark:bg-amber-900/20 border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-100'}`}
    >
      <p className="flex flex-wrap items-center gap-x-4 gap-y-1 font-bold">
        {matched ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <Scale className="w-4 h-4 shrink-0" />}
        <span>هم‌خوانی با دفتر کل</span>
        <span>گزارش: {money.format(ledger.reportNet)}</span>
        <span>دفتر کل: {money.format(ledger.ledgerTotal)} (تأییدشده {money.format(ledger.approved)}، پیش‌نویس {money.format(ledger.draft)})</span>
        <span>تفاوت: {money.format(ledger.difference)}</span>
        {voided.rows.length > 0 && <span>از سندهای باطل‌شده: {money.format(voided.difference)}</span>}
        {voided.rows.length > 0 && !small(ledger.unexplained) && <span>بقیهٔ تفاوت: {money.format(ledger.unexplained)}</span>}
      </p>
      {voided.rows.length > 0 && (
        <p className="mt-1">
          {ofDay
            ? 'روز این سندها هنگام ابطال قفل نبود. این گزارش چنین سندی را در هیچ روزی نمی‌شمارد، ولی دفتر کل آن را تا روز ابطال نگه می‌دارد.'
            : 'روز این سندها هنگام ابطال قفل نبود. این گزارش چنین سندی را از روز خود سند برمی‌دارد، ولی دفتر کل آن روز را نگه می‌دارد و برگشت سند را در روز ابطال ثبت می‌کند؛ پس ابطال در ماهی دیگر، هر دو ماه را با دفتر کل متفاوت می‌کند.'}
          {matched && voided.rowCount > 1 && ` ${ofDay ? 'تا این روز' : 'در این بازه'} مبلغ این سندها همدیگر را خنثی می‌کنند.`}
        </p>
      )}
      <p className="mt-1">
        {matched && texts.matched}
        {!small(ledger.unexplained) && `${voided.rows.length > 0 ? 'بقیهٔ تفاوت' : 'تفاوت'} یعنی ${texts.otherReasons}`}
        {!small(ledger.unexplained) && hasUnconverted && ' سند ارزی بی نرخ هم در گزارش نیست، ولی ممکن است در دفتر کل ردیف داشته باشد.'}
        {accounts && ` حساب‌ها: ${accounts}.`}
      </p>
      {voided.rows.length > 0 && <VoidedTable voided={voided} title={matched ? `سندهای باطل‌شده ${place}` : 'سندهای باطل‌شده در این تفاوت'} place={place} money={money} />}
    </div>
  );
}
