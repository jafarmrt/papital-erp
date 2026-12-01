import { fixedPageOf, type PageKind } from '../../../lib/storefront/storefrontPageRules';

const note = 'rounded-xl border border-sky-200 bg-sky-50 p-3 text-xs leading-6 text-sky-900';

/**
 * What the page editor says above a page's fields when the page is not one the shop made with an address of its own: a
 * fixed page (v12 phase 10c), «صفحهٔ اصلی» (10e) or a «بستهٔ بخش‌ها» with where it is used (site design piece 11). Moved
 * out of `PageEditor.tsx` in piece 11.
 */
export function PageKindNote({ kind, slug, usedBy }: { kind: PageKind; slug: string; usedBy: readonly string[] }) {
  if (kind === 'fixed') {
    const path = fixedPageOf(slug)?.path;
    return (
      <p role="note" className={note}>
        این صفحهٔ ثابت سایت است{path ? <> (<span dir="ltr">{path}</span>)</> : ''}: فرم و کار آن در خود سایت است و عوض نمی‌شود. این‌جا فقط عنوان، متن بالای صفحه و عنوان و توضیح جست‌وجوی آن نوشته می‌شود. تا «انتشار»، سایت متن کنونی خودش را نشان می‌دهد.
      </p>
    );
  }
  if (kind === 'home') return <p role="note" className={note}>این صفحهٔ اصلی سایت است. تا آن را منتشر نکنید، سایت همان صفحهٔ اصلی امروزش را نشان می‌دهد؛ با «برداشتن از روی سایت» هم به همان برمی‌گردد.</p>;
  if (kind !== 'block') return null;
  return (
    <p role="note" className={note}>
      این یک «بستهٔ بخش‌ها» است: نشانی روی سایت ندارد. بخش‌های نسخهٔ منتشرشدهٔ آن زیر صفحهٔ ویژه‌ای که در «صفحه‌های ویژه» آن را برگزیده، یا زیر محصولات کالکشنی که در «کالکشن‌های سایت» آن را برگزیده است، می‌آید.
      {usedBy.length > 0 ? ` به کار رفته در ${usedBy.map(title => `«${title}»`).join('، ')}.` : ' هنوز در هیچ صفحهٔ ویژه یا کالکشنی به کار نرفته است.'}
    </p>
  );
}
