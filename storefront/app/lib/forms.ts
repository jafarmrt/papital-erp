import type { StorefrontPublicForm } from '@erp/storefront/storefrontFormContracts';
import { FORM_FIELDS_MAX, FORM_FIELD_ID, FORM_FIELD_KINDS, FORM_OPTIONS_MAX, FORM_STAMP, type FormFieldKind } from '@erp/storefront/storefrontFormRules';

/**
 * v12 phase 10f (start plan V12_SITE_NEXT_START_PLAN.md §7.2 «۱۰و»): a form of the ERP's «فرم‌های سایت» as the site may
 * draw it. As with a page, nothing is taken on trust: the form is rebuilt from the fields the site draws, a field of a
 * kind or a name the site does not know is left out, and every text is drawn as text. A form with nothing left to fill
 * in is no form.
 */
/** the shape the ERP answers (`StorefrontPublicForm`), every part of it rebuilt here */
export type SiteForm = StorefrontPublicForm;
export type SiteFormField = SiteForm['fields'][number];

const FORM_KEY = /^[a-z0-9]+(-[a-z0-9]+)*$/;
export const isFormKey = (value: unknown): value is string => typeof value === 'string' && value.length <= 60 && FORM_KEY.test(value);
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
// eslint-disable-next-line no-control-regex
const line = (value: unknown, max: number): string => (typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '');

// eslint-disable-next-line no-control-regex
const isOption = (value: unknown): value is string => typeof value === 'string' && value.trim() !== '' && value.length <= 60 && !/[\u0000-\u001f\u007f-\u009f]/.test(value);

function field(value: unknown): SiteFormField | null {
  if (!isRecord(value) || typeof value.id !== 'string' || !FORM_FIELD_ID.test(value.id) || !FORM_FIELD_KINDS.includes(value.kind as FormFieldKind)) return null;
  const kind = value.kind as FormFieldKind;
  const label = line(value.label, 300);
  if (!label) return null;
  const options = kind === 'choice' || kind === 'choices'
    // an option goes back to the ERP as the answer, and the ERP compares it letter for letter: it is kept as it came
    // (review of #514, L6), and one that is no plain line is left out
    ? [...new Set((Array.isArray(value.options) ? value.options : []).slice(0, FORM_OPTIONS_MAX).filter((option): option is string => isOption(option)))]
    : [];
  // a choice with nothing to choose from is no field
  if ((kind === 'choice' || kind === 'choices') && options.length < 2) return null;
  return { id: value.id, kind, label, required: value.required === true, help: line(value.help, 200), options };
}

/** `GET /forms/:key` of the Storefront API (also what a «فرم» part of a page carries); null for anything that is no form to fill in */
export function siteForm(value: unknown): SiteForm | null {
  if (!isRecord(value) || !isFormKey(value.key) || typeof value.stamp !== 'string' || !FORM_STAMP.test(value.stamp)) return null;
  const title = line(value.title, 120);
  const seen = new Set<string>();
  const fields = (Array.isArray(value.fields) ? value.fields : []).slice(0, FORM_FIELDS_MAX).flatMap((raw) => {
    const kept = field(raw);
    if (!kept || seen.has(kept.id)) return [];
    seen.add(kept.id);
    return [kept];
  });
  if (!title || !fields.some(kept => kept.kind !== 'consent')) return null;
  // plain lines: a line break stays, every other control character is a space
  // eslint-disable-next-line no-control-regex
  const intro = typeof value.intro === 'string' ? value.intro.slice(0, 2000).replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]+/g, ' ').trim() : '';
  return {
    key: value.key, title, intro, fields, submitLabel: line(value.submitLabel, 40) || 'فرستادن', successMessage: line(value.successMessage, 300) || 'پیام شما رسید. سپاس از شما.',
    stamp: value.stamp,
  };
}

/**
 * `shouldRevalidate` of every route a form can be sent from: a form sent in place changes nothing the page shows, so
 * the page's own reads are not made again after it. Made again, a store that cannot be read just then would turn the
 * page, with what the visitor wrote, into the error page (review of #514, L2).
 */
export function keepPageAfterFormSend({ formAction, formMethod, formData, currentUrl, nextUrl, defaultShouldRevalidate }: {
  formAction?: string; formMethod?: string; formData?: FormData; currentUrl?: URL; nextUrl?: URL; defaultShouldRevalidate: boolean;
}): boolean {
  const sentTo = typeof formAction === 'string' ? formAction.split(/[?#]/)[0] : '';
  if (String(formMethod ?? '').toUpperCase() !== 'POST') return defaultShouldRevalidate;
  if (/^\/forms\/[a-z0-9-]{1,60}\/?$/.test(sentTo)) return false;
  // v12 phase 12c: a heart changed in place (`WishlistHeart`) changes nothing else of the page; «علاقه‌مندی‌های من»
  // itself does not take this, so its list follows the heart. A heart sent on to another page (a session that ended,
  // to the sign-in) is a new page, read afresh
  const stays = !currentUrl || !nextUrl || currentUrl.href === nextUrl.href;
  if (/^\/account\/wishlist\/?$/.test(sentTo) && formData?.get('js') === '1' && stays) return false;
  // v12 phase 12d: so does «موجود شد خبرم کن» asked or cancelled in place (`StockAlertButton`)
  if (/^\/account\/stock-alerts\/?$/.test(sentTo) && formData?.get('js') === '1' && stays) return false;
  return defaultShouldRevalidate;
}

/** The words above a form as paragraphs (a blank line starts one) */
export const formParagraphs = (intro: string): string[] => intro.split(/\n{2,}/).map(part => part.trim()).filter(Boolean).slice(0, 20);

/** What a visitor wrote, by the field's name: the form as it is filled in again after a refusal */
export type FormValuesSent = Record<string, string | string[]>;

/**
 * The answers of a posted form, by the form's own fields alone (a name the form does not have is not read): a tick as
 * yes or no, several choices as a list, anything else as the text written. `values` is the same for filling the form
 * in again.
 */
export function answersOf(form: SiteForm, posted: FormData): { answers: Record<string, string | string[] | boolean>; values: FormValuesSent } {
  const answers: Record<string, string | string[] | boolean> = {};
  const values: FormValuesSent = {};
  const text = (name: string, max: number) => posted.getAll(name).filter((entry): entry is string => typeof entry === 'string').map(entry => entry.slice(0, max));
  for (const item of form.fields) {
    if (item.kind === 'consent') {
      const ticked = text(item.id, 10).some(entry => entry !== '');
      answers[item.id] = ticked;
      values[item.id] = ticked ? 'on' : '';
    } else if (item.kind === 'choices') {
      const picked = text(item.id, 200).slice(0, 20);
      answers[item.id] = picked;
      values[item.id] = picked;
    } else {
      const written = text(item.id, item.kind === 'longText' ? 4000 : 400)[0] ?? '';
      answers[item.id] = written;
      values[item.id] = written;
    }
  }
  return { answers, values };
}
