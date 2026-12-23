/** An action title for reading its meaning: no vowel marks, half spaces as spaces, one spelling of «تأیید» and of the Arabic letters */
function normalizedActionTitle(title?: string | null): string {
  return (title || '').toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/\u200c/g, ' ')
    .replace(/[يى]/g, 'ی').replace(/ك/g, 'ک').replace(/\s+/g, ' ').trim();
}

/**
 * «رد» at the start of a title, or before another word of it («برگشت و رد سند»). Always a word of its own, never the end of
 * «موارد» or the start of «ردیابی»; a title that ends in it («تأیید یا رد») offers a choice and is not a refusal.
 */
const REFUSES = /^[^\p{L}]*رد(ه|شده|شدن|کردن)?(?!\p{L})|[^\p{L}]رد[^\p{L}]* \p{L}/u;
const DISAPPROVES = /(?<!یا )عدم تایید/;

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
  const t = normalizedActionTitle(title);
  return key.includes('reject') || key === 'fail' || key === 'qc_fail' || isCancelAction(key)
    || REFUSES.test(t) || DISAPPROVES.test(t) || t.includes('لغو') || t.includes('مخالفت');
}
