import { useId } from 'react';
import { REVIEWS_SECTION_COUNTS, REVIEWS_SECTION_HINT, SECTION_TITLE_MAX, type ReviewsSection } from '../../../lib/storefront/storefrontPageRules';
import { formatPersianNumber } from '../../../utils/persianNumber';

/**
 * Site design piece 18 (docs/roadmap/V12_SITE_DESIGN_START_PLAN.md §10.14): the fields of «نظر خریداران», a title and how
 * many reviews it shows. The reviews themselves are the shop's: accepted on the screen «نظرهای خریداران», never written here.
 */
const field = 'w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm';
const label = 'block text-xs font-bold text-slate-700 mb-1';
const hint = 'text-xs leading-6 text-slate-500';

export function ReviewsFields({ section, onChange }: { section: ReviewsSection; onChange: (next: ReviewsSection) => void }) {
  const id = useId();
  return (
    <div className="space-y-3">
      <p id={`${id}-hint`} className={hint}>{REVIEWS_SECTION_HINT} پذیرفتن یا رد نظرها در «نظرهای خریداران» است.</p>
      <div>
        <label htmlFor={`${id}-title`} className={label}>عنوان بخش (اختیاری)</label>
        <input id={`${id}-title`} className={field} maxLength={SECTION_TITLE_MAX} value={section.title} onChange={e => onChange({ ...section, title: e.target.value })} />
      </div>
      <fieldset aria-describedby={`${id}-hint`}>
        <legend className={label}>شمار نظرها</legend>
        <div className="flex flex-wrap gap-4">
          {REVIEWS_SECTION_COUNTS.map(count => (
            <label key={count} className="inline-flex min-h-9 items-center gap-2 text-sm text-slate-700">
              <input type="radio" name={`${id}-count`} checked={section.count === count} onChange={() => onChange({ ...section, count })} />
              {`${formatPersianNumber(count)} نظر`}
            </label>
          ))}
        </div>
      </fieldset>
    </div>
  );
}
