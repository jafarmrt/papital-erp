import { fin } from '../financialDecimal.js';
import { DECIMAL_PATTERN, decimalTextScaleIssue, normalizeGroupedDecimalString } from '../numericInput.js';
import type { RialDisplayUnit } from '../rialDisplay.js';
import { GLOBAL_SEARCH_SECTIONS, type GlobalSearchSection } from './globalSearchResult.js';
import { normalizeSearchText } from './searchText.js';

/**
 * What a global search text asks for: «فاکتور ۱۱۰» is the number 110 among the documents, and «۱٬۲۵۰٬۰۰۰» is also an amount.
 * The kind of record only adds its own reading: the whole text is still searched in every section.
 */

/** an amount typed in the search; decimal texts */
export interface SearchAmount {
  /** in rials (a number typed in toman times ten), or null when a foreign currency was named */
  rial: string | null;
  /** the number itself, for records in another currency, or null when «ریال» or «تومان» was named */
  foreign: string | null;
  /** the named foreign currency; null means any */
  currency: string | null;
}

export interface SectionSearch {
  /** normalized texts, the most specific first; a row that holds one of them is found */
  texts: string[];
  amount: SearchAmount | null;
}

const UNIT_WORDS: Readonly<Record<string, string>> = {
  'ریال': 'IRR', 'تومان': 'TOMAN', 'یورو': 'EUR', 'دلار': 'USD', 'درهم': 'AED', 'پوند': 'GBP',
};

/** the amount a text names, or null; the number is read in the unit the screens show unless the text names one */
export function parseSearchAmount(text: string, displayUnit: RialDisplayUnit): SearchAmount | null {
  let rest = normalizeSearchText(text).replace(/^مبلغ\s+/, '');
  let unit: string | null = null;
  for (const [word, code] of Object.entries(UNIT_WORDS)) {
    if (!rest.endsWith(word)) continue;
    unit = code;
    rest = rest.slice(0, -word.length).trim();
    break;
  }
  // a number with a space inside is a phone or two codes, and one with a leading zero is a code
  if (/\s/.test(rest) || /^0\d/.test(rest)) return null;
  const number = normalizeGroupedDecimalString(rest);
  if (!DECIMAL_PATTERN.test(number) || decimalTextScaleIssue(number) || !fin(number).isPositive()) return null;
  const foreignUnit = unit !== null && unit !== 'IRR' && unit !== 'TOMAN';
  const inToman = (unit ?? displayUnit) === 'TOMAN';
  return {
    rial: foreignUnit ? null : (inToman ? fin(number).multiply(10) : fin(number)).toString(),
    foreign: unit === null || foreignUnit ? number : null,
    currency: foreignUnit ? unit : null,
  };
}

/** the words that name a kind of record, as `normalizeSearchText` leaves them; the longer ones first */
const KIND_WORDS: ReadonlyArray<readonly [string, readonly GlobalSearchSection[]]> = ([
  ['پیش فاکتور', ['documents']], ['پیشفاکتور', ['documents']], ['فاکتور فروش', ['documents']], ['فاکتور خرید', ['documents']],
  ['فاکتور', ['documents']], ['رسید', ['documents', 'treasury']], ['حواله', ['documents']],
  ['سند حسابداری', ['vouchers']], ['سند', ['vouchers', 'documents']],
  ['فیش حقوقی', ['payslips']], ['فیش حقوق', ['payslips']], ['فیش', ['payslips']],
  ['دریافت', ['treasury']], ['پرداخت', ['treasury']],
  ['حساب بانکی', ['bankAccounts']], ['حساب', ['bankAccounts']], ['صندوق', ['bankAccounts']],
  ['همکار', ['personnel']], ['پرسنل', ['personnel']],
  ['طرف حساب', ['customers']], ['مشتری', ['customers']],
  ['پروژه', ['projects']], ['کالا', ['items']], ['محصول', ['items']],
  ['شماره', GLOBAL_SEARCH_SECTIONS],
] as Array<readonly [string, readonly GlobalSearchSection[]]>).sort((a, b) => b[0].length - a[0].length);

/** the text after a leading word: after a space or a colon, or a number written against the word («فاکتور۱۱۰») */
function afterWord(text: string, word: string): string | null {
  if (!text.startsWith(word)) return null;
  const rest = text.slice(word.length);
  return /^[\s:]/.test(rest) || /^\d/.test(rest) ? rest.replace(/^[\s:]+/, '') : null;
}

/** how each section reads the search text */
export function parseGlobalSearch(q: string, displayUnit: RialDisplayUnit): Record<GlobalSearchSection, SectionSearch> {
  const full = normalizeSearchText(q);
  // the hamza of «شمارهٔ ۱۱۰» and repeated spaces only matter to finding the leading word
  const worded = full.replace(/\u0654/g, '').replace(/\s+/g, ' ');
  let named: readonly GlobalSearchSection[] = [];
  let rest = '';
  for (const [word, sections] of KIND_WORDS) {
    const after = afterWord(worded, word);
    if (!after) continue;
    named = sections;
    rest = afterWord(after, 'شماره') || after;
    break;
  }
  const whole: SectionSearch = { texts: [full], amount: parseSearchAmount(full, displayUnit) };
  const kind: SectionSearch = { texts: [rest, full], amount: parseSearchAmount(rest, displayUnit) };
  return Object.fromEntries(
    GLOBAL_SEARCH_SECTIONS.map(section => [section, named.includes(section) ? kind : whole]),
  ) as Record<GlobalSearchSection, SectionSearch>;
}
