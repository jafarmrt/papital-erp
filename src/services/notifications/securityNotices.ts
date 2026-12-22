import { and, eq, ne } from 'drizzle-orm';
import type { DbTransaction } from '../../db/drizzle.js';
import { users } from '../../db/schema.js';
import { SYSTEM_ADMIN_ROLE } from '../../lib/permissions/permissionCatalog.js';
import type { NotificationCategory } from '../../lib/notifications/notificationCategories.js';
import { createNotifications } from './notificationCreator.js';

/**
 * The events the system admins are told about, in the bell and in a linked messenger: each one a fixed sentence and a link,
 * with no name, amount, card number or address (AGENTS.md §3.11); who did it and what changed is in the activity log. Written
 * in the transaction of the change itself, so a change that rolls back tells nobody.
 */
interface NoticeText { category: NotificationCategory; title: string; message: string; link: string }

const NOTICES = {
  site_money: {
    category: 'settings_change',
    title: 'مقصد پول سایت عوض شد',
    message: 'مشخصات کارت، شبا یا حساب دریافت پول سایت تغییر کرد. اگر از این تغییر خبر ندارید، همین حالا «پرداخت کارت به کارت» را در تنظیمات سایت ببینید و درستش کنید.',
    link: '/site-settings?section=settings',
  },
  site_key: {
    category: 'settings_change',
    title: 'کلید تازه برای برنامه سایت',
    message: 'برای برنامه سایت کلید تازه‌ای ساخته شد و کلید پیشین، اگر بود، دیگر کار نمی‌کند. تا کلید تازه در تنظیمات سرور سایت گذاشته نشود، سایت کالایی نشان نمی‌دهد.',
    link: '/site-settings?section=key',
  },
  admin_new_device: {
    category: 'security',
    title: 'ورود مدیر سامانه از دستگاه تازه',
    message: 'یک حساب مدیر سامانه از مرورگر یا دستگاهی وارد شد که برای آن حساب تازه است؛ پس از عوض کردن رمز یا بستن دستگاه‌ها، نخستین ورود دستگاه‌های پیشین هم تازه به شمار می‌آید. اگر کار خودتان یا مدیر دیگری نیست، رمز آن حساب را عوض کنید و دستگاه‌هایش را از حساب خارج کنید.',
    link: '/activity-logs',
  },
  admin_account: {
    category: 'security',
    title: 'حساب تازه با نقش مدیر سامانه',
    message: 'یک حساب با نقش مدیر سامانه ساخته یا بازگردانده شد، یا کاربری این نقش را گرفت. این نقش همه مجوزها را دارد. اگر کار خودتان یا مدیر دیگری نیست، فهرست کاربران را ببینید.',
    link: '/activity-logs',
  },
  user_role: {
    category: 'security',
    title: 'نقش یک کاربر عوض شد',
    message: 'نقش یکی از کاربران تغییر کرد. جزئیات آن در «سجل تغییرات» است.',
    link: '/activity-logs',
  },
  role_permissions: {
    category: 'security',
    title: 'مجوزهای یک نقش عوض شد',
    message: 'به یکی از نقش‌ها مجوزی افزوده یا از آن برداشته شد. جزئیات آن در «سجل تغییرات» است.',
    link: '/activity-logs',
  },
  second_step_off: {
    category: 'security',
    title: 'ورود دومرحله‌ای یک حساب خاموش شد',
    message: 'ورود دومرحله‌ای یکی از حساب‌ها خاموش شد و آن حساب دوباره تنها با رمز باز می‌شود. اگر از آن خبر ندارید، جزئیات در «سجل تغییرات» است.',
    link: '/activity-logs',
  },
  admin_server_reset: {
    category: 'security',
    title: 'ورود یک مدیر سامانه روی سرور بازنشانی شد',
    message: 'با دستوری روی خود سرور، حساب یک مدیر سامانه رمز موقت گرفت و ورود دومرحله‌ای‌اش، اگر روشن بود، خاموش شد. اگر از آن خبر ندارید، کسی به سرور دسترسی دارد؛ همین حالا پیگیری کنید.',
    link: '/activity-logs',
  },
  account_locked: {
    category: 'security',
    title: 'یک حساب کاربری موقت قفل شد',
    message: 'رمز یا کد دوم یک حساب کاربری بارها پشت سر هم اشتباه وارد شد و حساب موقت قفل شد. اگر صاحب حساب نبوده، شاید کسی رمز را حدس می‌زند یا آن را می‌داند؛ جزئیات و نشانی‌ها در «سجل تغییرات» است.',
    link: '/activity-logs',
  },
} as const satisfies Record<string, NoticeText>;

export type SecurityNotice = keyof typeof NOTICES;

/**
 * Tells every live system admin. `exceptUserId` leaves out the one who did it: for everyday work such as a role edit. Where the
 * admin's own account may be the misused one (a sign-in, the money of the site), nobody is left out.
 */
export async function notifyAdmins(tx: DbTransaction, notice: SecurityNotice, options: { exceptUserId?: number } = {}): Promise<void> {
  const admins = await tx.select({ id: users.id }).from(users).where(and(
    eq(users.isDeleted, 0),
    eq(users.role, SYSTEM_ADMIN_ROLE),
    options.exceptUserId ? ne(users.id, options.exceptUserId) : undefined,
  )).orderBy(users.id);
  const { category, title, message, link } = NOTICES[notice];
  await createNotifications(tx, admins.map(admin => ({ userId: admin.id, category, type: 'system', title, message, link })));
}
