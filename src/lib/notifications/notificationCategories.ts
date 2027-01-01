/**
 * v10.1.41 (messenger notifications plan part 2, §2.3): the categories of in-app notifications, shared by the server and
 * the profile. Every notification is written with one of them; the user chooses per category whether it also goes to
 * their linked Bale or Telegram account (on by default). The messenger text is personal (decision ت۲): the recipient's
 * name, what it is about and a direct link, in Persian digits and without any amount.
 */
export const NOTIFICATION_CATEGORIES = [
  'workflow_task',
  'workflow_sla',
  'workflow_rejected',
  'payslip',
  'mention',
  'daily_log_review',
  'crm_followup',
  'crm_won',
  'event_rule',
  'workshop',
  'social',
  'settings_change',
  'security',
  'cheque_due',
  'proforma_expired',
  'site_order',
  'site_buyer',
  'site_inquiry',
  'site_sms',
  'site_message',
  'site_review',
] as const;
export type NotificationCategory = (typeof NOTIFICATION_CATEGORIES)[number];

export const NOTIFICATION_CATEGORY_LABELS: Readonly<Record<NotificationCategory, string>> = {
  workflow_task: 'کار تازه در کارتابل',
  workflow_sla: 'گذشتن مهلت کار کارتابل',
  // full review fixes, package 8: to the maker of a record whose approval was refused
  workflow_rejected: 'تأیید نشدن سند یا درخواست شما',
  payslip: 'فیش حقوق تأییدشده',
  mention: 'اشاره به شما در گزارش کار یا ارتباط با مشتری',
  daily_log_review: 'بازخورد مدیر بر گزارش کار شما',
  crm_followup: 'پیگیری‌های ارتباط با مشتری',
  crm_won: 'پرونده فروش موفق',
  event_rule: 'اعلان‌های قانون‌های خودکار',
  workshop: 'کارها و گزارش‌های کارتابل کارگاه',
  social: 'تولد همکاران و تبریک‌ها',
  // 10.3 package 5 (ت۴۷ item 5): for the system admins, e.g. «آستانه تراکنش کلان خزانه» changed by another user
  settings_change: 'تغییر تنظیمات حساس سامانه و سایت',
  // for the system admins: an admin's sign-in from a new device, a locked account, a changed role (`securityNotices.ts`)
  security: 'رویدادهای امنیتی حساب‌های کاربری',
  // full review fixes, package 11: a few days before a cheque's due day and on it, for the holders of accounting.cheques
  cheque_due: 'سررسید چک‌ها',
  // v12 evaluation: «معتبر تا» of a proforma has passed and its goods are free, for its seller
  proforma_expired: 'پایان اعتبار پیش‌فاکتورهای شما',
  // v11 phase 8.2a: a new order or card-to-card receipt from the new site, for the holders of site_orders.manage
  site_order: 'سفارش، رسید، مهلت‌ها و برگشت پول سفارش‌های سایت',
  // v11 phase 8.2b: a new wholesale application from the new site, for the holders of site_buyers.manage
  site_buyer: 'درخواست تازهٔ خرید عمده از سایت',
  // v11 phase 8.2c: a corporate gift request from the new site (a new CRM lead), for the holders of crm.manage
  site_inquiry: 'درخواست هدیهٔ سازمانی از سایت',
  // v12 phase 8b (site review 2.11): a budget of the site's texts is nearly spent, for the holders of storefront.manage;
  // also the paused SMS sign-in and (v12 phase 10, TD-1395) the email codes that are not going out
  site_sms: 'پیامک و ایمیل سایت',
  // v12 phase 10f: a visitor sent a form of the site, for the holders of site_messages.view
  site_message: 'پیام تازه از فرم‌های سایت',
  // v12 phase 12e: a buyer wrote a review, or edited one, that waits for a decision; for the holders of site_reviews.view
  site_review: 'نظر تازهٔ خریداران سایت',
};

/** One row of «در پیام‌رسان هم بفرست» in the profile (`GET /messenger/preferences/mine`) */
export interface MessengerPreference {
  category: NotificationCategory;
  label: string;
  sendToMessenger: boolean;
}

export function isNotificationCategory(value: unknown): value is NotificationCategory {
  return typeof value === 'string' && (NOTIFICATION_CATEGORIES as readonly string[]).includes(value);
}

/**
 * v10.2 package 9 (group dashboard, owner's decision of 24 Mehr 1405): categories that stay in the bell and never go to
 * Bale or Telegram, whatever the user's choices; `createNotifications` queues no messenger job for them.
 */
export const BELL_ONLY_CATEGORIES: readonly NotificationCategory[] = ['social'];
export const isBellOnlyCategory = (category: NotificationCategory): boolean => BELL_ONLY_CATEGORIES.includes(category);

/** The categories the profile offers a choice for: every category that may go to the messenger */
export const MESSENGER_PREFERENCE_CATEGORIES: readonly NotificationCategory[] = NOTIFICATION_CATEGORIES.filter(c => !isBellOnlyCategory(c));

/**
 * Every category sends a fixed sentence, never its own title and text (security review of part 2): an automatic rule's
 * template may carry any event field, amounts included, and a follow-up, mention or lead title is typed by a user. v11
 * phase 6.4 (C11): the workflow categories too, whose text carries the step and workflow titles an admin types in the
 * designer («تایید فاکتور احمدی ۵۰ میلیون» would have reached Telegram or Bale with a name and an amount). They keep
 * their own link, which opens the record in the approval inbox and carries only its number.
 */
