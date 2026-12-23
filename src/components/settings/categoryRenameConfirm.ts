import toast from 'react-hot-toast';
import { fetchJson } from '../../api';
import { confirmAction } from '../ConfirmDialogHost';
import type { CategoryRenamePlan } from '../../lib/items/categoryRename';
import { MENU_LOCATION_TITLES, type MenuLocation } from '../../lib/storefront/storefrontMenuRules';
import { errorMessageOf } from '../../utils';
import { formatPersianNumber } from '../../utils/persianNumber';

/** What the rename changes, in the words of the question asked before it; '' when nothing but the name does */
export function categoryRenameMessage(plan: CategoryRenamePlan): string {
  const n = (value: number) => formatPersianNumber(value);
  const { site } = plan;
  // a colleague without the shop's keys gets the sales without titles: only how many
  const sales = site?.sales.every(s => s.title) ? site.sales.map(s => `«${s.title}»`).join('، ') : `${n(site?.sales.length ?? 0)} حراج`;
  return [
    plan.items > 0 ? `${n(plan.items)} کالا به دستهٔ «${plan.to}» می‌رود.` : '',
    site?.products ? `${n(site.products)} محصول این دسته روی سایت است و نام تازه همان‌جا هم دیده می‌شود.` : '',
    site?.sales.length ? `حراج این دسته با نام تازه ادامه دارد: ${sales}.` : '',
    site?.menus.length ? `پیوند منوی سایت به این دسته هم عوض می‌شود: ${site.menus.map(m => MENU_LOCATION_TITLES[m as MenuLocation] ?? m).join('، ')}.` : '',
    site?.address ? 'نشانی قدیمی صفحهٔ دسته در سایت به نشانی تازه می‌رود.' : '',
  ].filter(Boolean).join(' ');
}

/** Asks before a category's rename, with what it changes; false when the user cancels or the rename cannot be done */
export async function confirmCategoryRename(id: number, name: string): Promise<boolean> {
  let plan: CategoryRenamePlan;
  try {
    plan = ((await fetchJson(`/categories/${id}/rename-plan?name=${encodeURIComponent(name)}`)) as { data: CategoryRenamePlan }).data;
  } catch (error) {
    toast.error(errorMessageOf(error));
    return false;
  }
  if (plan.site?.shopKeyMissing) {
    toast.error(`با نام «${plan.to}» حراجی محصولات بیشتری را در بر می‌گیرد، پس این تغییر کلید «مدیریت فروشگاه سایت» را هم می‌خواهد؛ از کسی که آن را دارد بخواهید.`);
    return false;
  }
  const widens = plan.site?.shopKeyNeeded ? ` حراج‌های «${plan.from}» و «${plan.to}» از این پس همهٔ محصولات «${plan.to}» را در بر می‌گیرند.` : '';
  const message = `${categoryRenameMessage(plan)}${widens}`.trim();
  return !message || confirmAction({ title: `تغییر نام «${plan.from}» به «${plan.to}»`, message, confirmText: 'تغییر نام' });
}
