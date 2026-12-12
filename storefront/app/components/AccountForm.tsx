import { useEffect, useRef, type ReactNode } from 'react';
import { Link } from 'react-router';
import { ACCOUNTS_CLOSED } from '../lib/accountsClosed';
import { faDigits } from '../lib/format';
import type { LucideIcon } from 'lucide-react';

/**
 * v11 phase 8.4b: the frame and fields of the sign-in, sign-up and set-password pages. Built for the phone first: one
 * column, inputs and buttons at least 48px tall, the keyboard each field needs (`inputMode`, `autoComplete`), and the
 * SMS code field marked `one-time-code` so the phone offers the code from the message.
 *
 * Site design piece 5: a page given an `aside` (the wholesale and corporate-gift requests) is two columns from the
 * desktop width, the form and beside it a box of short lines; on a phone the box comes above the form. Without one,
 * every page is exactly the narrow column it was.
 */
export function AccountShell({ title, intro, aside, children, crumb = HOME }: {
  title: string; intro?: ReactNode; aside?: ReactNode; children: ReactNode;
  /** site design piece 8c: the page above this one («حساب من» for a page of the account) */
  crumb?: { to: string; label: string };
}) {
  return (
    <div className={`mx-auto w-full px-4 pt-8 pb-16 lg:pt-12 ${aside ? 'max-w-5xl' : 'max-w-md'}`}>
      <Crumb {...crumb} />
      <h1 className="mt-1 text-2xl font-extrabold text-balance lg:text-3xl">{title}</h1>
      <div className="tile-rule mt-4 w-24" aria-hidden />
      {aside ? (
        <div className="mt-4 grid gap-8 lg:grid-cols-5 lg:gap-12">
          <div className="min-w-0 lg:col-span-3">
            {intro && <div className="text-base leading-8 text-muted-foreground">{intro}</div>}
            <div className="mt-6 space-y-5">{children}</div>
          </div>
          {/* after the form in the page, so a screen reader hears the intro first; drawn above it on a phone */}
          <aside className="order-first h-fit rounded-surface border border-border bg-card p-6 lg:sticky lg:top-28 lg:order-none lg:col-span-2" data-request-aside>{aside}</aside>
        </div>
      ) : (
        <>
          {intro && <div className="mt-4 text-base leading-8 text-muted-foreground">{intro}</div>}
          <div className="mt-6 space-y-5">{children}</div>
        </>
      )}
    </div>
  );
}

const HOME = { to: '/', label: 'خانه' };
/** site design piece 8c: the page above a page of «حساب من» */
export const ACCOUNT_CRUMB = { to: '/account', label: 'حساب من' };

/** Site design piece 8c: the one link back at the top of a page (a full tap target, the same on every page) */
export function Crumb({ to, label }: { to: string; label: string }) {
  return (
    <nav aria-label="مسیر" className="text-sm text-muted-foreground">
      <Link to={to} className="inline-flex min-h-11 items-center hover:text-foreground">{label}</Link>
    </nav>
  );
}

/** site design piece 8c: the one frame of every list of the account (orders, addresses, alerts, reviews): rows in a card */
export const ACCOUNT_LIST = 'divide-y divide-border rounded-surface border border-border bg-card';
/** site design piece 8c: a row's own small action («لغو», «پاک کردن», «حذف»), framed so it reads as a button */
export const ROW_ACTION = 'inline-flex min-h-11 items-center rounded-control border border-border bg-card px-3 text-sm font-medium text-muted-foreground hover:border-destructive hover:text-destructive';

/** site design piece 8c: a phone said back in Persian digits, like the hint above it (an email as it is) */
export const shownContact = (contact: string) => (contact.includes('@') ? contact : faDigits(contact));

/**
 * v12 (owner's report of 10 Azar 1405): the ERP opens accounts only while the site takes orders («ثبت سفارش»), and
 * answered a sign-up then with a bare «پیدا نشد». While ordering is off the account pages say so instead of a form.
 */
export function AccountsClosed() {
  return (
    <>
      <FormNote>{ACCOUNTS_CLOSED}</FormNote>
      <Link to="/contact" className="inline-flex min-h-12 items-center font-bold text-brand hover:underline">تماس با فروشگاه</Link>
    </>
  );
}

/** the short lines beside a request form, each with its icon */
export function AsideLines({ lines }: { lines: ReadonlyArray<{ icon: LucideIcon; text: string }> }) {
  return (
    <ul className="space-y-4 text-base leading-7">
      {lines.map(({ icon: Icon, text }) => (
        <li key={text} className="flex items-start gap-3"><Icon className="mt-1 size-5 shrink-0 text-brand" strokeWidth={1.75} aria-hidden />{text}</li>
      ))}
    </ul>
  );
}

/**
 * Site design piece 8a: a refusal the buyer cannot see is no answer. After the page answers (with JS; without it the
 * browser opens the new page at its top, where this box is), the first field the server refused (`aria-invalid`) in
 * the same form, or else this box, is brought to the middle of the screen and takes the focus (a group of choices: its
 * picked one, or its first), but only when it is out of sight below the site's header: what is already in view is left
 * as it is. With no refused field, a buyer in a code field just opened is not moved either.
 * `answer` is the page's answer, so a second refusal in the same words is shown again.
 */
