import { compactSearchText, normalizeSearchText } from '../search/searchText.js';

/**
 * v12 (full review fixes, package 6): the site's search box by words. The text is cut into words and an item is found when
 * every word is somewhere in it, in any order: its name or code, then its category, shown collections, colour and
 * material, then its description. A word is looked for in the text without its spaces, so «گردن بند», «گردن‌بند» and
 * «گردنبند» are one search; a Persian word of one or two letters only at the start of a word, so «مس» is not «شمسه».
 * Pure and shared by the list, its counts and its order; the site only sends the text.
 */
export interface SearchableItem {
  name: string;
  sku: string;
  category: string;
  /** only the collections shown on the site: a hidden one is never found by its name (collections piece 12-3) */
  shownCollections: readonly string[];
  color: string;
  material: string;
  description: string;
}

interface SearchText {
  /** the text without its spaces; its parts (a name, a code) are a line apart, so no word is found across two of them */
  whole: string;
  /** a space before each word */
  starts: string;
}

/** An item's texts as a word is looked for in them, the most telling first: name and code; what it is; its description */
export type SearchTexts = readonly [SearchText, SearchText, SearchText];

const MARKS = /[\u0610-\u061a\u064b-\u065f\u0670\u0640]/g;
/** On top of the fold every search box uses: vowel marks and «ـ» are dropped, «طلائی» is «طلایی» */
const plain = (text: string) => normalizeSearchText(text.replace(MARKS, '').replace(/ئ/g, 'ی').replace(/ؤ/g, 'و'));
const compact = (text: string) => compactSearchText(plain(text));
const CUT = /[\s\u00a0\u200b-\u200f\ufeff،,؛;:.()[\]«»"'!؟?/\\|+]+/;

const textOf = (parts: readonly string[]): SearchText => ({
  whole: parts.map(compact).join('\n'),
  starts: parts.flatMap(part => plain(part).split(CUT)).map(word => ` ${compact(word)}`).join(''),
});

export function searchTextsOf(item: SearchableItem): SearchTexts {
  return [textOf([item.name, item.sku]), textOf([item.category, ...item.shownCollections, item.color, item.material]), textOf([item.description])];
}

/** Joining words and endings that say nothing of an item: «گوشواره‌های نقره‌ای با نگین» asks for گوشواره، نقره and نگین */
const SKIPPED = new Set(['و', 'با', 'از', 'به', 'در', 'برای', 'یا', 'که', 'را', 'این', 'ها', 'های', 'هایی', 'ای', 'ی'].map(compact));
/** A longer text is no search for an item; its further words are not read */
export const SEARCH_WORDS_MAX = 12;

/** The words of a search text, none for a text without a letter or a digit */
export function searchWords(text: string): string[] {
  const words = plain(text).split(CUT).map(compact).filter(Boolean);
  const telling = words.filter(word => !SKIPPED.has(word));
  return [...new Set(telling.length > 0 ? telling : words)].slice(0, SEARCH_WORDS_MAX);
}

const holds = (text: SearchText, word: string) =>
  (word.length > 2 || /[a-z0-9]/.test(word) ? text.whole.includes(word) : text.starts.includes(` ${word}`));

/**
 * How closely an item answers the search: 0 when its name or code holds every word, 1 when its category, collections,
 * colour or material are needed too, 2 when its description is; null when a word is nowhere in it
 */
export function searchRank(texts: SearchTexts, words: readonly string[]): 0 | 1 | 2 | null {
  if (words.length === 0) return null;
  let rank = 0;
  for (const word of words) {
    const at = texts.findIndex(text => holds(text, word));
    if (at < 0) return null;
    if (at > rank) rank = at;
  }
  return rank as 0 | 1 | 2;
}

/**
 * For a search that finds nothing: how much of it an item answers, by its name, code, category, collections, colour and
 * material only. More words found come first, then those in the name; 0 = none.
 */
export function searchNearness(texts: SearchTexts, words: readonly string[]): number {
  let found = 0;
  let named = 0;
  for (const word of words) {
    if (holds(texts[0], word)) { found += 1; named += 1; } else if (holds(texts[1], word)) found += 1;
  }
  return found * (words.length + 1) + named;
}
