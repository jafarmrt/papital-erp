/**
 * Site review fix 3b (ر۲): what a field the browser would not send says, in the site's own words. The browser's own
 * bubble is in the phone's language (English on most phones) and stands under the sticky header; these words go under
 * the field instead, in the same red as a refusal of the server (site design piece 8a), and say the same as the server
 * would where the server has words for it.
 */

/** the part of a field's `ValidityState` and kind the words are chosen by */
export interface FieldState {
  valueMissing: boolean;
  typeMismatch: boolean;
  /** the field's `type` (`text`, `email`, `checkbox`, `radio`, `file`, …) or `select` / `textarea` */
  kind: string;
}

export const FIELD_WORDS = {
  write: 'این را بنویسید.',
  pick: 'یکی را انتخاب کنید.',
  tick: 'این را تیک بزنید.',
  file: 'یک فایل انتخاب کنید.',
  email: 'نشانی ایمیل را درست بنویسید (مانند name@example.com).',
  fix: 'این را درست بنویسید.',
} as const;

/** the words for a field the browser would not send */
export function invalidMessage(state: FieldState): string {
  if (state.valueMissing) {
    if (state.kind === 'radio' || state.kind === 'select' || state.kind === 'select-one' || state.kind === 'select-multiple') return FIELD_WORDS.pick;
    if (state.kind === 'checkbox') return FIELD_WORDS.tick;
    if (state.kind === 'file') return FIELD_WORDS.file;
    return FIELD_WORDS.write;
  }
  if (state.typeMismatch && state.kind === 'email') return FIELD_WORDS.email;
  return FIELD_WORDS.fix;
}
