import type { Route } from './+types/search';
import { useRootData } from '../root';
import { siteEnv } from '../lib/site.server';
import { pageMeta } from '../lib/meta';
import { fixedText } from '../lib/fixedText.server';
import { fixedHead, fixedTitle } from '../lib/fixedText';
import { FixedIntro } from '../components/FixedIntro';
import { CategoryLinks, ProductSearchForm } from '../components/ProductSearch';

/**
 * v12 phase 8a: «جست‌وجو» of the phone's bottom bar: one wide field that searches the products (a GET form to /products,
 * so it works without JavaScript and counts against the same per-visitor search limit), and the categories to browse.
 */
export async function loader() {
  return { siteUrl: siteEnv().siteUrl, text: await fixedText('fixed-search') };
}

export function meta({ data, matches }: Route.MetaArgs) {
  return [...pageMeta({ matches, ...fixedHead(data?.text, { title: 'جست‌وجو', description: 'جست‌وجو در محصولات پاپیتال' }), path: '/search', siteUrl: data?.siteUrl ?? '' }), { name: 'robots', content: 'noindex' }];
}

export default function SearchPage({ loaderData }: Route.ComponentProps) {
  const root = useRootData();
  return (
    <div className="mx-auto w-full max-w-xl px-4 pt-6 pb-16 lg:pt-10">
      <h1 className="text-2xl font-extrabold lg:text-3xl">{fixedTitle(loaderData.text, 'جست‌وجو')}</h1>
      <FixedIntro text={loaderData.text} className="mt-4 text-muted-foreground" />
      <ProductSearchForm autoFocus className="mt-6" />
      {(root?.categories ?? []).length ? (
        <section className="mt-10" aria-label="دسته‌ها">
          <h2 className="text-lg font-bold">یا از دسته‌ها ببینید</h2>
          <CategoryLinks categories={root?.categories ?? []} className="mt-3" />
        </section>
      ) : null}
    </div>
  );
}
