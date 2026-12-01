import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import {
  PAGE_SECTION_KINDS, SECTION_KIND_TITLES, VIDEO_MAX_BYTES, VIDEO_MAX_SECONDS, auditVideoSection, checkedPage, emptySection, pageAssetIds, pageVideoIds, videoProblem,
  type VideoSection,
} from '../../lib/storefront/storefrontPageRules';
import type { AssetTitles } from '../../components/storefront/pages/SectionFields';

/**
 * Site design piece 17 (docs/roadmap/V12_SITE_DESIGN_START_PLAN.md §10.13): «فیلم کوتاه», an mp4 of the media library
 * (at most 30 MB and 60 seconds) with a poster image of the library, an optional line under it and «بی‌صدا و پشت سر هم».
 */
let mayViewMedia = true;
vi.mock('../../contexts/AuthContext', async () => {
  const actual = await vi.importActual<typeof import('../../contexts/AuthContext')>('../../contexts/AuthContext');
  return { ...actual, useHasPermission: () => mayViewMedia };
});
vi.mock('../../hooks/queries/useStorefrontPageQueries', () => ({
  PAGE_IMAGE_OPTIONS_PAGE_SIZE: 24,
  usePageImageOptionsQuery: () => ({ data: { data: [], total: 0 }, isLoading: false, isError: false }),
  usePageVideoOptionsQuery: () => ({
    data: { data: [{ id: 31, title: 'کارگاه', section: 'فیلم‌ها', itemCode: '', sizeBytes: 5 * 1024 * 1024, durationSeconds: 24.4, hasThumb: false }], total: 1 },
    isLoading: false, isError: false,
  }),
}));
const { VideoFields } = await import('../../components/storefront/pages/VideoFields');
afterEach(() => { cleanup(); mayViewMedia = true; });

const page = (sections: unknown[]) => ({ title: 'فیلم', slug: 'video', seoTitle: '', seoDescription: '', noindex: false, shareImageAssetId: null, sections });
const check = (sections: unknown[], forPublish = false) => checkedPage(page(sections), { forPublish, baseSlug: null });
const part = (over: Record<string, unknown> = {}) => ({ kind: 'video', background: 'white', title: 'کارگاه', videoAssetId: 31, posterAssetId: 4, caption: '', silentLoop: false, ...over });
const code = (sections: unknown[], forPublish = false) => check(sections, forPublish).problem?.code ?? null;
const facts = (over: Record<string, unknown> = {}) => ({ kind: 'video', mimeType: 'video/mp4', sizeBytes: 1000, durationSeconds: 20, isDeleted: 0, ...over });

describe('the short video part (video)', () => {
  it('is a part every page takes, starts empty, and names its poster as an image and its video apart', () => {
    expect(PAGE_SECTION_KINDS).toContain('video');
    expect(SECTION_KIND_TITLES.video).toBe('فیلم کوتاه');
    expect(emptySection('video')).toEqual({ kind: 'video', background: 'white', title: '', videoAssetId: null, posterAssetId: null, caption: '', silentLoop: false });
    const kept = check([part({ silentLoop: true, caption: 'ساختن یک کاسه' })], true);
    expect(kept.problem).toBeNull();
    expect(kept.page?.sections).toEqual([part({ silentLoop: true, caption: 'ساختن یک کاسه' })]);
    expect(pageAssetIds(kept.page!)).toEqual([4]);
    expect(pageVideoIds(kept.page!)).toEqual([31]);
    expect(auditVideoSection(kept.page!.sections[0] as VideoSection)).toEqual({ title: 'کارگاه', video: 31, images: [4], caption: 'ساختن یک کاسه', silentLoop: true });
  });

  it('may wait for its video and poster in a draft, but goes onto the site with both', () => {
    expect(check([emptySection('video')]).problem).toBeNull();
    expect(code([part({ videoAssetId: null })], true)).toBe('STOREFRONT_PAGE_UNFINISHED');
    expect(check([part({ posterAssetId: null })], true).problem?.message).toContain('پوستر');
  });

  it('refuses a field it does not know, an id that is not one, and silent looping that is not on or off', () => {
    expect(code([part({ url: 'https://example.com/a.mp4' })])).toBe('STOREFRONT_PAGE_FIELD_UNKNOWN');
    expect(code([part({ videoAssetId: '31' })])).toBe('STOREFRONT_PAGE_IMAGE_INVALID');
    expect(code([part({ videoAssetId: 0 })])).toBe('STOREFRONT_PAGE_IMAGE_INVALID');
    expect(code([part({ posterAssetId: 'x' })])).toBe('STOREFRONT_PAGE_IMAGE_INVALID');
    expect(code([part({ silentLoop: 'true' })])).toBe('STOREFRONT_PAGE_FIELD_INVALID');
    expect(code([part({ caption: 'و'.repeat(201) })])).toBe('STOREFRONT_PAGE_FIELD_TOO_LONG');
  });

  it('takes only a live mp4 of the library, at most 30 MB and 60 seconds (a length not yet measured is let through)', () => {
    expect(videoProblem(facts())).toBeNull();
    expect(videoProblem(facts({ sizeBytes: VIDEO_MAX_BYTES, durationSeconds: VIDEO_MAX_SECONDS }))).toBeNull();
    expect(videoProblem(facts({ durationSeconds: null }))).toBeNull();
    expect(videoProblem(facts({ sizeBytes: VIDEO_MAX_BYTES + 1 }))).toContain('مگابایت');
    expect(videoProblem(facts({ durationSeconds: VIDEO_MAX_SECONDS + 0.5 }))).toContain('ثانیه');
    expect(videoProblem(facts({ mimeType: 'video/webm' }))).toContain('mp4');
    expect(videoProblem(facts({ kind: 'image' }))).toContain('نیست');
    expect(videoProblem(facts({ isDeleted: 1 }))).toContain('نیست');
    expect(videoProblem(undefined)).toContain('نیست');
  });
});

