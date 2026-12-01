import { useEffect, useState } from 'react';
import { Check, Copy, TicketPercent } from 'lucide-react';
import type { CampaignFact } from '@erp/storefront/storefrontCampaignRules';
import { PAGE_ICON_SHAPES } from './pageIcons';

/**
 * «کپی کد», drawn only once the page runs in the browser (site design piece 10, plan §3.9): without JavaScript it could do
 * nothing, and the code stands written beside it to be copied by hand
 */
function CopyCode({ code }: { code: string }) {
  const [running, setRunning] = useState(false);
  const [copied, setCopied] = useState(false);
  useEffect(() => setRunning(true), []);
  if (!running) return null;
  const copy = () => {
    navigator.clipboard?.writeText(code).then(() => setCopied(true), () => setCopied(false));
  };
  return (
    <button type="button" onClick={copy} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-control border border-brand/30 bg-card px-4 font-medium hover:border-brand">
      {copied ? <Check className="size-4" aria-hidden /> : <Copy className="size-4" aria-hidden />}
      {copied ? 'کپی شد' : 'کپی کد'}
    </button>
  );
}

export const SALE_HINT = 'کد روی کالاهای حراجی کار نمی‌کند.';

export function CodeBox({ code, saleHint }: { code: string; saleHint: boolean }) {
  return (
    <aside aria-label="کد تخفیف" className="mt-8 flex flex-col gap-3 rounded-surface border-2 border-dashed border-brand/40 bg-brand-soft p-4 sm:flex-row sm:items-center sm:justify-between lg:p-5">
      <p className="flex items-center gap-3">
        <TicketPercent className="size-6 shrink-0 text-brand" strokeWidth={1.5} aria-hidden />
        <span className="leading-7">
          هنگام ثبت سفارش این کد را بنویسید:
          <bdi dir="ltr" className="mt-1 block font-mono text-lg font-bold tracking-wider text-brand sm:ms-2 sm:mt-0 sm:inline">{code}</bdi>
          {saleHint ? <span className="mt-1 block text-sm text-muted-foreground">{SALE_HINT}</span> : null}
        </span>
      </p>
      <CopyCode code={code} />
    </aside>
  );
}

const FACT_COLUMNS: Readonly<Record<number, string>> = { 1: '', 2: 'sm:grid-cols-2', 3: 'sm:grid-cols-2 lg:grid-cols-3', 4: 'sm:grid-cols-2 lg:grid-cols-4' };
const card = 'rounded-surface border border-border bg-card p-4';

/**
 * Site design piece 10: the page's «کارت خبر» in one row under its top; the page's discount code, when it has one, is the
 * last card of the row (the same words and «کپی کد» as the code's own box)
 */
export function FactRow({ facts, code, saleHint }: { facts: readonly CampaignFact[]; code: string; saleHint: boolean }) {
  return (
    <ul aria-label="خبرهای این صفحه" className={`mt-6 grid gap-3 lg:mt-8 ${FACT_COLUMNS[facts.length + (code ? 1 : 0)] ?? ''}`}>
      {facts.map((fact, i) => {
        const Icon = PAGE_ICON_SHAPES[fact.icon];
        return (
          <li key={i} className={`${card} flex gap-3`}>
            <Icon className="mt-0.5 size-6 shrink-0 text-brand" strokeWidth={1.5} aria-hidden />
            <div>
              <p className="font-bold leading-7">{fact.title}</p>
              {fact.text ? <p className="mt-1 text-sm leading-6 text-muted-foreground">{fact.text}</p> : null}
            </div>
          </li>
        );
      })}
      {code ? (
        <li aria-label="کد تخفیف" className="flex flex-col gap-3 rounded-surface border-2 border-dashed border-brand/40 bg-brand-soft p-4">
          <p className="flex gap-3">
            <TicketPercent className="mt-0.5 size-6 shrink-0 text-brand" strokeWidth={1.5} aria-hidden />
            <span className="leading-7">
              هنگام ثبت سفارش این کد را بنویسید:
              <bdi dir="ltr" className="mt-1 block font-mono text-lg font-bold tracking-wider text-brand">{code}</bdi>
              {saleHint ? <span className="mt-1 block text-sm text-muted-foreground">{SALE_HINT}</span> : null}
            </span>
          </p>
          <CopyCode code={code} />
        </li>
      ) : null}
    </ul>
  );
}
