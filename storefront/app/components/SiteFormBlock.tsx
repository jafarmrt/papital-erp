import { useEffect, useId, useRef, useState } from 'react';
import { useFetcher, useRouteLoaderData } from 'react-router';
import { formFitsCompact } from '@erp/storefront/storefrontFormRules';
import { formParagraphs, type FormValuesSent, type SiteForm, type SiteFormField } from '../lib/forms';
import { BotTrapFields, FormError } from './AccountForm';

/**
 * v12 phase 10f (start plan V12_SITE_NEXT_START_PLAN.md §7.2 «۱۰و»): a form of the ERP's «فرم‌های سایت», drawn by the
 * site itself from the form's fields. It is a plain form posted to `/forms/<key>`, so it works without JavaScript (the
 * answer is then that address's own page); with the script it is sent in place and its answer shows where the form is.
 * Every label, hint and option is drawn as text. The form carries the stamp of the form it was drawn from, the robot trap's own stamp
 * and, once the script has loaded, a key of its own for the request (a second press of the button sends nothing twice).
 */
export interface FormAnswer {
  /** the message's number: the form was sent */
  reference?: string;
  successMessage?: string;
  error?: string;
  /** the form's field the ERP refused ('' = the form itself) */
  field?: string;
  /** what the visitor wrote, to fill the form in again */
  values?: FormValuesSent;
  /** the robot trap's stamp to send again with */
  stamp?: string;
  /** the form as it is now, when the ERP said it has changed since the page was drawn */
  form?: SiteForm;
  /** the request's key was taken by an earlier send: the next send goes out under a key of its own */
  renew?: boolean;
}

const inputClass = 'block min-h-12 w-full rounded-control border bg-card px-4 text-lg text-foreground focus:outline-none focus:ring-2 focus:ring-ring';
const faNumber = (n: number) => n.toLocaleString('fa-IR', { useGrouping: false });

function FieldInput({ field, id, value, invalid, described }: { field: SiteFormField; id: string; value: string | string[] | undefined; invalid: boolean; described: string | undefined }) {
  const text = typeof value === 'string' ? value : '';
  // site design piece 8a: one border colour, never two (a refused field was never red), red while typed in too
  const border = invalid ? 'border-destructive' : 'border-muted-foreground focus:border-brand';
  const common = { id, name: field.id, required: field.required, 'aria-describedby': described, 'aria-invalid': invalid || undefined } as const;
  switch (field.kind) {
    case 'longText':
      return <textarea {...common} rows={5} maxLength={2000} defaultValue={text} className={`${inputClass} py-3 leading-8 ${border}`} />;
    case 'mobile':
      return <input {...common} type="tel" inputMode="tel" autoComplete="tel" dir="ltr" maxLength={20} defaultValue={text} placeholder="۰۹۱۲۳۴۵۶۷۸۹" className={`${inputClass} text-left ${border}`} />;
    case 'email':
      return <input {...common} type="email" inputMode="email" autoComplete="email" dir="ltr" maxLength={254} defaultValue={text} className={`${inputClass} text-left ${border}`} />;
    case 'number':
      return <input {...common} type="text" inputMode="decimal" dir="ltr" maxLength={24} defaultValue={text} className={`${inputClass} text-left ${border}`} />;
    case 'date':
      return <input {...common} type="text" inputMode="numeric" dir="ltr" maxLength={12} defaultValue={text} placeholder="۱۴۰۵/۱۰/۱۵" className={`${inputClass} text-left ${border}`} />;
    default:
      return <input {...common} type="text" maxLength={200} defaultValue={text} className={`${inputClass} ${border}`} />;
  }
}

