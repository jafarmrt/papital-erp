import type { Route } from './+types/accountWishlistSaved';
import { sessionOf } from '../lib/account.server';
import { savedSlugs, wishlistOn } from '../lib/wishlist.server';

/**
 * v12 phase 12c (start plan §9.4): which products the signed-in buyer keeps, for the hearts of a page once its script
 * runs (`lib/wishlist.ts`). The buyer's own: never kept by a browser or anything between. 404 while the hearts are off.
 */
export async function loader({ request }: Route.LoaderArgs) {
  if (!(await wishlistOn()).hearts) return new Response('پیدا نشد', { status: 404, headers: { 'Cache-Control': 'no-store' } });
  const slugs = sessionOf(request) ? await savedSlugs(request) : [];
  // the ERP could not answer: not known (the hearts ask again), never «none kept»
  if (slugs === null) return Response.json({ error: 'در دسترس نیست' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  return Response.json({ slugs }, { headers: { 'Cache-Control': 'private, no-store' } });
}
