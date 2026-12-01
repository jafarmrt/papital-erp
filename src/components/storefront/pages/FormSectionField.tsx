import { useId } from 'react';
import { useFormListQuery } from '../../../hooks/queries/useStorefrontFormQueries';
import { FORM_LAYOUTS, FORM_LAYOUT_TITLES, type FormSection } from '../../../lib/storefront/storefrontPageRules';
import { FORM_COMPACT_FIELDS_MAX } from '../../../lib/storefront/storefrontFormRules';
import { formatPersianNumber } from '../../../utils/persianNumber';
import { errorMessageOf } from '../../../utils';

/**
 * v12 phase 10f: the «فرم» part of a page: one of «فرم‌های سایت», picked from the list. The site draws the form with
 * its own title and words; the part shows only while that form is on the site. Site design piece 14: «فشرده» puts a short
 * form's words on one side and its fields and button in one row on the other (a «خبرم کن» with a mobile number).
 */
const field = 'w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm';
const label = 'block text-xs font-bold text-slate-700 mb-1';
const hint = 'mt-1 text-xs leading-6 text-slate-500';

export function FormSectionField({ section, onChange }: { section: FormSection; onChange: (next: FormSection) => void }) {
  const id = useId();
  const list = useFormListQuery();
  const forms = Array.isArray(list.data?.data) ? list.data.data : [];
  const picked = section.formId === null ? null : forms.find(form => form.id === section.formId) ?? null;
  // the form this part names is not in the list any more (it was removed): the choice says so until another is picked
  const gone = section.formId !== null && list.data !== undefined && picked === null;
  const compact = section.layout === 'compact';
  return (
    <div>
      <label htmlFor={`${id}-form`} className={label}>فرم این بخش</label>
      <select id={`${id}-form`} className={field} value={section.formId ?? ''} onChange={e => onChange({ ...section, formId: e.target.value ? Number(e.target.value) : null })}>
        <option value="">فرمی برگزیده نشده است</option>
        {gone && <option value={section.formId ?? ''}>فرمی که دیگر نیست</option>}
        {forms.map(form => <option key={form.id} value={form.id}>{`${form.title}${form.enabled ? '' : ' (خاموش)'}`}</option>)}
      </select>
      {list.isError && <p role="alert" className="mt-1 text-xs text-rose-700">{errorMessageOf(list.error)}</p>}
      {list.data && forms.length === 0 && <p className={hint}>هنوز فرمی ساخته نشده است؛ نخست در «فرم‌های سایت» یک فرم بسازید.</p>}
      {gone && <p role="alert" className="mt-1 text-xs text-rose-700">فرم این بخش حذف شده است؛ فرم دیگری برگزینید یا این بخش را بردارید.</p>}
      {picked && !picked.enabled && <p className="mt-1 text-xs leading-6 text-amber-800">این فرم خاموش است؛ تا در «فرم‌های سایت» روشن نشود، این بخش روی سایت نمی‌آید.</p>}
      {picked?.enabled && <p className={hint}>سایت این فرم را با عنوان و متن خودش همین‌جا نشان می‌دهد و پاسخ‌ها به «پیام‌های سایت» می‌رود.</p>}
      <label htmlFor={`${id}-layout`} className={`${label} mt-3`}>شکل فرم</label>
      <select id={`${id}-layout`} className={field} value={compact ? 'compact' : 'full'} onChange={e => onChange({ ...section, layout: e.target.value === 'compact' ? 'compact' : 'full' })}>
        {FORM_LAYOUTS.map(layout => <option key={layout} value={layout}>{FORM_LAYOUT_TITLES[layout]}</option>)}
      </select>
      {compact && picked?.compactFits === false
        ? <p role="alert" className="mt-1 text-xs leading-6 text-amber-800">{`این فرم برای شکل فشرده زیاد فیلد دارد؛ سایت آن را کامل نشان می‌دهد. شکل فشرده برای فرمی است که جز «تیک پذیرش» حداکثر ${formatPersianNumber(FORM_COMPACT_FIELDS_MAX)} فیلد کوتاه دارد (نه متن بلند و نه انتخاب).`}</p>
        : <p className={hint}>{`شکل فشرده برای فرم کوتاهی مانند «خبرم کن» است: جز «تیک پذیرش» حداکثر ${formatPersianNumber(FORM_COMPACT_FIELDS_MAX)} فیلد کوتاه، در یک ردیف کنار عنوان فرم.`}</p>}
    </div>
  );
}
