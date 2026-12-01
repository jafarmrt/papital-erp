import {
  BUTTON_LABEL_MAX, CARD_TEXT_MAX, CARD_TITLE_MAX, IMAGE_ALT_MAX, SECTION_TITLE_MAX, assetId, fa, isRecord, link, list, onlyKeys, refuse, text,
  type SectionBackground,
} from './storefrontPageParts.js';
import {
  STEPS_MAX, STEPS_MIN, TILES_MAX, TILES_MIN, TILE_KIND_TITLES, TILE_TEXT_MAX, type Step, type Tile, type TileKind, type TileSection,
} from './storefrontPageCardParts.js';
import { checkedSiteLink, siteLinkWords, type SiteLink } from './storefrontSiteLinks.js';
import { isWritten } from './storefrontFormRules.js';

/**
 * Site design piece 12 (docs/roadmap/V12_SITE_DESIGN_START_PLAN.md §10.8): «کاشی‌های عکس‌دار» and «گام‌ها» as they
 * are checked before every write (`storefrontPageCardParts.ts` has their shapes). What makes a part unsafe is refused on
 * every save; what only makes it unfinished is refused when the page is published.
 */
const siteLink = (value: unknown, title: string): SiteLink | null => {
  const checked = checkedSiteLink(value, title);
  return checked.problem === null ? checked.link : refuse(checked.problem, 'STOREFRONT_PAGE_LINK_INVALID');
};

function tileOf(raw: unknown): Tile {
  if (!isRecord(raw)) return refuse('یکی از کاشی‌ها خوانا نیست.', 'STOREFRONT_PAGE_SECTION_INVALID');
  onlyKeys(raw, ['imageAssetId', 'imageAlt', 'title', 'text', 'link'], 'کاشی');
  return {
    imageAssetId: assetId(raw.imageAssetId, 'عکس کاشی'), imageAlt: text(raw.imageAlt ?? '', IMAGE_ALT_MAX, 'متن جایگزین عکس کاشی'),
    title: text(raw.title ?? '', CARD_TITLE_MAX, 'نام کاشی'), text: text(raw.text ?? '', TILE_TEXT_MAX, 'متن کاشی'), link: siteLink(raw.link, 'پیوند کاشی'),
  };
}

function stepOf(raw: unknown): Step {
  if (!isRecord(raw)) return refuse('یکی از گام‌ها خوانا نیست.', 'STOREFRONT_PAGE_SECTION_INVALID');
  onlyKeys(raw, ['imageAssetId', 'imageAlt', 'title', 'text'], 'گام');
  return {
    imageAssetId: assetId(raw.imageAssetId, 'عکس گام'), imageAlt: text(raw.imageAlt ?? '', IMAGE_ALT_MAX, 'متن جایگزین عکس گام'),
    title: text(raw.title ?? '', CARD_TITLE_MAX, 'عنوان گام'), text: text(raw.text ?? '', CARD_TEXT_MAX, 'متن گام'),
  };
}

/** A part of cards from whatever a request carried, rebuilt from its known fields alone */
export function tileSectionOf(raw: Record<string, unknown>, kind: TileKind, background: SectionBackground, keys: (...own: string[]) => void): TileSection {
  const head = () => ({
    title: text(raw.title ?? '', SECTION_TITLE_MAX, 'عنوان بخش'),
    buttonLabel: text(raw.buttonLabel ?? '', BUTTON_LABEL_MAX, 'نوشتهٔ دکمه'), buttonHref: link(raw.buttonHref ?? '', 'پیوند دکمه'),
  });
  if (kind === 'tiles') {
    keys('title', 'buttonLabel', 'buttonHref', 'tiles');
    return { kind, background, ...head(), tiles: list(raw.tiles ?? [], TILES_MAX, 'کاشی‌ها').map(tileOf) };
  }
  keys('title', 'buttonLabel', 'buttonHref', 'steps');
  return { kind, background, ...head(), steps: list(raw.steps ?? [], STEPS_MAX, 'گام‌ها').map(stepOf) };
}

/** Why a part of cards cannot go onto the site yet; null when it is finished */
export function tileUnfinished(section: TileSection): string | null {
  const name = TILE_KIND_TITLES[section.kind];
  const button = Boolean(section.buttonLabel) !== Boolean(section.buttonHref) ? `دکمهٔ بخش «${name}» هم نوشته می‌خواهد و هم پیوند.` : null;
  if (section.kind === 'tiles') {
    if (section.tiles.length < TILES_MIN) return `بخش «${name}» دست‌کم ${fa(TILES_MIN)} کاشی می‌خواهد.`;
    const at = section.tiles.findIndex(tile => tile.imageAssetId === null || !tile.imageAlt || !isWritten(tile.title));
    if (at < 0) return button;
    const tile = section.tiles[at];
    return `کاشی ${fa(at + 1)} ${tile.imageAssetId === null ? 'عکس ندارد' : !tile.imageAlt ? 'متن جایگزین عکس می‌خواهد' : 'نام می‌خواهد'}.`;
  }
  if (section.steps.length < STEPS_MIN) return `بخش «${name}» دست‌کم ${fa(STEPS_MIN)} گام می‌خواهد.`;
  const at = section.steps.findIndex(step => !isWritten(step.title) || (step.imageAssetId !== null && !step.imageAlt));
  if (at < 0) return button;
  return `گام ${fa(at + 1)} ${isWritten(section.steps[at].title) ? 'متن جایگزین عکس می‌خواهد' : 'عنوان می‌خواهد'}.`;
}

/** The images of the media library a part of cards names */
export function tileSectionAssetIds(section: TileSection): number[] {
  const cards: ReadonlyArray<{ imageAssetId: number | null }> = section.kind === 'tiles' ? section.tiles : section.steps;
  return cards.flatMap(card => (card.imageAssetId === null ? [] : [card.imageAssetId]));
}

/** Every link chosen as in the menus that the tiles name, with the words that name it in a message */
export function tileSectionLinks(section: TileSection): Array<{ link: SiteLink; label: string }> {
  return section.kind === 'tiles' ? section.tiles.flatMap((tile, index) => (tile.link ? [{ link: tile.link, label: `کاشی ${fa(index + 1)}` }] : [])) : [];
}

/** A part of cards as the audit row keeps it: each card's words, and where a tile leads */
export function auditTileSection(section: TileSection, max: number): Record<string, unknown> {
  const images = tileSectionAssetIds(section);
  const head = { title: section.title, ...(section.buttonLabel || section.buttonHref ? { button: `${section.buttonLabel} | ${section.buttonHref}`.slice(0, max) } : {}), ...(images.length ? { images } : {}) };
  return section.kind === 'tiles'
    ? { ...head, tiles: section.tiles.map(tile => [tile.title, tile.text, siteLinkWords(tile.link)].filter(Boolean).join(' | ').slice(0, max)) }
    : { ...head, steps: section.steps.map(step => [step.title, step.text].filter(Boolean).join(' | ').slice(0, max)) };
}