export function FormError({ message, answer }: { message?: string; answer?: unknown }) {
  const box = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    const own = box.current;
    const form = own?.closest('form');
    if (!message || !own) return;
    const field = form?.querySelector<HTMLElement>('[aria-invalid="true"]');
    if (!field && form && document.activeElement instanceof HTMLElement && form.contains(document.activeElement)
      && document.activeElement.matches('[autocomplete="one-time-code"]')) return;
    // a field not laid out (hidden) has no place to go to: the box then
    const target = field && field.getClientRects().length > 0 ? field : own;
    const header = document.querySelector('[data-site-header]')?.getBoundingClientRect().bottom ?? 0;
    const { top, bottom } = target.getBoundingClientRect();
    if (top >= Math.max(0, header) && bottom <= window.innerHeight) return;
    target.scrollIntoView({ block: 'center' });
    const focusable = target.matches('input, select, textarea, [tabindex]') ? target
      : target.querySelector<HTMLElement>('input:checked') ?? target.querySelector<HTMLElement>('input, select, textarea') ?? own;
    focusable.focus({ preventScroll: true });
  }, [message, answer]);
  if (!message) return null;
  return (
    <p ref={box} role="alert" tabIndex={-1} className="rounded-control border border-destructive/40 bg-card px-4 py-3 text-sm leading-7 text-destructive focus:outline-none">
      {message}
    </p>
  );
}

/** Site design piece 8a: the server's words under the field it refused, beside the box at the top of the form */
function FieldError({ id, error }: { id: string; error?: string }) {
  return error ? <p id={`${id}-error`} data-field-error className="text-sm font-bold leading-6 text-destructive">{error}</p> : null;
}

/** what a field is described by: its refusal first, then its hint */
const describedBy = (id: string, hint?: string, error?: string) => [error ? `${id}-error` : '', hint ? `${id}-hint` : ''].filter(Boolean).join(' ') || undefined;

export function FormNote({ children }: { children: ReactNode }) {
  return <p role="status" className="rounded-control border border-border bg-card px-4 py-3 text-sm leading-7 text-muted-foreground">{children}</p>;
}

const inputClass = 'block min-h-12 w-full rounded-control border bg-card px-4 text-lg text-foreground focus:outline-none focus:ring-2 focus:ring-ring';
/** site design piece 8a: one border colour, never two (the later of two such classes in the built CSS won, so a refused field was never red); a refused one stays red while typed in */
const borderOf = (invalid: boolean) => (invalid ? 'border-destructive' : 'border-muted-foreground focus:border-brand');

export function Field(props: {
  label: string;
  name: string;
  type?: 'text' | 'tel' | 'password' | 'email';
  autoComplete: string;
  inputMode?: 'text' | 'tel' | 'numeric' | 'email';
  defaultValue?: string;
  hint?: string;
  dir?: 'ltr' | 'rtl';
  maxLength?: number;
  required?: boolean;
  autoFocus?: boolean;
  /** the server refused this field: it is marked for screen readers and outlined */
  invalid?: boolean;
  /** site design piece 8a: the server's words for this field, under it (and the field is refused) */
  error?: string;
}) {
  const id = `field-${props.name}`;
  const invalid = Boolean(props.invalid || props.error);
  return (
    <div className="space-y-2">
      <label htmlFor={id} className="block text-base font-bold">{props.label}</label>
      <input
        id={id} name={props.name} type={props.type ?? 'text'} autoComplete={props.autoComplete} inputMode={props.inputMode}
        defaultValue={props.defaultValue} dir={props.dir} maxLength={props.maxLength} required={props.required ?? true}
        autoFocus={props.autoFocus} aria-describedby={describedBy(id, props.hint, props.error)} aria-invalid={invalid || undefined}
        className={`${inputClass} ${borderOf(invalid)} ${props.dir === 'ltr' ? 'text-left' : ''}`}
      />
      <FieldError id={id} error={props.error} />
      {props.hint && <p id={`${id}-hint`} className="text-sm leading-6 text-muted-foreground">{props.hint}</p>}
    </div>
  );
}

export function PhoneField({ defaultValue, autoFocus, invalid, error }: { defaultValue?: string; autoFocus?: boolean; invalid?: boolean; error?: string }) {
  return (
    <Field label="شمارهٔ همراه" name="phone" type="tel" inputMode="tel" autoComplete="tel" dir="ltr" maxLength={20}
      defaultValue={defaultValue} autoFocus={autoFocus} hint="مانند ۰۹۱۲۱۲۳۴۵۶۷" invalid={invalid} error={error} />
  );
}

