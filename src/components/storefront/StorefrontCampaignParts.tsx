import { useId } from 'react';
import { CAMPAIGN_LIST_TITLE_MAX } from '../../lib/storefront/storefrontCampaignRules';
import type { CampaignInput, CampaignsView } from '../../lib/storefront/storefrontCampaignContracts';

const field = 'w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-base sm:text-sm';
const label = 'mb-1 block text-xs font-bold text-slate-700';

type Parts = Pick<CampaignInput, 'partsPageId' | 'partsFirst' | 'listTitle'>;

/**
 * Site design piece 11 (docs/roadmap/V12_SITE_DESIGN_START_PLAN.md §10.7): «بخش‌های صفحه‌ساز این صفحه» in the editor of a
 * «صفحهٔ ویژه». The sections are written in «صفحه‌های سایت» as a «بستهٔ بخش‌ها»; here the page names one, says whether
 * the sections stand above or below its list of products, and may give that list a title of its own.
 */
export function StorefrontCampaignParts({ value, blocks, onChange }: {
  value: Parts; blocks: CampaignsView['blocks']; onChange: (next: Parts) => void;
}) {
  const id = useId();
  const chosen = blocks.find(b => b.id === value.partsPageId);
  // a block removed since cannot be: a block a page names is kept; this is a page the list has not caught up with
  const missing = value.partsPageId !== null && !chosen;
  const hint = missing ? 'این بسته دیگر در «صفحه‌های سایت» نیست؛ بستهٔ دیگری برگزینید یا آن را بردارید.'
    : chosen && !chosen.published ? 'این بسته هنوز منتشر نشده و تا انتشار، بخش‌هایش روی این صفحه دیده نمی‌شود.'
      : 'بسته را در «صفحه‌های سایت» با «بستهٔ بخش‌ها» بسازید و منتشر کنید؛ ردیف‌های محصول درون آن، گروه‌های این صفحه می‌شوند.';
  return (
    <fieldset className="grid gap-3 rounded-xl border border-slate-200 bg-white p-3 md:grid-cols-2">
      <legend className="px-1 text-xs font-black text-slate-800">بخش‌های صفحه‌ساز این صفحه (اختیاری)</legend>
      <div>
        <label htmlFor={`${id}-block`} className={label}>بستهٔ بخش‌ها</label>
        <select id={`${id}-block`} className={field} value={value.partsPageId ?? ''} aria-describedby={`${id}-block-hint`}
          onChange={e => onChange({ ...value, partsPageId: e.target.value ? Number(e.target.value) : null })}>
          <option value="">بی بخش</option>
          {missing && <option value={value.partsPageId ?? ''}>بستهٔ حذف‌شده</option>}
          {blocks.map(b => <option key={b.id} value={b.id}>{b.published ? b.title : `${b.title} (منتشرنشده)`}</option>)}
        </select>
        <p id={`${id}-block-hint`} className={`mt-1 text-xs leading-5 ${missing || (chosen && !chosen.published) ? 'font-bold text-amber-700' : 'text-slate-500'}`}>{hint}</p>
      </div>
      <div>
        <label htmlFor={`${id}-list-title`} className={label}>عنوان فهرست محصولات (اختیاری)</label>
        <input id={`${id}-list-title`} className={field} maxLength={CAMPAIGN_LIST_TITLE_MAX} value={value.listTitle} placeholder="محصولات این صفحه"
          onChange={e => onChange({ ...value, listTitle: e.target.value })} />
        <p className="mt-1 text-xs leading-5 text-slate-500">خالی بماند، «محصولات این صفحه» نوشته می‌شود.</p>
      </div>
      <label className="flex min-h-11 items-center gap-2 text-sm text-slate-700 md:col-span-2">
        <input type="checkbox" checked={value.partsFirst} disabled={value.partsPageId === null} onChange={e => onChange({ ...value, partsFirst: e.target.checked })} />
        بخش‌ها بالای فهرست محصولات بیاید
      </label>
    </fieldset>
  );
}
