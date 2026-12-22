import { employmentIsOver, serviceEndOf } from './employmentEnd.js';
import { PERSONNEL_USER_LINK_PERMISSION } from './personnelUserLinks.js';

/**
 * The user account of a person who leaves (full review, package 1): when the employment ends or the file is deleted, the
 * page asks whether the linked account closes too, default yes. The server closes it only when asked
 * (`closeUserAccount`), with «مدیریت کاربران» and the rules of the users page. The server and the page both read this file.
 */
export const PERSONNEL_ACCOUNT_CLOSE_PERMISSION = PERSONNEL_USER_LINK_PERMISSION;

/** the way on after any refused close: the same tick is in the form and in the delete window */
export const ACCOUNT_CLOSE_UNTICK = 'برای ادامه بدون بستن حساب، تیک «هم بسته شود» را بردارید.';
export const ACCOUNT_CLOSE_FORBIDDEN_MESSAGE = `بستن حساب کاربری با کسی است که «مدیریت کاربران» دارد. ${ACCOUNT_CLOSE_UNTICK}`;
export const ACCOUNT_CLOSE_OWN_MESSAGE = 'این پرسنل به حساب کاربری خود شما وصل است؛ حساب خودتان از این‌جا بسته نمی‌شود.';
export const ACCOUNT_CLOSE_NEEDS_END_MESSAGE = 'حساب کاربری فقط همراه وضعیت «قطع همکاری» بسته می‌شود.';
export const ACCOUNT_CHANGED_MESSAGE = 'حساب کاربری این پرسنل عوض شده است؛ صفحه را تازه کنید و دوباره حذف کنید.';

export const ACCOUNT_CLOSE_HINT = 'با این تیک، این شخص بی‌درنگ از همهٔ دستگاه‌ها بیرون می‌رود و دیگر وارد نمی‌شود. برای بازگرداندنش، در بخش کاربران کاربری تازه با همان نام کاربری بسازید تا فرم، بازگردانی را پیشنهاد دهد.';
export const ACCOUNT_CLOSE_FUTURE_HINT = `تاریخ پایان کار هنوز نرسیده است؛ فقط اگر حساب باید همین حالا بسته شود تیک بزنید. ${ACCOUNT_CLOSE_HINT}`;
export const ACCOUNT_STAYS_OPEN_NOTE = 'حساب کاربری این شخص باز می‌ماند؛ بستنش با کسی است که «مدیریت کاربران» دارد.';
export const ACCOUNT_SHARED_NOTE = 'حساب کاربری این شخص به پروندهٔ دیگری هم وصل است و باز می‌ماند. اگر باید بسته شود، آن را از بخش کاربران ببندید.';

type Id = number | string | null | undefined;

/** `accountState` of a personnel row (`PERSONNEL_DETAIL_COLUMNS`), read with the row so no list of users is needed */
export type LinkedAccountState = 'open' | 'closed' | 'shared';
export interface AccountHolder { userId?: Id; username?: string | null; accountState?: LinkedAccountState | null }
export interface AccountViewer { mayClose: boolean; ownUserId?: Id }

export type AccountCloseOffer =
  | { kind: 'none' }
  | { kind: 'note'; text: string }
  | { kind: 'ask'; accountId: number; label: string; hint: string; closeByDefault: boolean };

/** What the page says about the linked account: the question, one line, or nothing. The delete window shows it as it is. */
export function linkedAccountOffer(person: AccountHolder, { mayClose, ownUserId }: AccountViewer): AccountCloseOffer {
  const accountId = Number(person.userId);
  if (!accountId || !person.accountState || person.accountState === 'closed') return { kind: 'none' };
  if (!mayClose) return { kind: 'note', text: ACCOUNT_STAYS_OPEN_NOTE };
  if (Number(ownUserId) === accountId) return { kind: 'note', text: ACCOUNT_CLOSE_OWN_MESSAGE };
  if (person.accountState === 'shared') return { kind: 'note', text: ACCOUNT_SHARED_NOTE };
  return { kind: 'ask', accountId, label: `حساب کاربری «${person.username ?? ''}» هم بسته شود`, hint: ACCOUNT_CLOSE_HINT, closeByDefault: true };
}

/** What the form shows while its status is «قطع همکاری»; `stored` is the saved person, null for a new one */
export function accountCloseOffer(
  form: { employmentStatus?: string | null; endDate?: string | null },
  stored: (AccountHolder & { employmentStatus?: string | null }) | null,
  viewer: AccountViewer,
  todayIso: string,
): AccountCloseOffer {
  if (!stored || serviceEndOf(form).kind === 'open') return { kind: 'none' };
  const offer = linkedAccountOffer(stored, viewer);
  if (offer.kind !== 'ask') return offer;
  const over = employmentIsOver(form, todayIso);
  // a person who had already left before this save keeps the account's state unless the user ticks it
  return { ...offer, hint: over ? ACCOUNT_CLOSE_HINT : ACCOUNT_CLOSE_FUTURE_HINT, closeByDefault: over && serviceEndOf(stored).kind === 'open' };
}

/** whether the save asks for the close: the user's own tick, else the default */
export const closesAccount = (offer: AccountCloseOffer, ticked: boolean | null): boolean => offer.kind === 'ask' && (ticked ?? offer.closeByDefault);
