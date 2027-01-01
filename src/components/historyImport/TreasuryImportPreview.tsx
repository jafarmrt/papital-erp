import { useMemo, useState } from 'react';
import { awaitedReceiptKey, type TreasuryImportResult, type TreasuryImportRowOutcome } from '../../lib/historyImport/treasuryHistoryImport';
import { rowKey, type PersonnelUse, type ResolvedTreasuryRow } from '../../lib/historyImport/treasurySheet';
import { formatPersianCode, formatPersianNumber, formatPersianPrice } from '../../utils';
import { jalaliMonthLabel } from '../../utils/calendarDate';

/**
 * v11 history import, tool 1: the rows of the file after the server's preview (or post): what each becomes and, for a
 * refused or doubtful row, why. A colleague's row can change its use here; a row like one already recorded can be accepted.
 */
interface Props {
  resolved: ResolvedTreasuryRow[];
  result: TreasuryImportResult | null;
  uses: Record<string, PersonnelUse>;
  accepted: ReadonlySet<string>;
  /** the advance accepted on a wages row, by row key */
  advances: Readonly<Record<string, string>>;
  /** the purchase numbers accepted as not yet received on a supplier payment, by row key */
  awaited: Readonly<Record<string, string>>;
  bankTitle: (id: number) => string;
  bankCurrency: (id: number) => string;
  /** a rial amount as the app shows it (rial or toman) */
  amountText: (amount: string) => string;
  onUse: (key: string, use: PersonnelUse) => void;
  onAccept: (key: string, accepted: boolean) => void;
  onAdvance: (key: string, amount: string | null) => void;
  onAwait: (key: string, refs: string | null) => void;
}

const KIND_LABEL: Record<string, string> = { receipt: 'دریافت', payment: 'پرداخت', transfer: 'انتقال', payslip: 'پرداخت فیش حقوق', colleague_expense: 'هزینهٔ پرداختی همکار', credit_purchase: 'خرید نسیه', colleague_purchase: 'خرید با پول همکار' };
export const USE_LABEL: Record<PersonnelUse, string> = { payslip: 'حقوق (از فیش)', advance: 'مساعده', colleague_account: 'حساب جاری همکار (تنخواه یا بازپرداخت)', partner_account: 'حساب جاری شریک (به یورو، با نرخ تسعیر)', other: 'پرداخت دیگر' };

