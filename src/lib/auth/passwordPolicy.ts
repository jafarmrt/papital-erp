import { USERNAME_MIN_LENGTH, usernameKey } from '../users/usernameRules.js';
import { foldPassword, isCommonPassword } from './commonPasswords.js';

/**
 * سیاست رمز عبور (v9.0.217، TD-532، یافته B02-17، تصمیم ت۵ الف): کمینه طول رمز یک ثابت مشترک سرور و مرورگر است و در
 * همه‌جا یکی است: ساختن، ویرایش و بازگرداندن کاربر به‌دست مدیر، تغییر رمز از نمایه، راه‌اندازی اولیه و فرم‌های همین‌ها.
 * پیش‌تر فرم نمایه ۴، مدیر ۶ و API نمایه و راه‌اندازی ۸ نویسه می‌خواستند.
 *
 * After the full review (package 1): a new password is not a common one and does not hold the username
 * (`newPasswordError`, asked by the same forms and by the server). A password in use is left as it is and still signs
 * in; the answer of each sign-in with it tells its owner that it should be changed. Nothing about it is stored.
 */
export const MIN_PASSWORD_LENGTH = 8;

const persianDigits = (n: number): string => String(n).replace(/\d/g, d => '۰۱۲۳۴۵۶۷۸۹'[Number(d)]);

export const PASSWORD_TOO_SHORT_MESSAGE = `رمز عبور باید دست‌کم ${persianDigits(MIN_PASSWORD_LENGTH)} نویسه داشته باشد.`;

export const PASSWORD_COMMON_MESSAGE = 'این رمز عبور رایج است و زود حدس زده می‌شود؛ رمز دیگری بگذارید.';
export const PASSWORD_HOLDS_USERNAME_MESSAGE = 'رمز عبور نباید نام کاربری را در خود داشته باشد.';
export const PASSWORD_NOTICE_ID = 'password-should-change';
/** the code of both refusals */
export const PASSWORD_TOO_SIMPLE = 'PASSWORD_TOO_SIMPLE';
/** what a form that takes a new password says beside its field */
export const PASSWORD_HINT = `دست‌کم ${persianDigits(MIN_PASSWORD_LENGTH)} نویسه، نه نام کاربری و نه رمزی رایج`;
/** shown to the user after a sign-in with a password that would not be taken today; gone when the session ends */
export const PASSWORD_SHOULD_CHANGE_NOTICE = 'رمز عبور شما ساده است و زود حدس زده می‌شود. آن را از «نمایه و تنظیمات»، برگهٔ «تغییر رمز عبور»، عوض کنید.';

/** پیام خطای طول رمز، یا null وقتی رمز کوتاه نیست */
export function passwordLengthError(password: string): string | null {
  return password.length < MIN_PASSWORD_LENGTH ? PASSWORD_TOO_SHORT_MESSAGE : null;
}

/** Why a password of the right length is too simple for this user, or null */
export function simplePasswordError(password: string, username: string): string | null {
  if (isCommonPassword(password)) return PASSWORD_COMMON_MESSAGE;
  const name = usernameKey(username);
  return name.length >= USERNAME_MIN_LENGTH && foldPassword(password).includes(foldPassword(name)) ? PASSWORD_HOLDS_USERNAME_MESSAGE : null;
}

/** Why a new password may not be saved for this user, or null */
export function newPasswordError(password: string, username: string): string | null {
  return passwordLengthError(password) ?? simplePasswordError(password, username);
}
