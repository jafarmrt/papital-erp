import { useEffect, useId, useRef, useState } from 'react';
import { useFetcher, useLocation } from 'react-router';
import { BellRing } from 'lucide-react';
import type { StockAlertChannel } from '@erp/storefront/storefrontStockAlertContracts';
import { useRootData } from '../root';

/**
 * v12 phase 12d (start plan V12_SITE_NEXT_START_PLAN.md §9.5): «موجود شد خبرم کن» in the place of «فعلاً ناموجود» on the
 * page of a product out of stock, while the shop's switch is on and the site takes orders. A plain form to «منتظر موجود شدن», so it
 * works without the page's script (the page comes back after it); with the script it changes in place. A guest's button
 * leads to the sign-in, after which the request is made. Once asked, «وقتی موجود شد خبرتان می‌کنیم» with «لغو». A
 * signed-in buyer no message can reach (no proven phone or email the shop can use now) sees no button (`alertShown`; the
 * page shows «فعلاً ناموجود» then, and so does this one once such a buyer cancels in place). The keyboard's focus moves to «لغو» once asked and back to the button once cancelled.
 */
type AlertState = { signedIn: boolean; waiting: boolean; channel: StockAlertChannel };
export const alertShown = (state: AlertState): boolean => !state.signedIn || state.waiting || state.channel !== '';

export function StockAlertButton({ slug, name, state }: {
  slug: string; name: string;
  state: AlertState;
}) {
  const root = useRootData();
  const fetcher = useFetcher<{ slugs?: string[]; channel?: StockAlertChannel; error?: string }>();
  const location = useLocation();
  const messageId = useId();
  const [scripted, setScripted] = useState(false);
  useEffect(() => { setScripted(true); }, []);
  const askRef = useRef<HTMLButtonElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const outRef = useRef<HTMLParagraphElement>(null);
  // a press moved the focus's button away: the one drawn in its place takes it
  const focusNext = useRef(false);
  // the shop's last answer for this product (round 2: a refused press after an accepted one shows that one's state, not
  // the page's first)
  const [known, setKnown] = useState<{ slug: string; waiting: boolean; channel: StockAlertChannel } | null>(null);

  // what was sent shows at once, and what the shop answered after
  const sending = fetcher.formData?.get('intent');
  const idle = fetcher.state === 'idle';
  const answeredWaiting = idle && fetcher.data?.slugs ? fetcher.data.slugs.includes(slug) : null;
  const answeredChannel = fetcher.data?.channel ?? state.channel;
  useEffect(() => {
    if (answeredWaiting !== null) setKnown({ slug, waiting: answeredWaiting, channel: answeredChannel });
  }, [slug, answeredWaiting, answeredChannel]);
  const answered = answeredWaiting === null ? null : { slug, waiting: answeredWaiting, channel: answeredChannel };
  const last = answered ?? (known?.slug === slug ? known : null);
  const waiting = sending === 'ask' || sending === 'cancel' ? sending === 'ask' : last ? last.waiting : state.waiting;
  const channel = last?.channel ?? state.channel;
  const said = idle ? fetcher.data?.error ?? '' : '';
  const shown = alertShown({ signedIn: state.signedIn, waiting, channel });
  // until the shop has answered (a refusal draws the first button again, and it takes the focus back)
  useEffect(() => {
    if (!focusNext.current) return;
    (!shown ? outRef : waiting ? cancelRef : askRef).current?.focus();
    if (idle) focusNext.current = false;
  }, [waiting, idle, shown]);
  if (root?.stockAlerts !== true) return null;
  // round 2: a buyer no message reaches who cancels in place sees «فعلاً ناموجود», as the page shows it then
  if (!shown) {
    return (
      <p ref={outRef} tabIndex={-1} data-stock-alert-out={slug}
        className="flex min-h-13 w-full items-center justify-center rounded-control bg-muted px-6 text-lg font-bold text-muted-foreground">
        فعلاً ناموجود
      </p>
    );
  }
  const pressed = () => { focusNext.current = true; };

  return (
    <fetcher.Form method="post" action="/account/stock-alerts" className="space-y-2" data-stock-alert={slug}>
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="next" value={`${location.pathname}${location.search}`} />
      {/* only a button sent by the script answers in place; without it the page comes back */}
      {scripted ? <input type="hidden" name="js" value="1" /> : null}
      {waiting ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-control border border-border bg-card p-4" role="status">
          <p className="flex items-center gap-2 leading-7">
            <BellRing className="size-5 text-brand" strokeWidth={1.75} aria-hidden />
            وقتی موجود شد خبرتان می‌کنیم.
          </p>
          <button ref={cancelRef} onClick={pressed} type="submit" name="intent" value="cancel" aria-label={`لغو خبر موجود شدن ${name}`} aria-describedby={said ? messageId : undefined}
            className="min-h-11 rounded-control px-3 text-sm font-medium text-muted-foreground hover:text-destructive">
            لغو
          </button>
        </div>
      ) : (
        <button ref={askRef} onClick={pressed} type="submit" name="intent" value="ask" aria-describedby={said ? messageId : undefined}
          className="flex min-h-13 w-full items-center justify-center gap-2 rounded-control border border-brand bg-card px-6 text-lg font-bold text-brand hover:bg-brand-soft">
          <BellRing className="size-5" strokeWidth={2} aria-hidden />
          موجود شد خبرم کن
        </button>
      )}
      <p id={messageId} role="alert" className={said ? 'text-sm leading-6 text-destructive' : 'sr-only'}>{said}</p>
    </fetcher.Form>
  );
}
