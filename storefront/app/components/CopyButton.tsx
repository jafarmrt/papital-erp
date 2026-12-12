import { useEffect, useState } from 'react';
import { Check, Copy } from 'lucide-react';

/**
 * Site review fix 3c (ر۳): «کپی» beside a number to type into a bank's app, drawn only once the page runs in the browser
 * (as «کپی کد» of site design piece 10): without JavaScript it could do nothing, and the number stands written beside
 * it, selectable at a tap. `label` names what it copies, for a screen reader («کپی شمارهٔ کارت»).
 */
export function CopyButton({ text, label }: { text: string; label: string }) {
  const [running, setRunning] = useState(false);
  const [copied, setCopied] = useState(false);
  useEffect(() => setRunning(true), []);
  useEffect(() => {
    if (!copied) return;
    const back = window.setTimeout(() => setCopied(false), 2500);
    return () => window.clearTimeout(back);
  }, [copied]);
  if (!running || !text) return null;
  const copy = () => {
    navigator.clipboard?.writeText(text).then(() => setCopied(true), () => setCopied(false));
  };
  return (
    <button type="button" onClick={copy} aria-label={copied ? `${label}: کپی شد` : label} data-copy={text}
      className="inline-flex min-h-11 shrink-0 items-center justify-center gap-1.5 rounded-control border border-brand/30 bg-card px-3 text-sm font-medium hover:border-brand">
      {copied ? <Check className="size-4" aria-hidden /> : <Copy className="size-4" aria-hidden />}
      <span aria-live="polite">{copied ? 'کپی شد' : 'کپی'}</span>
    </button>
  );
}
