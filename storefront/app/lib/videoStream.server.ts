import { isPreviewToken, StorefrontApiError } from './api.server';
import { VIDEO_FILE } from './pageVideo';
import { siteEnv } from './site.server';

/**
 * Site design piece 17 (docs/roadmap/V12_SITE_DESIGN_START_PLAN.md §10.13): the video of a «فیلم کوتاه» part, read from
 * the ERP through this server so its key never reaches the browser. The ERP's answer is passed on as it streams, never
 * held in this server's memory (a video is up to 30 MB); the browser's `Range` goes with it, so a player that seeks gets
 * the part it asked for (206) from the ERP's own file. In front of this server, nginx keeps every answer under `/media/`
 * on its disk and answers each later range itself, so a video is read from the ERP about once. Only the wait for the
 * ERP's first answer has a time limit; a slow phone may take longer to read the whole file.
 */
const HEADERS_TIMEOUT_MS = 8000;
const ASKED = ['range', 'if-range', 'if-none-match', 'if-modified-since'] as const;
const PASSED = ['content-length', 'content-range', 'accept-ranges', 'etag', 'last-modified'] as const;

async function erpVideo(path: string, request: Request, extra: Record<string, string>): Promise<Response | null> {
  const { apiUrl, apiKey } = siteEnv();
  const headers: Record<string, string> = { Authorization: `Bearer ${apiKey}`, Accept: 'video/mp4', ...extra };
  for (const name of ASKED) {
    const value = request.headers.get(name);
    if (value && value.length <= 200) headers[name] = value;
  }
  // a visitor who leaves stops the read from the ERP too
  const stop = new AbortController();
  const leave = () => stop.abort();
  request.signal.addEventListener('abort', leave, { once: true });
  const timer = setTimeout(leave, HEADERS_TIMEOUT_MS);
  let res: Response;
  try {
    res = await fetch(`${apiUrl}${path}`, { headers, signal: stop.signal });
  } catch {
    request.signal.removeEventListener('abort', leave);
    throw new StorefrontApiError(503, '/videos');
  } finally {
    clearTimeout(timer);
  }
  if (res.status === 404 || ![200, 206, 304, 416].includes(res.status)) {
    await res.body?.cancel().catch(() => undefined);
    request.signal.removeEventListener('abort', leave);
    if (res.status === 404) return null;
    throw new StorefrontApiError(res.status, '/videos');
  }
  const out = new Headers({ 'Content-Type': 'video/mp4', 'X-Content-Type-Options': 'nosniff' });
  for (const name of PASSED) {
    const value = res.headers.get(name);
    if (value) out.set(name, value);
  }
  return new Response(res.status === 304 ? null : res.body, { status: res.status, headers: out });
}

/** A video of a page on the site; null = no such video */
export async function siteVideoFile(file: string, request: Request): Promise<Response | null> {
  if (!VIDEO_FILE.test(file)) return null;
  const res = await erpVideo(`/videos/${file}`, request, {});
  // a name is the video's content hash, so the browser and any cache may keep it
  res?.headers.set('Cache-Control', 'public, max-age=31536000, immutable');
  return res;
}

/** A video the previewed draft names, under the same key; nothing may keep it */
export async function previewVideoFile(token: string, file: string, request: Request): Promise<Response | null> {
  if (!isPreviewToken(token) || !VIDEO_FILE.test(file)) return null;
  // the key goes in a header, never in the address, so it is in no log of the ERP
  const res = await erpVideo(`/page-preview/videos/${file}`, request, { 'X-Preview-Key': token });
  if (res) {
    res.headers.set('Cache-Control', 'private, no-store');
    res.headers.set('X-Robots-Tag', 'noindex');
    res.headers.set('Referrer-Policy', 'no-referrer');
  }
  return res;
}
