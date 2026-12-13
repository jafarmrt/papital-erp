import { createHash } from 'node:crypto';

const DATA_URL = /^data:(image\/(?:svg\+xml|png|webp|jpeg));base64,([A-Za-z0-9+/]+={0,2})$/;

/** A short version of an image for its address, so a new logo is fetched at once and an unchanged one stays cached */
export const imageVersion = (dataUrl: string) => (dataUrl ? createHash('sha256').update(dataUrl).digest('hex').slice(0, 12) : '');

/** Width and height of a PNG from its header (no image library); null for any other format or a broken file */
export function pngSize(bytes: Buffer): { width: number; height: number } | null {
  if (bytes.length < 24 || bytes.readUInt32BE(0) !== 0x89504e47 || bytes.toString('latin1', 12, 16) !== 'IHDR') return null;
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

export function decodeDataUrl(dataUrl: string): { type: string; bytes: Buffer } | null {
  const match = DATA_URL.exec(dataUrl);
  return match ? { type: match[1], bytes: Buffer.from(match[2], 'base64') } : null;
}

/**
 * Brand book 3.3: the footer draws the ERP's lapis logo in milk-white through a CSS mask, which follows the picture's
 * transparency. So only a logo that can be transparent is masked: an SVG, or a PNG with an alpha channel (colour types 4
 * and 6) or a transparency chunk (`tRNS`, before the image data) on any other type. A JPEG or WebP, or an opaque PNG,
 * would come out a solid block; the footer draws those as they are, on a small milk-white plate.
 */
export function logoMaskable(logo: string): boolean {
  const image = decodeDataUrl(logo);
  if (!image) return false;
  if (image.type === 'image/svg+xml') return true;
  if (image.type !== 'image/png' || pngSize(image.bytes) === null || image.bytes.length < 26) return false;
  if (image.bytes[25] === 4 || image.bytes[25] === 6) return true;
  // the chunks after the header: length (4), type (4), data, checksum (4)
  for (let at = 8; at + 8 <= image.bytes.length;) {
    const type = image.bytes.toString('latin1', at + 4, at + 8);
    if (type === 'tRNS') return true;
    if (type === 'IDAT' || type === 'IEND') return false;
    at += 12 + image.bytes.readUInt32BE(at);
  }
  return false;
}

/** the brand book's home-screen icon (180px, brand redesign piece D), drawn while the ERP's icon cannot stand in for it */
export const DEFAULT_HOME_SCREEN_ICON = '/apple-touch-icon.png';

/**
 * The phone's home-screen icon: the ERP's icon only when iOS can use it well, a square PNG of at least 180 pixels (the
 * size iOS asks for; it takes no SVG, and a smaller or oblong picture comes out blurred or cropped). Anything else keeps
 * the brand book's own, as `manifest.ts` keeps the shop's app icons.
 */
export function homeScreenIcon(favicon: string): string {
  const image = decodeDataUrl(favicon);
  const size = image?.type === 'image/png' ? pngSize(image.bytes) : null;
  return size && size.width === size.height && size.width >= 180 ? `/brand/favicon?v=${imageVersion(favicon)}` : DEFAULT_HOME_SCREEN_ICON;
}
