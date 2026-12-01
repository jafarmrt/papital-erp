import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { FormList } from '../../lib/storefront/storefrontFormContracts';
import { FORM_COMPACT_FIELDS_MAX, formFitsCompact, type FormFieldKind } from '../../lib/storefront/storefrontFormRules';
import { GALLERY_STRIP_MAX, checkedPage, emptySection, type FormSection, type PageSection } from '../../lib/storefront/storefrontPageRules';
import { SectionFields } from '../../components/storefront/pages/SectionFields';
import { FormSectionField } from '../../components/storefront/pages/FormSectionField';

/**
 * Site design piece 14 (docs/roadmap/V12_SITE_DESIGN_START_PLAN.md §10.10): a gallery is a grid or one row of photos, with
 * a button beside its title if the owner wants one (Instagram); a form is drawn in full or «فشرده» (its fields and button
 * in one row), and «فشرده» is only for a short form. A part saved before this piece reads as it did.
 */
const fetchJson = vi.fn();
vi.mock('../../api', () => ({ API_URL: '/api', fetchJson: (...args: unknown[]) => fetchJson(...(args as [])), isAbortError: () => false }));
vi.mock('../../contexts/AuthContext', async () => {
  const actual = await vi.importActual<typeof import('../../contexts/AuthContext')>('../../contexts/AuthContext');
  return { ...actual, useHasPermission: () => true };
});
afterEach(() => {
  cleanup();
  fetchJson.mockReset();
});

const page = (sections: unknown[]) => ({ title: 'گالری', slug: 'gallery', seoTitle: '', seoDescription: '', noindex: false, shareImageAssetId: null, sections });
const check = (sections: unknown[], forPublish = false) => checkedPage(page(sections), { forPublish, baseSlug: null });
const photos = (count: number) => Array.from({ length: count }, (_, i) => ({ assetId: i + 1, alt: `عکس ${i + 1}` }));
const gallery = (over: Record<string, unknown> = {}) => ({ kind: 'gallery', background: 'white', title: 'پاپیتال در شهر', images: photos(3), ...over });
const message = (sections: unknown[]) => check(sections, true).problem?.message.replace('بخش ۱: ', '') ?? null;
const fields = (...kinds: FormFieldKind[]) => kinds.map((kind, i) => ({ kind, id: `f${i}` }));

describe('the gallery and form shapes in the rules', () => {
  it('leaves a gallery or a form saved before as it was (a grid with no button, a full form), so a save alone changes no copy', () => {
    expect(check([gallery()]).page?.sections).toEqual([gallery()]);
    expect(check([{ kind: 'form', background: 'white', formId: 7 }]).page?.sections).toEqual([{ kind: 'form', background: 'white', formId: 7 }]);
    expect(check([gallery()], true).problem).toBeNull();
    expect(emptySection('gallery')).toMatchObject({ layout: 'grid', buttonLabel: '', buttonHref: '' });
    expect(emptySection('form')).toMatchObject({ layout: 'full' });
  });

  it('keeps a row with its button, and refuses a shape nobody made or an unsafe address', () => {
    const strip = gallery({ layout: 'strip', buttonLabel: 'ما در اینستاگرام', buttonHref: 'https://instagram.com/papital' });
    expect(check([strip], true).page?.sections).toEqual([strip]);
    expect(check([gallery({ layout: 'carousel' })]).problem?.code).toBe('STOREFRONT_PAGE_FIELD_INVALID');
    expect(check([gallery({ layout: 3 })]).problem?.code).toBe('STOREFRONT_PAGE_FIELD_INVALID');
    expect(check([gallery({ buttonHref: 'javascript:alert(1)', buttonLabel: 'x' })]).problem?.code).toBe('STOREFRONT_PAGE_LINK_INVALID');
    expect(check([{ kind: 'form', background: 'white', formId: 7, layout: 'row' }]).problem?.code).toBe('STOREFRONT_PAGE_FIELD_INVALID');
    expect(check([{ kind: 'form', background: 'white', formId: 7, layout: 'compact' }]).page?.sections).toEqual([{ kind: 'form', background: 'white', formId: 7, layout: 'compact' }]);
  });

  it('keeps a row of too many photos or half a button off the site, by name', () => {
    expect(message([gallery({ layout: 'strip', images: photos(GALLERY_STRIP_MAX) })])).toBeNull();
    expect(message([gallery({ layout: 'strip', images: photos(GALLERY_STRIP_MAX + 1) })])).toBe('گالری «یک ردیف» حداکثر ۶ عکس می‌گیرد؛ عکس‌ها را کم کنید یا شکل «جدول» را برگزینید.');
    expect(message([gallery({ images: photos(GALLERY_STRIP_MAX + 1) })])).toBeNull();
    expect(message([gallery({ buttonLabel: 'اینستاگرام' })])).toBe('دکمهٔ گالری هم نوشته می‌خواهد و هم پیوند.');
    expect(message([gallery({ buttonHref: '/products' })])).toBe('دکمهٔ گالری هم نوشته می‌خواهد و هم پیوند.');
    // a draft is still saved
    expect(check([gallery({ layout: 'strip', images: photos(GALLERY_STRIP_MAX + 1), buttonLabel: 'x' })]).problem).toBeNull();
  });

  it('calls a form short enough for one row only with two fields at most besides the ticks, none long or a choice', () => {
    expect(FORM_COMPACT_FIELDS_MAX).toBe(2);
    expect(formFitsCompact(fields('mobile', 'consent'))).toBe(true);
    expect(formFitsCompact(fields('shortText', 'email', 'consent', 'consent'))).toBe(true);
    expect(formFitsCompact([])).toBe(true);
    expect(formFitsCompact(fields('shortText', 'email', 'mobile'))).toBe(false);
    for (const kind of ['longText', 'choice', 'choices'] as const) expect(formFitsCompact(fields('mobile', kind)), kind).toBe(false);
  });
});

