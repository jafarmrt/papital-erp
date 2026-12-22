import { describe, expect, it } from 'vitest';
import { mediaChangeText, mediaUsesText, type MediaUse } from '../../lib/media/mediaUses';

// v12 (full review fixes, package 6 piece 4): the words that say where the site uses a file of the media library

const home: MediaUse = { kind: 'home', title: 'صفحهٔ اصلی', onSite: true };
const news: MediaUse = { kind: 'news', title: 'نمایشگاه', onSite: true };
const draft: MediaUse = { kind: 'page', title: '', onSite: false };

describe('where the site uses a file', () => {
  it('says nothing for an unused file', () => {
    expect(mediaUsesText([])).toBe('');
    expect(mediaChangeText([], 'delete')).toBe('');
  });

  it('names the places on the site and what the change does there now', () => {
    expect(mediaChangeText([home, news], 'delete')).toBe('این فایل روی سایت است: صفحهٔ اصلی، خبر «نمایشگاه». با حذف، همین حالا از سایت هم برداشته می‌شود.');
    expect(mediaChangeText([home], 'replace')).toBe('این فایل روی سایت است: صفحهٔ اصلی. فایل تازه همین حالا و بی «انتشار» روی سایت دیده می‌شود.');
  });

  it('tells a draft apart, by its kind alone when its name may not be read', () => {
    expect(mediaChangeText([draft], 'delete')).toBe('این فایل در این‌ها، که اکنون روی سایت نیستند، به کار رفته است: یک صفحهٔ سایت. با حذف، از آن‌جا هم برداشته می‌شود.');
    expect(mediaUsesText([home, draft])).toBe('این فایل روی سایت است: صفحهٔ اصلی. در این‌ها هم، که اکنون روی سایت نیستند، به کار رفته است: یک صفحهٔ سایت.');
  });

  it('counts the rest of a long list', () => {
    const many = Array.from({ length: 8 }, (_, i): MediaUse => ({ kind: 'collection', title: `ک${i}`, onSite: true }));
    expect(mediaUsesText(many)).toContain('کالکشن «ک5» و ۲ جای دیگر.');
  });
});