/** `refusal`: the reason the ERP refused this field, written beside it as well (the form's own reason stands above the first field) */
function FormField({ field, id, value, refusal }: { field: SiteFormField; id: string; value: string | string[] | undefined; refusal: string }) {
  const invalid = refusal !== '';
  const described = [field.help ? `${id}-hint` : '', invalid ? `${id}-refusal` : ''].filter(Boolean).join(' ') || undefined;
  const hint = (
    <>
      {invalid ? <p id={`${id}-refusal`} className="text-sm leading-6 text-destructive">{refusal}</p> : null}
      {field.help ? <p id={`${id}-hint`} className="text-sm leading-6 text-muted-foreground">{field.help}</p> : null}
    </>
  );
  const optional = field.required ? null : <span className="ms-2 text-sm font-normal text-muted-foreground">(اختیاری)</span>;
  if (field.kind === 'consent') {
    return (
      <div className="space-y-2">
        <label className="flex min-h-12 min-w-0 items-start gap-3 text-base leading-8">
          <input type="checkbox" name={field.id} defaultChecked={value === 'on'} required={field.required} aria-invalid={invalid || undefined} aria-describedby={described} className="mt-2 size-5 shrink-0" />
          <span className="min-w-0 break-words">{field.label}</span>
        </label>
        {hint}
      </div>
    );
  }
  if (field.kind === 'choice' || field.kind === 'choices') {
    const picked = Array.isArray(value) ? value : typeof value === 'string' && value ? [value] : [];
    return (
      <fieldset className="min-w-0 space-y-2" aria-describedby={described}>
        <legend className="max-w-full text-base font-bold break-words">{field.label}{optional}</legend>
        <div className={`space-y-1 rounded-control border bg-card p-2 ${invalid ? 'border-destructive' : 'border-border'}`}>
          {field.options.map((option, index) => (
            <label key={option} className="flex min-h-11 min-w-0 items-center gap-3 rounded-control px-2 text-base">
              {/* one choice of a required field is asked for by the browser; several are checked when the form is sent */}
              <input type={field.kind === 'choice' ? 'radio' : 'checkbox'} name={field.id} value={option} defaultChecked={picked.includes(option)} required={field.kind === 'choice' && field.required && index === 0} aria-invalid={invalid || undefined} className="size-5 shrink-0" />
              <span className="min-w-0 break-words">{option}</span>
            </label>
          ))}
        </div>
        {hint}
      </fieldset>
    );
  }
  return (
    <div className="min-w-0 space-y-2">
      <label htmlFor={id} className="block text-base font-bold break-words">{field.label}{optional}</label>
      <FieldInput field={field} id={id} value={value} invalid={invalid} described={described} />
      {hint}
    </div>
  );
}

/**
 * The fields of a form, its hidden parts and its button, inside whichever `<form>` posts them. `row` (site design piece
 * 14, a form drawn «فشرده»): the ticks of acceptance first, then the other fields and the button side by side (one under
 * the other on a phone), so the focus still meets the button last.
 */
export function SiteFormFields({ form, answer, stamp, busy, row = false }: { form: SiteForm; answer: FormAnswer | undefined; stamp: string; busy: boolean; row?: boolean }) {
  const id = useId();
  // a key of the request's own, made in the browser: a form sent without the script gets one from the server
  // the key is the request's: the same words sent again go under the same key (the ERP answers the message it took),
  // and a send the ERP said it had already taken under this key is followed by a request of its own
  const [requestKey, setRequestKey] = useState('');
  useEffect(() => { setRequestKey(typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : ''); }, [answer?.reference, answer?.renew, form.stamp]);
  // a form that has changed is drawn anew (by its stamp), so nothing written for the form before it stays in a field by itself
  const drawField = (field: SiteFormField) => (
    <FormField key={`${form.stamp}-${field.id}`} field={field} id={`${id}-${field.id}`} value={answer?.values?.[field.id]} refusal={answer?.error && answer.field === field.id ? answer.error : ''} />
  );
  const button = (
    <button type="submit" disabled={busy} className={`inline-flex min-h-12 w-full items-center justify-center rounded-control bg-primary px-6 text-lg font-bold text-primary-foreground hover:bg-primary/90 disabled:opacity-60 sm:w-auto ${row ? 'max-w-full text-center break-words sm:mt-8' : ''}`}>
      {busy ? 'در حال فرستادن…' : form.submitLabel}
    </button>
  );
  const hidden = (
    <>
      <input type="hidden" name="formStamp" value={form.stamp} />
      <input type="hidden" name="requestKey" value={requestKey} />
      <BotTrapFields stamp={answer?.stamp ?? stamp} />
    </>
  );
  if (row) {
    // the fields wrap onto a line of their own before any gets narrower than 12rem (10rem on a computer, where the words take two fifths and two boxes and the button fit in the rest), and the button too when its words are
    // long; the button stands level with the boxes (under a one-line label), so a help line or a refusal under a box
    // does not move it. The hidden parts come first, so the row is the last thing in the form and leaves no gap under it
    return (
      <>
        {hidden}
        <FormError message={answer?.error} />
        {form.fields.filter(field => field.kind === 'consent').map(drawField)}
        <div data-form-row className="flex flex-wrap items-start gap-3">
          {form.fields.filter(field => field.kind !== 'consent').map(field => <div key={`${form.stamp}-${field.id}`} className="min-w-0 grow basis-48 lg:basis-40">{drawField(field)}</div>)}
          {button}
        </div>
      </>
    );
  }
  return (
    <>
      <FormError message={answer?.error} />
      {form.fields.map(drawField)}
      {hidden}
      {button}
    </>
  );
}

