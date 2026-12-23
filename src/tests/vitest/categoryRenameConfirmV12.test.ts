import { beforeEach, describe, expect, it, vi } from 'vitest';

const fetchJson = vi.fn();
const confirmAction = vi.fn();
const toastError = vi.fn();
vi.mock('../../api', () => ({ fetchJson: (...args: unknown[]) => fetchJson(...args) }));
vi.mock('../../components/ConfirmDialogHost', () => ({ confirmAction: (...args: unknown[]) => confirmAction(...args) }));
vi.mock('react-hot-toast', () => ({ default: { error: (...args: unknown[]) => toastError(...args) } }));

import { categoryRenameMessage, confirmCategoryRename } from '../../components/settings/categoryRenameConfirm';
import type { CategoryRenamePlan } from '../../lib/items/categoryRename';

/** Full review fixes, package 6 piece 3: the question asked before a product category gets a new name */
const site = { products: 3, sales: [{ id: 1, title: 'حراج پاییز' }], menus: ['header'], address: true, shopKeyNeeded: false, shopKeyMissing: false };
const NAME_TAKEN = 'نام تکراری';
const plan: CategoryRenamePlan = { from: 'گردنبند', to: 'گردن‌آویز', items: 12, site };

describe('a category rename says first what it changes', () => {
  beforeEach(() => { vi.clearAllMocks(); });

  it('names the items, the sale, the menu and the address of the site', () => {
    expect(categoryRenameMessage(plan)).toBe('۱۲ کالا به دستهٔ «گردن‌آویز» می‌رود. ۳ محصول این دسته روی سایت است و نام تازه همان‌جا هم دیده می‌شود. '
      + 'حراج این دسته با نام تازه ادامه دارد: «حراج پاییز». پیوند منوی سایت به این دسته هم عوض می‌شود: منوی بالا. نشانی قدیمی صفحهٔ دسته در سایت به نشانی تازه می‌رود.');
    expect(categoryRenameMessage({ ...plan, site: { ...site, sales: [{ id: 1, title: '' }, { id: 2, title: '' }] } })).toContain('ادامه دارد: ۲ حراج.');
    expect(categoryRenameMessage({ ...plan, site: null })).toBe('۱۲ کالا به دستهٔ «گردن‌آویز» می‌رود.');
  });

  it('asks before the save and passes the answer on', async () => {
    fetchJson.mockResolvedValue({ data: plan });
    confirmAction.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    expect(await confirmCategoryRename(7, 'گردن‌آویز')).toBe(false);
    expect(await confirmCategoryRename(7, 'گردن‌آویز')).toBe(true);
    expect(fetchJson).toHaveBeenCalledWith(`/categories/7/rename-plan?name=${encodeURIComponent('گردن‌آویز')}`);
  });

  it('asks nothing for a category without items that the site does not know', async () => {
    fetchJson.mockResolvedValue({ data: { ...plan, items: 0, site: null } });
    expect(await confirmCategoryRename(7, 'گردن‌آویز')).toBe(true);
    expect(confirmAction).not.toHaveBeenCalled();
  });

  it('stops with the reason when the shop key is missing or the plan is refused', async () => {
    fetchJson.mockResolvedValueOnce({ data: { ...plan, site: { ...site, shopKeyNeeded: true, shopKeyMissing: true } } }).mockRejectedValueOnce(new Error(NAME_TAKEN));
    expect(await confirmCategoryRename(7, 'گردن‌آویز')).toBe(false);
    expect(String(toastError.mock.calls[0][0])).toContain('مدیریت فروشگاه سایت');
    expect(await confirmCategoryRename(7, 'گردن‌آویز')).toBe(false);
    expect(toastError).toHaveBeenLastCalledWith(NAME_TAKEN);
    expect(confirmAction).not.toHaveBeenCalled();
  });
});
