// Site design piece 11 (docs/roadmap/V12_SITE_DESIGN_START_PLAN.md §10.7): «پرسش‌های پرتکرار» as the site keeps and draws
// it: each question a `<details>` that opens its answer, with no script and no structured data for search engines.
import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { sitePageSection } from '../app/lib/pages';
import { PageSections } from '../app/components/PageSections';

const part = (items: unknown, over: Record<string, unknown> = {}) => ({ kind: 'faq', background: 'white', title: 'پرسش‌های پرتکرار', items, ...over });

describe('«پرسش‌های پرتکرار» on the site', () => {
  it('keeps a question only with its answer, as one line of text, at most twelve', () => {
    const kept = sitePageSection(part([
      { question: ' کی\nمی‌رسد؟ ', answer: '<b>سه روز</b>' }, { question: 'بی پاسخ', answer: '‌' }, { question: '', answer: 'بی پرسش' }, 'x',
      ...Array.from({ length: 14 }, (_, i) => ({ question: `پ${i}`, answer: `ج${i}` })),
    ]));
    expect(kept?.kind).toBe('faq');
    const items = kept?.kind === 'faq' ? kept.items : [];
    expect(items[0]).toEqual({ question: 'کی می‌رسد؟', answer: '<b>سه روز</b>' });
    // the first twelve sent are read: three of them were no question
    expect(items).toHaveLength(9);
    // a part with nothing left to ask is no part
    expect(sitePageSection(part([{ question: 'بی پاسخ', answer: '' }]))).toBeNull();
    expect(sitePageSection(part('x'))).toBeNull();
  });

  it('draws each question as a <details> whose summary is the question', () => {
    const section = sitePageSection(part([{ question: 'کی می‌رسد؟', answer: 'سه روز <i>کاری</i>.' }, { question: 'هدیه؟', answer: 'بله.' }]));
    const html = renderToStaticMarkup(createElement(MemoryRouter, null, createElement(PageSections, { sections: section ? [section] : [], shipping: null, header: null })));
    expect(html).toContain('data-page-section="faq"');
    expect(html).toContain('>پرسش‌های پرتکرار</h1>');
    expect(html.match(/<details /g)).toHaveLength(2);
    expect(html).toMatch(/<summary[^>]*><span[^>]*>کی می‌رسد؟<\/span><svg/);
    expect(html).toContain('سه روز &lt;i&gt;کاری&lt;/i&gt;.');
    expect(html).not.toContain('FAQPage');
    expect(html).not.toContain(' open');
  });
});
