import type { Route } from './+types/pagePreviewVideo';
import { previewVideoFile } from '../lib/videoStream.server';

/** Site design piece 17: a video of a draft being previewed, read from the ERP under the preview's key each time; nothing may keep it */
export async function loader({ params, request }: Route.LoaderArgs) {
  const res = await previewVideoFile(params.token, params.file, request);
  if (!res) throw new Response('پیدا نشد', { status: 404 });
  return res;
}
