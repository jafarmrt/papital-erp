import { useEffect, useRef, useState } from 'react';
import { useLocation, useMatches } from 'react-router';
import { X } from 'lucide-react';
import { mediaPath } from '../lib/brand';
import { POPUP_SEEN_KEY, popupAllowedOn, popupParagraphs, popupRested, popupSeenValue, type SitePopup } from '../lib/notices';

/**
 * v12 phase 10g, part 2 (start plan §7.2 «۱۰ز», decision 9): the «پاپ‌آپ» of the ERP's «اعلان‌های سایت». It lives only
 * in the browser: the server draws none of it (its words travel only in the page's data), so it never slows a page down
 * and a browser without JavaScript never sees it. A visitor typing in a field is not interrupted. It opens `delaySeconds` seconds (never fewer than five) after a page opens, on every page
 * or only on the home page, never on the cart, the checkout, an order's pages, the account's pages or a preview, and
 * at most once in `NOTICE_POPUP_REST_DAYS` days in a browser (a browser that cannot remember shows none). It closes by
 * its button, by Esc and by a click outside it; the keyboard stays inside it while it is open and goes back to where
 * it was when it closes. Every word is text, and its button goes where the ERP said, as written.
 */
const FOCUSABLE = 'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])';
const TYPING_WAIT_MS = 5000;
/** Whether a pointer is outside the window itself (on the shade around it), not on its content or its scrollbar */
const outsideOf = (element: HTMLElement, x: number, y: number) => {
  const box = element.getBoundingClientRect();
  return x < box.left || x > box.right || y < box.top || y > box.bottom;
};

export function NoticePopup({ popup }: { popup: SitePopup }) {
  const allowed = popupAllowedOn(useMatches().map(match => match.id), popup.scope);
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  const shown = useRef(false);

  useEffect(() => {
    if (!allowed || shown.current) return;
    let timer = 0;
    const tryOpen = () => {
      // a visitor typing in a field is not interrupted: the window waits a few seconds more
      const active = document.activeElement;
      if (active instanceof HTMLElement && (active.matches('input, textarea, select') || active.isContentEditable)) {
        timer = window.setTimeout(tryOpen, TYPING_WAIT_MS);
        return;
      }
      try {
        if (!popupRested(window.localStorage.getItem(POPUP_SEEN_KEY), Date.now())) return;
        window.localStorage.setItem(POPUP_SEEN_KEY, popupSeenValue(popup.stamp, Date.now()));
      } catch {
        // a browser that cannot remember would show it on every page: it shows none
        return;
      }
      shown.current = true;
      setOpen(true);
    };
    timer = window.setTimeout(tryOpen, popup.delaySeconds * 1000);
    return () => window.clearTimeout(timer);
  }, [allowed, pathname, popup.stamp, popup.delaySeconds]);

  // a move to a page it never opens on closes it
  useEffect(() => {
    if (!allowed) setOpen(false);
  }, [allowed]);

  return open ? <PopupDialog popup={popup} onClosed={() => setOpen(false)} /> : null;
}

function PopupDialog({ popup, onClosed }: { popup: SitePopup; onClosed: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [copied, setCopied] = useState(false);
  // the parent draws again on every move between pages; the window stays open through that
  const closedRef = useRef(onClosed);
  closedRef.current = onClosed;

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    const before = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (!element.open) element.showModal();
    element.querySelector<HTMLElement>('[data-close]')?.focus();
    // a close that a re-run of this effect already undid (React's development double run) is no close
    const closed = () => { if (!element.open) closedRef.current(); };
    element.addEventListener('close', closed);
    return () => {
      element.removeEventListener('close', closed);
      if (element.open) element.close();
      // the keyboard goes back to where it was
      if (before?.isConnected) before.focus();
    };
  }, []);

  const close = () => dialog.current?.close();
  // a press and its release both on the shade close it; a drag that ends outside (selecting the code) does not
  const pressedOutside = useRef(false);
  const keepFocusInside = (event: React.KeyboardEvent<HTMLDialogElement>) => {
    if (event.key !== 'Tab') return;
    const all = [...event.currentTarget.querySelectorAll<HTMLElement>(FOCUSABLE)];
    if (all.length === 0) return;
    const [first, last] = [all[0], all[all.length - 1]];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };
  const copy = () => {
    navigator.clipboard?.writeText(popup.discountCode).then(() => setCopied(true), () => undefined);
  };
  const outside = popup.external ? { rel: 'noopener noreferrer' } : {};
  const titleId = 'notice-popup-title';

  return (
    <dialog ref={dialog} aria-labelledby={popup.title ? titleId : undefined} aria-label={popup.title ? undefined : 'اعلان'} data-notice-popup
      onPointerDown={event => { pressedOutside.current = event.target === event.currentTarget && outsideOf(event.currentTarget, event.clientX, event.clientY); }}
      onClick={event => {
        const outside = pressedOutside.current && event.target === event.currentTarget && outsideOf(event.currentTarget, event.clientX, event.clientY);
        pressedOutside.current = false;
        if (outside) close();
      }}
      onKeyDown={keepFocusInside}
      className="m-auto max-h-[90dvh] w-[min(92vw,28rem)] overflow-y-auto rounded-surface bg-card p-0 text-foreground shadow-xl backdrop:bg-foreground/50">
      <div className="space-y-4 p-6">
        <div className="flex items-start justify-between gap-3">
          {popup.title ? <h2 id={titleId} className="text-xl font-extrabold leading-8 break-words">{popup.title}</h2> : <span />}
          <button type="button" data-close onClick={close}
            className="-me-2 -mt-2 inline-flex min-h-11 shrink-0 items-center gap-1 rounded-control px-3 text-sm text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring">
            <X className="size-4" aria-hidden />
            بستن
          </button>
        </div>
        {popup.image ? (
          <img src={mediaPath(popup.image.sha256)} alt={popup.image.alt} width={popup.image.width ?? undefined} height={popup.image.height ?? undefined}
            className="h-auto max-h-64 w-full rounded-control bg-card object-contain" />
        ) : null}
        {popupParagraphs(popup.text).map((lines, n) => (
          <p key={n} className="leading-7 break-words">
            {lines.map((line, i) => <span key={i}>{i > 0 ? <br /> : null}{line}</span>)}
          </p>
        ))}
        {popup.discountCode ? (
          <div className="flex flex-wrap items-center gap-3 rounded-control border border-dashed border-brand p-3">
            <span className="text-sm text-muted-foreground">کد تخفیف</span>
            <code dir="ltr" className="font-bold tracking-wider select-all">{popup.discountCode}</code>
            <button type="button" onClick={copy} className="ms-auto inline-flex min-h-11 items-center rounded-control border border-border px-3 text-sm hover:border-brand">
              {copied ? 'کپی شد' : 'کپی کد'}
            </button>
          </div>
        ) : null}
        {popup.buttonLabel && popup.href ? (
          <a href={popup.href} {...outside}
            className="inline-flex min-h-11 w-full items-center justify-center rounded-control bg-primary px-6 py-2 text-center font-bold text-primary-foreground break-words hover:bg-primary/90">
            {popup.buttonLabel}
          </a>
        ) : null}
      </div>
    </dialog>
  );
}