/** What is shown in place of a form once it is sent */
export function FormSent({ answer }: { answer: FormAnswer }) {
  return (
    <div role="status" tabIndex={-1} data-tone="light" className="space-y-2 rounded-surface border border-border bg-card p-5 text-foreground">
      <p className="text-lg font-bold leading-8">{answer.successMessage}</p>
      {answer.reference && /^\d{1,12}$/.test(answer.reference) ? <p className="text-sm text-muted-foreground">{`شمارهٔ پیام: ${faNumber(Number(answer.reference))}`}</p> : null}
    </div>
  );
}

/**
 * Where the answer to a sent form is: the box a ref of this hook is on brings it into view and under the keyboard, so a
 * visitor who pressed the button at the foot of a long form is not left looking at the foot. A refused field is the
 * place to write again; the form's own reason and the «رسید» box are read from where they stand.
 */
export function useAnswerInView(answer: FormAnswer | undefined) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!answer || !box.current) return;
    const refused = answer.field && /^f[0-9]{1,4}$/.test(answer.field) ? box.current.querySelector<HTMLElement>(`[name="${answer.field}"]`) : null;
    const target = answer.reference ? box.current.querySelector<HTMLElement>('[role="status"]') : refused ?? box.current.querySelector<HTMLElement>('[role="alert"]');
    if (!target) return;
    if (answer.reference || refused) target.focus({ preventScroll: true });
    target.scrollIntoView({ block: 'center' });
  }, [answer]);
  return box;
}

/**
 * A form inside a page: sent in place when the script has loaded, and to `/forms/<key>` when it has not. `compact` (site
 * design piece 14, «فشرده»): the form's title and words on one side and its fields in a row on the other, on the part's
 * own ground (in a white box on a deep one, so every word and focus ring reads); a form too long for it is drawn in full.
 */
export function SiteFormBlock({ form: drawn, heading = 'h2', compact = false, deep = false }: { form: SiteForm; heading?: 'h1' | 'h2'; compact?: boolean; deep?: boolean }) {
  const fetcher = useFetcher<FormAnswer>();
  // the robot trap's stamp comes with every page (the root loader), so a form may stand on any of them
  const stamp = (useRouteLoaderData('root') as { formStamp?: string } | undefined)?.formStamp ?? '';
  const answer = fetcher.data;
  // the ERP said the form has changed: the fields are the form's as it is now, with what was written kept where it fits
  const form = answer?.form ?? drawn;
  const box = useAnswerInView(answer);
  const Heading = heading;
  const paragraphs = formParagraphs(form.intro);
  if (compact && formFitsCompact(form.fields)) {
    return (
      <div ref={box} className="grid items-center gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] lg:gap-12" data-site-form={form.key} data-form-layout="compact">
        <div className="min-w-0 space-y-3">
          <Heading className="text-2xl font-extrabold text-balance break-words lg:text-3xl">{form.title}</Heading>
          {paragraphs.map((paragraph, index) => <p key={index} className="whitespace-pre-line break-words leading-8 opacity-90">{paragraph}</p>)}
        </div>
        <div className="min-w-0">
          {answer?.reference
            ? <FormSent answer={answer} />
            : (
              <fetcher.Form method="post" action={`/forms/${form.key}`} className={deep ? 'space-y-4 rounded-surface bg-background p-4 text-foreground lg:p-5' : 'space-y-4'} data-tone={deep ? 'light' : undefined}>
                <SiteFormFields form={form} answer={answer} stamp={stamp} busy={fetcher.state !== 'idle'} row />
              </fetcher.Form>
            )}
        </div>
      </div>
    );
  }
  return (
    <div ref={box} className="mx-auto max-w-2xl space-y-5" data-site-form={form.key}>
      <Heading className="text-2xl font-extrabold text-balance break-words lg:text-3xl">{form.title}</Heading>
      {paragraphs.map((paragraph, index) => <p key={index} className="whitespace-pre-line break-words leading-8 opacity-90">{paragraph}</p>)}
      {answer?.reference
        ? <FormSent answer={answer} />
        : (
          <fetcher.Form method="post" action={`/forms/${form.key}`} className="space-y-5 rounded-surface bg-background p-4 text-foreground lg:p-6" data-tone="light">
            <SiteFormFields form={form} answer={answer} stamp={stamp} busy={fetcher.state !== 'idle'} />
          </fetcher.Form>
        )}
    </div>
  );
}
