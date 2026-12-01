// Site design piece 14 (docs/roadmap/V12_SITE_DESIGN_START_PLAN.md §10.10): a gallery in one row with a button beside its
// title (Instagram), and a short form drawn «فشرده» (its words on one side, its fields and button in a row on the other).
import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createRoutesStub } from 'react-router';
import { sitePageSection } from '../app/lib/pages';
import { PageSections } from '../app/components/PageSections';

const SHA = (n: number) => String(n).repeat(64).slice(0, 64);
const image = (n: number) => ({ sha256: SHA(n), width: 1080, height: 1080, alt: `عکس ${n}`, thumb: true });
const gallery = (count: number, over: Record<string, unknown> = {}) => ({
  kind: 'gallery', background: 'white', title: 'پاپیتال در شهر', images: Array.from({ length: count }, (_, i) => image((i % 9) + 1)), ...over,
});
const field = (id: string, kind: string, label: string) => ({ id, kind, label, required: kind !== 'consent', help: '', options: kind === 'choice' ? ['یک', 'دو'] : [] });
const form = (fields: unknown[]) => ({
  key: 'notify', title: 'خبرم کن', intro: 'تا رسیدن کالکشن تازه خبرتان می‌کنیم.', submitLabel: 'خبرم کن', successMessage: 'رسید.', stamp: '7'.repeat(32), fields,
});
const SHORT = [field('f1', 'mobile', 'شمارهٔ همراه'), field('f2', 'consent', 'پیامک بفرستید')];
const formPart = (fields: unknown[], over: Record<string, unknown> = {}) => ({ kind: 'form', background: 'white', form: form(fields), layout: 'compact', ...over });
const draw = (raw: unknown[]) => {
  const sections = raw.flatMap(part => sitePageSection(part) ?? []);
  const Stub = createRoutesStub([{ path: '/', Component: () => createElement(PageSections, { sections, shipping: null, header: null, keepHeader: true }) }]);
  return renderToStaticMarkup(createElement(Stub, { initialEntries: ['/'] }));
};

