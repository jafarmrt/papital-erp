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
  if (request.headers.get('If-None-Match') === font.etag) return new Response(null, { status: 304, headers });
  return new Response(new Uint8Array(font.bytes), { headers: { ...headers, 'Content-Type': 'font/woff2' } });
}
