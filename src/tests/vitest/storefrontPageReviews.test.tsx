import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import {
  PAGE_SECTION_KINDS, REVIEWS_SECTION_TITLE, SECTION_KIND_TITLES, auditReviewsSection, checkedPage, emptySection, pageAssetIds, type ReviewsSection,
} from '../../lib/storefront/storefrontPageRules';
import { ReviewsFields } from '../../components/storefront/pages/ReviewsFields';

/**
 * Site design piece 18 (docs/roadmap/V12_SITE_DESIGN_START_PLAN.md §10.14): «نظر خریداران», a part that holds only a title
 * and how many of the shop's newest accepted reviews it shows (three or six); the reviews are never written in it.
 */
afterEach(cleanup);

const page = (sections: unknown[]) => ({ title: 'نظرها', slug: 'reviews', seoTitle: '', seoDescription: '', noindex: false, shareImageAssetId: null, sections });
const check = (sections: unknown[], forPublish = false) => checkedPage(page(sections), { forPublish, baseSlug: null });
const code = (sections: unknown[]) => check(sections).problem?.code ?? null;
const part = (over: Record<string, unknown> = {}) => ({ kind: 'reviews', background: 'white', title: 'نظر خریداران', count: 3, ...over });

describe('the buyers\' reviews part (reviews)', () => {
  it('is a part every page takes, starts with its title and three reviews, and goes onto the site as it is', () => {
    expect(PAGE_SECTION_KINDS).toContain('reviews');
    expect(SECTION_KIND_TITLES.reviews).toBe(REVIEWS_SECTION_TITLE);
    expect(emptySection('reviews')).toEqual({ kind: 'reviews', background: 'white', title: 'نظر خریداران', count: 3 });
    const kept = check([part({ count: 6, background: 'cream' })], true);
    expect(kept.problem).toBeNull();
    expect(kept.page?.sections).toEqual([part({ count: 6, background: 'cream' })]);
    expect(pageAssetIds(kept.page!)).toEqual([]);
    expect(auditReviewsSection(kept.page!.sections[0] as ReviewsSection)).toEqual({ title: 'نظر خریداران', count: 6 });
    // a title may be left empty, and a part with no count shows three
    expect(check([{ kind: 'reviews', background: 'white' }], true).page?.sections).toEqual([{ kind: 'reviews', background: 'white', title: '', count: 3 }]);
  });

  it('refuses a review written into it, a count other than three or six, and a title too long', () => {
    expect(code([part({ reviews: [{ name: 'سارا', stars: 5, text: 'عالی' }] })])).toBe('STOREFRONT_PAGE_FIELD_UNKNOWN');
    expect(code([part({ itemIds: [3] })])).toBe('STOREFRONT_PAGE_FIELD_UNKNOWN');
    for (const count of [0, 4, 12, '3', 3.5]) expect(code([part({ count })])).toBe('STOREFRONT_PAGE_FIELD_INVALID');
    expect(code([part({ title: 'و'.repeat(121) })])).toBe('STOREFRONT_PAGE_FIELD_TOO_LONG');
  });
});

function Part({ start, seen }: { start: ReviewsSection; seen: (next: ReviewsSection) => void }) {
  const [section, setSection] = useState(start);
  return <ReviewsFields section={section} onChange={(next) => { seen(next); setSection(next); }} />;
}

describe('the buyers\' reviews part in the page builder', () => {
  it('takes a title and three or six reviews, and says where the reviews come from and when the part is not shown', () => {
    const seen = vi.fn<(next: ReviewsSection) => void>();
    render(<Part start={emptySection('reviews') as ReviewsSection} seen={seen} />);
    expect(screen.getByText(/کمتر از دو نظر/).textContent).toContain('«نظرهای خریداران»');
    fireEvent.change(screen.getByLabelText('عنوان بخش (اختیاری)'), { target: { value: 'خریداران چه گفته‌اند' } });
    expect(seen).toHaveBeenLastCalledWith(expect.objectContaining({ title: 'خریداران چه گفته‌اند' }));
    const group = screen.getByRole('group', { name: 'شمار نظرها' });
    expect(document.getElementById(group.getAttribute('aria-describedby') ?? '')?.textContent).toContain('نظر خریداران روی سایت باشد');
    expect((screen.getByRole('radio', { name: '۳ نظر' }) as HTMLInputElement).checked).toBe(true);
    fireEvent.click(screen.getByRole('radio', { name: '۶ نظر' }));
    expect(seen).toHaveBeenLastCalledWith(expect.objectContaining({ count: 6 }));
    expect((screen.getByRole('radio', { name: '۶ نظر' }) as HTMLInputElement).checked).toBe(true);
  });
});
