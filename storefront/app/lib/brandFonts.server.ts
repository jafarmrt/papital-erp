import { createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';

/**
 * Brand redesign (docs/roadmap/V12_BRAND_REDESIGN_START_PLAN.md §3): the Doran display face of the brand book. Its web
 * licence is the shop's, and this repository is public, so the files are never committed: the owner copies them once into
 * a folder on the server, outside the site's releases, and the site serves them from there. Only these names are served.
 */
export const BRAND_FONT_FILES = [
  'DoranClassicDotsFaNum-Medium.woff2',
  'DoranClassicDotsFaNum-Bold.woff2',
  'DoranClassicDotsFaNum-ExtraBold.woff2',
] as const;

/** where the files live: STOREFRONT_BRAND_FONT_DIR, else the default folder under storefront.sh's SITE_ROOT, which `update` and `rollback` never touch */
export function brandFontDir(): string {
  return process.env.STOREFRONT_BRAND_FONT_DIR || '/opt/papital-storefront/brand-fonts';
}

export type BrandFont = { bytes: Buffer; etag: string };

const kept = new Map<string, { key: string; font: BrandFont }>();
/** files already reported as unreadable, so a fallback the owner did not mean is said once in the log, not per request */
const reported = new Set<string>();

/**
 * One of the known files, or null when the name is not one of them or the file is missing or unreadable (the pages then
 * fall back to Vazirmatn). A file is read again only when its size or time changes, so the owner can swap in the final
 * version without a restart.
 */
export async function brandFont(name: string): Promise<BrandFont | null> {
  if (!(BRAND_FONT_FILES as readonly string[]).includes(name)) return null;
  const file = path.join(brandFontDir(), name);
  try {
    const info = await stat(file);
    if (!info.isFile()) throw Object.assign(new Error('not a file'), { code: 'ENOTFILE' });
    const key = `${file}:${info.size}:${info.mtimeMs}`;
    const old = kept.get(name);
    if (old?.key === key) return old.font;
    const bytes = await readFile(file);
    const font = { bytes, etag: `"${createHash('sha256').update(bytes).digest('hex').slice(0, 32)}"` };
    kept.set(name, { key, font });
    return font;
  } catch (error) {
    // a missing file is the normal state until the owner copies it; anything else (a file only root can read, a folder
    // the service's sandbox hides) is a mistake the owner should see, since the titles quietly fall back to Vazirmatn
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== 'ENOENT' && !reported.has(file)) {
      reported.add(file);
      console.error(`brand font ${file} is not readable (${code ?? 'error'}); titles fall back to Vazirmatn`);
    }
    return null;
  }
}

const WEIGHTS: Record<(typeof BRAND_FONT_FILES)[number], number> = {
  'DoranClassicDotsFaNum-Medium.woff2': 500,
  'DoranClassicDotsFaNum-Bold.woff2': 700,
  'DoranClassicDotsFaNum-ExtraBold.woff2': 800,
};

/**
 * The `@font-face` rules of the Doran files that are on the server now, for a `<style>` in the page's head (root.tsx);
 * '' when none is. A face the page names but the server lacks would be a 404 the browser reports on every page, so a
 * missing file is simply not named: with no file at all the titles are in Vazirmatn, and with only some, a title whose
 * weight is missing takes the nearest Doran face. The address carries the file's version, so a
 * swapped file is fetched again at once rather than after the day the browser keeps it.
 */
export async function brandFontFaces(): Promise<string> {
  const faces = await Promise.all(BRAND_FONT_FILES.map(async name => {
    const font = await brandFont(name);
    return font
      ? `@font-face { font-family: 'Doran'; src: url('/brand-fonts/${name}?v=${font.etag.slice(1, 13)}') format('woff2'); font-weight: ${WEIGHTS[name]}; font-display: swap; }`
      : '';
  }));
  return faces.filter(Boolean).join('\n');
}
