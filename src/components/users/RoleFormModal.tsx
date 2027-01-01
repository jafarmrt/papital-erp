import React, { useState, useEffect, useMemo, useId } from 'react';
import { useSaveRoleMutation } from '../../hooks/queries/useUserQueries';
import { toast } from 'react-hot-toast';
import { Role, PermissionCategory } from '../../types';
import {
  ShieldCheck,
  Search,
  ChevronDown,
  ChevronUp,
  Info,
} from 'lucide-react';
import { errorMessageOf, formatPersianNumber } from '../../utils';
import {
  isSystemAdminRole,
  missingRequiredPermissions,
  permissionDefinition,
  withRequiredPermissions,
  withoutPermission,
} from '../../lib/permissions/permissionCatalog';
import { canGrantPermission, keepBeyondGrant, type GrantorPermissions } from '../../lib/permissions/grantBoundary';
import { heldDutyPairs } from '../../lib/permissions/dutyPairs';
import type { RoleDraft } from '../../lib/permissions/roleTemplates';
import { DialogLayer } from '../common/DialogLayer';
import { useAskBeforeClose } from '../../hooks/useAskBeforeClose';
import { searchMatches } from '../../lib/search/searchText';
import { isRecordConflict } from '../../lib/recordVersion';

/** عنوان فارسی یک کلید مجوز از کاتالوگ مشترک، وگرنه خود کلید */
const permissionTitle = (key: string) => permissionDefinition(key)?.title ?? key;

interface RoleFormModalProps {
  isOpen: boolean;
  onClose: () => void;
  editingRole: Role | null;
  permCatalog: PermissionCategory[];
  onSuccess: () => void;
  /** v9.0.130 (TD-525، ت۳): کاربر غیرمدیر فقط مجوزهایی را تیک می‌زند که خودش دارد (همان قاعده سرور) */
  grantor?: GrantorPermissions;
  /** v9.0.134 (TD-526): نقش تازه از یک الگو («ساخت نقش از الگو» در زبانه نقش‌ها)؛ فرم با همین پر می‌شود و ویرایش‌پذیر است */
  draft?: RoleDraft | null;
}