function Part({ start, assets, seen }: { start: VideoSection; assets: AssetTitles; seen: (next: VideoSection) => void }) {
  const [section, setSection] = useState(start);
  return <VideoFields section={section} name="بخش ۲" assets={assets} onChange={(next) => { seen(next); setSection(next); }} />;
}
const assets = (over: Partial<AssetTitles> = {}): AssetTitles => ({ titleOf: () => '', unusable: () => false, remember: vi.fn(), ...over });

describe('the short video part in the page builder', () => {
  it('picks a video from the list of those that fit, a poster, a line and silent looping', () => {
    const seen = vi.fn<(next: VideoSection) => void>();
    const remember = vi.fn();
    render(<Part start={emptySection('video') as VideoSection} assets={assets({ remember })} seen={seen} />);
    expect(screen.getByText(/حداکثر ۳۰ مگابایت و ۶۰ ثانیه/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'انتخاب فیلم از کتابخانه، بخش ۲' }));
    const option = screen.getByRole('button', { name: /کارگاه/ });
    expect(option.textContent).toContain('۲۴ ثانیه');
    fireEvent.click(option);
    expect(seen).toHaveBeenLastCalledWith(expect.objectContaining({ videoAssetId: 31 }));
    expect(remember).toHaveBeenCalledWith(31, 'کارگاه');
    fireEvent.change(screen.getByLabelText('نوشتهٔ زیر فیلم (اختیاری)'), { target: { value: 'ساختن یک کاسه' } });
    expect(seen).toHaveBeenLastCalledWith(expect.objectContaining({ caption: 'ساختن یک کاسه' }));
    const loop = screen.getByRole('checkbox', { name: 'بی‌صدا و پشت سر هم' });
    expect(document.getElementById(loop.getAttribute('aria-describedby') ?? '')?.textContent).toContain('حرکت کمتر');
    fireEvent.click(loop);
    expect(seen).toHaveBeenLastCalledWith(expect.objectContaining({ silentLoop: true }));
    fireEvent.click(screen.getByRole('button', { name: 'برداشتن فیلم، بخش ۲' }));
    expect(seen).toHaveBeenLastCalledWith(expect.objectContaining({ videoAssetId: null }));
  });

  it('says why a saved video cannot go onto the site, and offers no new one without the media library permission', () => {
    mayViewMedia = false;
    const video = () => ({ assetId: 31, title: 'کارگاه قدیمی', problem: 'این فیلم بلندتر از ۶۰ ثانیه است؛ آن را کوتاه‌تر کنید.' });
    render(<Part start={part() as VideoSection} assets={assets({ video })} seen={vi.fn()} />);
    expect(screen.getByText('کارگاه قدیمی')).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toContain('بلندتر از ۶۰ ثانیه');
    expect(screen.queryByRole('button', { name: /انتخاب فیلم|عوض کردن فیلم/ })).toBeNull();
    expect(screen.getByText(/برای انتخاب فیلم تازه/)).toBeTruthy();
  });
});
