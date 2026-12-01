import fs from 'node:fs/promises';
import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { validate } from '../middleware/validate.js';
import { NotFoundError } from '../errors/customErrors.js';
import { PAGE_PREVIEW_KEY_MAX } from '../lib/storefront/storefrontPageRules.js';
import { contentVideoFile } from '../services/storefront/storefrontPageVideos.js';
import { pagePreviewVideoFile } from '../services/storefront/storefrontPagePreview.service.js';

/**
 * Site design piece 17 (docs/roadmap/V12_SITE_DESIGN_START_PLAN.md §10.13): the videos of «فیلم کوتاه» parts, mounted
 * inside the Storefront API's router (`storefrontApi.routes.ts`), so the site's key, the site switch and the shared read
 * limit stand in front of each. A video is named by its file key and is the library's original mp4; `res.sendFile` answers
 * a `Range` with the part asked for (206), so a player can seek without reading the whole file, and a conditional request
 * with 304. Only a video a page on the site now names (or, under a preview link's key, its draft) is served; any other
 * name is the same 404.
 */
const videoSchema = z.object({ params: z.object({ file: z.string().min(1).max(80) }).passthrough() });

/**
 * A range past the file's end (416) or a condition it fails (412) is answered as such, with the file's length for a 416
 * (`Content-Range` with no range and the length), so a player or a cache in front asks again rightly; any other failure is a 404
 */
async function refusedRange(res: Response, filePath: string, status: number): Promise<void> {
  const { size } = await fs.stat(filePath);
  res.status(status).set({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...(status === 416 ? { 'Content-Range': `bytes */${size}` } : {}) }).end();
}

const sendVideo = (res: Response, filePath: string, cacheControl: string) => new Promise<void>((resolve, reject) => {
  res.sendFile(filePath, { headers: { 'Content-Type': 'video/mp4', 'Cache-Control': cacheControl, 'X-Content-Type-Options': 'nosniff' }, dotfiles: 'deny' }, (err) => {
    // a read that fails partway (headers gone, the length promised) ends the connection, so nothing waits on the rest
    if (err && res.headersSent && !res.writableEnded) res.destroy(err as Error);
    if (!err || res.headersSent) return resolve();
    const status = (err as { status?: unknown }).status;
    if (status === 416 || status === 412) refusedRange(res, filePath, status).then(resolve, () => reject(new NotFoundError('پیدا نشد')));
    else reject(new NotFoundError('پیدا نشد'));
  });
});

export function storefrontVideoRoutes(): Router {
  const router = Router();
  router.get('/videos/:file', validate(videoSchema), asyncHandler(async (req: Request, res: Response) => {
    // a file is named by its content, so the site may keep it for a long time
    await sendVideo(res, await contentVideoFile(String(req.params.file)), 'private, max-age=31536000, immutable');
  }));
  // the key comes in `X-Preview-Key`, never in the address, as for the preview's images
  router.get('/page-preview/videos/:file', validate(videoSchema), asyncHandler(async (req: Request, res: Response) => {
    const key = String(req.headers['x-preview-key'] ?? '').trim().slice(0, PAGE_PREVIEW_KEY_MAX + 1);
    await sendVideo(res, await pagePreviewVideoFile(key, String(req.params.file)), 'no-store');
  }));
  return router;
}
