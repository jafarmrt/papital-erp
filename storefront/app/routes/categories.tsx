import { Link } from 'react-router';
import type { StorefrontImage } from '@erp/storefront/storefrontContracts';
import type { Route } from './+types/categories';
import { useRootData } from '../root';
import { siteEnv } from '../lib/site.server';
import { catalog, facets } from '../lib/api.server';
import { categoryPath, collectionPath } from '../lib/brand';
import { pageMeta } from '../lib/meta';
import { fixedText } from '../lib/fixedText.server';
import { fixedHead, fixedTitle } from '../lib/fixedText';
import { FixedIntro } from '../components/FixedIntro';
import { CategoryTile } from '../components/CategoryTile';

/**
 * v12 phase 8a: «دسته‌ها» of the phone's bottom bar: every category and collection on the site, from the same counts the
 * header's menu reads (the root loader). Site design piece 6: each is the home page's tile (`CategoryTile`), with the
 * cover of its first product (in «پیشنهاد ما», so one in stock while there is one: site design piece 7) read as the
 * home page reads it (`catalog({ category, limit: 1 })`, kept by the site's own catalog cache), for the first twelve categories and twelve collections; the rest, or one whose cover could not be read,
 * have an empty white frame. A cover that could not be read never takes the page down.
 */
export const COVERED_MAX = 12;
const COVER_WAIT_MS = 2500;

async function coversOf(names: readonly string[], query: (name: string) => Parameters<typeof catalog>[0]): Promise<Record<string, StorefrontImage | null>> {
  const firsts = names.slice(0, COVERED_MAX);
  // a slow shop does not hold the page: a cover not read in time is an empty frame this once
  const late = (): Promise<null> => new Promise(done => { setTimeout(() => done(null), COVER_WAIT_MS); });
  const covers = await Promise.all(firsts.map(name => Promise.race([catalog({ ...query(name), limit: 1 }).then(page => page.data[0]?.cover ?? null, () => null), late()])));
  return Object.fromEntries(firsts.map((name, i) => [name, covers[i]]));
}

// a name is the shop's own text: one such as «constructor» must not read a plain object's own machinery
const coverOf = (covers: Record<string, StorefrontImage | null>, name: string) => (Object.hasOwn(covers, name) ? covers[name] : null);

export async function loader() {
  const [text, f] = await Promise.all([fixedText('fixed-categories'), facets().catch(() => null)]);
  const [categories, collections] = await Promise.all([
    coversOf(f?.categories.map(c => c.name) ?? [], category => ({ category })),
    coversOf(f?.collections.map(c => c.name) ?? [], collection => ({ collection })),
  ]);
  return { siteUrl: siteEnv().siteUrl, text, covers: { categories, collections } };
}

export function meta({ data, matches }: Route.MetaArgs) {
  return pageMeta({ matches, ...fixedHead(data?.text, { title: 'دسته‌ها', description: 'همهٔ دسته‌ها و کالکشن‌های پاپیتال' }), path: '/categories', siteUrl: data?.siteUrl ?? '' });
}

function Tiles({ id, title, tiles, eager = false }: { id: string; title: string; tiles: Array<{ to: string; name: string; count: number; cover: StorefrontImage | null }>; eager?: boolean }) {
  if (!tiles.length) return null;
  return (
    <section className="mt-6 lg:mt-8" aria-labelledby={id}>
      <h2 id={id} className="text-xl font-extrabold lg:text-2xl">{title}</h2>
      <ul className="mt-5 grid grid-cols-2 gap-x-3 gap-y-6 sm:grid-cols-3 lg:mt-6 lg:grid-cols-4 lg:gap-x-5 lg:gap-y-8">
        {tiles.map((tile, i) => (
          <li key={tile.to}>
            <CategoryTile {...tile} eager={eager && i < 2} sizes="(min-width: 1024px) 300px, (min-width: 640px) 31vw, 46vw" />
          </li>
        ))}
      </ul>
    </section>
  );
}

export default function CategoriesPage({ loaderData }: Route.ComponentProps) {
  const root = useRootData();
  const { covers } = loaderData;
  return (
    <div className="mx-auto w-full max-w-7xl px-4 pt-6 pb-16 lg:px-8 lg:pt-10">
      <h1 className="text-2xl font-extrabold lg:text-3xl">{fixedTitle(loaderData.text, 'دسته‌ها')}</h1>
      <div className="tile-rule mt-4 w-24" aria-hidden />
      <FixedIntro text={loaderData.text} className="mt-4 max-w-2xl text-muted-foreground" />
      {/* always there, as the first row of the list was before: a shop with no category still leads to all its products */}
      <p className="mt-6"><Link to="/products" className="inline-flex min-h-11 items-center font-medium text-brand underline-offset-4 hover:underline">همهٔ محصولات</Link></p>
      <Tiles id="categories-title" title="دسته‌ها" eager tiles={(root?.categories ?? []).map(c => ({ to: categoryPath(c.name), name: c.name, count: c.count, cover: coverOf(covers.categories, c.name) }))} />
      <Tiles id="collections-title" title="کالکشن‌ها" tiles={(root?.collections ?? []).map(c => ({ to: collectionPath(c.name), name: c.name, count: c.count, cover: coverOf(covers.collections, c.name) }))} />
    </div>
  );
}
