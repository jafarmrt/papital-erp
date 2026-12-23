/** An action title for reading its meaning: no vowel marks, half spaces as spaces, one spelling of «تأیید» and of the Arabic letters */
function normalizedActionTitle(title?: string | null): string {
  return (title || '').toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/\u200c/g, ' ')
    .replace(/[يى]/g, 'ی').replace(/ك/g, 'ک').replace(/\s+/g, ' ').trim();
}

const REFUSAL_WORD = /^(رد(ه|شده|شدن|کردن)?|لغو(شده|کردن)?|مخالفت)$/;
const EITHER = 'یا';

/**
 * Whether a title names a refusal: «رد», «لغو» or «مخالفت» as a word of its own (never the end of «موارد» or the start of
 * «ردیابی»), or «عدم تأیید». One side of a choice («تأیید یا رد درخواست»), what comes after a refusal («بازگشت پس از رد») and a
 * reopening («بازگشایی سند رد شده») refuse nothing.
 */
function titleRefuses(title: string): boolean {
  const words = title.replace(/\//g, ` ${EITHER} `).split(/[^\p{L}]+/u).filter(Boolean);
  if (words[0] === 'بازگشایی') return false;
  return words.some((word, i) => {
    const refuses = REFUSAL_WORD.test(word) || (word === 'عدم' && words[i + 1] === 'تایید');
    if (!refuses || words[i - 1] === EITHER || words[i + 1] === EITHER) return false;
    return !(words[i - 1] === 'از' && (words[i - 2] === 'پس' || words[i - 2] === 'بعد'));
  });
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
