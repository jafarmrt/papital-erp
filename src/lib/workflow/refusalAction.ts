/** An action title for reading its meaning: no vowel marks, half spaces as spaces, one spelling of «تأیید» and of the Arabic letters */
function normalizedActionTitle(title?: string | null): string {
  return (title || '').toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/\u200c/g, ' ')
    .replace(/[يى]/g, 'ی').replace(/ك/g, 'ک').replace(/\s+/g, ' ').trim();
}

const REFUSAL_WORD = /^(رد(ه|شده|شدن|کردن)?|لغو(شده|کردن)?|مخالفت)$/;
const APPROVAL_WORD = /^(تایید\p{L}*|قبول|پذیرش|موافقت|تصویب|ادامه)$/u;
const EITHER = 'یا';

/** «رد», «لغو» or «مخالفت» as a word of its own (never the end of «موارد» or the start of «ردیابی»), or «عدم تأیید» */
const refuses = (words: string[]) => words.some((word, i) => {
  if (!REFUSAL_WORD.test(word) && !(word === 'عدم' && words[i + 1]?.startsWith('تایید'))) return false;
  // what comes after a refusal: «بازگشت پس از رد»
  return !(words[i - 1] === 'از' && (words[i - 2] === 'پس' || words[i - 2] === 'بعد'));
});
const approves = (words: string[]) => !refuses(words) && words.some(word => APPROVAL_WORD.test(word));

/**
 * Whether a title names a refusal. One that also offers an approval («تأیید یا رد درخواست») refuses nothing by itself, while
 * «لغو یا رد سفارش» refuses either way; a reopening («بازگشایی سند رد شده») is no refusal.
 */
function titleRefuses(title: string): boolean {
  const words = title.replace(/\//g, ` ${EITHER} `).split(/[^\p{L}]+/u).filter(Boolean);
  if (words[0] === 'بازگشایی') return false;
  const sides: string[][] = [[]];
  for (const word of words) {
    if (word === EITHER) sides.push([]);
    else sides[sides.length - 1].push(word);
  }
  return sides.some(refuses) && !sides.some(approves);
}

/** Whether a workflow action calls the record off (`cancel_order`) rather than refuses it */
export function isCancelAction(actionKey?: string | null): boolean {
  return (actionKey || '').toLowerCase().includes('cancel');
}

/**
 * Whether a workflow action refuses or cancels the record. It decides the step's inbox cards (no card of its own beside a
 * forward action), the history status, and the notice to the record's makers (docs/rules/workflow.md, rule 13).
 */
export function isRefusalAction(actionKey?: string | null, title?: string | null): boolean {
  const key = (actionKey || '').toLowerCase().trim();
  return key.includes('reject') || key === 'fail' || key === 'qc_fail' || isCancelAction(key)
    || titleRefuses(normalizedActionTitle(title));
}
