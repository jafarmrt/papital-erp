import { SECTION_TITLE_MAX, assetId, fa, isId, refuse, text, type SectionBackground } from './storefrontPageParts.js';

/**
 * Site design piece 17 (docs/roadmap/V12_SITE_DESIGN_START_PLAN.md §10.13): «فیلم کوتاه», a part every page (and the home
 * page, and a «بستهٔ بخش‌ها») takes. One mp4 video of the media library with a poster image of the library; the site draws
 * the poster until the visitor plays it (nothing of the video is read before), or with «بی‌صدا و پشت سر هم» plays it
 * silently and over again while it is in view, unless the visitor asked for less motion. Only the library's own files: no
 * video or frame of another site is ever embedded. Nothing here reads the database.
 */
export const VIDEO_TITLE = 'فیلم کوتاه';
/** the only kind of file the site serves as a video: every browser plays it */
export const VIDEO_MIME = 'video/mp4';
/** a video of a page is at most this large (bytes) and this long (seconds), so a visitor's phone is not asked for more */
export const VIDEO_MAX_BYTES = 30 * 1024 * 1024;
export const VIDEO_MAX_SECONDS = 60;
export const VIDEO_CAPTION_MAX = 200;
/** what the editor says beside the poster */
export const VIDEO_POSTER_HINT = 'عکسی از کتابخانه با همان شکل فیلم (افقی، ایستاده یا مربع)؛ تا فیلم پخش نشود همین دیده می‌شود.';

export interface VideoSection {
  kind: 'video'; background: SectionBackground; hidden?: boolean;
  title: string; videoAssetId: number | null; posterAssetId: number | null; caption: string; silentLoop: boolean;
}

/** What the library knows of a video, as far as these rules need it */
export interface VideoFacts { kind: string; mimeType: string; sizeBytes: number; durationSeconds: number | null; isDeleted: number }

/** Why a file of the library cannot be the video of a page; null when it can */
export function videoProblem(video: VideoFacts | undefined): string | null {
  if (!video || video.isDeleted !== 0 || video.kind !== 'video') return 'این فیلم دیگر در کتابخانهٔ تصاویر نیست.';
  if (video.mimeType !== VIDEO_MIME) return 'سایت فقط فیلم mp4 را نشان می‌دهد؛ این فیلم را به mp4 برگردانید و دوباره در کتابخانه بگذارید.';
  if (video.sizeBytes > VIDEO_MAX_BYTES) return `این فیلم بزرگ‌تر از ${fa(VIDEO_MAX_BYTES / 1024 / 1024)} مگابایت است؛ آن را کوتاه‌تر یا سبک‌تر کنید.`;
  if (video.durationSeconds !== null && video.durationSeconds > VIDEO_MAX_SECONDS) return `این فیلم بلندتر از ${fa(VIDEO_MAX_SECONDS)} ثانیه است؛ آن را کوتاه‌تر کنید.`;
  return null;
}

/** The part from whatever a request carried, rebuilt from its known fields alone */
export function videoSectionOf(raw: Record<string, unknown>, background: SectionBackground, keys: (...own: string[]) => void): VideoSection {
  keys('title', 'videoAssetId', 'posterAssetId', 'caption', 'silentLoop');
  const silentLoop = raw.silentLoop ?? false;
  if (typeof silentLoop !== 'boolean') return refuse('«بی‌صدا و پشت سر هم» باید روشن یا خاموش باشد.', 'STOREFRONT_PAGE_FIELD_INVALID');
  const raws = raw.videoAssetId ?? null;
  const videoAssetId: number | null = raws === null ? null : isId(raws) ? raws : refuse('«فیلم» باید فیلمی از کتابخانهٔ تصاویر باشد.', 'STOREFRONT_PAGE_IMAGE_INVALID');
  return {
    kind: 'video', background, title: text(raw.title ?? '', SECTION_TITLE_MAX, 'عنوان بخش'),
    videoAssetId, posterAssetId: assetId(raw.posterAssetId, 'پوستر فیلم'),
    caption: text(raw.caption ?? '', VIDEO_CAPTION_MAX, 'نوشتهٔ زیر فیلم'), silentLoop,
  };
}

/** Why the part cannot go onto the site yet; null when it is finished */
export function videoUnfinished(section: VideoSection): string | null {
  if (section.videoAssetId === null) return `بخش «${VIDEO_TITLE}» فیلم ندارد.`;
  return section.posterAssetId === null ? `فیلم بخش «${VIDEO_TITLE}» پوستر می‌خواهد (عکسی که تا پخش فیلم دیده می‌شود).` : null;
}

/** The library files of a part: its video, kept apart from the images (a video is checked and served by its own rules) */
export const videoSectionVideoIds = (section: VideoSection): number[] => (section.videoAssetId === null ? [] : [section.videoAssetId]);

/** The part as the audit row keeps it */
export function auditVideoSection(section: VideoSection): Record<string, unknown> {
  return {
    title: section.title, ...(section.videoAssetId === null ? {} : { video: section.videoAssetId }), ...(section.posterAssetId === null ? {} : { images: [section.posterAssetId] }),
    ...(section.caption ? { caption: section.caption } : {}), silentLoop: section.silentLoop,
  };
}
