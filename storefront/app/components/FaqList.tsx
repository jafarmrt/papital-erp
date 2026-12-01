import { ChevronDown } from 'lucide-react';

/**
 * Site design piece 11 (docs/roadmap/V12_SITE_DESIGN_START_PLAN.md §10.7): the questions of «پرسش‌های پرتکرار», each a
 * `<details>` that opens its answer, so it works without JavaScript and a screen reader hears it as a button that opens.
 * No structured data for search engines is made for it (plan decision 6).
 */
export function FaqList({ items, deep }: { items: ReadonlyArray<{ question: string; answer: string }>; deep: boolean }) {
  return (
    <div className="space-y-3">
      {items.map((item, i) => (
        <details key={i} className={`group rounded-surface border ${deep ? 'border-current/20' : 'border-border bg-card'}`}>
          <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 font-bold leading-7 [&::-webkit-details-marker]:hidden">
            <span className="min-w-0 break-words">{item.question}</span>
            <ChevronDown className="size-5 shrink-0 motion-safe:transition-transform group-open:rotate-180" aria-hidden />
          </summary>
          <p className={`break-words px-4 pb-4 leading-8 ${deep ? 'opacity-85' : 'text-muted-foreground'}`}>{item.answer}</p>
        </details>
      ))}
    </div>
  );
}