const NOTHING = { titleOf: () => '', unusable: () => false, remember: () => {} };
function Gallery({ start, seen }: { start: PageSection; seen: (next: PageSection) => void }) {
  const [section, setSection] = useState(start);
  return <SectionFields section={section} name="بخش ۱" disabled={false} assets={NOTHING} options={undefined} onChange={next => { seen(next); setSection(next); }} />;
}

describe('the gallery shape in the page builder', () => {
  it('picks a row or a grid, says how each is drawn, and warns of a row with too many photos', () => {
    const seen = vi.fn<(next: PageSection) => void>();
    render(<QueryClientProvider client={new QueryClient()}><Gallery start={{ ...(gallery({ images: photos(GALLERY_STRIP_MAX + 1) }) as PageSection) }} seen={seen} /></QueryClientProvider>);
    const shape = screen.getByRole('combobox', { name: 'شکل گالری' }) as HTMLSelectElement;
    expect(shape.value).toBe('grid');
    expect([...shape.options].map(option => option.textContent)).toEqual(['جدول', 'یک ردیف']);
    expect(screen.queryByRole('alert')).toBeNull();
    fireEvent.change(shape, { target: { value: 'strip' } });
    expect(seen).toHaveBeenLastCalledWith(expect.objectContaining({ layout: 'strip' }));
    expect(screen.getByRole('alert').textContent).toContain('حداکثر ۶ عکس');
    expect(screen.getByText(/یک ردیف تا ۶ عکس مربع/)).toBeTruthy();
  });

  it('takes the words and address of the button beside the title', () => {
    const seen = vi.fn<(next: PageSection) => void>();
    render(<QueryClientProvider client={new QueryClient()}><Gallery start={gallery() as PageSection} seen={seen} /></QueryClientProvider>);
    fireEvent.change(screen.getByLabelText('نوشتهٔ دکمهٔ کنار عنوان (اختیاری)'), { target: { value: 'ما در اینستاگرام' } });
    const href = screen.getByLabelText('پیوند دکمه') as HTMLInputElement;
    expect(href.dir).toBe('ltr');
    fireEvent.change(href, { target: { value: 'https://instagram.com/papital' } });
    expect(seen).toHaveBeenLastCalledWith(expect.objectContaining({ buttonLabel: 'ما در اینستاگرام', buttonHref: 'https://instagram.com/papital' }));
  });
});

const row = (id: number, title: string, compactFits: boolean) => ({ id, key: `form-${id}`, title, enabled: true, fieldCount: 2, compactFits, updatedAt: '', updatedBy: '', version: 1 });
const LIST: FormList = { data: [row(3, 'خبرم کن', true), row(4, 'تماس با ما', false)], max: 50 };
function showForm(section: FormSection) {
  fetchJson.mockImplementation(async (url: string) => {
    if (url !== '/storefront/forms') throw new Error(`unexpected call ${url}`);
    return LIST;
  });
  const onChange = vi.fn<(next: FormSection) => void>();
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><FormSectionField section={section} onChange={onChange} /></QueryClientProvider>);
  return onChange;
}

describe('the form shape in the page builder', () => {
  it('picks a full or a compact form, a part saved before reading as full', async () => {
    const onChange = showForm({ kind: 'form', background: 'white', formId: 3 });
    await screen.findByRole('option', { name: 'خبرم کن' });
    const shape = screen.getByRole('combobox', { name: 'شکل فرم' }) as HTMLSelectElement;
    expect(shape.value).toBe('full');
    expect([...shape.options].map(option => option.textContent)).toEqual(['کامل', 'فشرده (فیلدها در یک ردیف)']);
    fireEvent.change(shape, { target: { value: 'compact' } });
    expect(onChange).toHaveBeenLastCalledWith({ kind: 'form', background: 'white', formId: 3, layout: 'compact' });
  });

  it('says why a long form is drawn in full whatever its part asks', async () => {
    showForm({ kind: 'form', background: 'white', formId: 4, layout: 'compact' });
    expect((await screen.findByRole('alert')).textContent).toContain('سایت آن را کامل نشان می‌دهد');
    cleanup();
    showForm({ kind: 'form', background: 'white', formId: 3, layout: 'compact' });
    await screen.findByRole('option', { name: 'خبرم کن' });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByText(/شکل فشرده برای فرم کوتاهی مانند «خبرم کن» است/)).toBeTruthy();
  });
});