/** v12 phase 8e: a phone or an email in one field (`contact`); the page says which the ERP takes now */
export function ContactField({ label, ways, defaultValue, autoFocus, invalid }: {
  label: string; ways: { sms: boolean; email: boolean }; defaultValue?: string; autoFocus?: boolean; invalid?: boolean;
}) {
  // the keypad and autofill of the one way on (a phone keeps its tel keypad while the email is off)
  const phoneOnly = !ways.email;
  const emailOnly = ways.email && !ways.sms;
  return (
    <Field label={label} name="contact" type={phoneOnly ? 'tel' : emailOnly ? 'email' : 'text'} dir="ltr" maxLength={254} defaultValue={defaultValue}
      autoComplete={phoneOnly ? 'tel' : emailOnly ? 'email' : 'username'} inputMode={phoneOnly ? 'tel' : emailOnly ? 'email' : 'text'}
      autoFocus={autoFocus} invalid={invalid} hint={phoneOnly ? 'مانند ۰۹۱۲۱۲۳۴۵۶۷' : undefined} />
  );
}

export function CodeField({ byEmail, error }: { byEmail?: boolean; error?: string } = {}) {
  return (
    <Field label={byEmail ? 'کد تأیید' : 'کد پیامک‌شده'} name="code" inputMode="numeric" autoComplete="one-time-code" dir="ltr" maxLength={12} autoFocus error={error}
      hint={byEmail ? "کد شش‌رقمی ده دقیقه اعتبار دارد؛ اگر نرسید، پوشهٔ هرزنامه را هم ببینید." : "کد شش‌رقمی سه دقیقه اعتبار دارد."} />
  );
}

/**
 * `skipCheck` (review of site review fix 3b): the button sends the form without the browser's own check of its fields,
 * for an action that does not need them all filled (fill from a kept address, send the code again, quote again); the
 * server still checks what it reads
 */
export function SubmitButton({ children, intent, busy, secondary, skipCheck }: { children: ReactNode; intent?: string; busy?: boolean; secondary?: boolean; skipCheck?: boolean }) {
  return (
    <button
      type="submit" name={intent ? 'intent' : undefined} value={intent} disabled={busy} formNoValidate={skipCheck || undefined}
      className={secondary
        ? 'inline-flex min-h-12 w-full items-center justify-center rounded-control border border-border bg-card px-6 text-base font-bold hover:border-brand disabled:opacity-60'
        : 'inline-flex min-h-12 w-full items-center justify-center rounded-control bg-primary px-6 text-lg font-bold text-primary-foreground hover:bg-primary/90 disabled:opacity-60'}
    >
      {children}
    </button>
  );
}

/** v11 phase 8.2: a choice from a fixed list (the province), the phone's own picker */
export function SelectField(props: { label: string; name: string; options: readonly string[]; defaultValue?: string; autoComplete: string; invalid?: boolean; error?: string }) {
  const id = `field-${props.name}`;
  const invalid = Boolean(props.invalid || props.error);
  return (
    <div className="space-y-2">
      <label htmlFor={id} className="block text-base font-bold">{props.label}</label>
      <select
        id={id} name={props.name} defaultValue={props.defaultValue ?? ''} autoComplete={props.autoComplete} required aria-invalid={invalid || undefined}
        aria-describedby={describedBy(id, undefined, props.error)} className={`${inputClass} ${borderOf(invalid)}`}
      >
        <option value="" disabled>انتخاب کنید</option>
        {props.options.map(o => <option key={o} value={o}>{o}</option>)}
      </select>
      <FieldError id={id} error={props.error} />
    </div>
  );
}

/** v11 phase 8.2: several lines of text (the address, a note) */
export function TextAreaField(props: {
  label: string; name: string; autoComplete: string; maxLength: number; defaultValue?: string; hint?: string; required?: boolean; invalid?: boolean;
  error?: string;
}) {
  const id = `field-${props.name}`;
  const invalid = Boolean(props.invalid || props.error);
  return (
    <div className="space-y-2">
      <label htmlFor={id} className="block text-base font-bold">{props.label}</label>
      <textarea
        id={id} name={props.name} autoComplete={props.autoComplete} maxLength={props.maxLength} defaultValue={props.defaultValue} rows={3}
        required={props.required ?? true} aria-describedby={describedBy(id, props.hint, props.error)} aria-invalid={invalid || undefined}
        className={`${inputClass} ${borderOf(invalid)} py-3 leading-8`}
      />
      <FieldError id={id} error={props.error} />
      {props.hint && <p id={`${id}-hint`} className="text-sm leading-6 text-muted-foreground">{props.hint}</p>}
    </div>
  );
}

/**
 * v12 phase 8a (site review 2.12): the robot trap of a form (app/lib/botTrap.server.ts): the page's signed stamp, and a
 * field people never see or reach (clipped to nothing, out of the tab order, hidden from screen readers) that only a
 * robot filling every field fills
 */
export function BotTrapFields({ stamp }: { stamp: string }) {
  return (
    <>
      <input type="hidden" name="formAt" value={stamp} />
      <div aria-hidden="true" className="sr-only">
        <label>
          این خانه را خالی بگذارید
          <input type="text" name="contact_website" tabIndex={-1} autoComplete="off" defaultValue="" />
        </label>
      </div>
    </>
  );
}
