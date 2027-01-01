import { useId } from 'react';
import { X } from 'lucide-react';
import { usePersonnelListQuery } from '../../hooks/queries/usePersonnelQueries';
import { readStateOf } from '../../lib/readState';
import { DialogLayer } from '../common/DialogLayer';
import { ReadNotice } from '../common/ListState';
import { SearchableSelect } from '../SearchableSelect';

/** Picks the personnel whose percent and target are written next */
export function SellerPicker({ onPick, onClose }: { onPick: (person: { personnelId: number; fullName: string }) => void; onClose: () => void }) {
  const id = useId();
  const query = usePersonnelListQuery();
  const people = Array.isArray(query.data) ? query.data as Array<{ id: number; fullName: string }> : [];
  return (
    <div role="dialog" aria-modal="true" aria-labelledby={`${id}-title`} className="fixed inset-0 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4 z-50" dir="rtl">
      <DialogLayer onClose={onClose} />
      <div className="bg-white rounded-3xl border border-slate-200 shadow-2xl w-full max-w-md p-5 space-y-3">
        <div className="flex items-center justify-between">
          <h2 id={`${id}-title`} className="text-sm font-black text-slate-900">هدف و پورسانت برای چه کسی؟</h2>
          <button type="button" onClick={onClose} aria-label="بستن" className="p-1.5 hover:bg-slate-200 text-slate-500 rounded-full cursor-pointer"><X className="w-4 h-4" /></button>
        </div>
        <ReadNotice read={readStateOf(query)} title="فهرست پرسنل خوانده نشد" />
        <label htmlFor={`${id}-person`} className="block text-xs font-bold text-slate-700">فروشنده</label>
        <SearchableSelect id={`${id}-person`} options={people.map(person => ({ value: String(person.id), label: person.fullName }))} value="" placeholder="جست‌وجوی نام همکار"
          onChange={value => { const person = people.find(p => String(p.id) === value); if (person) onPick({ personnelId: person.id, fullName: person.fullName }); }} className="w-full text-xs font-bold" />
      </div>
    </div>
  );
}