export const RoleFormModal: React.FC<RoleFormModalProps> = ({
  isOpen,
  onClose,
  editingRole,
  permCatalog,
  onSuccess,
  grantor = 'all',
  draft = null,
}) => {
  const fieldId = useId();
  const [roleForm, setRoleForm] = useState<{
    name: string;
    code: string;
    description: string;
    permissions: string[];
    isSystem: number;
  }>({
    name: '',
    code: '',
    description: '',
    permissions: [],
    isSystem: 0,
  });

  const [permSearch, setPermSearch] = useState('');
  const [permCategoryFilter, setPermCategoryFilter] = useState<string>('ALL');
  const [collapsedCategories, setCollapsedCategories] = useState<Record<string, boolean>>({});
  // OBS-R1-38: the write is a React Query mutation, which refreshes the roles and users lists
  const saveRoleMutation = useSaveRoleMutation();
  const isSaving = saveRoleMutation.isPending;
  // v9.0.86 (TD-880): مجوزهای لازمی که نقش ذخیره‌شده ندارد و ذخیره بعدی می‌افزاید
  const [addedOnOpen, setAddedOnOpen] = useState<string[]>([]);

  const isEditing = editingRole !== null;
  // v9.0.136 (TD-886، قاعده ۳ مدل مجوز): «مدیر سیستم» همه مجوزها را همیشه دارد؛ تیک‌هایش نمایش داده می‌شوند ولی ویرایش نمی‌شوند
  const isFixedAdmin = isSystemAdminRole(editingRole?.code);
  const allCatalogKeys = useMemo(() => permCatalog.flatMap((c) => c.permissions.map((p) => p.key)), [permCatalog]);

  useEffect(() => {
    if (editingRole) {
      const stored = Array.isArray(editingRole.permissions) ? editingRole.permissions : [];
      const fixedAdmin = isSystemAdminRole(editingRole.code);
      setAddedOnOpen(fixedAdmin ? [] : missingRequiredPermissions(stored));
      setRoleForm({
        name: editingRole.name || '',
        code: editingRole.code || '',
        description: editingRole.description || '',
        permissions: fixedAdmin ? [] : withRequiredPermissions(stored),
        isSystem: editingRole.isSystem || 0,
      });
    } else {
      setAddedOnOpen([]);
      setRoleForm({
        name: draft?.name ?? '',
        code: draft?.code ?? '',
        description: draft?.description ?? '',
        permissions: draft ? [...draft.permissions] : [],
        isSystem: 0,
      });
    }
  }, [editingRole, isOpen, draft]);

  // Filtered Permission Catalog inside Modal
  const filteredCatalog = useMemo(() => {
    return permCatalog
      .map((cat) => {
        if (permCategoryFilter !== 'ALL' && cat.category !== permCategoryFilter) {
          return null;
        }
        const matchingPerms = cat.permissions.filter((p) => searchMatches(permSearch, p.title, p.key, p.description));

        if (matchingPerms.length === 0) return null;
        return {
          ...cat,
          permissions: matchingPerms,
        };
      })
      .filter(Boolean) as PermissionCategory[];
  }, [permCatalog, permSearch, permCategoryFilter]);

  // package 2 of the full review: a note while the ticks hold both ends of a job; saving stays free
  const dutyPairs = useMemo(() => (isFixedAdmin ? [] : heldDutyPairs(roleForm.permissions)), [isFixedAdmin, roleForm.permissions]);

  const close = useAskBeforeClose(onClose, roleForm, { open: isOpen });
  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      if (isEditing) {
        // v9.0.136 (TD-886): از نقش «مدیر سیستم» فقط نام و توضیح فرستاده می‌شود
        await saveRoleMutation.mutateAsync({
          id: editingRole.id,
          body: { ...(isFixedAdmin ? { name: roleForm.name, description: roleForm.description } : roleForm), version: editingRole.version },
        });
        toast.success('نقش و ماتریس دسترسی با موفقیت به‌روزرسانی شد');
      } else {
        await saveRoleMutation.mutateAsync({ id: null, body: roleForm });
        toast.success('نقش جدید با موفقیت ایجاد شد');
      }
      onSuccess();
      onClose();
    } catch (err) {
      if (isRecordConflict(err)) onSuccess();
      toast.error(errorMessageOf(err) || 'خطا در ثبت نقش');
    }
  };

  // v9.0.130 (TD-525، ت۳): از فهرست‌های گروهی فقط کلیدهایی افزوده می‌شوند که کاربر جاری دارد
  const grantable = (keys: string[], current: string[]) => keys.filter((k) => current.includes(k) || canGrantPermission(grantor, k));

  // v9.0.86 (TD-880): تیک یک مجوز نیازهایش را هم می‌زند و برداشتن آن مجوزهای وابسته را هم برمی‌دارد، همان قاعده‌ای که سرور در ذخیره اعمال می‌کند
  // v11 phase 6.2 (X5): a removal from a stored role keeps the keys the current user cannot give (`keepBeyondGrant`), as
  // the server does; a new role (a template draft) drops any of them freely
  const removalGrantor: GrantorPermissions = isEditing ? grantor : 'all';
  const togglePermission = (permKey: string) => {
    if (isFixedAdmin) return;
    if (roleForm.permissions.includes(permKey)
      && keepBeyondGrant(removalGrantor, roleForm.permissions, withoutPermission(roleForm.permissions, permKey)).includes(permKey)) {
      toast.error('این مجوز را نمی‌توانید بردارید؛ مجوزهایی به آن وابسته‌اند که خودتان ندارید.');
      return;
    }
    setRoleForm((prev) => {
      const exists = prev.permissions.includes(permKey);
      if (exists) {
        return { ...prev, permissions: keepBeyondGrant(removalGrantor, prev.permissions, withoutPermission(prev.permissions, permKey)) };
      } else if (!canGrantPermission(grantor, permKey)) {
        return prev;
      } else {
        return { ...prev, permissions: withRequiredPermissions([...prev.permissions, permKey]) };
      }
    });
  };

  const toggleCategoryPermissions = (categoryPerms: string[]) => {
    setRoleForm((prev) => {
      const allSelected = categoryPerms.every((k) => prev.permissions.includes(k));
      if (allSelected) {
        return { ...prev, permissions: keepBeyondGrant(removalGrantor, prev.permissions, categoryPerms.reduce((acc, k) => withoutPermission(acc, k), prev.permissions)) };
      } else {
        return { ...prev, permissions: withRequiredPermissions([...prev.permissions, ...grantable(categoryPerms, prev.permissions)]) };
      }
    });
  };

  const selectAllPermissions = () => {
    const allKeys = permCatalog.flatMap((c) => c.permissions.map((p) => p.key));
    setRoleForm((prev) => ({ ...prev, permissions: grantable(allKeys, prev.permissions) }));
  };

  const selectViewOnlyPermissions = () => {
    const viewKeys = permCatalog.flatMap((c) =>
      c.permissions.filter((p) => p.key.endsWith('.view')).map((p) => p.key)
    );
    setRoleForm((prev) => ({ ...prev, permissions: keepBeyondGrant(removalGrantor, prev.permissions, grantable(viewKeys, prev.permissions)) }));
  };

  const clearAllPermissions = () => {
    setRoleForm((prev) => ({ ...prev, permissions: keepBeyondGrant(removalGrantor, prev.permissions, []) }));
  };

  const toggleCategoryCollapse = (categoryName: string) => {
    setCollapsedCategories((prev) => ({ ...prev, [categoryName]: !prev[categoryName] }));
  };

  return (
    <div role="dialog" aria-modal="true" className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
      <DialogLayer onClose={close} disabled={isSaving} />
      <div className="bg-white rounded-xl shadow-2xl w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden animate-in fade-in zoom-in-95 duration-150">
        <div className="px-6 py-4 border-b flex justify-between items-center bg-slate-50">
          <div className="flex items-center gap-2">
            <ShieldCheck className="text-emerald-600" size={20} />
            <h3 className="font-bold text-slate-800">
              {isEditing
                ? `ویرایش نقش و ماتریس دسترسی: ${roleForm.name}`
                : 'تعریف نقش جدید و ماتریس دسترسی'}
            </h3>
          </div>
          <button
            type="button"
            onClick={close}
            className="text-slate-500 hover:text-slate-600 text-xl"
          >
            &times;
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 overflow-hidden flex flex-col">
          <div className="p-5 border-b bg-slate-50/60 space-y-3">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label htmlFor={`${fieldId}-name`} className="block text-xs font-semibold text-slate-700 mb-1">
                  عنوان نقش (فارسی)
                </label>
                <input
                  id={`${fieldId}-name`}
                  required
                  type="text"
                  value={roleForm.name}
                  onChange={(e) => setRoleForm({ ...roleForm, name: e.target.value })}
                  className="w-full border rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  placeholder="مثال: کمک انباردار یا سرپرست فروش"
                />
              </div>
              <div>
                <label htmlFor={`${fieldId}-code`} className="block text-xs font-semibold text-slate-700 mb-1">
                  کد نقش (شناسه انگلیسی)
                </label>
                <input
                  id={`${fieldId}-code`}
                  required={!isEditing}
                  disabled={isEditing}
                  type="text"
                  value={roleForm.code}
                  onChange={(e) => setRoleForm({ ...roleForm, code: e.target.value })}
                  className="w-full border rounded-lg px-3 py-1.5 text-sm font-mono text-left focus:outline-none focus:ring-2 focus:ring-emerald-500 disabled:bg-slate-100 disabled:text-slate-500"
                  dir="ltr"
                  placeholder="مثلاً warehouse_assistant"
                />
              </div>
            </div>
            <div>
              <label htmlFor={`${fieldId}-description`} className="block text-xs font-semibold text-slate-700 mb-1">
                توضیحات شرح وظایف نقش
              </label>
              <input
                id={`${fieldId}-description`}
                type="text"
                value={roleForm.description}
                onChange={(e) => setRoleForm({ ...roleForm, description: e.target.value })}
                className="w-full border rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
                placeholder="توضیح کوتاهی از حوزه مسئولیت و دسترسی‌های این نقش..."
              />
            </div>

          </div>

          {/* PERMISSION MATRIX SEARCH & ACTIONS */}
          <div className="p-4 border-b bg-white flex flex-col md:flex-row justify-between items-center gap-3">
            <div className="flex flex-1 items-center gap-2 w-full md:w-auto">
              <div className="relative flex-1 max-w-sm">
                <Search size={15} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={permSearch}
                  onChange={(e) => setPermSearch(e.target.value)}
                  placeholder="جست‌وجوی کلید یا عنوان مجوز..."
                  className="w-full pr-8 pl-3 py-1 text-xs border rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>

              <select aria-label="بخش مجوزها"
                value={permCategoryFilter}
                onChange={(e) => setPermCategoryFilter(e.target.value)}
                className="text-xs border rounded-lg px-2.5 py-1 focus:outline-none focus:ring-2 focus:ring-emerald-500 bg-white"
              >
                <option value="ALL">همه بخش‌ها ({formatPersianNumber(permCatalog.length)})</option>
                {permCatalog.map((c, i) => (
                  <option key={i} value={c.category}>
                    {c.category}
                  </option>
                ))}
              </select>
            </div>

            {!isFixedAdmin && (
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={selectAllPermissions}
                  className="text-xs text-blue-700 hover:text-blue-900 bg-blue-50 px-2.5 py-1 rounded font-medium border border-blue-200"
                >
                  انتخاب همه
                </button>
                <button
                  type="button"
                  onClick={selectViewOnlyPermissions}
                  className="text-xs text-emerald-700 hover:text-emerald-900 bg-emerald-50 px-2.5 py-1 rounded font-medium border border-emerald-200"
                >
                  فقط مشاهده
                </button>
                <button
                  type="button"
                  onClick={clearAllPermissions}
                  className="text-xs text-slate-600 hover:text-slate-800 bg-slate-100 px-2.5 py-1 rounded font-medium border border-slate-200"
                >
                  پاکسازی
                </button>
              </div>
            )}
          </div>

          {/* PERMISSION MATRIX AREA */}
          <div className="flex-1 overflow-y-auto p-6 space-y-4">
            {addedOnOpen.length > 0 && (
              <div role="status" className="bg-amber-50 border border-amber-200 rounded-xl p-3 text-xs text-amber-900">
                با ذخیره، این مجوزهای لازم هم به نقش افزوده می‌شوند: {addedOnOpen.map((k) => `«${permissionTitle(k)}»`).join('، ')}
              </div>
            )}
            {dutyPairs.length > 0 && (
              <div role="note" aria-label="دو سر یک کار در این نقش" className="bg-amber-50 border border-amber-200 rounded-xl p-3 text-xs text-amber-900 space-y-1.5">
                <p className="font-semibold">این نقش هر دو سر یک کار را دارد؛ بهتر است دو نفر آن‌ها را انجام دهند. ذخیره آزاد است.</p>
                <ul className="list-disc pr-4 space-y-1">
                  {dutyPairs.map((pair) => <li key={pair.id}>{pair.text}</li>)}
                </ul>
              </div>
            )}
            {isFixedAdmin && (
              <div role="note" className="bg-purple-50 border border-purple-200 rounded-xl p-4 text-xs text-purple-800 flex items-center gap-2">
                <Info size={18} className="shrink-0 text-purple-600" />
                <span>
                  نقش <strong>مدیر سیستم</strong> همیشه همه مجوزها را دارد؛ تیک‌های آن ویرایش نمی‌شوند و فقط نام و توضیحش تغییر می‌کند.
                </span>
              </div>
            )}
            {filteredCatalog.length === 0 ? (
              <div className="text-center py-10 text-slate-500 text-xs">
                هیچ مجوزی مطابق با عبارت جست‌وجویافته پیدا نشد.
              </div>
            ) : (
              filteredCatalog.map((cat, idx) => {
                const catPermKeys = cat.permissions.map((p) => p.key);
                const allCatSelected =
                  catPermKeys.length > 0 &&
                  (isFixedAdmin || catPermKeys.every((k) => roleForm.permissions.includes(k)));
                const isCollapsed = !!collapsedCategories[cat.category];

                return (
                  <div key={idx} className="border rounded-xl bg-slate-50/40 overflow-hidden shadow-2xs">
                    <div className="flex justify-between items-center p-3 border-b bg-slate-100/60">
                      <button
                        type="button"
                        onClick={() => toggleCategoryCollapse(cat.category)}
                        className="font-bold text-xs text-slate-800 flex items-center gap-2 hover:text-blue-600"
                      >
                        {isCollapsed ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                        <span className="w-2 h-2 rounded-full bg-blue-500 inline-block"></span>
                        {cat.category} ({formatPersianNumber(cat.permissions.length)} کلید)
                      </button>
                      {!isFixedAdmin && (
                      <button
                        type="button"
                        onClick={() => toggleCategoryPermissions(catPermKeys)}
                        className={`text-[11px] font-medium px-2.5 py-0.5 rounded transition-colors ${
                          allCatSelected
                            ? 'bg-blue-100 text-blue-800 border border-blue-200'
                            : 'bg-white border text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        {allCatSelected ? 'لغو این بخش' : 'انتخاب کامل بخش'}
                      </button>
                      )}
                    </div>

                    {!isCollapsed && (
                      <div className="p-3 grid grid-cols-1 md:grid-cols-2 gap-2.5">
                        {cat.permissions.map((p) => {
                          const isChecked = isFixedAdmin || roleForm.permissions.includes(p.key);
                          const locked = isFixedAdmin || (!canGrantPermission(grantor, p.key) && (!isChecked || isEditing));
                          return (
                            <label
                              key={p.key}
                              title={isFixedAdmin ? 'مدیر سیستم همیشه این مجوز را دارد' : locked ? 'این مجوز را خودتان ندارید و نمی‌توانید آن را بدهید یا بردارید' : undefined}
                              className={`flex items-start gap-2.5 p-2.5 rounded-lg border transition-all ${isFixedAdmin ? 'cursor-default' : locked ? 'cursor-not-allowed opacity-50' : 'cursor-pointer'} ${
                                isChecked
                                  ? 'bg-blue-50/80 border-blue-300 text-slate-800 shadow-xs'
                                  : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                              }`}
                            >
                              <input
                                type="checkbox"
                                checked={isChecked}
                                disabled={locked}
                                // v9.0.221 (TD-536): فقط تغییر خود جعبه؛ کلیک روی عنوان را برچسب به همین جعبه می‌رساند (پیش‌تر onClick برچسب
                                // و همین کلیک رسانده‌شده دو بار تغییر می‌دادند و عنوان کاری نمی‌کرد)
                                onChange={() => togglePermission(p.key)}
                                className="mt-0.5 rounded text-blue-600 focus:ring-blue-500"
                              />
                              <div>
                                <div className="text-xs font-semibold text-slate-800 flex items-center gap-1.5">
                                  {p.title}
                                  <span className="text-[10px] font-mono text-slate-500 font-normal">
                                    ({p.key})
                                  </span>
                                </div>
                                <div className="text-[11px] text-slate-500 mt-0.5 leading-snug">
                                  {p.description}
                                </div>
                                {p.requires && p.requires.length > 0 && (
                                  <div className="text-[10px] text-amber-700 mt-0.5">
                                    همراه این مجوز، {p.requires.map((k) => `«${permissionTitle(k)}»`).join('، ')} هم داده می‌شود.
                                  </div>
                                )}
                              </div>
                            </label>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>

          {/* FOOTER */}
          <div className="p-4 border-t bg-slate-50 flex justify-between items-center">
            <span className="text-xs text-slate-600">
              تعداد مجوزهای فعال:{' '}
              <strong className="text-slate-800 font-bold">
                {isFixedAdmin
                  ? `همه ${formatPersianNumber(allCatalogKeys.length)} مجوز`
                  : `${formatPersianNumber(roleForm.permissions.length)} کلید`}
              </strong>
            </span>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={close}
                className="px-4 py-2 border rounded-lg text-xs font-medium hover:bg-white transition-colors"
              >
                انصراف
              </button>
              <button
                type="submit"
                disabled={isSaving}
                className="px-5 py-2 bg-emerald-600 text-white rounded-lg text-xs font-medium hover:bg-emerald-700 disabled:opacity-50 transition-colors shadow-sm"
              >
                {isSaving ? 'در حال ذخیره‌سازی...' : 'ذخیره نقش و مجوزها'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
