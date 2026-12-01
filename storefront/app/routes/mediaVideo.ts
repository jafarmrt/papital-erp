import type { Route } from './+types/mediaVideo';
import { siteVideoFile } from '../lib/videoStream.server';

/** Site design piece 17: the video of a «فیلم کوتاه» part, streamed from the ERP with the browser's `Range` (videoStream.server.ts) */
export async function loader({ params, request }: Route.LoaderArgs) {
  const res = await siteVideoFile(params.file, request);
  if (!res) throw new Response('پیدا نشد', { status: 404 });
  return res;
}
