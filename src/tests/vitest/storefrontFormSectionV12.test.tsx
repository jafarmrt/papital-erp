import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { FormList } from '../../lib/storefront/storefrontFormContracts';
import { PAGE_SECTION_KINDS, SECTION_KIND_TITLES, checkedPage, emptySection, pageFormIds, type FormSection, type PageSection } from '../../lib/storefront/storefrontPageRules';
import { FormSectionField } from '../../components/storefront/pages/FormSectionField';

/**
 * v12 phase 10f, part 3 (docs/roadmap/V12_SITE_NEXT_START_PLAN.md §7.2 «۱۰و»): the «فرم» part of a page: the rules
 * keep it to one thing, the form it names; a part without a form is a draft that cannot go onto the site; and the
 * page builder picks the form from «فرم‌های سایت», saying when the picked form is off or gone. Before part 3 a page
 * had no such part.
 */
const fetchJson = vi.fn();
vi.mock('../../api', () => ({ API_URL: '/api', fetchJson: (...args: unknown[]) => fetchJson(...(args as [])), isAbortError: () => false }));

const row = (id: number, title: string, enabled: boolean) => ({ id, key: `form-${id}`, title, enabled, fieldCount: 2, updatedAt: '', updatedBy: '', version: 1 });
const LIST: FormList = { data: [row(3, 'تماس با ما', true), row(4, 'نظرسنجی', false)], max: 50 };

afterEach(() => {
  cleanup();
  fetchJson.mockReset();
});

function show(section: FormSection, list: FormList | Error = LIST) {
  fetchJson.mockImplementation(async (url: string) => {
    if (url !== '/storefront/forms') throw new Error(`unexpected call ${url}`);
    if (list instanceof Error) throw list;
    return list;
  });
  const onChange = vi.fn<(next: FormSection) => void>();
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><FormSectionField section={section} onChange={onChange} /></QueryClientProvider>);
  return onChange;
}
/** the server's own words for a list it could not give */
const READ_FAILED = 'فهرست فرم‌ها خوانده نشد';
const part = (formId: number | null): FormSection => ({ kind: 'form', background: 'white', formId });
const choice = () => screen.getByRole('combobox', { name: 'فرم این بخش' }) as HTMLSelectElement;
const page = (sections: unknown[]) => ({ title: 'تماس', slug: 'talk', seoTitle: '', seoDescription: '', noindex: false, shareImageAssetId: null, sections });
const checked = (sections: unknown[], forPublish = false) => checkedPage(page(sections), { forPublish, baseSlug: null });

describe('the form part of a page in the rules', () => {
  it('is a part a page can take, new without a form', () => {
    expect(PAGE_SECTION_KINDS).toContain('form');
    expect(SECTION_KIND_TITLES.form).toBe('فرم');
    expect(emptySection('form')).toEqual({ kind: 'form', background: 'white', formId: null, layout: 'full' });
  });

  it('keeps only the form it names, and refuses anything else by name', () => {
    expect(checked([{ kind: 'form', background: 'cream', formId: 7 }]).page?.sections).toEqual([{ kind: 'form', background: 'cream', formId: 7, layout: 'full' }]);
    expect(checked([{ kind: 'form', background: 'white' }]).page?.sections).toEqual([{ kind: 'form', background: 'white', formId: null, layout: 'full' }]);
    for (const formId of ['7', 0, -1, 1.5, {}, [7], true]) expect(checked([{ kind: 'form', background: 'white', formId }]).problem?.code, JSON.stringify(formId)).toBe('STOREFRONT_PAGE_SECTION_INVALID');
    for (const extra of [{ fields: [] }, { html: '<form>' }, { action: 'https://evil.example' }, { title: 'x' }]) {
      expect(checked([{ kind: 'form', background: 'white', formId: 7, ...extra }]).problem?.code, JSON.stringify(extra)).toBe('STOREFRONT_PAGE_FIELD_UNKNOWN');
    }
  });

  it('saves a part without a form as a draft, and names it when the page is to go onto the site', () => {
    expect(checked([{ kind: 'form', background: 'white', formId: null }]).problem).toBeNull();
    const refused = checked([{ kind: 'form', background: 'white', formId: 7 }, { kind: 'form', background: 'white', formId: null }], true).problem;
    expect(refused?.code).toBe('STOREFRONT_PAGE_UNFINISHED');
    expect(refused?.message).toContain('بخش فرم هنوز فرمی ندارد');
    expect(checked([{ kind: 'form', background: 'white', formId: 7 }], true).problem).toBeNull();
  });

  it('lists the forms a page names, each once', () => {
    const sections: PageSection[] = [part(7), { kind: 'button', background: 'white', label: 'x', href: '/x' }, part(null), part(9), part(7)];
    expect(pageFormIds({ sections })).toEqual([7, 9]);
    expect(pageFormIds({ sections: [] })).toEqual([]);
  });
});

describe('the form part of a page in the page builder', () => {
  it('offers the forms of the site by their titles, marking one that is off, and sends the picked one as a number', async () => {
    const onChange = show(part(null));
    await screen.findByRole('option', { name: 'تماس با ما' });
    expect([...choice().options].map(option => option.textContent)).toEqual(['فرمی برگزیده نشده است', 'تماس با ما', 'نظرسنجی (خاموش)']);
    expect(choice().value).toBe('');
    fireEvent.change(choice(), { target: { value: '3' } });
    expect(onChange).toHaveBeenCalledWith({ kind: 'form', background: 'white', formId: 3 });
    fireEvent.change(choice(), { target: { value: '' } });
    expect(onChange).toHaveBeenLastCalledWith({ kind: 'form', background: 'white', formId: null });
  });

  it('says what the site does with a form that is on, and that one that is off is not shown', async () => {
    show(part(3));
    await screen.findByText(/پاسخ‌ها به «پیام‌های سایت» می‌رود/);
    expect(choice().value).toBe('3');
    cleanup();
    show(part(4));
    await screen.findByText(/این فرم خاموش است/);
    expect(screen.queryByText(/پاسخ‌ها به «پیام‌های سایت» می‌رود/)).toBeNull();
  });

  it('says so when the form it names was removed, only once the list has come', async () => {
    show(part(8));
    expect(screen.queryByRole('alert')).toBeNull();
    expect((await screen.findByRole('alert')).textContent).toContain('فرم این بخش حذف شده است');
    expect(choice().value).toBe('8');
    expect([...choice().options].map(option => option.textContent)).toContain('فرمی که دیگر نیست');
  });

  it('points to the forms screen when there is no form, and shows the reason when the list cannot be read', async () => {
    show(part(null), { data: [], max: 50 });
    await screen.findByText(/نخست در «فرم‌های سایت» یک فرم بسازید/);
    cleanup();
    show(part(3), new Error(READ_FAILED));
    expect((await screen.findByRole('alert')).textContent).toContain(READ_FAILED);
    // a list that did not come is no reason to call the picked form removed
    expect(screen.queryByText(/حذف شده است/)).toBeNull();
  });
});
