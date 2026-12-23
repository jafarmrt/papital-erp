import { formatPersianNumber } from '../../utils/persianNumber.js';

/**
 * v12 (full review fixes, package 6): where the site uses a file of the media library, said before the file is deleted or
 * replaced. The site keeps a file by its number, so both reach the site at once, without «انتشار». The list comes from the
 * storefront through a hook (`mediaUsesReader.ts`).
 */
export const MEDIA_USE_KINDS = ['home', 'page', 'block', 'news', 'collection', 'campaign', 'notice', 'product'] as const;
export type MediaUseKind = typeof MEDIA_USE_KINDS[number];

export interface MediaUse {
  kind: MediaUseKind;
  /** the page's, news item's, collection's, … name; '' for one that is not on the site when the caller may not open it */
  title: string;
  /** a visitor may see it there now; false for a draft, or a part of the site that is off or outside its days */
  onSite: boolean;
}

/** 409 code of a delete or a replacement that was not confirmed for a file the site uses */
export const MEDIA_IN_USE = 'MEDIA_IN_USE';

const KIND_TITLES: Readonly<Record<MediaUseKind, string>> = {
  home: 'صفحهٔ اصلی', page: 'صفحهٔ', block: 'بستهٔ بخش‌های', news: 'خبر', collection: 'کالکشن', campaign: 'صفحهٔ ویژهٔ', notice: 'اعلان', product: 'محصول',
};
/** a draft whose name the reader may not see */
const UNNAMED: Readonly<Record<MediaUseKind, string>> = {
  home: 'صفحهٔ اصلی', page: 'یک صفحهٔ سایت', block: 'یک بستهٔ بخش‌ها', news: 'یک خبر', collection: 'یک کالکشن', campaign: 'یک صفحهٔ ویژه', notice: 'یک اعلان', product: 'یک محصول',
};
const NAMED_MAX = 6;

function named(uses: readonly MediaUse[]): string {
  const words = uses.slice(0, NAMED_MAX).map((use) => {
    if (use.kind === 'home') return KIND_TITLES.home;
    return use.title ? `${KIND_TITLES[use.kind]} «${use.title}»` : UNNAMED[use.kind];
  });
  const more = uses.length - words.length;
  return `${words.join('، ')}${more > 0 ? ` و ${formatPersianNumber(more)} جای دیگر` : ''}`;
}

/** Where a file is used, in one or two sentences; '' when nowhere */
export function mediaUsesText(uses: readonly MediaUse[]): string {
  const shown = uses.filter(use => use.onSite);
  const waiting = uses.filter(use => !use.onSite);
  return [
    shown.length > 0 ? `این فایل روی سایت است: ${named(shown)}.` : '',
    waiting.length > 0 ? `${shown.length > 0 ? 'در این‌ها هم، که اکنون روی سایت نیستند، به کار رفته است' : 'این فایل در این‌ها، که اکنون روی سایت نیستند، به کار رفته است'}: ${named(waiting)}.` : '',
  ].filter(Boolean).join(' ');
}

/** What the change does there, added to the question before it */
export function mediaChangeText(uses: readonly MediaUse[], change: 'delete' | 'replace'): string {
  if (uses.length === 0) return '';
  const now = uses.some(use => use.onSite);
  const result = change === 'delete'
    ? (now ? 'با حذف، همین حالا از سایت هم برداشته می‌شود.' : 'با حذف، از آن‌جا هم برداشته می‌شود.')
    : (now ? 'فایل تازه همین حالا و بی «انتشار» روی سایت دیده می‌شود.' : 'فایل تازه در آن‌جا هم می‌آید.');
  return `${mediaUsesText(uses)} ${result}`;
}
