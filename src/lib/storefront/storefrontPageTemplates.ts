import { emptyHomeSection, isHomeSectionKind } from './storefrontHomeParts.js';
import { emptyDoc, type PageSection, type RichNode, type SectionBackground, type SectionKind } from './storefrontPageParts.js';
import type { Step, Tile } from './storefrontPageCardParts.js';

/** A new, empty card of «کاشی‌های عکس‌دار» or «گام‌ها» */
export const emptyTile = (): Tile => ({ imageAssetId: null, imageAlt: '', title: '', text: '', link: null });
export const emptyStep = (): Step => ({ imageAssetId: null, imageAlt: '', title: '', text: '' });

/** A new, empty section of a kind, as the builder adds it */
export function emptySection(kind: SectionKind): PageSection {
  const background: SectionBackground = 'white';
  switch (kind) {
    case 'hero': return { kind, background: 'dark', title: '', text: '', imageAssetId: null, buttonLabel: '', buttonHref: '' };
    case 'text': return { kind, background, doc: emptyDoc() };
    case 'textImage': return { kind, background, title: '', doc: emptyDoc(), imageAssetId: null, imageAlt: '', imageSide: 'right', buttonLabel: '', buttonHref: '' };
    case 'iconCards': return { kind, background, title: '', cards: [{ icon: 'leaf', title: '', text: '' }, { icon: 'handshake', title: '', text: '' }] };
    case 'gallery': return { kind, background, title: '', images: [], layout: 'grid', buttonLabel: '', buttonHref: '' };
    case 'people': return { kind, background, title: '', people: [{ imageAssetId: null, name: '', role: '', contact: '' }] };
    case 'map': return { kind, background, title: '', imageAssetId: null, address: '', neshanUrl: '', baladUrl: '', googleUrl: '' };
    case 'products': return { kind, background, title: '', source: 'items', itemIds: [], collection: '' };
    case 'button': return { kind, background, label: '', href: '' };
    case 'form': return { kind, background, formId: null, layout: 'full' };
    case 'shippingMethods': return { kind, background, title: 'روش‌های ارسال' };
    case 'faq': return { kind, background, title: 'پرسش‌های پرتکرار', items: [{ question: '', answer: '' }] };
    // site design piece 12: as many empty cards as the part needs at least, each to be filled in
    case 'tiles': return { kind, background, title: '', buttonLabel: '', buttonHref: '', tiles: [emptyTile(), emptyTile()] };
    case 'steps': return { kind, background, title: '', buttonLabel: '', buttonHref: '', steps: [emptyStep(), emptyStep(), emptyStep()] };
    // site design piece 13: the photo and its spots are chosen in the editor
    case 'shopPhoto': return { kind, background, title: '', text: '', imageAssetId: null, imageAlt: '', imageSide: 'right', spots: [], buttonLabel: '', buttonHref: '' };
    // site design piece 17: the video and its poster are chosen in the editor
    case 'video': return { kind, background, title: '', videoAssetId: null, posterAssetId: null, caption: '', silentLoop: false };
    // site design piece 18: the reviews themselves come from the shop's accepted ones
    case 'reviews': return { kind, background, title: 'نظر خریداران', count: 3 };
    default: return isHomeSectionKind(kind) ? emptyHomeSection(kind) : { kind: 'text', background, doc: emptyDoc() };
  }
}

const paragraph = (line: string): RichNode => ({ type: 'paragraph', content: [{ type: 'text', text: line }] });
const PLACEHOLDER = 'متن این بخش را اینجا بنویسید.';

/**
 * «شروع از الگو»: the layout of the previous site's pages (the table of start plan §7.1), with their headings and an
 * empty place for every photo and text. Names and contact details of people are never in a template: the repository is
 * public, and the owner writes them in the ERP.
 */
export const PAGE_TEMPLATES = [
  {
    key: 'about' as const,
    title: 'درباره ما',
    sections: (): PageSection[] => [
      { kind: 'hero', background: 'dark', title: 'درباره ما', text: '', imageAssetId: null, buttonLabel: '', buttonHref: '' },
      {
        kind: 'iconCards', background: 'white', title: '',
        // brand book voice: what is true and checkable («بدون کوره»), never «پایدار» or «دوستدار محیط زیست»
        cards: [{ icon: 'leaf', title: 'بدون کوره؛ بدون پلاستیک یک‌بارمصرف', text: '' }, { icon: 'handshake', title: 'تجارت عادلانه', text: '' }],
      },
      { kind: 'textImage', background: 'cream', title: 'تیم پاپیتال', doc: { type: 'doc', content: [paragraph(PLACEHOLDER)] }, imageAssetId: null, imageAlt: '', imageSide: 'left', buttonLabel: '', buttonHref: '' },
      { kind: 'text', background: 'white', doc: { type: 'doc', content: [{ type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'کارگاه‌های آموزشی' }] }, paragraph(PLACEHOLDER)] } },
      { kind: 'gallery', background: 'white', title: '', images: [], layout: 'grid', buttonLabel: '', buttonHref: '' },
      // the shop's sales team (Iran, Europe, England): the owner writes their names and contacts in the ERP, never here
      { kind: 'people', background: 'cream', title: 'تیم فروش', people: [{ imageAssetId: null, name: '', role: '', contact: '' }, { imageAssetId: null, name: '', role: '', contact: '' }, { imageAssetId: null, name: '', role: '', contact: '' }] },
      {
        kind: 'text', background: 'dark',
        doc: { type: 'doc', content: [
          { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'از محصولات ما دیدن کنید' }] }, paragraph(PLACEHOLDER),
          { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'فروشگاه‌های منتخب' }] }, paragraph(PLACEHOLDER),
        ] },
      },
    ],
  },
  {
    key: 'contact' as const,
    title: 'تماس با ما',
    sections: (): PageSection[] => [
      { kind: 'hero', background: 'dark', title: 'تماس با ما', text: '', imageAssetId: null, buttonLabel: '', buttonHref: '' },
      {
        kind: 'iconCards', background: 'white', title: '',
        cards: [{ icon: 'map', title: 'نشانی', text: '' }, { icon: 'clock', title: 'ساعت کاری', text: '' }, { icon: 'mail', title: 'ایمیل', text: '' }, { icon: 'phone', title: 'شماره تماس', text: '' }],
      },
      { kind: 'map', background: 'white', title: 'مسیر کارگاه', imageAssetId: null, address: '', neshanUrl: '', baladUrl: '', googleUrl: '' },
    ],
  },
] as const;
export type PageTemplateKey = typeof PAGE_TEMPLATES[number]['key'];
export const isPageTemplateKey = (value: unknown): value is PageTemplateKey => PAGE_TEMPLATES.some(template => template.key === value);
