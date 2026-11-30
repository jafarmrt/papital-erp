import type { Route } from './+types/brandFont';
import { brandFont } from '../lib/brandFonts.server';

/**
 * A Doran file the owner put on the server (lib/brandFonts.server.ts). The address is outside /fonts/ on purpose: the
 * service worker keeps everything under /fonts/ for good, while this file must change when the final version lands. The
 * browser keeps it a day and then only asks whether it changed.
 */
export async function loader({ params, request }: Route.LoaderArgs) {
  const font = await brandFont(params.file);
  if (!font) throw new Response('پیدا نشد', { status: 404 });
  const headers = {
    'Cache-Control': 'public, max-age=86400',
    ETag: font.etag,
    'X-Content-Type-Options': 'nosniff',
  };
  if (matches(request.headers.get('If-None-Match'), font.etag)) return new Response(null, { status: 304, headers });
  return new Response(new Uint8Array(font.bytes), {
    headers: { ...headers, 'Content-Type': 'font/woff2', 'Content-Length': String(font.bytes.length) },
  });
}

/** If-None-Match as RFC 9110 reads it: `*`, or a list of tags compared weakly (a `W/` before a tag does not count) */
function matches(header: string | null, etag: string): boolean {
  if (!header) return false;
  return header.split(',').some(tag => {
    const value = tag.trim();
    return value === '*' || value.replace(/^W\//, '') === etag;
  });
}