const OWN_LINK_CATEGORIES: ReadonlySet<NotificationCategory> = new Set(['workflow_sla', 'workflow_task']);

const GENERIC_SENTENCES: Readonly<Partial<Record<NotificationCategory, string>>> = {
  workflow_task: 'یک کار تازه در کارتابل تأیید منتظر شماست.',
  workflow_sla: 'مهلت یکی از کارهای کارتابل تأیید شما گذشته است.',
  workflow_rejected: 'یکی از سندها یا درخواست‌های شما تأیید یا ادامه داده نشد؛ دلیل آن در زنگ اعلان برنامه است.',
  mention: 'در یک گزارش کار یا اقدام ارتباط با مشتری به شما اشاره شد.',
  daily_log_review: 'مدیر برای گزارش کار شما بازخورد ثبت کرد.',
  crm_followup: 'یک پیگیری ارتباط با مشتری برای شما ثبت شد یا سررسید آن رسید.',
  crm_won: 'یک پرونده فروش با موفقیت نهایی شد.',
  payslip: 'فیش حقوق شما تأیید شد.',
  workshop: 'یک کار یا گزارش در کارتابل کارگاه منتظر شماست.',
  settings_change: 'یکی از تنظیمات حساس سامانه یا سایت تغییر کرد.',
  security: 'یک رویداد امنیتی در حساب‌های کاربری ثبت شد: ورود مدیر از دستگاه تازه، قفل شدن یک حساب، یا تغییر نقش و مجوز.',
  cheque_due: 'سررسید یک یا چند چک نزدیک است یا رسیده است؛ دفتر چک را ببینید.',
  proforma_expired: 'اعتبار یک یا چند پیش‌فاکتور شما تمام شد و کالای آن آزاد شد؛ فهرست اسناد را ببینید.',
  // v12 phase 8b: also the bell that an «به حساب» order's wait for confirmation runs out; v12: and a refund that is due
  site_order: 'یک خرید تازه، رسید پرداخت، مهلت تأیید یا برگشت پول از سایت منتظر رسیدگی شماست.',
  site_buyer: 'یک فروشگاه یا خریدار تازه از سایت می‌خواهد عمده بخرد.',
  site_inquiry: 'یک سازمان از سایت هدیهٔ سازمانی خواسته است؛ پرونده فروش تازه‌ای ساخته شد.',
  site_sms: 'پیامک‌های سایت در این ساعت به نزدیکی سقف خود رسیده‌اند؛ تنظیمات پیامک سایت را ببینید.',
  site_message: 'پیام تازه‌ای از فرم‌های سایت رسیده است.',
  site_review: 'نظر تازه‌ای از خریداران سایت منتظر تأیید است.',
};
const GENERIC_DEFAULT_SENTENCE = 'اعلان تازه‌ای در برنامه پاپیتال برای شما آمده است.';

/**
 * The page a messenger link opens: a workflow category keeps the notification's own path (the inbox record); every other
 * one opens a fixed page of its section (never a rule template's link, which may carry amounts or ids), else the app's
 * first page.
 */
const GENERIC_LINK_SECTIONS: readonly string[] = ['/daily-logs', '/crm', '/approval-inbox', '/workshop', '/my-payslips', '/invoices', '/procurement', '/accounting/vouchers', '/accounting/treasury', '/accounting/cheques', '/products', '/pending-materials', '/settings', '/site-orders', '/site-buyers', '/site-settings', '/site-messages', '/site-reviews', '/activity-logs'];

/** fixed links of the notices to the system admins: the tab of the site settings that the notice is about, and nothing else in them */
const FIXED_LINKS: readonly string[] = ['/site-settings?section=settings', '/site-settings?section=key'];

export function messengerLinkPath(category: NotificationCategory, path: string | null | undefined): string {
  const target = String(path ?? '').trim();
  if (OWN_LINK_CATEGORIES.has(category)) return target;
  if (category === 'event_rule') return '/';
  if (FIXED_LINKS.includes(target)) return target;
  const section = target.split(/[?#]/)[0];
  return GENERIC_LINK_SECTIONS.includes(section) ? section : '/';
}

const PERSIAN_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
function persianDigits(text: string): string {
  return text.replace(/[0-9]/g, d => PERSIAN_DIGITS[Number(d)]);
}

export interface MessengerTextInput {
  recipientName: string;
  category: NotificationCategory;
  title: string;
  message: string;
}

/** The message a linked user receives for one notification, without its link (added when it is sent) */
export function messengerNotificationText(input: MessengerTextInput): string {
  const name = input.recipientName.trim();
  const greeting = name ? `${name}،` : 'سلام،';
  return persianDigits(`${greeting}\n${GENERIC_SENTENCES[input.category] ?? GENERIC_DEFAULT_SENTENCE}`);
}

/** The direct link of a notification: the app's address (APP_URL) and the notification's own path; none without either */
export function notificationAbsoluteLink(appUrl: string | undefined, path: string | null | undefined): string {
  const base = String(appUrl ?? '').trim().replace(/\/+$/, '');
  const target = String(path ?? '').trim();
  if (!base || !/^https?:\/\//i.test(base) || !target.startsWith('/')) return '';
  return `${base}${target}`;
}

/** The message as sent: the text, then «دیدن در برنامه:» and the link when there is one */
export function messengerMessageWithLink(text: string, link: string): string {
  return link ? `${text}\n\nدیدن در برنامه:\n${link}` : text;
}
