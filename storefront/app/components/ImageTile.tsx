import type { ReactNode } from 'react';
import { Link } from 'react-router';

/**
 * Site design piece 12 (docs/roadmap/V12_SITE_DESIGN_START_PLAN.md §10.8): one standing photo tile (4 by 5) with its name
 * and a short line under the photo, inside the same card, the whole card one link. The part «کاشی‌های عکس‌دار» draws
 * with it, and the categories (piece 6) and «کالکشن‌های دیگر» (piece 15) are to draw with it too, not with a copy of it.
 * `picture` is the `<img>` (it fills the frame: `h-full w-full object-cover`); a tile without a link is the same card,
 * not a link. A path of the site moves inside it; an https address leaves it without saying where the visitor came from.
 */
export function ImageTile({ picture, title, text, href }: { picture: ReactNode; title: string; text?: string; href: string }) {
  const card = 'group flex h-full flex-col overflow-hidden rounded-surface border border-border bg-card text-foreground';
  const inside = (
    <>
      <div className="aspect-[4/5] overflow-hidden bg-brand-soft [&>img]:h-full [&>img]:w-full [&>img]:object-cover [&>img]:transition-transform [&>img]:duration-500 [&>img]:ease-motion">
        {picture}
      </div>
      <div className="flex flex-1 flex-col gap-1 p-3 lg:p-4">
        <span className="font-bold break-words lg:text-lg">{title}</span>
        {text ? <span className="text-sm leading-6 break-words text-muted-foreground">{text}</span> : null}
      </div>
    </>
  );
  // the card is tile-white on any ground, so on a lapis section it says it is light again (brand book 3.3)
  if (!href) return <div data-tone="light" className={card}>{inside}</div>;
  const linked = `${card} transition-colors duration-(--motion) hover:border-brand focus-visible:border-brand hover:[&_img]:scale-[1.03]`;
  return href.startsWith('/')
    ? <Link to={href} data-tone="light" className={linked}>{inside}</Link>
    : <a href={href} data-tone="light" rel="noopener noreferrer" className={linked}>{inside}</a>;
}
