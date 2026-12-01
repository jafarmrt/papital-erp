import { isIPv6 } from 'node:net';

/**
 * v12 phase 7 (site review 1.4): a limit per visitor on what this app asks the ERP for that no cache can answer, the
 * catalog search first. Every visitor reaches the ERP through this one server, so without it one script sending a fresh
 * search each time would fill the ERP's shared read limit and every buyer would see the error page.
 *
 * A fixed one-minute window per visitor address, in memory (one process, `AGENTS.md` §9.1), with the oldest addresses
 * dropped past `KEYS_MAX`. The address is the one the web server in front writes (`clientAddress`, read only with
 * `STOREFRONT_TRUST_PROXY=1`); without it every visitor would share one counter and one script would block them all, so
 * no address means no limit here, and the ERP's own per-visitor and shared limits still hold.
 */
export const SEARCHES_PER_MINUTE = 30;
const WINDOW_MS = 60_000;
const KEYS_MAX = 20_000;

interface Window { start: number; count: number }
const windows = new Map<string, Window>();

/**
 * Whether this visitor may make one more search (or, v12 phase 12a, one more filtered list) now; the answer counts it.
 * An IPv6 visitor is counted by its /64 (`countedAddress`), so one line's many addresses share one count.
 */
export function allowSearch(address: string, now: number = Date.now()): boolean {
  if (!address) return true;
  const key = `search:${countedAddress(address)}`;
  const current = windows.get(key);
  if (!current || now - current.start >= WINDOW_MS) {
    windows.delete(key);
    if (windows.size >= KEYS_MAX) windows.delete(windows.keys().next().value as string);
    windows.set(key, { start: now, count: 1 });
    return true;
  }
  current.count += 1;
  return current.count <= SEARCHES_PER_MINUTE;
}

/** Seconds until this visitor's window opens again (for `Retry-After`) */
export function searchRetryAfter(address: string, now: number = Date.now()): number {
  const current = windows.get(`search:${countedAddress(address)}`);
  return current ? Math.max(1, Math.ceil((current.start + WINDOW_MS - now) / 1000)) : 1;
}

/** v12 phase 10f: the forms of «فرم‌های سایت» one visitor may send in a minute, before the ERP is asked at all */
export const FORM_SENDS_PER_MINUTE = 5;

/**
 * A visitor's address as the forms count it: an IPv6 address by its first half (a home line or a phone holds a whole
 * /64, so each of its addresses would be a visitor of its own; review of #514, L7), an IPv4 address written the IPv6
 * way as itself, any other as it is.
 */
export function countedAddress(address: string): string {
  const plain = address.split('%')[0];
  if (!isIPv6(plain)) return address;
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(plain);
  if (mapped) return mapped[1];
  const [head, tail] = plain.split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const groups = plain.includes('::') ? [...left, ...Array<string>(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right] : left;
  return `${groups.slice(0, 4).map(group => group.replace(/^0+(?=.)/, '').toLowerCase()).join(':')}::/64`;
}

/** the times a minute the site asks the ERP again for one form because a send named another stamp than its copy */
export const FORM_REFRESHES_PER_MINUTE = 12;

/** Whether one form may be asked for again now; the answer counts the read. It is a count of the form, not of a visitor */
export function allowFormRefresh(formKey: string, now: number = Date.now()): boolean {
  const key = `form-refresh:${formKey}`;
  const current = windows.get(key);
  if (!current || now - current.start >= WINDOW_MS) {
    windows.delete(key);
    if (windows.size >= KEYS_MAX) windows.delete(windows.keys().next().value as string);
    windows.set(key, { start: now, count: 1 });
    return true;
  }
  current.count += 1;
  return current.count <= FORM_REFRESHES_PER_MINUTE;
}

/** Whether this visitor may send one more form now; the answer counts the send */
export function allowFormSend(address: string, now: number = Date.now()): boolean {
  if (!address) return true;
  const key = `form:${countedAddress(address)}`;
  const current = windows.get(key);
  if (!current || now - current.start >= WINDOW_MS) {
    windows.delete(key);
    if (windows.size >= KEYS_MAX) windows.delete(windows.keys().next().value as string);
    windows.set(key, { start: now, count: 1 });
    return true;
  }
  current.count += 1;
  return current.count <= FORM_SENDS_PER_MINUTE;
}

/** For tests only: start with no visitor counted */
export function resetVisitorLimits(): void {
  windows.clear();
}
