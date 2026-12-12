import { useEffect, useRef, useState } from 'react';
import { ShoppingBag } from 'lucide-react';
import { priceUnit, tomanDigits } from '../lib/format';
import { WasPrice } from './WasPrice';

type Priced = { retailPrice: string; compareAtPrice?: unknown; discountPercent?: unknown };

/** The id of the product page's own buy form, which the bar's button sends (with the count chosen there) */
export const BUY_FORM_ID = 'product-buy';

/**
 * Site review fix 3a (docs/roadmap/V12_SITE_REVIEW_FIX_START_PLAN.md §3.4): on a phone the first screen of a product is
 * its photo and name; the price and «افزودن به سبد» are further down. Once the buy box has scrolled out of sight, a bar
 * along the bottom (above the phone's bottom bar) shows the price and a button that sends the page's own buy form, so
 * the count chosen there goes with it. Only after the page's script runs: without it the page is as before. The page
 * draws it only for a product that can be added now (in stock, priced, the site taking orders).
 * While it is on the page the body keeps room at its foot (`data-buy-bar`), so the footer is never under it.
 */
/**
 * Whether the page draws the bar at all: the site takes orders, the buyer's group (if any) buys the product, it is in
 * stock, there is a count to pick and a price to show
 */
export function buyBarWanted(page: { ordering: boolean; notForGroup: boolean; out: boolean; choices: number; retailPrice: string }): boolean {
  return page.ordering && !page.notForGroup && !page.out && page.choices > 0 && /^\d+$/.test(page.retailPrice);
}

export function StickyBuyBar({ item }: { item: Priced }) {
  const [boxSeen, setBoxSeen] = useState(true);
  const [scripted, setScripted] = useState(false);
  // the phone's bottom bar, measured (its buttons may be the menu builder's, and its height follows the text size)
  const [above, setAbove] = useState<number | null>(null);
  const barRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    setScripted(true);
    const nav = document.querySelector<HTMLElement>('[data-bottom-nav]');
    // review of #582: the bottom bar's height and the bar's own (their words may wrap) are measured again whenever they
    // change, and the floating WhatsApp button is lifted above both (`--buy-bar-top`, app.css)
    const measure = () => {
      const navHeight = nav && nav.offsetHeight > 0 ? nav.offsetHeight : 0;
      setAbove(navHeight);
      const own = barRef.current?.offsetHeight ?? 0;
      if (own > 0) document.body.style.setProperty('--buy-bar-top', `${navHeight + own}px`);
    };
    measure();
    window.addEventListener('resize', measure);
    const sizes = 'ResizeObserver' in window ? new ResizeObserver(measure) : null;
    if (nav) sizes?.observe(nav);
    document.body.dataset.buyBar = '1';
    const box = document.getElementById(BUY_FORM_ID);
    let watch: IntersectionObserver | null = null;
    if (box && 'IntersectionObserver' in window) {
      watch = new IntersectionObserver(([entry]) => setBoxSeen(entry.isIntersecting));
      watch.observe(box);
    }
    return () => {
      watch?.disconnect();
      sizes?.disconnect();
      window.removeEventListener('resize', measure);
      delete document.body.dataset.buyBar;
      document.body.style.removeProperty('--buy-bar-top');
    };
  }, []);
  // the bar is drawn after the first pass (`scripted`), so its own height is known only then
  useEffect(() => {
    if (!scripted || !barRef.current) return;
    const bar = barRef.current;
    const nav = document.querySelector<HTMLElement>('[data-bottom-nav]');
    const lift = () => document.body.style.setProperty('--buy-bar-top', `${(nav?.offsetHeight ?? 0) + bar.offsetHeight}px`);
    lift();
    const sizes = 'ResizeObserver' in window ? new ResizeObserver(lift) : null;
    sizes?.observe(bar);
    return () => sizes?.disconnect();
  }, [scripted]);
  if (!scripted) return null;
  const hidden = boxSeen;
  return (
    <div ref={barRef} data-buy-bar-shown={hidden ? undefined : ''} aria-hidden={hidden || undefined} inert={hidden || undefined}
      style={above === null ? undefined : { bottom: above }}
      className={`fixed inset-x-0 bottom-[calc(4rem+1px+env(safe-area-inset-bottom))] z-20 border-t border-border bg-card/95 px-4 py-2 shadow-[0_-4px_16px_rgb(0_0_0/0.08)] backdrop-blur transition-transform duration-(--motion) md:hidden ${hidden ? 'translate-y-[calc(100%+5rem)]' : ''}`}>
      <div className="mx-auto flex max-w-xl items-center gap-3">
        <p className="min-w-0 flex-1 leading-6">
          <span className="text-xl font-extrabold">{tomanDigits(item.retailPrice)}</span>
          <span className="ms-1 text-sm font-medium text-muted-foreground">{priceUnit(item.retailPrice)}</span>
          <WasPrice item={item} className="ms-2 text-sm" />
        </p>
        <button type="submit" form={BUY_FORM_ID}
          className="flex min-h-12 shrink-0 items-center justify-center gap-2 rounded-control bg-primary px-5 font-bold text-primary-foreground hover:bg-primary/90">
          <ShoppingBag className="size-5" strokeWidth={2} aria-hidden />
          افزودن به سبد
        </button>
      </div>
    </div>
  );
}
