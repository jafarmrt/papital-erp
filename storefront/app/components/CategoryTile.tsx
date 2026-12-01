import type { StorefrontImage } from '@erp/storefront/storefrontContracts';
import { faNumber } from '../lib/format';
import { ImageTile } from './ImageTile';
import { ProductImage } from './ProductCard';

/**
 * A tile of a category or a collection: the site's one photo tile (`ImageTile`, site design piece 12) with the cover of
 * its first product, shown whole on white as a product card shows it (an empty white frame when it has none), its name and «N محصول». The home page's «خرید بر اساس
 * دسته» and the page «دسته‌ها» (site design piece 6) draw the same tile, so they never drift apart. The photo says
 * nothing to a screen reader: the name and count are the link's name.
 */
export function CategoryTile({ to, name, count, cover, sizes, eager = false }: {
  to: string; name: string; count: number; cover: StorefrontImage | null; sizes: string; eager?: boolean;
}) {
  const picture = cover ? <ProductImage image={{ ...cover, alt: '' }} eager={eager} sizes={sizes} className="object-contain!" /> : <div className="h-full bg-card" aria-hidden />;
  return <ImageTile href={to} title={name} text={`${faNumber(count)} محصول`} picture={picture} />;
}
