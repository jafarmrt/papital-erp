import { useEffect, useState } from 'react';
import { Check, Copy } from 'lucide-react';

/**
 * Site review fix 3c (ر۳): «کپی» beside a number to type into a bank's app, drawn only once the page runs in a browser
 * that can copy (as «کپی کد» of site design piece 10): without JavaScript, or on a page the browser lets no script copy
 * from (an http address, some in-app browsers), it could do nothing, and the number stands written beside it, selectable
 * at a tap. `label` names what it copies, for a screen reader («کپی شمارهٔ کارت»); what happened is said in a status
 * line beside the button, since a button's own text is not read out again when it changes.
 */
export function CopyButton({ text, label }: { text: string; label: string }) {
  const [running, setRunning] = useState(false);
  const [state, setState] = useState<'' | 'copied' | 'failed'>('');
  useEffect(() => setRunning(typeof navigator !== 'undefined' && typeof navigator.clipboard?.writeText === 'function'), []);
  useEffect(() => {
    if (!state) return;
    const back = window.setTimeout(() => setState(''), 2500);
    return () => window.clearTimeout(back);
  }, [state]);
  if (!running || !text) return null;
  const copy = () => {
    navigator.clipboard.writeText(text).then(() => setState('copied'), () => setState('failed'));
  };
  const said = state === 'copied' ? 'کپی شد' : state === 'failed' ? 'کپی نشد' : '';
  return (
    <span className="inline-flex shrink-0">
      <button type="button" onClick={copy} aria-label={said ? `${label}: ${said}` : label} data-copy={text}
        className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-control border border-brand/30 bg-card px-3 text-sm font-medium hover:border-brand">
        {state === 'copied' ? <Check className="size-4" aria-hidden /> : <Copy className="size-4" aria-hidden />}
        <span>{said || 'کپی'}</span>
      </button>
      <span role="status" className="sr-only">{said ? `${label}: ${said}` : ''}</span>
    </span>
  );
}
