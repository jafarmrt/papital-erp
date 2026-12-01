import { describe, expect, it } from 'vitest';
import {
  NOTICE_BAR_TEXT_MAX, NOTICE_DELAY_DEFAULT, NOTICE_DELAY_MAX, NOTICE_DELAY_MIN, NOTICE_KIND_TITLES, NOTICE_POPUP_REST_DAYS, NOTICE_POPUP_TEXT_MAX, NOTICE_POPUP_TITLE_MAX,
  NOTICE_STAMP, checkedNotice, emptyNotice, noticeName, noticeState, shownNotice, type NoticeValues,
} from '../../lib/storefront/storefrontNoticeRules';

/**
 * v12 phase 10g (docs/roadmap/V12_SITE_NEXT_START_PLAN.md §7.2 «۱۰ز»): the rules of «اعلان‌های سایت», shared by the
 * server, the ERP screen and the site. Before this phase there was no notice bar and no pop-up. A notice is rebuilt
 * from its known fields; a bar keeps nothing of a pop-up; a pop-up has a button or a code, never both, and never opens
 * in the first seconds; and of each kind the site shows the one notice inside its days whose days began last.
 */
const bar = (over: Partial<NoticeValues> = {}): NoticeValues => ({ ...emptyNotice('bar'), text: 'ارسال رایگان', ...over });
const popup = (over: Partial<NoticeValues> = {}): NoticeValues => ({ ...emptyNotice('popup'), title: 'خوش آمدید', text: 'متن', ...over });
const problemOf = (raw: unknown, forSite = false) => checkedNotice(raw, { forSite }).problem;
const kept = (raw: unknown, forSite = false) => checkedNotice(raw, { forSite }).notice;
const LINK = { kind: 'path' as const, target: '/products', itemId: null, campaignId: null, pageId: null, newsId: null };

