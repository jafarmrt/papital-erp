import type { SectionBackground } from '@erp/storefront/storefrontPageParts';
import { VIDEO_CAPTION_MAX } from '@erp/storefront/storefrontPageVideo';
import { cleanText, pageImage, type SitePageSection } from './pages';

/**
 * Site design piece 17 (docs/roadmap/V12_SITE_DESIGN_START_PLAN.md §10.13): «فیلم کوتاه» as the site keeps it, rebuilt
 * from what it draws: the video by its file key (an mp4 read at `/media/video/<key>.mp4`), its poster, an optional line
 * under it and «بی‌صدا و پشت سر هم». The part goes with its video and its poster, or not at all.
 */
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const SHA256 = /^[0-9a-f]{64}$/;
const size = (value: unknown): number | null => (typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= 20000 ? value : null);

export const VIDEO_FILE = /^[0-9a-f]{64}\.mp4$/;

export function siteVideo(value: Record<string, unknown>, background: SectionBackground, title: string): SitePageSection | null {
  const poster = pageImage(value.poster);
  const raw = value.video;
  if (!poster || !isRecord(raw) || typeof raw.sha256 !== 'string' || !SHA256.test(raw.sha256)) return null;
  return {
    kind: 'video', background, title, caption: cleanText(value.caption, VIDEO_CAPTION_MAX).replace(/\s+/g, ' ').trim(),
    video: { sha256: raw.sha256, width: size(raw.width), height: size(raw.height) }, poster, silentLoop: value.silentLoop === true,
  };
}
