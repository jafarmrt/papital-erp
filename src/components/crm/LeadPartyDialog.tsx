import { useId, useState, type FormEvent } from 'react';
import { LEAD_PARTY_REASON_LABELS } from '../../lib/customers/leadParty';
import type { OpenLeadPartyQuestion } from '../../hooks/crm/useLeadPartyQuestion';
import { phoneNumbersOf } from '../../lib/customers/partyMatch';
import { toPersianDigits } from '../../utils';
import { DialogLayer } from '../common/DialogLayer';

const NEW_PARTY = 'new';
/** Each number apart and as written, left to right inside the Persian line */
const phoneText = (phone: string): string => phoneNumbersOf(phone).map(number => `\u2066${toPersianDigits(number)}\u2069`).join('، ');

/**
 * Full review fixes, package 8: the seller says which party a sales file belongs to. Nothing is chosen beforehand, because
 * the invoice and its debt go to the party picked here.
 */
export function LeadPartyDialog({ question, differences, onAnswer }: Omit<OpenLeadPartyQuestion, 'id'>) {
  const [choice, setChoice] = useState('');
  const titleId = useId();
  const { who, candidates } = question;
  const linked = differences.length > 0;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!choice) return;
    onAnswer(choice === NEW_PARTY ? { choice: 'separate', seenPartyIds: candidates.map(c => c.id) } : { choice: 'same', partyId: Number(choice) });
  };
  const options = [
    ...candidates.map(c => ({
      value: String(c.id),
      title: `${linked ? 'همین' : 'همان'} «${c.name}» است`,
      detail: [c.contactName && c.contactName !== c.name ? toPersianDigits(c.contactName) : '', phoneText(c.phone) || 'بدون تلفن', linked ? '' : LEAD_PARTY_REASON_LABELS[c.by]].filter(Boolean).join(' • '),
    })),
    { value: NEW_PARTY, title: 'مشتری تازه است', detail: 'یک طرف حساب جدا با حساب خودش ساخته می‌شود.' },
  ];
  return (
    <div className="fixed inset-0 z-[90] bg-slate-900/60 flex items-end sm:items-center justify-center p-0 sm:p-4" role="dialog" aria-modal="true" aria-labelledby={titleId}>
      <DialogLayer onClose={() => onAnswer(null)} />
      <form onSubmit={submit} className="bg-white w-full sm:max-w-lg rounded-t-2xl sm:rounded-2xl shadow-xl p-5 space-y-3 max-h-[90vh] overflow-y-auto">
        <h3 id={titleId} className="font-black text-sm text-slate-900">{linked ? 'پیش‌فاکتور به حساب چه کسی برود؟' : 'همان مشتری است یا مشتری تازه؟'}</h3>
        {linked ? (
          <table className="w-full text-xs text-right">
            <thead><tr className="text-slate-500"><th className="py-1 font-medium" /><th className="py-1 font-medium">در پرونده فروش</th><th className="py-1 font-medium">در طرف حساب</th></tr></thead>
            <tbody>
              {differences.map(d => (
                <tr key={d.label} className="border-t border-slate-100"><td className="py-1.5 text-slate-500">{d.label}</td><td className="py-1.5 font-bold">{d.lead}</td><td className="py-1.5 font-bold">{d.party}</td></tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="text-xs text-slate-600">
            پرونده برای «{[who.name, phoneText(who.phone)].filter(Boolean).join('، ')}» است و فقط بخشی از آن با {candidates.length > 1 ? 'این طرف حساب‌ها' : 'این طرف حساب'} یکی است. فاکتور و مانده به حساب کسی می‌رود که این‌جا انتخاب می‌کنید.
          </p>
        )}
        <fieldset className="space-y-2">
          <legend className="sr-only">طرف حساب پرونده</legend>
          {options.map(option => (
            <label key={option.value} className={`flex items-start gap-2.5 p-3 min-h-[44px] rounded-xl border cursor-pointer ${choice === option.value ? 'border-blue-500 bg-blue-50/60' : 'border-slate-200 hover:bg-slate-50'}`}>
              <input type="radio" name="lead-party" value={option.value} checked={choice === option.value} onChange={() => setChoice(option.value)} className="mt-0.5" />
              <span className="space-y-0.5">
                <span className="block text-xs font-bold text-slate-800">{option.title}</span>
                <span className="block text-[11px] text-slate-500">{option.detail}</span>
              </span>
            </label>
          ))}
        </fieldset>
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={() => onAnswer(null)} className="min-h-[44px] px-4 rounded-xl bg-slate-100 text-slate-700 text-xs font-bold cursor-pointer">انصراف</button>
          <button type="submit" disabled={!choice} className="min-h-[44px] px-4 rounded-xl bg-blue-600 text-white text-xs font-bold disabled:opacity-50 cursor-pointer">ادامه</button>
        </div>
      </form>
    </div>
  );
}
