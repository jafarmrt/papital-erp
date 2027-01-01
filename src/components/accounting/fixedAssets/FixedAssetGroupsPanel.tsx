import React, { useRef, useState } from 'react';
import { Plus } from 'lucide-react';
import { toast } from 'react-hot-toast';
import { useSaveFixedAssetGroup } from '../../../hooks/accounting/useFixedAssetQueries';
import { useRialDisplay } from '../../../hooks/useAppCurrency';
import { useAskBeforeClose } from '../../../hooks/useAskBeforeClose';
import { DEFAULT_FIXED_ASSET_MIN_COST, FIXED_ASSET_TEXT_MAX, fixedAssetLifeProblem, usefulLifeText, type FixedAssetAccountOption, type FixedAssetGroup, type FixedAssetSetup } from '../../../lib/accounting/fixedAssets';
import type { ReadState } from '../../../lib/readState';
import { codeInText, errorMessageOf, formatPersianNumber } from '../../../utils';
import { CodeText } from '../../common/CodeText';
import { DecimalInput, refuseInvalidDecimalInputs } from '../../common/DecimalInput';
import { ListStateRow } from '../../common/ListState';
import { Modal } from '../../common/Modal';
import { RialEquivalent } from '../../common/RialEquivalent';
import { FormError, LifeField, cardClass, fieldClass, headClass, labelClass, lifeMonthsOf, lifeTextOf, plainClass, primaryClass } from './fixedAssetParts';

