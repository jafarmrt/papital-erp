import { toLatinDigits } from '../numericInput.js';

/**
 * The second sign-in step (full review, package 1): off until a user turns it on for their own account in the profile. The
 * sign-in then asks, after the password, for the six-digit code of an authenticator app. Shared by the server and the forms.
 */
export const SECOND_STEP_REQUIRED = 'SECOND_STEP_REQUIRED';
export const SECOND_STEP_WRONG = 'SECOND_STEP_WRONG';
export const SECOND_STEP_UNREADABLE = 'SECOND_STEP_UNREADABLE';
export const SECOND_STEP_LOCKED = 'SECOND_STEP_LOCKED';
export const SECOND_STEP_ON = 'SECOND_STEP_ON';
export const SECOND_STEP_NOT_STARTED = 'SECOND_STEP_NOT_STARTED';
export const SECOND_STEP_OWN_ACCOUNT = 'SECOND_STEP_OWN_ACCOUNT';

export const SECOND_STEP_REQUIRED_MESSAGE = 'کد شش‌رقمی برنامهٔ کدساز گوشی را هم وارد کنید.';
export const SECOND_STEP_WRONG_MESSAGE = 'کد درست نیست یا زمانش گذشته است. کد تازهٔ برنامهٔ کدساز را وارد کنید؛ ساعت گوشی باید روی تنظیم خودکار باشد.';
export const SECOND_STEP_UNREADABLE_MESSAGE = 'کد این حساب روی سرور سنجیده نمی‌شود، چون کلید رمزنگاری سرور عوض شده یا برداشته شده است. مدیر سامانه باید ورود دومرحله‌ای این حساب را خاموش کند.';

export const SECOND_STEP_NO_SERVER_KEY_MESSAGE = 'کلید رمزنگاری روی سرور تعریف نشده است؛ تا مدیر سامانه آن را نگذارد، ورود دومرحله‌ای روشن نمی‌شود.';

/** as the server answers it; the secret key is answered only once, when the step is being set up */
export interface SecondStepView { enabled: boolean; enabledAt: string | null }
export interface SecondStepSetup { secretKey: string; link: string }

/** The six digits of a typed code, Persian digits and spaces accepted; '' when it is not a code */
export function secondStepCode(typed: unknown): string {
  const digits = toLatinDigits(typeof typed === 'string' ? typed : '').replace(/[\s-]/g, '');
  return /^\d{6}$/.test(digits) ? digits : '';
}

/** The key in groups of four, as authenticator apps show it */
export function groupedKey(key: string): string {
  return key.match(/.{1,4}/g)?.join(' ') ?? '';
}
