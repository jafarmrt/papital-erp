/**
 * Site design piece 10 (docs/roadmap/V12_SITE_DESIGN_START_PLAN.md §10.6): the moment a campaign page or the notice bar
 * counts down to, as the ERP sends it (`countdownTo`: the end of a Tehran day, ISO), and how much is left of it.
 */
const ISO_MOMENT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

/**
 * The moment as the site keeps it: a moment written as the ERP writes one (`toISOString`, UTC), and a real one, else null
 * (no countdown: an older ERP sends none)
 */
export function countdownMomentOf(value: unknown): string | null {
  if (typeof value !== 'string' || !ISO_MOMENT.test(value)) return null;
  const at = Date.parse(value);
  return !Number.isNaN(at) && new Date(at).toISOString() === value ? value : null;
}

export interface TimeLeft { days: number; hours: number; minutes: number }

/**
 * What is left from `now` (ms) to `to`, in whole days, hours and minutes, a part of a minute counted as a whole one (so
 * the last seconds still read «۱ دقیقه», never «۰»); null once the moment has come, or when `to` is no moment.
 */
export function timeLeft(to: string, now: number): TimeLeft | null {
  const end = Date.parse(to);
  if (Number.isNaN(end) || end <= now) return null;
  const minutes = Math.ceil((end - now) / 60_000);
  return { days: Math.floor(minutes / 1440), hours: Math.floor((minutes % 1440) / 60), minutes: minutes % 60 };
}
