import { employmentIsOver, serviceEndOf } from './employmentEnd.js';
import { PERSONNEL_USER_LINK_PERMISSION } from './personnelUserLinks.js';

/**
 * The sign-in account of a person who leaves (full review, package 1): when the employment ends or the file is deleted, the
 * form asks whether the linked account closes too, default yes. The server closes it only when asked
 * (`closeUserAccount`), with «مدیریت کاربران» and the rules of the users page. The server and the form both read this file.
 */
export const PERSONNEL_ACCOUNT_CLOSE_PERMISSION = PERSONNEL_USER_LINK_PERMISSION;

export const ACCOUNT_CLOSE_FORBIDDEN_MESSAGE = 'بستن حساب ورود با کسی است که «مدیریت کاربران» دارد. تیک بسته شدن حساب را بردارید و دوباره ذخیره کنید.';
export const ACCOUNT_CLOSE_OWN_MESSAGE = 'این پرسنل به حساب ورود خود شما وصل است و از این‌جا بسته نمی‌شود.';
export const ACCOUNT_CLOSE_NEEDS_END_MESSAGE = 'حساب ورود فقط همراه وضعیت «قطع همکاری» بسته می‌شود.';

export const ACCOUNT_CLOSE_HINT = 'با ذخیره، این شخص بی‌درنگ از همهٔ دستگاه‌ها بیرون می‌رود و دیگر وارد نمی‌شود. مدیر می‌تواند همان حساب را از بخش کاربران بازگرداند.';
export const ACCOUNT_CLOSE_FUTURE_HINT = 'تاریخ پایان کار هنوز نرسیده است؛ اگر حساب را همین حالا می‌بندید، تیک بزنید.';
export const ACCOUNT_STAYS_OPEN_NOTE = 'اگر این شخص حساب ورود باز دارد، باز می‌ماند؛ بستنش با کسی است که «مدیریت کاربران» دارد.';

export interface AccountCloseQuestion {
  /** the values of the form as it stands */
  form: { employmentStatus?: string | null; endDate?: string | null };
  /** the stored person; null for a new one */
  stored: { employmentStatus?: string | null; userId?: number | string | null } | null;
  /** the live accounts the viewer may see (deleted ones are not in it) */
  users: ReadonlyArray<{ id: number | string; username?: string; full_name?: string }>;
  mayClose: boolean;
  ownUserId?: number | string | null;
  todayIso: string;
}

export type AccountCloseOffer =
  | { kind: 'none' }
  | { kind: 'note'; text: string }
  | { kind: 'ask'; label: string; hint: string; closeByDefault: boolean };

/** What the form shows about the linked account of a person whose status is «قطع همکاری» */
export function accountCloseOffer({ form, stored, users, mayClose, ownUserId, todayIso }: AccountCloseQuestion): AccountCloseOffer {
  const accountId = Number(stored?.userId);
  if (!stored || !accountId || serviceEndOf(form).kind === 'open') return { kind: 'none' };
  if (!mayClose) return { kind: 'note', text: ACCOUNT_STAYS_OPEN_NOTE };
  const account = users.find(u => Number(u.id) === accountId);
  if (!account) return { kind: 'none' };
  if (Number(ownUserId) === accountId) return { kind: 'note', text: ACCOUNT_CLOSE_OWN_MESSAGE };
  const over = employmentIsOver(form, todayIso);
  return {
    kind: 'ask',
    label: `حساب ورود «${account.username || account.full_name}» هم بسته شود`,
    hint: over ? ACCOUNT_CLOSE_HINT : ACCOUNT_CLOSE_FUTURE_HINT,
    // a person who had already left before this save keeps the account's state unless the user ticks it
    closeByDefault: over && serviceEndOf(stored).kind === 'open',
  };
}

/** whether the save asks for the close: the user's own tick, else the default */
export const closesAccount = (offer: AccountCloseOffer, ticked: boolean | null): boolean => offer.kind === 'ask' && (ticked ?? offer.closeByDefault);

/** The second question of deleting a personnel file; null when the person has no live account the viewer may close */
export function deleteAccountQuestion(
  person: { userId?: number | string | null },
  { users, mayClose, ownUserId }: Pick<AccountCloseQuestion, 'users' | 'mayClose' | 'ownUserId'>,
): { title: string; message: string; confirmText: string; cancelText: string } | null {
  const account = mayClose ? users.find(u => Number(u.id) === Number(person.userId)) : undefined;
  if (!account || Number(ownUserId) === Number(account.id)) return null;
  return {
    title: 'حساب ورود این پرسنل',
    message: `پروندهٔ پرسنل حذف می‌شود. حساب ورود «${account.username || account.full_name}» هم بسته شود؟ با بستن، این شخص بی‌درنگ از همهٔ دستگاه‌ها بیرون می‌رود و مدیر می‌تواند حساب را بعد بازگرداند.`,
    confirmText: 'حساب هم بسته شود',
    cancelText: 'حساب باز بماند',
  };
}
