import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { Check, Copy, MessageCircle, Send, Share2 } from 'lucide-react';
import { shareUrl, telegramShareLink, tellShare, whatsappShareLink, type ShareKind, type ShareWay } from '../lib/share';

/**
 * v12 phase 12b (start plan §9.3): «اشتراک» on a product, a «صفحهٔ ویژه» and a news item. Where the phone or the browser
 * has its own share window (`navigator.share`), «اشتراک» opens it with the page's title and link. Elsewhere, and without
 * the page's script, it opens a small list: «کپی پیوند» (once the script is there), WhatsApp and Telegram, and the link
 * itself in a field a buyer can copy by hand. Each share is told to the statistics service with its way, never the buyer.
 */
export function ShareButton({ title, path, siteUrl, kind, id, side = 'end', className = '' }: {
  title: string; path: string; siteUrl: string; kind: ShareKind; id: string;
  /** the side of the page the button sits on, so its list opens towards the page, not off it */
  side?: 'start' | 'end'; className?: string;
}) {
  const box = useRef<HTMLDetailsElement>(null);
  // the link is the site's own address; without one set (a test server) the browser's, once the script is there
  const [url, setUrl] = useState(siteUrl ? shareUrl(siteUrl, path) : '');
  const [scripted, setScripted] = useState(false);
  const [copied, setCopied] = useState<'' | 'yes' | 'no'>('');
  useEffect(() => {
    setScripted(true);
    setUrl(shareUrl(siteUrl || window.location.origin, path));
    setCopied('');
    if (box.current) box.current.open = false;
  }, [siteUrl, path]);

  // the list closes with Esc (back to «اشتراک») and with a tap anywhere else
  useEffect(() => {
    const close = (focus: boolean) => {
      if (!box.current?.open) return;
      box.current.open = false;
      if (focus) box.current.querySelector('summary')?.focus();
    };
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') close(true); };
    const onClick = (event: globalThis.MouseEvent) => { if (box.current && !box.current.contains(event.target as Node)) close(false); };
    document.addEventListener('keydown', onKey);
    document.addEventListener('click', onClick);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('click', onClick);
    };
  }, []);

  const told = (way: ShareWay) => tellShare(window, way, kind, id);
  const openSummary = (event: MouseEvent<HTMLElement>) => {
    if (box.current?.open || !url || typeof navigator.share !== 'function') return;
    const data = { title, url };
    if (typeof navigator.canShare === 'function' && !navigator.canShare(data)) return;
    // the phone's own share window instead of the list; if it cannot open (not a cancel), the list after all
    event.preventDefault();
    navigator.share(data).then(() => told('native'), (error: unknown) => {
      if (!(error instanceof DOMException && error.name === 'AbortError') && box.current) box.current.open = true;
    });
  };
  const copy = () => {
    const done = (ok: boolean) => {
      setCopied(ok ? 'yes' : 'no');
      if (ok) told('copy');
    };
    if (!navigator.clipboard) return done(false);
    navigator.clipboard.writeText(url).then(() => done(true), () => done(false));
  };
  const item = 'flex min-h-11 w-full items-center gap-3 rounded-control px-3 text-start text-sm font-medium hover:bg-muted';

  return (
    <details ref={box} className={`group relative ${className}`} data-share={kind}>
      <summary
        onClick={openSummary}
        className="inline-flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-control border border-border bg-card px-4 text-sm font-medium hover:border-brand [&::-webkit-details-marker]:hidden"
      >
        <Share2 className="size-4" strokeWidth={1.75} aria-hidden />
        اشتراک
      </summary>
      <div className={`absolute ${side === 'start' ? 'start-0' : 'end-0'} top-full z-30 mt-2 w-72 max-w-[calc(100vw-2rem)] rounded-surface border border-border bg-card p-2 shadow-lg`}>
        <ul className="space-y-1">
          {scripted ? (
            <li>
              <button type="button" onClick={copy} className={item}>
                {copied === 'yes' ? <Check className="size-4 text-brand" strokeWidth={1.75} aria-hidden /> : <Copy className="size-4" strokeWidth={1.75} aria-hidden />}
                {copied === 'yes' ? 'پیوند کپی شد' : 'کپی پیوند'}
              </button>
            </li>
          ) : null}
          {url ? (
            <>
              <li>
                <a href={whatsappShareLink(title, url)} target="_blank" rel="noopener noreferrer" onClick={() => told('whatsapp')} className={item}>
                  <MessageCircle className="size-4" strokeWidth={1.75} aria-hidden />
                  واتس‌اپ
                </a>
              </li>
              <li>
                <a href={telegramShareLink(title, url)} target="_blank" rel="noopener noreferrer" onClick={() => told('telegram')} className={item}>
                  <Send className="size-4" strokeWidth={1.75} aria-hidden />
                  تلگرام
                </a>
              </li>
            </>
          ) : null}
        </ul>
        {url ? (
          <label className="mt-2 block px-1 pb-1 text-sm text-muted-foreground">
            {copied === 'no' ? 'کپی نشد؛ پیوند را از این‌جا بردارید:' : 'پیوند این صفحه'}
            <input
              readOnly value={url} dir="ltr" onFocus={e => e.currentTarget.select()}
              className="mt-1 h-10 w-full min-w-0 rounded-control border border-border bg-background px-2 text-sm text-foreground"
            />
          </label>
        ) : null}
        <p role="status" className="sr-only">{copied === 'yes' ? 'پیوند کپی شد' : ''}</p>
      </div>
    </details>
  );
}
