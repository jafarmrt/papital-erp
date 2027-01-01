import type { ViewerAccess } from '../../lib/permissions/pageAccess';
import { worksOf } from '../../lib/dashboard/roleWork';

/**
 * v10.0.17 (D-11): نوار پایین گوشی (پهنای کمتر از ۷۶۸ پیکسل) به جای فهرست کناری. دکمه «فهرست» همیشه هست و فهرست کناری را
 * باز می‌کند. v12: «پیشخوان» همیشه اول است و بقیه کارهای خود کاربرند، به ترتیب جدول «کار هر نقش» (`roleWork.ts`)؛ صفحه‌ای
 * که فقط می‌خواند جای خالی را پر می‌کند. هر دکمه از همان جدول دسترسی صفحه‌ها (`PAGE_ACCESS`) می‌گذرد.
 */
export interface MobileNavItem {
  path: string;
  label: string;
}

const HOME: MobileNavItem = { path: '/', label: 'پیشخوان' };

export const MOBILE_MENU_LABEL = 'فهرست';

/**
 * v10.2.9 (10.2 package 10): at most five page buttons beside «فهرست», so the bar keeps its six cells on a narrow phone;
 * the other pages of a viewer open from «فهرست»
 */
export const MOBILE_NAV_MAX_ITEMS = 5;

export function visibleMobileNavItems(viewer: ViewerAccess | null | undefined): MobileNavItem[] {
  const works = worksOf(viewer).flatMap(work => (work.phoneLabel ? [{ path: work.path, label: work.phoneLabel }] : []));
  return [HOME, ...works].slice(0, MOBILE_NAV_MAX_ITEMS);
}

/** مسیر فعال: پیشخوان فقط روی «/»، بقیه روی خود مسیر و زیرمسیرهایش */
export function isMobileNavItemActive(itemPath: string, pathname: string): boolean {
  if (itemPath === '/') return pathname === '/';
  return pathname === itemPath || pathname.startsWith(`${itemPath}/`);
}
