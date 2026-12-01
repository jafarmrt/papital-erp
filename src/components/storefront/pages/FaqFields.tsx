import { useId } from 'react';
import { ArrowDown, ArrowUp, Plus, X } from 'lucide-react';
import { FAQ_ANSWER_MAX, FAQ_MAX, FAQ_QUESTION_MAX, SECTION_TITLE_MAX, type FaqItem, type FaqSection } from '../../../lib/storefront/storefrontPageRules';
import { formatPersianNumber } from '../../../utils/persianNumber';

/**
 * Site design piece 11 (docs/roadmap/V12_SITE_DESIGN_START_PLAN.md §10.7): the fields of «پرسش‌های پرتکرار», a title and up
 * to twelve questions, each with its answer, in the owner's order. Plain text; on the site each question opens its answer.
 */
const field = 'w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm';
const label = 'block text-xs font-bold text-slate-700 mb-1';
const small = 'inline-flex min-h-9 items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-bold text-slate-700 disabled:opacity-40';
const iconButton = 'rounded-lg p-2 text-slate-600 hover:bg-slate-100 disabled:opacity-30';

const moved = (list: readonly FaqItem[], from: number, to: number): FaqItem[] => {
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
};

export function FaqFields({ section, onChange }: { section: FaqSection; onChange: (next: FaqSection) => void }) {
  const id = useId();
  const patch = (index: number, next: Partial<FaqItem>) => onChange({ ...section, items: section.items.map((item, i) => (i === index ? { ...item, ...next } : item)) });
  return (
    <div className="space-y-3">
      <div>
        <label htmlFor={`${id}-title`} className={label}>عنوان بخش</label>
        <input id={`${id}-title`} className={field} maxLength={SECTION_TITLE_MAX} value={section.title} onChange={e => onChange({ ...section, title: e.target.value })} />
      </div>
      <ol className="space-y-3">
        {section.items.map((item, index) => {
          const what = `پرسش ${formatPersianNumber(index + 1)}`;
          return (
            <li key={index} aria-label={what} className="space-y-2 rounded-xl border border-slate-200 bg-white p-3">
              <div className="flex items-center justify-between">
                <p className="text-xs font-black text-slate-700">{what}</p>
                <div className="flex items-center">
                  <button type="button" className={iconButton} disabled={index === 0} aria-label={`${what} بالاتر`} onClick={() => onChange({ ...section, items: moved(section.items, index, index - 1) })}><ArrowUp className="h-4 w-4" /></button>
                  <button type="button" className={iconButton} disabled={index === section.items.length - 1} aria-label={`${what} پایین‌تر`} onClick={() => onChange({ ...section, items: moved(section.items, index, index + 1) })}><ArrowDown className="h-4 w-4" /></button>
                  <button type="button" className={`${iconButton} text-rose-600`} aria-label={`حذف ${what}`} onClick={() => onChange({ ...section, items: section.items.filter((_, i) => i !== index) })}><X className="h-4 w-4" /></button>
                </div>
              </div>
              <div>
                <label htmlFor={`${id}-q-${index}`} className={label}>متن پرسش</label>
                <input id={`${id}-q-${index}`} className={field} maxLength={FAQ_QUESTION_MAX} value={item.question} onChange={e => patch(index, { question: e.target.value })} />
              </div>
              <div>
                <label htmlFor={`${id}-a-${index}`} className={label}>پاسخ</label>
                {/* one paragraph: a line break is no part of an answer, so the field takes none */}
                <textarea id={`${id}-a-${index}`} className={field} rows={3} maxLength={FAQ_ANSWER_MAX} value={item.answer}
                  onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault(); }}
                  onChange={e => patch(index, { answer: e.target.value.replace(/[\r\n]+/g, ' ') })} />
                <p className="mt-1 text-xs text-slate-500">پاسخ یک بند است و رفتن به خط تازه ندارد.</p>
              </div>
            </li>
          );
        })}
      </ol>
      <button type="button" className={small} disabled={section.items.length >= FAQ_MAX} onClick={() => onChange({ ...section, items: [...section.items, { question: '', answer: '' }] })}>
        <Plus className="h-4 w-4" />پرسش تازه
      </button>
    </div>
  );
}
