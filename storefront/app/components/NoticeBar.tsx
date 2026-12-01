import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import type { NoticeColor } from '@erp/storefront/storefrontNoticeRules';
import { BAR_CLOSED_COOKIE, BAR_CLOSED_MAX_AGE, type SiteBar } from '../lib/notices';
import { Countdown } from './Countdown';

/**
 * v12 phase 10g, part 2: the «نوار اعلان» of the ERP's «اعلان‌های سایت», one line above every page. It is drawn by the
 * server, so a browser without JavaScript reads it too. Its close button comes once the page runs in the browser; a
 * closed bar is remembered by its stamp in a cookie the server reads, so the next pages are drawn without it, and a
 * new or changed bar (another stamp) shows again. Its words are text; its link goes where the ERP said, as written.
 */
const COLORS: Readonly<Record<NoticeColor, string>> = {
  // brand redesign: the mid blue is never a whole bar (brand book: at most a tenth of a surface), so «آبی» is navy too
  brand: 'bg-primary text-primary-foreground',
  dark: 'bg-primary text-primary-foreground',
  cream: 'bg-brand-soft text-foreground',
};

export function NoticeBar({ bar }: { bar: SiteBar }) {
  const [closed, setClosed] = useState(false);
  const [running, setRunning] = useState(false);
  useEffect(() => setRunning(true), []);
  if (closed) return null;
  const close = () => {
    const secure = window.location.protocol === 'https:' ? '; Secure' : '';
    document.cookie = `${BAR_CLOSED_COOKIE}=${bar.stamp}; Path=/; SameSite=Lax; Max-Age=${BAR_CLOSED_MAX_AGE}${secure}`;
    // the button goes away with the bar: the keyboard moves on to the header, not back to the top of the page
    [...document.querySelectorAll<HTMLElement>('header a[href], header button')].find(element => element.getClientRects().length > 0)?.focus();
    setClosed(true);
  };
  const outside = bar.external ? { rel: 'noopener noreferrer' } : {};
  const words = bar.href && !bar.linkLabel
    ? <a href={bar.href} {...outside} className="underline underline-offset-4 hover:no-underline">{bar.text}</a>
    : <span>{bar.text}</span>;
  return (
    <aside aria-label="اعلان" data-notice-bar data-tone={bar.color === 'cream' ? undefined : 'deep'} className={`${COLORS[bar.color]} relative px-12 py-2 text-center text-sm leading-6`}>
      <p className="mx-auto max-w-3xl break-words">
        {words}
        {bar.href && bar.linkLabel ? (
          <>
            {' '}
            <a href={bar.href} {...outside} className="font-bold underline underline-offset-4 hover:no-underline">{bar.linkLabel}</a>
          </>
        ) : null}
        {/* site design piece 10: the time left, in words, once the page runs (the bar's own words say the day) */}
        {bar.countdownTo && running ? <>{' · '}<Countdown to={bar.countdownTo} inline className="font-bold" /></> : null}
      </p>
      {running ? (
        <button type="button" onClick={close} aria-label="بستن اعلان"
          className="absolute end-1 top-1/2 inline-flex size-10 -translate-y-1/2 items-center justify-center rounded-control opacity-80 hover:opacity-100 focus-visible:outline-2 focus-visible:outline-current">
          <X className="size-4" aria-hidden />
        </button>
      ) : null}
    </aside>
  );
}
