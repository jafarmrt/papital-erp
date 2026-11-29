import { randomUUID } from 'node:crypto';
import { Form, Link, useNavigation } from 'react-router';
import type { Route } from './+types/formPage';
import { FORM_STAMP } from '@erp/storefront/storefrontFormRules';
import type { FormSubmitAnswer } from '@erp/storefront/storefrontMessageContracts';
import { accountCall, clientAddress, crossSite, sameSite } from '../lib/account.server';
import { form as readForm } from '../lib/api.server';
import { formStamp, keptStamp, trapRefusal } from '../lib/botTrap.server';
import { allowFormSend } from '../lib/visitorLimit.server';
import { answersOf, formParagraphs, isFormKey, type SiteForm } from '../lib/forms';
import { brandOf } from '../lib/meta';
import { FormSent, SiteFormFields, useAnswerInView, type FormAnswer } from '../components/SiteFormBlock';

/**
 * v12 phase 10f (start plan V12_SITE_NEXT_START_PLAN.md §7.2 «۱۰و»): where a form of «فرم‌های سایت» is sent. A form
 * drawn inside a page posts here: with the script the answer goes back into that page, without it this address shows
 * the form again with what was written and the ERP's reason, or its message once it is sent. The address by itself
 * also shows the form, for a visitor who comes back to it; it is for no search engine (the form's own page is the page
 * the shop put it on).
 * The site's own checks come first, so a robot's form never reaches the ERP: the same site, the robot trap, and a few
 * sends a minute per visitor. The ERP checks every answer; the site sends nothing by itself to what a visitor wrote.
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

export async function action({ request, params }: Route.ActionArgs): Promise<FormAnswer | Response> {
  if (!sameSite(request)) return crossSite();
  const key = String(params.key ?? '');
  const form: SiteForm | null = isFormKey(key) ? await readForm(key) : null;
  // said in place, where the form is drawn: a form sent from inside a page must not turn that page into «پیدا نشد»
  if (!form) return { error: GONE };
  const posted = await request.formData();
  const { answers, values } = answersOf(form, posted);
  const stamp = keptStamp(posted);
  const trapped = trapRefusal(posted);
  if (trapped) return { error: trapped, values, stamp };
  if (!allowFormSend(clientAddress(request))) return { error: TOO_MANY, values, stamp };
  const sentKey = String(posted.get('requestKey') ?? '');
  const sentStamp = String(posted.get('formStamp') ?? '');
  const sent = await accountCall<FormSubmitAnswer>(request, 'POST', `/forms/${key}/submit`, {
    requestKey: REQUEST_KEY.test(sentKey) ? sentKey : randomUUID(), formStamp: FORM_STAMP.test(sentStamp) ? sentStamp : form.stamp, answers,
  });
  if (sent.data) return { reference: String(sent.data.reference ?? ''), successMessage: form.successMessage };
  // the form has changed since the page was drawn: the visitor gets it as it is now, with what they wrote kept
  if (sent.code === 'STOREFRONT_MESSAGE_FORM_CHANGED') {
    const now = await readForm(key, { fresh: true }).catch(() => null);
    if (!now) return { error: GONE, values };
    return { error: 'این فرم در همین فاصله عوض شده است؛ آن را دوباره ببینید و بفرستید.', values, stamp, form: now };
  }
  if (sent.status === 404) return { error: GONE, values };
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
