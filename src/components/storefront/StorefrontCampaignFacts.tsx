import { useId } from 'react';
import { ArrowDown, ArrowUp, Plus, X } from 'lucide-react';
import {
  CAMPAIGN_FACTS_MAX, CAMPAIGN_FACT_TEXT_MAX, CAMPAIGN_FACT_TITLE_MAX, emptyCampaignFact, type CampaignFact,
} from '../../lib/storefront/storefrontCampaignRules';
import { PAGE_ICONS, PAGE_ICON_TITLES, type PageIcon } from '../../lib/storefront/storefrontPageParts';
import { formatPersianNumber } from '../../utils/persianNumber';

/**
 * Site design piece 10 (docs/roadmap/V12_SITE_DESIGN_START_PLAN.md §10.6): a campaign page's «کارت خبر», up to three short
 * cards in one row under the page's top (an icon, a title and a line, such as «آخرین روز سفارش» or «آمادهٔ هدیه می‌رسد»).
 * The page's discount code, when it has one, becomes the last card of the same row.
 */
const field = 'w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-base sm:text-sm';
const label = 'mb-1 block text-xs font-bold text-slate-700';
const iconButton = 'rounded-lg p-2 text-slate-600 hover:bg-slate-100 disabled:opacity-30';

const moved = (list: readonly CampaignFact[], from: number, to: number): CampaignFact[] => {
  const next = [...list];
  const [fact] = next.splice(from, 1);
  next.splice(to, 0, fact);
  return next;
};

export function StorefrontCampaignFacts({ facts, onChange }: { facts: readonly CampaignFact[]; onChange: (next: CampaignFact[]) => void }) {
  const id = useId();
  const patch = (index: number, next: Partial<CampaignFact>) => onChange(facts.map((fact, i) => (i === index ? { ...fact, ...next } : fact)));
  return (
    <fieldset className="space-y-2">
      <legend className={label}>کارت‌های خبر (اختیاری)</legend>
      <p className="text-xs leading-5 text-slate-500">{`تا ${formatPersianNumber(CAMPAIGN_FACTS_MAX)} کارت کوتاه در یک ردیف زیر عنوان صفحه، مانند «آخرین روز سفارش» یا «آمادهٔ هدیه می‌رسد». اگر صفحه کد تخفیف دارد، کد کارت آخر همین ردیف می‌شود.`}</p>
      {facts.length ? (
        <ol className="space-y-2">
          {facts.map((fact, index) => {
            const what = `کارت خبر ${formatPersianNumber(index + 1)}`;
            return (
              // the cards are few and only ever moved by these buttons, so their place names them
              <li key={index} aria-label={what} className="space-y-2 rounded-xl border border-slate-200 bg-white p-3">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-black text-slate-700">{what}</p>
                  <div className="flex items-center">
                    <button type="button" className={iconButton} disabled={index === 0} aria-label={`${what} بالاتر`} onClick={() => onChange(moved(facts, index, index - 1))}><ArrowUp className="h-4 w-4" /></button>
                    <button type="button" className={iconButton} disabled={index === facts.length - 1} aria-label={`${what} پایین‌تر`} onClick={() => onChange(moved(facts, index, index + 1))}><ArrowDown className="h-4 w-4" /></button>
                    <button type="button" className={`${iconButton} text-rose-600`} aria-label={`حذف ${what}`} onClick={() => onChange(facts.filter((_, i) => i !== index))}><X className="h-4 w-4" /></button>
                  </div>
                </div>
                <div className="grid gap-2 sm:grid-cols-3">
                  <div>
                    <label htmlFor={`${id}-${index}-icon`} className={label}>آیکون</label>
                    <select id={`${id}-${index}-icon`} className={field} value={fact.icon} onChange={e => patch(index, { icon: e.target.value as PageIcon })}>
                      {PAGE_ICONS.map(icon => <option key={icon} value={icon}>{PAGE_ICON_TITLES[icon]}</option>)}
                    </select>
                  </div>
                  <div className="sm:col-span-2">
                    <label htmlFor={`${id}-${index}-title`} className={label}>عنوان کارت</label>
                    <input id={`${id}-${index}-title`} className={field} maxLength={CAMPAIGN_FACT_TITLE_MAX} value={fact.title} onChange={e => patch(index, { title: e.target.value })} />
                  </div>
                </div>
                <div>
                  <label htmlFor={`${id}-${index}-text`} className={label}>یک خط زیر عنوان (اختیاری)</label>
                  <input id={`${id}-${index}-text`} className={field} maxLength={CAMPAIGN_FACT_TEXT_MAX} value={fact.text} onChange={e => patch(index, { text: e.target.value })} />
                </div>
              </li>
            );
          })}
        </ol>
      ) : null}
      <button type="button" disabled={facts.length >= CAMPAIGN_FACTS_MAX} onClick={() => onChange([...facts, emptyCampaignFact()])}
        className="inline-flex min-h-11 items-center gap-1 rounded-xl border border-slate-300 bg-white px-3 text-xs font-bold text-slate-700 disabled:opacity-40">
        <Plus className="h-4 w-4" />
        کارت خبر تازه
      </button>
    </fieldset>
  );
}
