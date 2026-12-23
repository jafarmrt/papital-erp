import { AlertTriangle, ArrowDownLeft, ArrowUpRight, Check } from 'lucide-react';
import { formatPersianDate, formatPersianNumber } from '../../../utils';
import { candidateKey, type MatchQuality, type ReconcileMatchedRow, type TreasuryTxCandidate } from './bankStatementMatcher';

interface StatementRowsTableProps {
  rows: ReconcileMatchedRow[];
  money: (amount: number | string) => string;
  onPickByHand: (row: ReconcileMatchedRow) => void;
  onAccept: (row: ReconcileMatchedRow, suggestion: TreasuryTxCandidate) => void;
  onTakeOff: (row: ReconcileMatchedRow) => void;
}

const QUALITY_LABELS: Record<Exclude<MatchQuality, 'none'>, string> = {
  recorded: 'پیش‌تر ثبت شده',
  tracking: 'با شماره پیگیری یا چک',
  amount_date: 'با مبلغ و تاریخ',
  manual: 'با انتخاب شما',
};
const actionClass = 'font-bold text-teal-700 dark:text-teal-300 hover:underline cursor-pointer whitespace-nowrap';

/** the statement's lines beside the rows of the program they stand for */
export function StatementRowsTable({ rows, money, onPickByHand, onAccept, onTakeOff }: StatementRowsTableProps) {
  return (
    <div className="max-h-[38vh] overflow-auto border border-slate-200 dark:border-slate-700 rounded-2xl">
      <table className="w-full text-right text-xs">
        <thead className="sticky top-0 z-10 bg-slate-100 dark:bg-slate-750 text-[11px] text-slate-600 dark:text-slate-300">
          <tr>
            <th className="p-2.5 text-center">ردیف</th><th className="p-2.5">نوع</th><th className="p-2.5">تاریخ بانک</th><th className="p-2.5">مبلغ</th>
            <th className="p-2.5">شرح و پیگیری بانک</th><th className="p-2.5">تراکنش برنامه</th><th className="p-2.5">کار</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100 dark:divide-slate-700/60">
          {rows.length === 0 && <tr><td colSpan={7} className="p-8 text-center text-slate-500">ردیفی با این شرایط پیدا نشد.</td></tr>}
          {rows.map(row => {
            const { suggestion } = row;
            const isMatched = row.matched.length > 0;
            const isRecorded = row.matched.some(t => t.reconciled);
            const name = (action: string) => `${action}، ردیف ${formatPersianNumber(row.rowNo)}`;
            return (
              <tr key={row.rowNo} className={isMatched && row.rest === 0 ? 'bg-teal-50/25 dark:bg-teal-950/10' : 'bg-amber-50/25 dark:bg-amber-950/10'}>
                <td className="p-2.5 text-center text-slate-500">{formatPersianNumber(row.rowNo)}</td>
                <td className="p-2.5 whitespace-nowrap">
                  {row.type === 'receipt'
                    ? <span className="inline-flex items-center gap-1 font-bold text-emerald-700 dark:text-emerald-300"><ArrowDownLeft size={12} />واریز</span>
                    : <span className="inline-flex items-center gap-1 font-bold text-rose-700 dark:text-rose-300"><ArrowUpRight size={12} />برداشت</span>}
                </td>
                <td className="p-2.5 whitespace-nowrap">{formatPersianDate(row.date)}</td>
                <td className="p-2.5 font-bold whitespace-nowrap">{money(row.amount)}</td>
                <td className="p-2.5 max-w-[240px]">
                  <div className="truncate" title={row.description}>{row.description || '—'}</div>
                  {row.tracking && <div className="text-[11px] text-slate-500">پیگیری <bdi>{row.tracking}</bdi></div>}
                  {row.chequeNumber && <div className="text-[11px] text-slate-500">چک <bdi>{row.chequeNumber}</bdi></div>}
                </td>
                <td className="p-2.5">
                  {isMatched && row.matchQuality !== 'none' ? (
                    <>
                      {row.matched.map(t => (
                        <div key={candidateKey(t)}><bdi className="font-bold text-teal-700 dark:text-teal-300">{t.transactionNumber}</bdi> <span className="text-slate-600 dark:text-slate-300">{t.partyName || 'طرف‌حساب مشخص‌نشده'}</span></div>
                      ))}
                      <div className="text-[11px] text-slate-500 flex flex-wrap items-center gap-x-1.5">
                        <Check size={11} />{QUALITY_LABELS[row.matchQuality]}
                        {row.dateDiffDays ? `، ${formatPersianNumber(row.dateDiffDays)} روز فاصله` : ''}
                        {row.alreadyReconciled && row.matchQuality !== 'recorded' ? '، پیش‌تر ثبت شده' : ''}
                      </div>
                      {row.rest !== 0 && (
                        <div role="alert" className="text-[11px] leading-5 text-amber-700 dark:text-amber-300">
                          <AlertTriangle size={11} className="inline ml-1" />
                          {money(Math.abs(row.rest))} از مبلغ بانک در این تراکنش‌ها نیست؛ شاید یکی از آن‌ها باطل شده باشد. تطبیق را بردارید و دوباره انتخاب کنید.
                        </div>
                      )}
                    </>
                  ) : (
                    <>
                      <span className="inline-flex items-center gap-1 font-bold text-amber-700 dark:text-amber-300"><AlertTriangle size={12} />در برنامه نیست</span>
                      {suggestion && (
                        <div className="text-[11px] leading-5 text-slate-600 dark:text-slate-300">
                          <bdi>{suggestion.transactionNumber}</bdi> همین مبلغ را دارد ولی شماره‌اش فرق می‌کند (<bdi>{suggestion.trackingNumber || suggestion.chequeNumber}</bdi>).{' '}
                          <button type="button" aria-label={name('همین است')} onClick={() => onAccept(row, suggestion)} className={actionClass}>همین است</button>
                        </div>
                      )}
                    </>
                  )}
                </td>
                <td className="p-2.5">
                  <div className="flex flex-col items-start gap-1">
                    {/* a recorded match is taken off first, so the server never keeps a match that the window no longer shows */}
                    {!isRecorded && <button type="button" aria-label={name('انتخاب دستی')} onClick={() => onPickByHand(row)} className={actionClass}>انتخاب دستی</button>}
                    {isMatched && <button type="button" aria-label={name('برداشتن تطبیق')} onClick={() => onTakeOff(row)} className="font-bold text-rose-700 dark:text-rose-300 hover:underline cursor-pointer whitespace-nowrap">برداشتن تطبیق</button>}
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
