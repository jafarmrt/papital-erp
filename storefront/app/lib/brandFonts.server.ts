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

/** where the files live: STOREFRONT_BRAND_FONT_DIR, else beside the site's releases (`storefront.sh` never clears it) */
export function brandFontDir(): string {
  return process.env.STOREFRONT_BRAND_FONT_DIR || '/opt/papital-storefront/brand-fonts';
}

export type BrandFont = { bytes: Buffer; etag: string };

const kept = new Map<string, { key: string; font: BrandFont }>();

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
    if (!info.isFile()) return null;
    const key = `${file}:${info.size}:${info.mtimeMs}`;
    const old = kept.get(name);
    if (old?.key === key) return old.font;
    const bytes = await readFile(file);
    const font = { bytes, etag: `"${createHash('sha256').update(bytes).digest('hex').slice(0, 32)}"` };
    kept.set(name, { key, font });
    return font;
  } catch {
    return null;
  }
}
