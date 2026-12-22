import { Form, Link, data, redirect, useNavigation } from 'react-router';
import type { Route } from './+types/accountForgotPassword';
import { publicSettings } from '../lib/api.server';
import { siteEnv } from '../lib/site.server';
import { accountCall, crossSite, safeNext, sameSite, sessionCookie, type SessionAnswer } from '../lib/account.server';
import { ACCOUNT_HOME } from '../lib/brand';
import { dropPendingChoices } from '../lib/stockAlerts.server';
import { clearKeptProofCookie, contactOf, contactWrong, keptProofCookie, keptProofOf, proofFields, sendCode, verifyCode } from '../lib/contactCode.server';
import { pageMeta } from '../lib/meta';
import { contactLabel } from '../lib/contactLabel';
import { AccountShell, AccountsClosed, CodeField, ContactField, Field, FormError, FormNote, shownContact, SubmitButton } from '../components/AccountForm';

/**
 * v12 phase 8e (start plan §5): a forgotten password. The buyer writes the account's phone or email, gets a code (an SMS
 * or an email, whichever the ERP can send now), and writes the code with the new password in one form; the ERP sets it,
 * ends every other session and signs the buyer in. No account for that phone or email is said only to the one who
 * proved it. With neither way on, the page sends the buyer to the shop. A password the ERP does not take leaves the proof
 * unused, as does an ERP that is busy or away, so it waits in an httpOnly cookie and the buyer sends the password again
 * with no new code.
 */
type Step = 'contact' | 'code' | 'password';

const PROOF_COOKIE = 'sf_reset_proof';
const PROOF_COOKIE_PATH = '/account';
interface ActionAnswer { step: Step; contact: string; error?: string; field?: string }

export async function loader({ request }: Route.LoaderArgs) {
  const settings = await publicSettings();
  return {
    smsLogin: settings.smsLogin === true, emailLogin: settings.emailLogin === true, ordering: settings.ordering === true,
    next: safeNext(new URL(request.url).searchParams.get('next'), ACCOUNT_HOME), siteUrl: siteEnv().siteUrl,
  };
}

export function meta({ data, matches }: Route.MetaArgs) {
  return [...pageMeta({ matches, title: 'فراموشی رمز', description: 'گذاشتن رمز تازه برای حساب خرید در پاپیتال', path: '/account/forgot-password', siteUrl: data?.siteUrl ?? '' }), { name: 'robots', content: 'noindex' }];
}

export async function action({ request }: Route.ActionArgs) {
  if (!sameSite(request)) return crossSite();
  const settings = await publicSettings();
  const ways = { sms: settings.smsLogin === true, email: settings.emailLogin === true };
  const form = await request.formData();
  const intent = String(form.get('intent') ?? '');
  const next = safeNext(String(form.get('next') ?? ''), ACCOUNT_HOME);
  const typed = String(form.get('contact') ?? '').slice(0, 254);
  const contact = contactOf(typed);
  if (!contact) return { step: 'contact', contact: typed, error: contactWrong(ways.sms, ways.email) };
  if (intent === 'send-code') {
    const sent = await sendCode(request, contact, ways);
    return sent.error && !sent.wait ? { step: 'contact', contact: contact.value, error: sent.error } : { step: 'code', contact: contact.value, error: sent.error || undefined };
  }
  if (intent === 'reset') {
    const kept = form.has('code') ? null : keptProofOf(request, PROOF_COOKIE);
    const verified = kept?.contact.value === contact.value ? { proof: kept.proof, error: '' } : await verifyCode(request, contact, form.get('code'));
    if (!verified.proof) return { step: 'code', contact: contact.value, error: verified.error, field: 'code' };
    const answer = await accountCall<SessionAnswer>(request, 'POST', '/auth/reset-password', {
      ...proofFields(contact, verified.proof), password: String(form.get('password') ?? '').slice(0, 200),
    });
    const headers = new Headers();
    // the proof is still good when the ERP refused the password or was busy (429), and as a rule when it could not be
    // reached; when it was used after all, the next try is told so and starts again
    if (!answer.data && (answer.field === 'password' || answer.status === 429 || answer.status >= 500)) {
      headers.append('Set-Cookie', keptProofCookie(PROOF_COOKIE, PROOF_COOKIE_PATH, contact, verified.proof));
      return data({ step: 'password', contact: contact.value, error: answer.error, field: answer.field } satisfies ActionAnswer, { headers });
    }
    headers.append('Set-Cookie', clearKeptProofCookie(PROOF_COOKIE, PROOF_COOKIE_PATH));
    if (!answer.data) return data({ step: 'contact', contact: contact.value, error: answer.error, field: answer.field } satisfies ActionAnswer, { headers });
    headers.append('Set-Cookie', sessionCookie(answer.data.sessionToken));
    return redirect(next, { headers: dropPendingChoices(headers, next) });
  }
  return { step: 'contact', contact: contact.value };
}

