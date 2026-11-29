import { randomUUID } from 'node:crypto';
import { Form, Link, useNavigation } from 'react-router';
import type { Route } from './+types/formPage';
import { FORM_STAMP } from '@erp/storefront/storefrontFormRules';
import { UNREACHABLE, accountCall, clientAddress, crossSite, sameSite } from '../lib/account.server';
import { form as readForm } from '../lib/api.server';
import { formStamp, keptStamp, trapRefusal } from '../lib/botTrap.server';
import { allowFormRefresh, allowFormSend } from '../lib/visitorLimit.server';
import { answersOf, formParagraphs, isFormKey, type FormValuesSent, type SiteForm } from '../lib/forms';
import { brandOf } from '../lib/meta';
import { FormSent, SiteFormFields, useAnswerInView, type FormAnswer } from '../components/SiteFormBlock';
export { keepPageAfterFormSend as shouldRevalidate } from '../lib/forms';

/**
 * v12 phase 10f (start plan V12_SITE_NEXT_START_PLAN.md §7.2 «۱۰و»): where a form of «فرم‌های سایت» is sent. A form
 * drawn inside a page posts here: with the script the answer goes back into that page, without it this address shows
 * the form again with what was written and the ERP's reason, or its message once it is sent. The address by itself
 * also shows the form, for a visitor who comes back to it; it is for no search engine (the form's own page is the page
 * the shop put it on).
 * The site's own checks come before anything is sent, so a robot's form never reaches the ERP's forms: the same
 * site, the robot trap, and a few sends a minute per visitor (the form itself is read from the copy kept a minute). The ERP checks every answer; the site sends nothing by itself to what a visitor wrote.
 */
const REQUEST_KEY = /^[A-Za-z0-9_-]{16,80}$/;
const GONE = 'این فرم دیگر روی سایت نیست.';
const TOO_MANY = 'در این دقیقه چند بار فرم فرستاده‌اید؛ کمی صبر کنید و دوباره بفرستید.';

export async function loader({ params }: Route.LoaderArgs) {
  const form = isFormKey(params.key) ? await readForm(params.key) : null;
  if (!form) throw new Response('پیدا نشد', { status: 404 });
  return { form, stamp: formStamp() };
}

export const headers = () => ({ 'X-Robots-Tag': 'noindex' });

export function meta({ data, matches }: Route.MetaArgs) {
  return [{ title: data ? `${data.form.title} | ${brandOf(matches).fullName}` : brandOf(matches).fullName }, { name: 'robots', content: 'noindex' }];
}

/** The form as the ERP has it now, asked again; `undefined` when the ERP could not be read (null = no such form) */
const formNow = (key: string): Promise<SiteForm | null | undefined> => readForm(key, { fresh: true }).catch(() => undefined);

/**
 * What a visitor wrote, kept for a form that has changed since they wrote it: an answer stays only where the field is
 * the very one they answered (same name, kind, words and choices in the form they saw and in the form now), and a tick
 * of acceptance never stays: the sentence beside it may be another one now (review of #514, L1). `seen` is the form
 * the visitor filled in, when the site knows it.
 */
function keptValues(seen: SiteForm | null, now: SiteForm, values: FormValuesSent): FormValuesSent {
  const kept: FormValuesSent = {};
  for (const field of now.fields) {
    const before = seen?.fields.find(old => old.id === field.id);
    const same = before && field.kind !== 'consent' && before.kind === field.kind && before.label === field.label && JSON.stringify(before.options) === JSON.stringify(field.options);
    if (same && values[field.id] !== undefined) kept[field.id] = values[field.id];
  }
  return kept;
}

