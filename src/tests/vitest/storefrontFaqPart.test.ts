import { describe, expect, it } from 'vitest';
import {
  FAQ_ANSWER_MAX, FAQ_MAX, FAQ_QUESTION_MAX, PAGE_SECTION_KINDS, SECTION_KIND_TITLES, checkedPage, emptySection, type FaqSection,
} from '../../lib/storefront/storefrontPageRules';

/**
 * Site design piece 11 (docs/roadmap/V12_SITE_DESIGN_START_PLAN.md §10.7): «پرسش‌های پرتکرار», a part of the page builder
 * any page takes: a title and one to twelve questions, each with its answer, plain text of one line.
 */
const page = (sections: unknown[]) => ({ title: 'پرسش‌ها', slug: 'faq-page', seoTitle: '', seoDescription: '', noindex: false, shareImageAssetId: null, sections });
const check = (sections: unknown[], forPublish = false) => checkedPage(page(sections), { forPublish, baseSlug: null });
const faq = (items: unknown[], over: Record<string, unknown> = {}) => ({ kind: 'faq', background: 'white', title: 'پرسش‌های پرتکرار', items, ...over });
const item = (question = 'کی می‌رسد؟', answer = 'سه روز کاری.') => ({ question, answer });

describe('the FAQ part (faq)', () => {
  it('is a part every page takes, and starts with one empty question', () => {
    expect(PAGE_SECTION_KINDS).toContain('faq');
    expect(SECTION_KIND_TITLES.faq).toBe('پرسش‌های پرتکرار');
    expect(emptySection('faq')).toEqual({ kind: 'faq', background: 'white', title: 'پرسش‌های پرتکرار', items: [{ question: '', answer: '' }] });
    expect(check([emptySection('faq')]).problem).toBeNull();
  });

  it('keeps the questions in the owner\'s order, trimmed', () => {
    const kept = check([faq([item(' یک ', ' پاسخ یک '), item('دو', 'پاسخ دو')])], true);
    expect(kept.problem).toBeNull();
    expect((kept.page?.sections[0] as FaqSection).items).toEqual([item('یک', 'پاسخ یک'), item('دو', 'پاسخ دو')]);
  });

  it('refuses what is no question, too many of them, too long a text and a field of its own', () => {
    expect(check([faq(Array.from({ length: FAQ_MAX }, () => item()))], true).problem).toBeNull();
    expect(check([faq(Array.from({ length: FAQ_MAX + 1 }, () => item()))]).problem?.code).toBe('STOREFRONT_PAGE_TOO_MANY');
    expect(check([faq([item('ب'.repeat(FAQ_QUESTION_MAX + 1))])]).problem?.code).toBe('STOREFRONT_PAGE_FIELD_TOO_LONG');
    expect(check([faq([item('پرسش', 'ب'.repeat(FAQ_ANSWER_MAX + 1))])]).problem?.code).toBe('STOREFRONT_PAGE_FIELD_TOO_LONG');
    expect(check([faq([{ ...item(), html: '<b>' }])]).problem?.code).toBe('STOREFRONT_PAGE_FIELD_UNKNOWN');
    expect(check([faq(['پرسش'])]).problem?.code).toBe('STOREFRONT_PAGE_SECTION_INVALID');
    expect(check([faq([item('پرسش', 'خط یک\nخط دو')])]).problem).not.toBeNull();
    expect(check([faq([item()], { schema: 'FAQPage' })]).problem?.code).toBe('STOREFRONT_PAGE_FIELD_UNKNOWN');
  });

  it('asks for at least one question, each with its answer, only when the page is published', () => {
    for (const half of [faq([]), faq([item(), item('', 'پاسخ')]), faq([item('پرسش', '‌')])]) {
      expect(check([half]).problem).toBeNull();
      expect(check([half], true).problem?.message).toMatch(/پرسش/);
    }
  });
});
