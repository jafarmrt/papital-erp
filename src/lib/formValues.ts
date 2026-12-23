/**
 * Whether two sets of form values are the same to the user (full review fixes, package 9). An empty field is empty
 * whether it holds '', null, undefined or nothing at all, and a number is the same as its text, because number fields
 * keep either. Functions are not values.
 */
const isEmpty = (value: unknown) => value === undefined || value === null || value === '' || typeof value === 'function';

const isPlain = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

export function sameFormValues(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (isEmpty(a) || isEmpty(b)) return isEmpty(a) && isEmpty(b);
  if (a instanceof Date || b instanceof Date) return a instanceof Date && b instanceof Date && a.getTime() === b.getTime();
  if (a instanceof Set || b instanceof Set) return a instanceof Set && b instanceof Set && sameFormValues([...a].sort(), [...b].sort());
  if (a instanceof Map || b instanceof Map) return a instanceof Map && b instanceof Map && sameFormValues([...a], [...b]);
  // a picked file is its own identity
  if (a instanceof Blob || b instanceof Blob) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((value, i) => sameFormValues(value, b[i]));
  }
  if (isPlain(a) && isPlain(b)) {
    return [...new Set([...Object.keys(a), ...Object.keys(b)])].every(key => sameFormValues(a[key], b[key]));
  }
  if (typeof a !== typeof b && !isPlain(a) && !isPlain(b)) return String(a) === String(b);
  return false;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  isPlain(value) && !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value) as object | null);

/**
 * The values a form was opened with, after some of its fields took a new value without the user: a field that still held
 * what it was opened with takes the new value as its first one; a field the user had changed keeps its first value. Goes
 * into records and into lists of the same length; a list that grew or shrank is left as it was.
 */
export function withLateAnswers(openedWith: unknown, before: unknown, now: unknown): unknown {
  if (Object.is(before, now)) return openedWith;
  if (Array.isArray(openedWith) && Array.isArray(before) && Array.isArray(now)) {
    if (openedWith.length !== now.length || before.length !== now.length) return openedWith;
    return now.map((value: unknown, i) => withLateAnswers(openedWith[i], before[i], value));
  }
  if (isRecord(openedWith) && isRecord(before) && isRecord(now)) {
    return Object.fromEntries([...new Set([...Object.keys(openedWith), ...Object.keys(now)])].map(key => [key, withLateAnswers(openedWith[key], before[key], now[key])]));
  }
  return sameFormValues(openedWith, before) ? now : openedWith;
}

/** Its records and lists copied, all the way down; every other value is itself */
export function copyOfFormValues(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(copyOfFormValues);
  if (isRecord(value)) return Object.fromEntries(Object.entries(value).map(([key, part]) => [key, copyOfFormValues(part)]));
  return value;
}
