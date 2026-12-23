import { useEffect, useMemo, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { formatPersianDate, formatPersianNumber } from '../../../utils';
import { fin } from '../../../lib/financialDecimal';
import { searchMatches } from '../../../lib/search/searchText';
import { amountMatches } from './bankStatementCells';
import { calculateDateDiffDays, candidateKey, type ReconcileMatchedRow, type TreasuryTxCandidate } from './bankStatementMatcher';
import { pickedSum } from './bankStatementBalance';

interface ManualMatchPanelProps {
  row: ReconcileMatchedRow;
  /** the rows of the program no line stands for, on the line's side */
  free: TreasuryTxCandidate[];
  tolerance: number;
  money: (amount: number | string) => string;
  onPick: (picked: TreasuryTxCandidate[]) => void;
  onClose: () => void;
}

const LISTED_ROWS = 100;

/** v12: the rows of the program that a line of the statement stands for, picked by hand: one, or several with its sum */
export function ManualMatchPanel({ row, free, tolerance, money, onPick, onClose }: ManualMatchPanelProps) {
  const panel = useRef<HTMLElement>(null);
  // opened from a row of a long table, so it comes into view
  useEffect(() => { panel.current?.scrollIntoView?.({ block: 'nearest' }); }, []);
  const [picked, setPicked] = useState<TreasuryTxCandidate[]>([]);
  const [search, setSearch] = useState('');
  const options = useMemo(() => {
    const far = (t: TreasuryTxCandidate) => (Math.abs(Number(t.amount) - row.amount) < tolerance ? 0 : 1);
    return free
      .filter(t => amountMatches(search, t.amount, money(t.amount)) || searchMatches(search, t.transactionNumber, t.partyName, t.trackingNumber))
      .map(t => ({ t, far: far(t), days: calculateDateDiffDays(row.date, t.date) }))
      .sort((a, b) => Number(Boolean(a.t.reconciled)) - Number(Boolean(b.t.reconciled)) || a.far - b.far || a.days - b.days || a.t.id - b.t.id)
      .map(o => o.t);
  }, [free, row, search, tolerance, money]);
  const sum = pickedSum(picked);
  const rest = fin(row.amount).subtract(sum);
  const fits = picked.length > 0 && Math.abs(rest.toNumber()) < tolerance;
  const isPicked = (t: TreasuryTxCandidate) => picked.some(p => candidateKey(p) === candidateKey(t));
  const toggle = (t: TreasuryTxCandidate) => setPicked(prev => (isPicked(t) ? prev.filter(p => candidateKey(p) !== candidateKey(t)) : [...prev, t]));

  return (
    <section ref={panel} aria-label="انتخاب دستی تراکنش" className="p-3 rounded-2xl border-2 border-teal-300 dark:border-teal-700 bg-teal-50/40 dark:bg-teal-950/20 text-xs space-y-2.5">
      <div className="flex items-start justify-between gap-3">
        <p className="leading-6 text-slate-700 dark:text-slate-200">
          <strong>این {row.type === 'receipt' ? 'واریز' : 'برداشت'} کدام تراکنش برنامه است؟</strong>{' '}
          ردیف {formatPersianNumber(row.rowNo)}، {formatPersianDate(row.date)}، {money(row.amount)}{row.description ? `، ${row.description}` : ''}.
          اگر بانک چند دریافت یا پرداخت را یک‌جا نوشته است، همهٔ آن‌ها را انتخاب کنید.
        </p>
        <button type="button" aria-label="بستن انتخاب دستی" onClick={onClose} className="p-1 text-slate-400 hover:text-slate-600 cursor-pointer"><X size={16} /></button>
      </div>
      <input
        type="text"
        aria-label="جست‌وجو در تراکنش‌های برنامه"
        placeholder="جست‌وجو در شماره، طرف‌حساب، پیگیری یا مبلغ"
        value={search}
        onChange={e => setSearch(e.target.value)}
        className="w-full sm:w-80 px-3 py-1.5 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-xl outline-hidden focus:border-teal-500"
      />
      <ul className="max-h-52 overflow-y-auto divide-y divide-slate-200/70 dark:divide-slate-700/70 bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700">
        {options.length === 0 && <li className="p-3 text-slate-500">تراکنش آزادی در روزهای این صورت‌حساب پیدا نشد.</li>}
        {options.slice(0, LISTED_ROWS).map(t => (
          <li key={candidateKey(t)}>
            <label className={`p-2 flex items-center gap-2.5 ${t.reconciled ? 'opacity-70' : 'cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-750'}`}>
              <input type="checkbox" checked={isPicked(t)} disabled={Boolean(t.reconciled)} onChange={() => toggle(t)} />
              <span className="flex-1">
                <bdi className="font-bold">{t.transactionNumber}</bdi>، {formatPersianDate(t.date)}{t.partyName ? `، ${t.partyName}` : ''}
                {t.trackingNumber ? <span className="text-slate-500">، پیگیری <bdi>{t.trackingNumber}</bdi></span> : null}
                {t.reconciled ? <span className="text-slate-500">، پیش‌تر تطبیق داده شده؛ اول در فهرست تراکنش‌ها تطبیقش را بردارید</span> : null}
              </span>
              <span className="font-bold whitespace-nowrap">{money(t.amount)}</span>
            </label>
          </li>
        ))}
        {options.length > LISTED_ROWS && <li className="p-2 text-slate-500">{formatPersianNumber(options.length - LISTED_ROWS)} تراکنش دیگر هم هست؛ جست‌وجو کنید.</li>}
      </ul>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-slate-600 dark:text-slate-300">
          {picked.length === 0 ? 'هنوز چیزی انتخاب نشده است.' : fits ? `جمع انتخاب‌شده ${money(sum.toString())} و با مبلغ بانک برابر است.`
            : `جمع انتخاب‌شده ${money(sum.toString())} است و ${money(rest.abs().toString())} با مبلغ بانک فرق دارد.`}
        </span>
        <button type="button" disabled={!fits} onClick={() => onPick(picked)} className="px-3 py-1.5 font-bold rounded-xl bg-teal-600 hover:bg-teal-500 text-white disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer">همین است</button>
      </div>
    </section>
  );
}
