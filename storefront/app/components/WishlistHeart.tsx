import { useEffect, useState } from 'react';
import { useFetcher, useLocation } from 'react-router';
import { Heart } from 'lucide-react';
import { useRootData } from '../root';
import { setSaved, useSaved } from '../lib/wishlist';

/**
 * v12 phase 12c (start plan V12_SITE_NEXT_START_PLAN.md §9.4): the heart of «علاقه‌مندی‌ها» on a product card and on a
 * product's page, while the shop's switch is on and the site takes orders. A plain form to «علاقه‌مندی‌های من», so it
 * works without the page's script (the page comes back after it); with the script the heart changes in place. A guest's
 * heart leads to the sign-in, after which the product is in the list. Pressed means the product is kept; a page shows
 * it only once the script has asked which products the buyer keeps (`lib/wishlist.ts`).
 */
export function WishlistHeart({ slug, name, look = 'card', className = '' }: {
  slug: string; name: string;
  /** `card`: a round button on the photo of a card; `page`: a button with its word, beside «اشتراک» */
  look?: 'card' | 'page'; className?: string;
}) {
  const root = useRootData();
  const on = root?.wishlist === true;
  const saved = useSaved(on && root?.signedIn === true);
  const fetcher = useFetcher<{ slugs?: string[]; error?: string }>();
  const location = useLocation();
  const [scripted, setScripted] = useState(false);
  useEffect(() => { setScripted(true); }, []);
  useEffect(() => {
    if (fetcher.state === 'idle' && fetcher.data?.slugs) setSaved(fetcher.data.slugs);
  }, [fetcher.state, fetcher.data]);
  if (!on) return null;

  // the heart shows what was sent at once, and what the shop answered after
  const sending = fetcher.formData?.get('intent');
  const kept = sending === 'add' || sending === 'remove' ? sending === 'add' : saved?.has(slug) === true;
  const said = fetcher.state === 'idle' ? fetcher.data?.error ?? '' : '';
  const label = kept ? `برداشتن ${name} از علاقه‌مندی‌ها` : `افزودن ${name} به علاقه‌مندی‌ها`;
  const icon = <Heart className={`size-5 ${kept ? 'fill-current text-brand' : ''}`} strokeWidth={1.75} aria-hidden />;

  return (
    <fetcher.Form method="post" action="/account/wishlist" className={[look === 'card' ? 'absolute end-2 top-2 z-10' : 'relative', className].filter(Boolean).join(' ')} data-wishlist={slug}>
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="next" value={`${location.pathname}${location.search}`} />
      {/* only a heart sent by the script answers in place; without it the page comes back */}
      {scripted ? <input type="hidden" name="js" value="1" /> : null}
      {look === 'card' ? (
        <button type="submit" name="intent" value={kept ? 'remove' : 'add'} aria-pressed={kept} aria-label={label} title={label}
          className="flex size-11 items-center justify-center rounded-control border border-border bg-card/90 text-foreground hover:border-brand">
          {icon}
        </button>
      ) : (
        <button type="submit" name="intent" value={kept ? 'remove' : 'add'} aria-pressed={kept} aria-label={label}
          className="inline-flex min-h-11 items-center gap-2 rounded-control border border-border bg-card px-4 text-sm font-medium hover:border-brand">
          {icon}
          {kept ? 'در علاقه‌مندی‌ها' : 'علاقه‌مندی'}
        </button>
      )}
      <p role="status" className={said ? 'absolute end-0 top-full z-20 mt-1 w-56 max-w-[calc(100vw-2rem)] rounded-control border border-border bg-card p-2 text-sm shadow-lg' : 'sr-only'}>{said}</p>
    </fetcher.Form>
  );
}
