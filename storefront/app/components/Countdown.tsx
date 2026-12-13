import { useEffect, useState, type ReactNode } from 'react';
import { faDigits } from '../lib/format';
import { timeLeft, type TimeLeft } from '../lib/countdown';

/**
 * Site design piece 10 (docs/roadmap/V12_SITE_DESIGN_START_PLAN.md §10.6): «شمارش معکوس تا پایان» of a campaign page, of
 * its banner on the home page and of the notice bar. The server, and the browser's first drawing, show `children`, the
 * line of today («تا پایان ۳۰ آذر»), so a page without JavaScript reads the same as before. Once the page runs, the days,
 * hours and minutes left take its place, drawn again at each minute that passes; at the end it says the offer is over and
 * stops. A screen reader reads the time left once, as one sentence: nothing is announced as it changes.
 */
export const COUNTDOWN_OVER = 'این پیشنهاد تمام شد';

const spoken = (left: TimeLeft) => {
  const parts = [[left.days, 'روز'], [left.hours, 'ساعت'], [left.minutes, 'دقیقه']] as const;
  const said = parts.filter(([value]) => value > 0).map(([value, unit]) => `${faDigits(value)} ${unit}`);
  return `${said.join(' و ')} مانده`;
};

/**
 * the time left from now, and again at each minute that passes (to the second the shown minutes change); once `to` has
 * come, the time left to `then` (a page whose sale ended before it goes on to its own end), else nothing
 */
function useTimeLeft(to: string, then: string | null): TimeLeft | null | undefined {
  // undefined until the first count in the browser
  const [left, setLeft] = useState<TimeLeft | null | undefined>(undefined);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = () => {
      const now = Date.now();
      const target = timeLeft(to, now) || !then ? to : then;
      const next = timeLeft(target, now);
      setLeft(next);
      if (!next) return;
      const rest = (Date.parse(target) - now) % 60_000;
      timer = setTimeout(tick, (rest === 0 ? 60_000 : rest) + 50);
    };
    tick();
    return () => clearTimeout(timer);
  }, [to, then]);
  return left;
}

export function Countdown({ to, then = null, children, inline = false, lead = '', className = '' }: {
  to: string;
  /** a later moment to count on to once `to` has come (the end of the page's own days after its sale's) */
  then?: string | null;
  /** what the server draws, and the browser until the page runs: the line of today, or nothing */
  children?: ReactNode;
  /** one line of words (the notice bar), not the three boxes */
  inline?: boolean;
  /** words before the inline line, drawn only with it (the notice bar's « · ») */
  lead?: string;
  className?: string;
}) {
  // effects run only in the browser: the server, and the browser's first drawing, keep `children`
  const left = useTimeLeft(to, then);
  if (left === undefined) return children ?? null;
  if (inline) return <>{lead}<span data-countdown={left ? '' : 'over'} className={className}>{left ? spoken(left) : COUNTDOWN_OVER}</span></>;
  if (!left) return <p data-countdown="over" className={`text-sm font-medium text-muted-foreground ${className}`}>{COUNTDOWN_OVER}</p>;
  const boxes = [[left.days, 'روز'], [left.hours, 'ساعت'], [left.minutes, 'دقیقه']] as const;
  return (
    <div data-countdown className={className}>
      <p className="sr-only">{`تا پایان این پیشنهاد ${spoken(left)}`}</p>
      <div aria-hidden className="flex items-end gap-2">
        {boxes.map(([value, unit]) => (
          // a tile-white box, light again on the lapis home banner (brand book 3.3)
          <span key={unit} data-tone="light" className="flex min-w-16 flex-col items-center rounded-control border border-border bg-card px-3 py-2">
            <span className="text-2xl font-bold leading-8 tabular-nums text-foreground">{faDigits(value)}</span>
            <span className="text-sm text-muted-foreground">{unit}</span>
          </span>
        ))}
        <span className="pb-2 text-sm font-medium text-brand">مانده</span>
      </div>
    </div>
  );
}