describe('a notice of the site as it is kept', () => {
  it('names the two kinds in the owner\'s words and starts each one empty', () => {
    expect(NOTICE_KIND_TITLES).toEqual({ bar: 'نوار اعلان', popup: 'پاپ‌آپ' });
    expect(kept(emptyNotice('bar'))).toEqual(emptyNotice('bar'));
    expect(kept(emptyNotice('popup'))).toEqual({ ...emptyNotice('popup'), delaySeconds: NOTICE_DELAY_DEFAULT });
    expect(NOTICE_BAR_TEXT_MAX).toBe(120);
    expect(NOTICE_DELAY_MIN).toBe(5);
    expect(NOTICE_POPUP_REST_DAYS).toBe(7);
  });

  it('rebuilds a notice from its known fields and refuses any other by name', () => {
    expect(kept({ kind: 'bar', text: '  ارسال   رایگان  ' })).toEqual(bar());
    expect(problemOf({ ...bar(), html: '<b>' })).toMatchObject({ code: 'STOREFRONT_NOTICE_FIELD_UNKNOWN' });
    expect(problemOf({ ...bar(), __proto__: null, constructor: 'x' })).toMatchObject({ code: 'STOREFRONT_NOTICE_FIELD_UNKNOWN' });
    for (const raw of [null, 'bar', [], 7, {}, { kind: 'banner' }]) expect(problemOf(raw), JSON.stringify(raw)).not.toBeNull();
  });

  it('keeps a bar to one safe line of a bounded length', () => {
    expect(kept(bar({ text: 'ا'.repeat(NOTICE_BAR_TEXT_MAX) }))?.text).toHaveLength(NOTICE_BAR_TEXT_MAX);
    expect(problemOf(bar({ text: 'ا'.repeat(NOTICE_BAR_TEXT_MAX + 1) }))).toMatchObject({ field: 'text', code: 'STOREFRONT_NOTICE_TOO_LONG' });
    for (const code of [0x0a, 0x0d, 0x00, 0x1b, 0x202e, 0x2066, 0x2028]) expect(problemOf(bar({ text: `یک${String.fromCharCode(code)}دو` })), code.toString(16)).toMatchObject({ field: 'text' });
    expect(problemOf(bar({ text: `x${String.fromCharCode(0xd800)}` }))).toMatchObject({ field: 'text' });
    // markup is the text it is: kept as written, drawn as text by whoever shows it
    expect(kept(bar({ text: '<script>alert(1)</script>' }))?.text).toBe('<script>alert(1)</script>');
    // a half-space inside a word stays
    expect(kept(bar({ text: `می${String.fromCharCode(0x200c)}رسد` }))?.text).toBe(`می${String.fromCharCode(0x200c)}رسد`);
  });

  it('keeps a bar free of what belongs to a pop-up, saying so', () => {
    expect(problemOf(bar({ title: 'عنوان' }))).toMatchObject({ field: 'title' });
    expect(problemOf(bar({ imageAssetId: 5 }))).toMatchObject({ field: 'imageAssetId' });
    expect(problemOf(bar({ discountCode: 'YALDA' }))).toMatchObject({ field: 'discountCode' });
    expect(problemOf(bar({ scope: 'home' }))).toMatchObject({ field: 'scope' });
    expect(problemOf(bar({ linkLabel: 'بیشتر' }))).toMatchObject({ field: 'linkLabel', code: 'STOREFRONT_NOTICE_LINK_INVALID' });
    // a bar's link may have no words of its own: the line itself is the link
    expect(kept(bar({ link: LINK }))).toMatchObject({ link: LINK, linkLabel: '' });
    expect(kept(bar({ link: LINK, linkLabel: 'بیشتر', color: 'cream' }))).toMatchObject({ linkLabel: 'بیشتر', color: 'cream' });
    expect(problemOf(bar({ color: 'red' as never }))).toMatchObject({ field: 'color' });
  });

  it('gives a pop-up a title, plain lines, and a button or a code but never both', () => {
    expect(kept(popup({ text: ' بند یک \r\n\r\n\r\n\r\n بند دو ' }))?.text).toBe('بند یک\n\nبند دو');
    expect(problemOf(popup({ text: 'ا'.repeat(NOTICE_POPUP_TEXT_MAX + 1) }))).toMatchObject({ field: 'text', code: 'STOREFRONT_NOTICE_TOO_LONG' });
    expect(problemOf(popup({ title: 'ا'.repeat(NOTICE_POPUP_TITLE_MAX + 1) }))).toMatchObject({ field: 'title', code: 'STOREFRONT_NOTICE_TOO_LONG' });
    expect(problemOf(popup({ title: 'یک\nدو' }))).toMatchObject({ field: 'title' });
    expect(kept(popup({ link: LINK, linkLabel: 'دیدن' }))).toMatchObject({ link: LINK, linkLabel: 'دیدن', discountCode: '' });
    expect(problemOf(popup({ link: LINK }))).toMatchObject({ field: 'linkLabel', code: 'STOREFRONT_NOTICE_LINK_INVALID' });
    expect(problemOf(popup({ linkLabel: 'دیدن' }))).toMatchObject({ field: 'link', code: 'STOREFRONT_NOTICE_LINK_INVALID' });
    expect(kept(popup({ discountCode: ' yalda-10 ' }))?.discountCode).toBe('YALDA-10');
    expect(problemOf(popup({ discountCode: 'a b' }))).toMatchObject({ field: 'discountCode', code: 'STOREFRONT_NOTICE_CODE_INVALID' });
    expect(problemOf(popup({ discountCode: 'YALDA', link: LINK, linkLabel: 'دیدن' }))).toMatchObject({ code: 'STOREFRONT_NOTICE_ONE_ACTION' });
    expect(problemOf(popup({ link: { ...LINK, kind: 'url', target: 'javascript:alert(1)' } }))).toMatchObject({ field: 'link', code: 'STOREFRONT_NOTICE_LINK_INVALID' });
    expect(kept(popup({ imageAssetId: 5, scope: 'home' }))).toMatchObject({ imageAssetId: 5, scope: 'home' });
    for (const id of [0, -1, 1.5, '5', {}]) expect(problemOf(popup({ imageAssetId: id as never })), JSON.stringify(id)).toMatchObject({ field: 'imageAssetId' });
  });

  it('never opens a pop-up in the first seconds of a visit, nor after minutes', () => {
    expect(kept(popup({ delaySeconds: NOTICE_DELAY_MIN }))?.delaySeconds).toBe(NOTICE_DELAY_MIN);
    expect(kept(popup({ delaySeconds: NOTICE_DELAY_MAX }))?.delaySeconds).toBe(NOTICE_DELAY_MAX);
    for (const seconds of [0, 4, NOTICE_DELAY_MAX + 1, -8]) expect(problemOf(popup({ delaySeconds: seconds })), String(seconds)).toMatchObject({ field: 'delaySeconds', code: 'STOREFRONT_NOTICE_DELAY_INVALID' });
    for (const seconds of [7.5, Number.NaN, '8']) expect(problemOf(popup({ delaySeconds: seconds as never })), String(seconds)).toMatchObject({ field: 'delaySeconds' });
  });

  it('takes its days as real days in order', () => {
    expect(kept(bar({ startsOn: '2026-11-29', endsOn: '2026-11-29' }))).toMatchObject({ startsOn: '2026-11-29', endsOn: '2026-11-29' });
    expect(problemOf(bar({ startsOn: '2026-11-30', endsOn: '2026-11-29' }))).toMatchObject({ field: 'endsOn', code: 'STOREFRONT_NOTICE_DATE_INVALID' });
    for (const day of ['2026-02-31', '2026-13-01', '1405/09/08', '2026-1-1', 'today']) expect(problemOf(bar({ startsOn: day })), day).toMatchObject({ field: 'startsOn', code: 'STOREFRONT_NOTICE_DATE_INVALID' });
    expect(problemOf(bar({ endsOn: 7 as never }))).toMatchObject({ field: 'endsOn' });
  });

  it('asks a notice that is to be on the site for something to read', () => {
    expect(problemOf(emptyNotice('bar'), true)).toMatchObject({ field: 'text', code: 'STOREFRONT_NOTICE_EMPTY' });
    expect(problemOf(bar({ text: String.fromCharCode(0x200b, 0x200c) }), true)).toMatchObject({ field: 'text', code: 'STOREFRONT_NOTICE_EMPTY' });
    expect(problemOf(popup({ title: '' }), true)).toMatchObject({ field: 'title', code: 'STOREFRONT_NOTICE_EMPTY' });
    expect(problemOf(popup({ text: ' \n ' }), true)).toMatchObject({ field: 'text', code: 'STOREFRONT_NOTICE_EMPTY' });
    expect(problemOf(bar(), true)).toBeNull();
    expect(problemOf(popup(), true)).toBeNull();
  });
});

