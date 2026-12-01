import type { SectionBackground } from './storefrontPageParts.js';
import type { SiteLink } from './storefrontSiteLinks.js';

/**
 * Site design piece 12 (docs/roadmap/V12_SITE_DESIGN_START_PLAN.md §10.8): two parts every page takes, made of cards
 * with a photo of the media library. Nothing here reads the database; the rules are in `storefrontPageCardRules.ts`.
 *
 * - «کاشی‌های عکس‌دار» (`tiles`): 2 to 6 standing photos (4 by 5), each with a name, a short line and a link chosen as in
 *   the menus (a category, a collection, a page, a path of the site with its filters, …), so a tile follows its target
 *   and leads nowhere while the site does not have it. A price shortcut («هدیه تا …») is a tile whose link is a path of
 *   the products list with its price filter.
 * - «گام‌ها» (`steps`): 2 to 4 numbered cards, each with a title, a few lines and, if given, a lying photo (4 by 3).
 *
 * Both may end with one button (its words and a path or https address, as every page part's button).
 */
export const TILE_KINDS = ['tiles', 'steps'] as const;
export type TileKind = typeof TILE_KINDS[number];
export const isTileKind = (value: unknown): value is TileKind => (TILE_KINDS as readonly unknown[]).includes(value);
export const TILE_KIND_TITLES: Readonly<Record<TileKind, string>> = { tiles: 'کاشی‌های عکس‌دار', steps: 'گام‌ها' };

export const TILES_MIN = 2;
export const TILES_MAX = 6;
export const TILE_TEXT_MAX = 80;
export const STEPS_MIN = 2;
export const STEPS_MAX = 4;
/** what the editor says beside each photo: the size the site's frame is made for */
export const TILE_IMAGE_HINT = 'ایستاده، ۱۰۸۰ در ۱۳۵۰';
export const STEP_IMAGE_HINT = 'افقی، ۱۲۰۰ در ۹۰۰';

interface CardBase { background: SectionBackground; hidden?: boolean }
export interface Tile { imageAssetId: number | null; imageAlt: string; title: string; text: string; link: SiteLink | null }
export interface TilesSection extends CardBase { kind: 'tiles'; title: string; buttonLabel: string; buttonHref: string; tiles: Tile[] }
export interface Step { imageAssetId: number | null; imageAlt: string; title: string; text: string }
export interface StepsSection extends CardBase { kind: 'steps'; title: string; buttonLabel: string; buttonHref: string; steps: Step[] }
export type TileSection = TilesSection | StepsSection;
