import { useId } from 'react';
import type { AccountCloseOffer } from '../../lib/personnel/personnelAccountClose';

interface PersonnelAccountCloseFieldProps {
  offer: AccountCloseOffer;
  checked: boolean;
  onChange: (close: boolean) => void;
}

/** «حساب کاربری … هم بسته شود»: shown in the personnel form while the status is «قطع همکاری» and the person has a live account */
export function PersonnelAccountCloseField({ offer, checked, onChange }: PersonnelAccountCloseFieldProps) {
  const hintId = useId();
  if (offer.kind === 'none') return null;
  if (offer.kind === 'note') {
    return <p className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-[11px] text-amber-900 leading-5">{offer.text}</p>;
  }
  return (
    <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl">
      <label className="flex items-center gap-2 text-xs font-bold text-slate-800 cursor-pointer">
        <input type="checkbox" checked={checked} onChange={e => onChange(e.target.checked)} aria-describedby={hintId} />
        {offer.label}
      </label>
      <p id={hintId} className="mt-1 text-[11px] text-slate-600 leading-5">{offer.hint}</p>
    </div>
  );
}