export function TreasuryImportPreview({ resolved, result, uses, accepted, advances, awaited, bankTitle, bankCurrency, amountText, onUse, onAccept, onAdvance, onAwait }: Props) {
  const [onlyProblems, setOnlyProblems] = useState(false);
  // an amount in the currency it is in: rials by the app's setting, any other currency by its own name
  const moneyText = (amount: string, currency: string) => (currency === 'IRR' ? amountText(amount) : formatPersianPrice(amount, currency, 4));
  const outcomeOf = useMemo(() => {
    const map = new Map<string, TreasuryImportResult['rows'][number]>();
    for (const r of result?.rows ?? []) map.set(`${r.sheet}#${r.rowNo}`, r);
    return map;
  }, [result]);
  const shown = resolved.filter(r => {
    if (!onlyProblems) return true;
    const o = outcomeOf.get(rowKey(r.parsed));
    return r.status !== 'ready' || (o && (o.status !== 'ok' || o.notice || o.wages?.notes?.length));
  });

  const statusCell = (r: ResolvedTreasuryRow) => {
    if (r.status === 'skipped') return <span className="text-slate-500">کنار گذاشته شد: {r.reason}</span>;
    if (r.status === 'unresolved') return <span className="text-rose-600 font-bold">{r.reason}</span>;
    const o = outcomeOf.get(rowKey(r.parsed));
    if (!o) return <span className="text-slate-500">پیش‌نمایش نشده</span>;
    if (o.status === 'error') {
      return (
        <div>
          <span role="alert" className="text-rose-600 font-bold">{o.message}</span>
          {wageSplit(r, o)}
          {goodsNotIn(r, o)}
        </div>
      );
    }
    if (o.status === 'duplicate') {
      return (
        <span className="text-amber-700 dark:text-amber-400">
          {o.message}
          <label className="flex items-center gap-1 mt-1 font-bold">
            <input type="checkbox" checked={accepted.has(rowKey(r.parsed))} onChange={e => onAccept(rowKey(r.parsed), e.target.checked)} />
            تکراری نیست، ثبت شود
          </label>
        </span>
      );
    }
    const settled = o.settled?.map(s => `${s.creditPurchase ? '' : 'فاکتور '}${formatPersianCode(s.refNumber)}: ${moneyText(String(s.amount), s.currency)}`).join('، ');
    return (
      <span className="text-emerald-700 dark:text-emerald-400">
        {result?.committed ? `ثبت شد${o.created?.length ? ` (${o.created.map(formatPersianCode).join('، ')})` : ''}` : 'درست است'}
        {o.settlement && (
          <span className="block text-slate-600 dark:text-slate-300">
            برابر با {moneyText(o.settlement.amount, o.settlement.currency)}، با نرخ هر واحد {amountText(o.settlement.rate)}
          </span>
        )}
        {settled && <span className="block text-slate-600 dark:text-slate-300">روی {settled}</span>}
        {o.notice && <span className="block text-amber-700 dark:text-amber-400">{o.notice}</span>}
        {wageSplit(r, o)}
        {goodsNotIn(r, o)}
      </span>
    );
  };

  /** a wages row: the payslips its money goes on, and when it is more than they take, the advance and the tick that accepts it */
  const wageSplit = (r: ResolvedTreasuryRow, o: TreasuryImportRowOutcome) => {
    if (!o.wages) return null;
    const { payslips, advance, notes } = o.wages;
    const hasAdvance = Number(advance) > 0;
    const key = rowKey(r.parsed);
    return (
      <div className="mt-1 space-y-1 font-normal text-slate-700 dark:text-slate-200">
        {payslips.map(p => <span key={p.payrollNumber} className="block">پرداخت فیش {formatPersianCode(p.payrollNumber)} ({p.isEidi ? 'عیدی، ' : ''}{jalaliMonthLabel(p.month)}): {amountText(p.amount)}</span>)}
        {hasAdvance && <span className="block">مساعده: {amountText(advance)}</span>}
        {notes.map(n => <span key={n} className="block text-amber-700 dark:text-amber-400">{n}</span>)}
        {hasAdvance && !result?.committed && (
          <label className="flex items-center gap-1 font-bold">
            <input type="checkbox" checked={advances[key] === advance} onChange={e => onAdvance(key, e.target.checked ? advance : null)} />
            {amountText(advance)} مساعده ثبت شود
          </label>
        )}
      </div>
    );
  };

  /** request 18: a supplier payment whose number has no receipt yet, and the tick that says the goods have not come in */
  const goodsNotIn = (r: ResolvedTreasuryRow, o: TreasuryImportRowOutcome) => {
    if (!o.awaitsReceipt?.refs.length) return null;
    const { refs, amount } = o.awaitsReceipt;
    const key = rowKey(r.parsed);
    return (
      <div className="mt-1 space-y-1 font-normal text-slate-700 dark:text-slate-200">
        {/* on a row still held, what it does name a receipt for is said here; an accepted row says it above */}
        {o.status === 'error' && (o.settled ?? []).map(s => <span key={s.refNumber} className="block">روی {s.creditPurchase ? '' : 'رسید '}{formatPersianCode(s.refNumber)}: {moneyText(String(s.amount), s.currency)}</span>)}
        <span className="block">
          {Number(amount) > 0
            ? `منتظر رسید خرید ${refs.map(ref => formatPersianCode(ref)).join('، ')}: ${amountText(amount)} علی‌الحساب`
            : `رسید خرید ${refs.map(ref => formatPersianCode(ref)).join('، ')} هنوز نیامده و از این پول چیزی برای آن نمی‌ماند`}
        </span>
        {!result?.committed && (
          <label className="flex items-center gap-1 font-bold">
            <input type="checkbox" checked={awaited[key] === awaitedReceiptKey(refs)} onChange={e => onAwait(key, e.target.checked ? awaitedReceiptKey(refs) : null)} />
            کالا هنوز نرسیده؛ علی‌الحساب بماند
          </label>
        )}
      </div>
    );
  };

  const whatCell = (r: ResolvedTreasuryRow) => {
    if (r.status !== 'ready') return r.parsed.typeText;
    const { row } = r;
    if (row.kind === 'transfer') return `انتقال به ${bankTitle(Number(row.toBankAccountId))}`;
    return KIND_LABEL[row.kind] ?? row.kind;
  };

  return (
    <div className="space-y-2">
      <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
        <input type="checkbox" checked={onlyProblems} onChange={e => setOnlyProblems(e.target.checked)} />
        فقط ردیف‌های دارای ایراد یا هشدار
      </label>
      <div className="overflow-x-auto max-h-[55vh]">
        <table className="w-full text-xs text-right">
          <thead className="bg-slate-50 dark:bg-slate-800 text-slate-500 sticky top-0">
            <tr>
              <th className="p-2">برگه و ردیف</th>
              <th className="p-2">تاریخ</th>
              <th className="p-2">از حساب</th>
              <th className="p-2">چه می‌شود</th>
              <th className="p-2">طرف حساب</th>
              <th className="p-2">مبلغ</th>
              <th className="p-2">نتیجه</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-700">
            {shown.map(r => {
              const key = rowKey(r.parsed);
              return (
                <tr key={key} className="align-top">
                  <td className="p-2 whitespace-nowrap">{r.parsed.sheet} — {formatPersianNumber(r.parsed.rowNo)}</td>
                  <td className="p-2 whitespace-nowrap">{formatPersianCode(r.parsed.date)}</td>
                  <td className="p-2">{r.status === 'ready' && r.row.bankAccountId ? bankTitle(r.row.bankAccountId) : r.parsed.bankName}</td>
                  <td className="p-2">
                    {whatCell(r)}
                    {((r.status === 'ready' && r.personnel && r.row.kind !== 'colleague_expense') || (r.status === 'unresolved' && r.personnel)) && (
                      <select aria-label={`کاربرد ردیف ${formatPersianNumber(r.parsed.rowNo)}`} className="block mt-1 rounded border border-slate-200 dark:border-slate-600 bg-white dark:bg-slate-900 text-[11px]"
                        value={uses[key] ?? (r.status !== 'ready' ? 'other' : r.row.kind === 'payslip' ? 'payslip' : r.row.purpose === 'advance' ? 'advance' : r.row.purpose === 'colleague_account' ? 'colleague_account' : 'other')}
                        onChange={e => onUse(key, e.target.value as PersonnelUse)}>
                        {(Object.keys(USE_LABEL) as PersonnelUse[]).map(u => <option key={u} value={u}>{USE_LABEL[u]}</option>)}
                      </select>
                    )}
                  </td>
                  <td className="p-2">{r.parsed.partyName}</td>
                  <td className="p-2 font-bold whitespace-nowrap">{moneyText(r.parsed.amount, r.status === 'ready' && r.row.bankAccountId ? bankCurrency(r.row.bankAccountId) : 'IRR')}</td>
                  <td className="p-2 min-w-[14rem]">{statusCell(r)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