export async function action({ request, params }: Route.ActionArgs): Promise<FormAnswer | Response> {
  if (!sameSite(request)) return crossSite();
  const key = String(params.key ?? '');
  // the copy the site keeps a minute; a store that cannot be read is said in place, with the form left as it stands
  // (review of #514, L2: thrown, it turned the whole page into the error page and the written text was gone)
  let form: SiteForm | null;
  try {
    form = isFormKey(key) ? await readForm(key) : null;
  } catch {
    return { error: UNREACHABLE };
  }
  // said in place, where the form is drawn: a form sent from inside a page must not turn that page into «پیدا نشد»
  if (!form) return { error: GONE };
  const posted = await request.formData();
  const stamp = keptStamp(posted);
  const sentKey = String(posted.get('requestKey') ?? '');
  const sentStamp = String(posted.get('formStamp') ?? '');
  // what was written is put back only into the form it was written in: a send that names another form than the copy
  // kept here is refused without its words (second review of #514, F1: put back by field id alone, a tick stood beside
  // a sentence the shop had rewritten since)
  const written = !FORM_STAMP.test(sentStamp) || sentStamp === form.stamp ? answersOf(form, posted).values : {};
  const trapped = trapRefusal(posted);
  if (trapped) return { error: trapped, values: written, stamp };
  if (!allowFormSend(clientAddress(request))) return { error: TOO_MANY, values: written, stamp };
  const changed = (seen: SiteForm | null, now: SiteForm): FormAnswer => (
    { error: 'این فرم در همین فاصله عوض شده است؛ آن را دوباره ببینید و بفرستید.', values: keptValues(seen, now, answersOf(now, posted).values), stamp, form: now }
  );
  // The answers are read by the fields of the very form the visitor filled in, the one their stamp names. The page a
  // form stands in carries its own copy of the form, so it may be newer than the copy kept here: then the form is
  // asked for again, and a send whose form is neither is answered «the form has changed» without asking the ERP
  // (review of #514, M1: read by the older copy, a new field's answer was dropped and the message still taken).
  if (FORM_STAMP.test(sentStamp) && sentStamp !== form.stamp) {
    // the form is asked for again a bounded number of times a minute, whoever asks (second review of #514, F2: a site
    // that cannot tell its visitors apart let any stamp start a read of the ERP); past it, the copy kept here answers
    if (!allowFormRefresh(key)) return changed(null, form);
    const now = await formNow(key);
    if (now === undefined) return { error: UNREACHABLE, values: written, stamp };
    if (!now) return { error: GONE };
    if (now.stamp !== sentStamp) return changed(null, now);
    form = now;
  }
  const { answers, values } = answersOf(form, posted);
  // the ERP's `FormSubmitAnswer`, written out here: its own file reads the ERP's answer rules, which need packages the site does not install
  const sent = await accountCall<{ reference: string }>(request, 'POST', `/forms/${key}/submit`, {
    requestKey: REQUEST_KEY.test(sentKey) ? sentKey : randomUUID(), formStamp: form.stamp, answers,
  });
  if (sent.status >= 200 && sent.status < 300) {
    // an answer of success that names no message is no success to show
    return sent.data && sent.data.reference !== undefined ? { reference: String(sent.data.reference), successMessage: form.successMessage } : { error: UNREACHABLE, values, stamp };
  }
  // the form has changed between the read above and the ERP's own check: the visitor gets it as it is now
  if (sent.code === 'STOREFRONT_MESSAGE_FORM_CHANGED') {
    const now = await formNow(key);
    if (now === undefined) return { error: UNREACHABLE, values, stamp };
    return now ? changed(form, now) : { error: GONE };
  }
  if (sent.status === 404) {
    // the form has left the site: the kept copy goes too, so its own address stops showing it
    await formNow(key);
    return { error: GONE };
  }
  // the key was taken by an earlier send whose answer never arrived, and the words have changed since: the visitor is
  // told that message arrived, and the next send is a request of its own (review of #514, L5)
  if (sent.code === 'STOREFRONT_REQUEST_KEY_REUSED') {
    return { error: 'پیام پیشین شما رسیده بود. اگر می‌خواهید این را هم بفرستید، دوباره «فرستادن» را بزنید.', values, stamp, renew: true };
  }
  return { error: sent.error, field: sent.field ?? '', values, stamp };
}

export default function FormPage({ loaderData, actionData }: Route.ComponentProps) {
  const answer = actionData as FormAnswer | undefined;
  const form = answer?.form ?? loaderData.form;
  const busy = useNavigation().state === 'submitting';
  const box = useAnswerInView(answer);
  return (
    <div ref={box} className="mx-auto w-full max-w-2xl space-y-5 px-4 pt-8 pb-16 lg:pt-12" data-site-form={form.key}>
      <nav aria-label="مسیر" className="text-sm text-muted-foreground"><Link to="/" className="hover:text-foreground">خانه</Link></nav>
      <h1 className="text-2xl font-extrabold text-balance break-words lg:text-3xl">{form.title}</h1>
      {answer?.reference
        ? <FormSent answer={answer} />
        : (
          <>
            {formParagraphs(form.intro).map((paragraph, index) => <p key={index} className="whitespace-pre-line break-words leading-8 text-muted-foreground">{paragraph}</p>)}
            <Form method="post" className="space-y-5">
              <SiteFormFields form={form} answer={answer} stamp={loaderData.stamp} busy={busy} />
            </Form>
          </>
        )}
    </div>
  );
}
