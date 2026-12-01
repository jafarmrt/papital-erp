import { Form, Link } from 'react-router';
import { Search } from 'lucide-react';
import { categoryPath } from '../lib/brand';

/**
 * The wide search field of «جست‌وجو» (v12 phase 8a): a GET form to /products, so it works without JavaScript and counts
 * against the same per-visitor search limit. Site design piece 4: shared with the «پیدا نشد» page.
 */
export function ProductSearchForm({ autoFocus = false, className = '' }: { autoFocus?: boolean; className?: string }) {
  return (
    // named, as the header has a search of its own on the same page
    <Form method="get" action="/products" role="search" aria-label="جست‌وجو در محصولات" className={className}>
      <label className="relative flex items-center">
        <span className="sr-only">جست‌وجو در محصولات</span>
        <input
          type="search" name="q" placeholder="نام محصول، رنگ یا کالکشن" enterKeyHint="search" autoFocus={autoFocus}
          className="h-14 w-full rounded-control border border-muted-foreground bg-card pe-3 ps-12 text-base text-foreground placeholder:text-muted-foreground"
        />
        <Search className="pointer-events-none absolute start-4 size-5 text-muted-foreground" strokeWidth={1.75} aria-hidden />
      </label>
      <button type="submit" className="mt-4 inline-flex min-h-12 w-full items-center justify-center rounded-control bg-primary px-6 font-medium text-primary-foreground">جست‌وجو</button>
    </Form>
  );
}

const chip = 'inline-flex min-h-11 items-center rounded-control border border-border bg-card px-4 text-sm font-medium transition-colors duration-(--motion) hover:border-brand';

/** the shop's categories as links to browse (and, where asked, «همهٔ محصولات» first) */
export function CategoryLinks({ categories, all = false, className = '' }: { categories: ReadonlyArray<{ name: string }>; all?: boolean; className?: string }) {
  return (
    <ul className={`flex flex-wrap gap-2 ${className}`}>
      {all ? <li><Link to="/products" className={chip}>همهٔ محصولات</Link></li> : null}
      {categories.map(c => (
        <li key={c.name}><Link to={categoryPath(c.name)} className={chip}>{c.name}</Link></li>
      ))}
    </ul>
  );
}