describe('where a notice stands on a day, and which one the site shows', () => {
  const TODAY = '2026-11-29';
  const row = (id: number, over: Partial<{ kind: 'bar' | 'popup'; enabled: boolean; startsOn: string; endsOn: string }> = {}) => ({ id, kind: 'bar' as const, enabled: true, startsOn: '', endsOn: '', ...over });

  it('is off, waiting, live or ended, both days inclusive', () => {
    expect(noticeState(row(1, { enabled: false, startsOn: TODAY }), TODAY)).toBe('off');
    expect(noticeState(row(1, { startsOn: '2026-11-30' }), TODAY)).toBe('waiting');
    expect(noticeState(row(1, { endsOn: '2026-11-28' }), TODAY)).toBe('ended');
    for (const days of [{}, { startsOn: TODAY }, { endsOn: TODAY }, { startsOn: TODAY, endsOn: TODAY }, { startsOn: '2026-01-01', endsOn: '2027-01-01' }]) expect(noticeState(row(1, days), TODAY), JSON.stringify(days)).toBe('live');
  });

  it('shows, of a kind, the live notice whose days began last, and of two alike the one made later', () => {
    const standing = row(1);
    const fewDays = row(2, { startsOn: '2026-11-27', endsOn: '2026-12-01' });
    const fromToday = row(3, { startsOn: TODAY });
    expect(shownNotice([standing], 'bar', TODAY)?.id).toBe(1);
    expect(shownNotice([standing, fewDays], 'bar', TODAY)?.id).toBe(2);
    expect(shownNotice([fromToday, standing, fewDays], 'bar', TODAY)?.id).toBe(3);
    expect(shownNotice([standing, row(4)], 'bar', TODAY)?.id).toBe(4);
    // the standing one comes back when the days of the other end
    expect(shownNotice([standing, fewDays], 'bar', '2026-12-02')?.id).toBe(1);
    // nothing that is off, waiting or past is shown, and one kind never stands for the other
    expect(shownNotice([row(1, { enabled: false }), row(2, { startsOn: '2026-11-30' }), row(3, { endsOn: '2026-11-28' })], 'bar', TODAY)).toBeNull();
    expect(shownNotice([standing, row(5, { kind: 'popup' })], 'popup', TODAY)?.id).toBe(5);
    expect(shownNotice([standing], 'popup', TODAY)).toBeNull();
    expect(shownNotice([], 'bar', TODAY)).toBeNull();
  });

  it('names a notice in a list by what a visitor reads first, and knows the shape of a stamp', () => {
    expect(noticeName(bar())).toBe('ارسال رایگان');
    expect(noticeName(popup())).toBe('خوش آمدید');
    expect(noticeName(emptyNotice('bar'))).toBe('نوار بی‌متن');
    expect(noticeName(emptyNotice('popup'))).toBe('پاپ‌آپ بی‌عنوان');
    expect(NOTICE_STAMP.test('0123456789abcdef01234567')).toBe(true);
    for (const stamp of ['', '0123456789abcdef0123456', '0123456789ABCDEF01234567', '12']) expect(NOTICE_STAMP.test(stamp), stamp).toBe(false);
  });
});

describe('a bar that counts down (site design piece 10)', () => {
  it('counts down only on a bar with a last day, and a notice saved before has no countdown', () => {
    expect(kept(bar({ endsOn: '2026-12-21', countdown: true }))?.countdown).toBe(true);
    const { countdown: _none, ...before } = bar();
    expect(kept(before)?.countdown).toBe(false);
    expect(problemOf(bar({ countdown: true }))).toMatchObject({ field: 'countdown', code: 'STOREFRONT_NOTICE_COUNTDOWN_INVALID' });
    expect(problemOf(popup({ endsOn: '2026-12-21', countdown: true }))).toMatchObject({ field: 'countdown', code: 'STOREFRONT_NOTICE_COUNTDOWN_INVALID' });
    expect(problemOf({ ...bar({ endsOn: '2026-12-21' }), countdown: 'yes' })).toMatchObject({ field: 'countdown' });
  });
});
