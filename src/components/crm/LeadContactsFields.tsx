import { Plus, Trash2, Users } from 'lucide-react';
import type { ContactPerson } from '../../types';
import { IranianPhoneInput } from '../common';
import { ListState } from '../common/ListState';

const FIELD = 'w-full px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs outline-none focus:border-blue-500 font-medium';

/** The contact people of a sales file, in its window */
export function LeadContactsFields({ contacts, onChange }: { contacts: ContactPerson[] | null | undefined; onChange: (contacts: ContactPerson[]) => void }) {
  const people = Array.isArray(contacts) ? contacts : [];
  const change = (id: ContactPerson['id'], patch: Partial<ContactPerson>) => onChange(people.map(c => (c.id === id ? { ...c, ...patch } : c)));
  return (
    <div className="md:col-span-2 bg-slate-50/80 p-3.5 rounded-xl border border-slate-200/80 space-y-2.5">
      <div className="flex items-center justify-between border-b border-slate-200/60 pb-2">
        <span className="text-xs font-black text-slate-800 flex items-center gap-1.5">
          <Users size={15} className="text-blue-600" />
          افراد مرتبط و مخاطبین این فرصت (نام، سمت و شماره تلفن)
        </span>
        <button
          type="button"
          onClick={() => onChange([...people, { id: Date.now().toString(), name: '', role: 'رابط اصلی', phone: '' }])}
          className="px-2.5 py-1 bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 rounded-lg text-[11px] font-bold transition-all flex items-center gap-1 cursor-pointer"
        >
          <Plus size={13} />
          افزودن فرد جدید
        </button>
      </div>

      {people.length === 0 ? (
        <ListState
          read="local"
          empty={<p className="text-[11px] text-slate-500 italic text-center py-1">هنوز فرد رابط اضافه نشده است. با کلیک بر روی دکمه بالا می‌توانید چندین شخص را ثبت کنید.</p>}
        />
      ) : (
        <div className="space-y-2 max-h-48 overflow-y-auto custom-scrollbar pl-1">
          {people.map((contact, idx) => (
            <div key={contact.id || idx} className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center bg-white p-2 rounded-lg border border-slate-200">
              <div className="sm:col-span-4">
                <input type="text" placeholder="نام و نام خانوادگی فرد" value={contact.name || ''} onChange={(e) => change(contact.id, { name: e.target.value })} className={FIELD} />
              </div>
              <div className="sm:col-span-3">
                <input type="text" placeholder="سمت (مثلا: مدیر خرید)" value={contact.role || ''} onChange={(e) => change(contact.id, { role: e.target.value })} className={FIELD} />
              </div>
              <div className="sm:col-span-4">
                <IranianPhoneInput
                  placeholder="۰۹۱۲۳۴۵۶۷۸۹"
                  label=""
                  showFeedback={false}
                  inputClassName="rounded-lg px-2.5 py-1.5 text-xs"
                  value={contact.phone || ''}
                  onChange={(phone) => change(contact.id, { phone })}
                />
              </div>
              <div className="sm:col-span-1 flex justify-end">
                <button
                  type="button"
                  onClick={() => onChange(people.filter(c => c.id !== contact.id))}
                  className="p-1.5 text-rose-500 hover:bg-rose-50 rounded-lg transition-colors cursor-pointer"
                  title="حذف این مخاطب"
                >
                  <Trash2 size={14} />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
