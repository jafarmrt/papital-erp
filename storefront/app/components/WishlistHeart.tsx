import { useEffect, useId, useLayoutEffect, useState } from 'react';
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
  /** `card`: a square button on the photo of a card; `page`: a button with its word, beside «اشتراک» */
  look?: 'card' | 'page'; className?: string;
}) {
  const root = useRootData();
  const on = root?.wishlist === true;
  const saved = useSaved(on && root?.signedIn === true);
  const fetcher = useFetcher<{ slugs?: string[]; error?: string }>();
  const location = useLocation();
  const messageId = useId();
  const [scripted, setScripted] = useState(false);
  const [said, setSaid] = useState('');
  useEffect(() => { setScripted(true); }, []);
  // before the browser paints: the heart never shows its old state for a moment after the shop answered
  useLayoutEffect(() => {
    if (fetcher.state === 'idle' && fetcher.data?.slugs) setSaved(fetcher.data.slugs);
  }, [fetcher.state, fetcher.data]);
  useEffect(() => {
    setSaid(fetcher.state === 'idle' ? fetcher.data?.error ?? '' : '');
  }, [fetcher.state, fetcher.data]);
  // the shop's word on a heart that was not changed stays until the visitor does something else (a press anywhere, Esc,
  // or the focus leaving the heart), so it is read at the visitor's own pace; then the card is whole again
  useEffect(() => {
    if (!said) return;
    const done = () => { setSaid(''); };
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') done(); };
    document.addEventListener('pointerdown', done);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', done);
      document.removeEventListener('keydown', escape);
    };
  }, [said]);
  if (!on) return null;

  // the heart shows what was sent at once, and what the shop answered after
  const sending = fetcher.formData?.get('intent');
  const kept = sending === 'add' || sending === 'remove' ? sending === 'add' : saved?.has(slug) === true;
  // one name whatever the state (pressed or not says whether it is kept)
  const icon = <Heart className={`size-5 ${kept ? 'fill-current text-brand' : ''}`} strokeWidth={1.75} aria-hidden />;
  const describedBy = said ? messageId : undefined;
  // on a card the word is over the card's photo, the card's width (never past a phone's edge); on a page, under the button
  const message = (
    <p id={messageId} role="status" className={said
      ? (look === 'card' ? 'absolute inset-x-2 top-14 z-20' : 'absolute end-0 top-full z-20 mt-1 w-56 max-w-[calc(100vw-2rem)]') + ' rounded-control border border-border bg-card p-2 text-sm leading-6 shadow-lg'
      : 'sr-only'}>{said}</p>
  );

  const form = (
    <fetcher.Form method="post" action="/account/wishlist" className={[look === 'card' ? 'absolute end-2 top-2 z-10' : 'relative', className].filter(Boolean).join(' ')} data-wishlist={slug}>
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="next" value={`${location.pathname}${location.search}`} />
      {/* only a heart sent by the script answers in place; without it the page comes back */}
      {scripted ? <input type="hidden" name="js" value="1" /> : null}
      {look === 'card' ? (
        <button type="submit" name="intent" value={kept ? 'remove' : 'add'} aria-pressed={kept} aria-label={`علاقه‌مندی: ${name}`} aria-describedby={describedBy} onBlur={() => { setSaid(''); }}
          title="علاقه‌مندی" className="flex size-11 items-center justify-center rounded-control border border-border bg-card/90 text-foreground hover:border-brand">
          {icon}
        </button>
      ) : (
        <button type="submit" name="intent" value={kept ? 'remove' : 'add'} aria-pressed={kept} aria-describedby={describedBy} onBlur={() => { setSaid(''); }}
          className="inline-flex min-h-11 items-center gap-2 rounded-control border border-border bg-card px-4 text-sm font-medium hover:border-brand aria-pressed:border-brand">
          {icon}
          علاقه‌مندی
        </button>
      )}
      {look === 'page' ? message : null}
    </fetcher.Form>
  );
  return look === 'card' ? <>{form}{message}</> : form;
}
