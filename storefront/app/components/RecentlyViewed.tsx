import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { productPath } from '../lib/brand';
import { forgetRecent, readRecent, type RecentProduct } from '../lib/wishlist';
import { useRootData } from '../root';
import { ProductImage } from './ProductCard';

/**
 * v12 phase 12c (start plan V12_SITE_NEXT_START_PLAN.md §9.4): «اخیراً دیده‌اید», the products this browser saw last,
 * the newest first, from this browser alone (nothing of it goes to the shop). Drawn once the page's script has read
 * them, so a page is the same for everyone; «پاک کردن» forgets them. Each is its photo and name, without a price, which
 * would be as old as the visit.
 */
export function RecentlyViewed({ exclude = '', className = 'mt-20' }: { exclude?: string; className?: string }) {
  const root = useRootData();
  const on = root?.recent === true;
  const [list, setList] = useState<RecentProduct[]>([]);
  useEffect(() => {
    setList(on ? readRecent().filter(p => p.slug !== exclude) : []);
  }, [on, exclude]);
  if (!on || list.length === 0) return null;

  return (
    <section className={className} aria-labelledby="recently-viewed" data-recently-viewed>
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <h2 id="recently-viewed" className="text-xl font-extrabold lg:text-2xl">اخیراً دیده‌اید</h2>
        <button type="button" onClick={() => { forgetRecent(); setList([]); }} className="min-h-11 text-sm font-medium text-muted-foreground hover:text-brand">
          پاک کردن
        </button>
      </div>
      <div className="tile-rule mt-3 w-24" aria-hidden />
      <ul className="scrollbar-none -mx-4 mt-6 flex snap-x gap-4 overflow-x-auto px-4 pb-2 lg:mx-0 lg:grid lg:grid-cols-6 lg:px-0">
        {list.map(p => (
          <li key={p.slug} className="w-[36%] shrink-0 snap-start sm:w-[24%] lg:w-auto">
            <Link to={productPath(p.slug)} prefetch="intent" className="group block">
              <div className="overflow-hidden rounded-surface border border-border bg-card">
                <ProductImage image={p.cover ? { ...p.cover, isCover: true } : null} sizes="(min-width: 1024px) 180px, 36vw" />
              </div>
              <span className="mt-2 line-clamp-2 block text-sm font-medium leading-6 group-hover:text-brand">{p.name}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