const INTRO: Partial<Record<Step, string>> = {
  code: 'کدی را که برایتان فرستاده شد و رمز تازه را بنویسید.',
  password: 'کد شما تأیید شد؛ رمز تازه را بنویسید.',
};

export default function ForgotPasswordPage({ loaderData, actionData }: Route.ComponentProps) {
  const { smsLogin, emailLogin, next } = loaderData;
  const answer = actionData as ActionAnswer | undefined;
  const busy = useNavigation().state === 'submitting';
  const step: Step = answer?.step ?? 'contact';
  const sentBy = answer?.contact?.includes('@') ? 'به ایمیل' : 'با پیامک به';

  if (!loaderData.ordering) return <AccountShell title="فراموشی رمز"><AccountsClosed /></AccountShell>;
  if (!smsLogin && !emailLogin) {
    return (
      <AccountShell title="فراموشی رمز" intro="گذاشتن رمز تازه اکنون از سایت ممکن نیست؛ با فروشگاه تماس بگیرید.">
        <Link to="/contact" className="inline-block min-h-11 py-2 text-base font-bold text-brand underline-offset-4 hover:underline">تماس با فروشگاه</Link>
      </AccountShell>
    );
  }
  return (
    <AccountShell title="فراموشی رمز" intro={INTRO[step] ?? `${contactLabel(smsLogin, emailLogin)} حساب خود را بنویسید تا کد برایتان فرستاده شود.`}>
      {step === 'contact' && (
        <Form method="post" className="space-y-5" replace>
          <input type="hidden" name="next" value={next} />
          <FormError message={answer?.error} />
          <ContactField label={contactLabel(smsLogin, emailLogin)} ways={{ sms: smsLogin, email: emailLogin }} defaultValue={answer?.contact} autoFocus />
          <SubmitButton intent="send-code" busy={busy}>فرستادن کد</SubmitButton>
        </Form>
      )}
      {step !== 'contact' && answer && (
        <Form method="post" className="space-y-5" replace>
          <input type="hidden" name="next" value={next} />
          <input type="hidden" name="contact" value={answer.contact} />
          {answer.error ? <FormError message={answer.error} /> : <FormNote>{`کد ${sentBy} `}<span dir="ltr">{shownContact(answer.contact)}</span>{' فرستاده شد.'}</FormNote>}
          {step === 'code' && <CodeField byEmail={answer.contact.includes('@')} />}
          <Field label="رمز تازه" name="password" type="password" autoComplete="new-password" dir="ltr" maxLength={200} hint="دست‌کم هشت نویسه؛ نه شمارهٔ همراه و نه رمز رایجی مثل ۱۲۳۴۵۶۷۸." />
          <SubmitButton intent="reset" busy={busy}>گذاشتن رمز تازه</SubmitButton>
          {step === 'code' && <SubmitButton intent="send-code" busy={busy} secondary>کد نرسید؟ دوباره بفرست</SubmitButton>}
        </Form>
      )}
      <p className="text-base leading-8 text-muted-foreground">
        رمز یادتان آمد؟ <Link to="/account/sign-in" className="font-bold text-brand underline-offset-4 hover:underline">ورود</Link>
      </p>
    </AccountShell>
  );
}
