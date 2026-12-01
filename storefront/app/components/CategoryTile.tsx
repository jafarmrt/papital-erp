import { Link } from 'react-router';
import type { StorefrontImage } from '@erp/storefront/storefrontContracts';
import { faNumber } from '../lib/format';
import { ProductImage } from './ProductCard';

/**
 * A tile of a category or a collection: the cover of its first product in a white 4:5 frame (an empty frame when it has
 * none), its name and «N محصول». The home page's «خرید بر اساس دسته» and the page «دسته‌ها» (site design piece 6) draw
 * the same tile, so the two never drift apart.
 */
export function CategoryTile({ to, name, count, cover, sizes, eager = false }: {
  to: string; name: string; count: number; cover: StorefrontImage | null; sizes: string; eager?: boolean;
}) {
  return (
    <Link to={to} className="group block">
      <div className="overflow-hidden rounded-surface border border-border bg-card">
        <ProductImage image={cover ? { ...cover, alt: '' } : null} eager={eager} sizes={sizes} className="transition-transform duration-500 ease-motion group-hover:scale-[1.03]" />
      </div>
      <p className="mt-2 flex flex-col lg:mt-3 lg:flex-row lg:items-baseline lg:justify-between">
        <span className="font-bold lg:text-lg">{name}</span>
        <span className="text-sm text-muted-foreground">{`${faNumber(count)} محصول`}</span>
      </p>
    </Link>
  );
}