describe('a gallery in one row on the site', () => {
  it('keeps the row to six photos and its button only with a safe address; a gallery of an older ERP is a grid', () => {
    const strip = sitePageSection(gallery(9, { layout: 'strip', buttonLabel: 'ما در اینستاگرام', buttonHref: 'https://instagram.com/papital' }));
    expect(strip?.kind === 'gallery' && [strip.layout, strip.images.length, strip.buttonLabel, strip.buttonHref]).toEqual(['strip', 6, 'ما در اینستاگرام', 'https://instagram.com/papital']);
    const old = sitePageSection(gallery(9));
    expect(old?.kind === 'gallery' && [old.layout, old.images.length, old.buttonLabel, old.buttonHref]).toEqual(['grid', 9, '', '']);
    const bent = sitePageSection(gallery(2, { layout: 'wheel', buttonLabel: 'x', buttonHref: 'javascript:alert(1)' }));
    expect(bent?.kind === 'gallery' && [bent.layout, bent.buttonHref]).toEqual(['grid', '']);
  });

  it('draws one row a phone slides and the keyboard reaches, with the button beside the title', () => {
    const html = draw([gallery(6, { layout: 'strip', buttonLabel: 'ما در اینستاگرام', buttonHref: 'https://instagram.com/papital' })]);
    expect(html).toMatch(/<ul tabindex="0" aria-label="پاپیتال در شهر" class="flex snap-x snap-mandatory [^"]*overflow-x-auto[^"]*lg:grid-cols-6/);
    expect(html.match(/<li class="w-\[42%\] shrink-0 snap-start/g)).toHaveLength(6);
    expect(html).toMatch(/<h2[^>]*>پاپیتال در شهر<\/h2>.*href="https:\/\/instagram.com\/papital"[^>]*>ما در اینستاگرام<\/a>/);
    // the title and the button stand in one line above the photos
    expect(html.indexOf('ما در اینستاگرام')).toBeLessThan(html.indexOf('<ul'));
  });

  it('draws a grid as before, and no button when half of it is missing', () => {
    const html = draw([gallery(3, { buttonLabel: 'ما در اینستاگرام' })]);
    expect(html).toContain('<ul class="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:gap-4">');
    expect(html).not.toContain('ما در اینستاگرام');
    expect(html).not.toContain('tabindex');
  });
});

describe('a compact form on the site', () => {
  it('is compact only for a form of two short fields at most besides the ticks', () => {
    const layoutOf = (raw: unknown) => { const part = sitePageSection(raw); return part?.kind === 'form' ? part.layout : null; };
    expect(layoutOf(formPart(SHORT))).toBe('compact');
    expect(layoutOf(formPart([...SHORT, field('f3', 'email', 'ایمیل')]))).toBe('compact');
    expect(layoutOf(formPart([...SHORT, field('f3', 'email', 'ایمیل'), field('f4', 'shortText', 'نام')]))).toBe('full');
    expect(layoutOf(formPart([field('f1', 'mobile', 'شماره'), field('f3', 'choice', 'موضوع')]))).toBe('full');
    expect(layoutOf(formPart([field('f1', 'longText', 'پیام')]))).toBe('full');
    expect(layoutOf(formPart(SHORT, { layout: 'row' }))).toBe('full');
    expect(layoutOf(formPart(SHORT, { layout: undefined }))).toBe('full');
  });

  it('draws its words beside one row of the fields and the button, the ticks above the row', () => {
    const html = draw([formPart(SHORT)]);
    expect(html).toMatch(/data-form-layout="compact"/);
    expect(html).toMatch(/<h2[^>]*>خبرم کن<\/h2>/);
    const row = html.slice(html.indexOf('data-form-row'));
    expect(row).toMatch(/شمارهٔ همراه.*<button type="submit"/);
    expect(row).not.toContain('پیامک بفرستید');
    expect(html.indexOf('پیامک بفرستید')).toBeLessThan(html.indexOf('data-form-row'));
    // on its own ground: no white box
    expect(html).not.toContain('bg-background p-4');
  });

  it('keeps each box wide enough and the button level with the boxes, whatever is written under a box or on the button', () => {
    const withHelp = [{ ...field('f1', 'mobile', 'شمارهٔ همراه'), help: 'فقط برای خبر کالکشن تازه.' }, field('f2', 'email', 'ایمیل')];
    const html = draw([formPart(withHelp, { form: { ...form(withHelp), submitLabel: 'خبرم کن وقتی کالکشن تازهٔ پاییز رسید' } })]);
    const row = html.slice(html.indexOf('data-form-row'));
    // the boxes wrap onto lines of their own before any is narrower than 12rem (10rem on a computer, so two fit beside the button); they and the button line up at the top
    expect(row).toMatch(/^data-form-row="true" class="flex flex-wrap items-start gap-3"><div class="min-w-0 grow basis-48 lg:basis-40">/);
    expect(row).toMatch(/<button type="submit" class="[^"]*sm:w-auto max-w-full text-center break-words sm:mt-8"[^>]*>خبرم کن وقتی کالکشن تازهٔ پاییز رسید<\/button>/);
    expect(row).toContain('فقط برای خبر کالکشن تازه.');
    // the row is the form's last part, so no gap is left under it
    expect(row.slice(row.indexOf('</button>'))).toMatch(/^<\/button><\/div><\/form>/);
  });

  it('puts the fields on a white box on a deep ground, and draws a long form in full', () => {
    const deep = draw([formPart(SHORT, { background: 'dark' })]);
    expect(deep).toMatch(/<form [^>]*class="space-y-4 rounded-surface bg-background p-4 text-foreground[^"]*" data-tone="light"/);
    const long = draw([formPart([...SHORT, field('f3', 'choice', 'موضوع')])]);
    expect(long).not.toContain('data-form-layout');
    expect(long).not.toContain('data-form-row');
    expect(long).toContain('موضوع');
  });
});