/** v12 evaluation: the groups of fixed assets, with the useful life and the least cost the accountant decides */
export const FixedAssetGroupsPanel: React.FC<{ setup?: FixedAssetSetup; read: ReadState }> = ({ setup, read }) => {
  const rial = useRialDisplay();
  const [editing, setEditing] = useState<FixedAssetGroup | 'new' | null>(null);
  const groups = setup?.groups ?? [];
  return (
    <section aria-label="گروه‌های دارایی ثابت" className={`${cardClass} space-y-3`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="text-xs leading-6 text-slate-600 dark:text-slate-300 max-w-2xl">
          عمر مفید و کمترین بهای هر گروه پیشنهاد سامانه است؛ حسابدار آن را پیش از ثبت اولین دارایی با قانون مالیات هماهنگ کند. خرید ارزان‌تر از کمترین بها، هزینهٔ همان ماه می‌ماند.
        </p>
        <button type="button" onClick={() => setEditing('new')} disabled={!setup} className={`${primaryClass} flex items-center gap-1.5`}><Plus className="w-4 h-4" />گروه تازه</button>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-xs text-right">
          <thead className={headClass}><tr><th className="p-2.5">گروه</th><th className="p-2.5">عمر مفید</th><th className="p-2.5">کمترین بها</th><th className="p-2.5">حساب دارایی</th><th className="p-2.5">حساب استهلاک انباشته</th><th className="p-2.5">دارایی‌ها</th><th className="p-2.5"><span className="sr-only">کار</span></th></tr></thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-700">
            {groups.length === 0 && <ListStateRow colSpan={7} read={read} empty="هنوز گروهی تعریف نشده است." />}
            {groups.map(g => (
              <tr key={g.id} className={g.isActive ? '' : 'opacity-60'}>
                <td className="p-2.5 font-bold">{g.name}{!g.isActive && <span className="block text-[11px] font-normal">کنار گذاشته‌شده</span>}</td>
                <td className="p-2.5 whitespace-nowrap">{usefulLifeText(g.usefulLifeMonths)}</td>
                <td className="p-2.5 whitespace-nowrap">{g.minCost > 0 ? rial.amount(g.minCost) : 'هر مبلغ'}</td>
                <td className="p-2.5"><CodeText value={g.assetAccountCode} /> {g.assetAccountName}</td>
                <td className="p-2.5"><CodeText value={g.accumulatedAccountCode} /> {g.accumulatedAccountName}</td>
                <td className="p-2.5">{formatPersianNumber(g.assetCount)}</td>
                <td className="p-2.5 text-end"><button type="button" aria-label={`ویرایش گروه ${g.name}`} onClick={() => setEditing(g)} className="text-[11px] font-bold text-indigo-700 dark:text-indigo-300">ویرایش</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {editing && setup && <GroupModal setup={setup} group={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} />}
    </section>
  );
};

const AccountSelect: React.FC<{ id: string; label: string; options: FixedAssetAccountOption[]; value: number | null; disabled: boolean; onChange: (id: number | null) => void }> = ({ id, label, options, value, disabled, onChange }) => (
  <div>
    <label htmlFor={id} className={labelClass}>{label} *</label>
    <select id={id} value={value ?? ''} disabled={disabled} onChange={e => onChange(e.target.value ? Number(e.target.value) : null)} className={`${fieldClass} disabled:opacity-60`}>
      <option value="">انتخاب حساب</option>
      {options.map(a => <option key={a.id} value={a.id}>{codeInText(a.code)} {a.name}</option>)}
    </select>
  </div>
);

const GroupModal: React.FC<{ setup: FixedAssetSetup; group?: FixedAssetGroup; onClose: () => void }> = ({ setup, group, onClose }) => {
  const formRef = useRef<HTMLFormElement>(null);
  const [form, setForm] = useState({
    name: group?.name ?? '', assetAccountId: group?.assetAccountId ?? null as number | null, accumulatedAccountId: group?.accumulatedAccountId ?? null as number | null,
    life: lifeTextOf(group?.usefulLifeMonths ?? 0), minCost: String(group?.minCost ?? DEFAULT_FIXED_ASSET_MIN_COST), isActive: group?.isActive ?? true,
  });
  const [error, setError] = useState('');
  const mutation = useSaveFixedAssetGroup();
  const close = useAskBeforeClose(onClose, form);
  const isInUse = (group?.assetCount ?? 0) > 0;
  const change = (part: Partial<typeof form>) => { setForm(prev => ({ ...prev, ...part })); setError(''); };
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (refuseInvalidDecimalInputs(formRef.current)) return;
    const months = lifeMonthsOf(form.life);
    const problem = !form.name.trim() ? 'نام گروه را بنویسید.' : !form.assetAccountId || !form.accumulatedAccountId ? 'هر دو حساب گروه را انتخاب کنید.' : fixedAssetLifeProblem(months);
    setError(problem);
    if (problem || !form.assetAccountId || !form.accumulatedAccountId) return;
    try {
      await mutation.mutateAsync({
        id: group?.id, version: group?.version, name: form.name.trim(), assetAccountId: form.assetAccountId, accumulatedAccountId: form.accumulatedAccountId,
        usefulLifeMonths: months, minCost: form.minCost || '0', isActive: form.isActive,
      });
      toast.success('گروه ذخیره شد.');
      onClose();
    } catch (err) {
      setError(errorMessageOf(err));
    }
  };
  return (
    <Modal isOpen onClose={close} size="lg" title={group ? `ویرایش گروه «${group.name}»` : 'گروه تازهٔ دارایی'} closeOnEscape={!mutation.isPending} closeOnBackdropClick={false}
      footer={(
        <div className="flex justify-end gap-2 w-full">
          <button type="button" onClick={close} disabled={mutation.isPending} className={plainClass}>انصراف</button>
          <button type="submit" form="asset-group-form" disabled={mutation.isPending} className={primaryClass}>{mutation.isPending ? 'در حال ذخیره...' : 'ذخیره'}</button>
        </div>
      )}>
      <form id="asset-group-form" ref={formRef} onSubmit={submit} className="space-y-4" noValidate>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label htmlFor="asset-group-name" className={labelClass}>نام گروه *</label>
            <input id="asset-group-name" type="text" value={form.name} maxLength={FIXED_ASSET_TEXT_MAX} onChange={e => change({ name: e.target.value })} className={fieldClass} />
          </div>
          <LifeField id="asset-group-life" value={form.life} onChange={life => change({ life })} note={group ? 'فقط برای دارایی‌هایی که از این پس ثبت می‌شود؛ عمر هر دارایی در صفحهٔ خودش عوض می‌شود.' : undefined} />
          <AccountSelect id="asset-group-account" label="حساب دارایی" options={setup.assetAccounts} value={form.assetAccountId} disabled={isInUse} onChange={assetAccountId => change({ assetAccountId })} />
          <AccountSelect id="asset-group-accumulated" label="حساب استهلاک انباشته" options={setup.accumulatedAccounts} value={form.accumulatedAccountId} disabled={isInUse} onChange={accumulatedAccountId => change({ accumulatedAccountId })} />
          <div>
            <label htmlFor="asset-group-min" className={labelClass}>کمترین بهای دارایی (ریال)</label>
            <DecimalInput id="asset-group-min" value={form.minCost} min={0} onValueChange={minCost => change({ minCost })} className={fieldClass} />
            <RialEquivalent value={form.minCost} />
          </div>
        </div>
        {isInUse && <p className="text-[11px] leading-6 text-slate-500 dark:text-slate-400">این گروه دارایی دارد، پس حساب‌هایش عوض نمی‌شود.</p>}
        {group && (
          <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
            <input type="checkbox" checked={form.isActive} onChange={e => change({ isActive: e.target.checked })} />برای دارایی‌های تازه به کار می‌رود
          </label>
        )}
        <FormError text={error} />
      </form>
    </Modal>
  );
};
