import React from 'react';
import { Link } from 'react-router-dom';
import { useHasPermission } from '../../../contexts/AuthContext';
import { useRialDisplay } from '../../../hooks/useAppCurrency';
import type { FixedAssetOpenVoucher } from '../../../lib/accounting/fixedAssets';
import { voucherListAddress } from '../../../lib/accounting/voucherList';
import { cn, formatPersianCode, formatPersianDate } from '../../../utils';
import { DecimalInput } from '../../common/DecimalInput';
import { ListState } from '../../common/ListState';
import { RialEquivalent } from '../../common/RialEquivalent';

export const fieldClass = 'w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-700 border border-slate-300 dark:border-slate-600 rounded-xl';
export const labelClass = 'block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1';
export const cardClass = 'bg-white dark:bg-slate-800 rounded-2xl border border-slate-200/80 dark:border-slate-700/80 p-4 sm:p-5 shadow-sm';
export const primaryClass = 'px-4 py-2 text-xs font-bold bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl disabled:opacity-50';
export const plainClass = 'px-4 py-2 text-xs font-bold border border-slate-200 dark:border-slate-600 rounded-xl hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50';
export const headClass = 'bg-slate-50 dark:bg-slate-900/40 text-slate-500 dark:text-slate-400';

export const FormError: React.FC<{ text: string }> = ({ text }) => (text ? <p role="alert" className="text-[11px] font-bold leading-6 text-rose-600 dark:text-rose-400">{text}</p> : null);

const STATUS: Record<string, string> = { draft: 'پیش‌نویس', approved: 'تأییدشده', permanent: 'قطعی' };

/** The number of a voucher, a link to it for whoever may open the vouchers, and its state */
export const VoucherNumber: React.FC<{ number: number | null; status?: string | null }> = ({ number, status }) => {
  const mayOpen = useHasPermission('accounting.vouchers');
  if (number === null) return <>—</>;
  const text = formatPersianCode(String(number));
  return (
    <span className="whitespace-nowrap">
      {mayOpen ? <Link to={voucherListAddress({ search: String(number) })} className="font-bold text-indigo-700 dark:text-indigo-300 underline-offset-2 hover:underline">{text}</Link> : text}
      {status && <span className="ms-1 text-[10px] text-slate-500 dark:text-slate-400">({STATUS[status] ?? status})</span>}
    </span>
  );
};

/** A useful life as the accountant says it: years and months */
export interface LifeText { years: string; months: string }
export const lifeTextOf = (months: number): LifeText => ({ years: String(Math.floor(months / 12)), months: String(months % 12) });
export const lifeMonthsOf = (life: LifeText): number => (Number(life.years) || 0) * 12 + (Number(life.months) || 0);

export const LifeField: React.FC<{ id: string; value: LifeText; onChange: (value: LifeText) => void; note?: string }> = ({ id, value, onChange, note }) => (
  <div role="group" aria-labelledby={`${id}-label`}>
    <span id={`${id}-label`} className={labelClass}>عمر مفید *</span>
    <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
      <DecimalInput id={id} aria-label="سال عمر مفید" value={value.years} min={0} max={50} step={1} onValueChange={years => onChange({ ...value, years })} className={cn(fieldClass, 'w-20 text-center')} />
      <span>سال و</span>
      <DecimalInput aria-label="ماه عمر مفید" value={value.months} min={0} max={11} step={1} onValueChange={months => onChange({ ...value, months })} className={cn(fieldClass, 'w-20 text-center')} />
      <span>ماه</span>
    </div>
    {note && <p className="mt-1 text-[11px] leading-5 text-slate-500 dark:text-slate-400">{note}</p>}
  </div>
);

interface PartsProps {
  vouchers: FixedAssetOpenVoucher[];
  read: React.ComponentProps<typeof ListState>['read'];
  /** the amount taken from each chosen voucher, in rials */
  chosen: Record<number, string>;
  onChange: (chosen: Record<number, string>) => void;
  empty: string;
}

/** The vouchers whose money is the cost, or the sale, of one asset: a tick takes all that is left of one, the field less */
export const VoucherParts: React.FC<PartsProps> = ({ vouchers, read, chosen, onChange, empty }) => {
  const rial = useRialDisplay();
  if (vouchers.length === 0) return <ListState read={read} empty={empty} className="text-xs" />;
  const toggle = (v: FixedAssetOpenVoucher, on: boolean) => {
    const { [v.voucherId]: _gone, ...rest } = chosen;
    onChange(on ? { ...rest, [v.voucherId]: String(v.remaining) } : rest);
  };
  return (
    <ul className="max-h-64 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-700 border border-slate-200 dark:border-slate-700 rounded-xl">
      {vouchers.map(v => {
        const isOn = chosen[v.voucherId] !== undefined;
        return (
          <li key={`${v.voucherId}-${v.accountId}`} className="p-2.5 text-xs space-y-2">
            <label className="flex items-start gap-2 cursor-pointer">
              <input type="checkbox" checked={isOn} onChange={e => toggle(v, e.target.checked)} className="mt-1" />
              <span className="flex-1 min-w-0">
                <span className="font-bold">سند {formatPersianCode(String(v.voucherNumber))}، {formatPersianDate(v.date)}</span>
                <span className="block text-slate-500 dark:text-slate-400 break-words">{v.description || v.accountName}</span>
              </span>
              <span className="text-end whitespace-nowrap font-bold">
                {rial.amount(v.remaining)}
                {v.remaining < v.amount && <span className="block font-normal text-[10px] text-slate-500 dark:text-slate-400">مانده از {rial.amount(v.amount)}</span>}
              </span>
            </label>
            {isOn && (
              <div className="ps-6">
                <label htmlFor={`asset-part-${v.voucherId}`} className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">چه اندازه از این سند؟ (ریال)</label>
                <DecimalInput id={`asset-part-${v.voucherId}`} value={chosen[v.voucherId]} min={0} max={v.remaining} onValueChange={amount => onChange({ ...chosen, [v.voucherId]: amount })} className={cn(fieldClass, 'max-w-56')} />
                <RialEquivalent value={chosen[v.voucherId]} />
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
};

export const partsOf = (chosen: Record<number, string>) => Object.entries(chosen).map(([voucherId, amount]) => ({ voucherId: Number(voucherId), amount }));
