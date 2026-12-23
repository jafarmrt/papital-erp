import { compactSearchText } from '../search/searchText.js';

/** Edits (insert, delete, replace) that turn one text into the other */
function editDistance(a: string, b: string): number {
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    for (let j = 1; j <= b.length; j++) {
      current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    previous = current;
  }
  return previous[b.length];
}

/**
 * v12 full review, package 5: the category name the user most likely meant by an unknown one («مهره هاا» for «مهره‌ها»), or
 * null. Spacing, joiners and letter forms do not count (`compactSearchText`); up to two typing slips do, one in a short name.
 */
export function nearestCategory(name: string, known: readonly string[]): string | null {
  const wanted = compactSearchText(name);
  if (!wanted) return null;
  let best: { name: string; distance: number } | null = null;
  for (const candidate of known) {
    const text = compactSearchText(candidate);
    const distance = editDistance(wanted, text);
    const allowed = Math.min(wanted.length, text.length) >= 6 ? 2 : 1;
    if (distance <= allowed && (!best || distance < best.distance)) best = { name: candidate, distance };
  }
  return best?.name ?? null;
}
