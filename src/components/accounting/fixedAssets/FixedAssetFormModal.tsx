import React, { useMemo, useRef, useState } from 'react';
import { Factory } from 'lucide-react';
import { toast } from 'react-hot-toast';
import { useOpenAssetVouchers, useRegisterFixedAsset } from '../../../hooks/accounting/useFixedAssetQueries';
import { useRialDisplay } from '../../../hooks/useAppCurrency';
import { useAskBeforeClose } from '../../../hooks/useAskBeforeClose';
import {
  FIXED_ASSET_BOOKS_START, FIXED_ASSET_TEXT_MAX, fixedAssetLifeProblem, fixedAssetMinCostProblem, monthFirstDay, proposedOpeningAccumulated, usefulLifeText,
  type FixedAssetOpenVoucher, type FixedAssetSetup,
} from '../../../lib/accounting/fixedAssets';
import { fin } from '../../../lib/financialDecimal';
import { OFFLINE_SUBMIT_TITLE } from '../../../lib/pwa/phoneLayout';
import { useOnlineStatus } from '../../../lib/pwa/useOnlineStatus';
import { readStateOf } from '../../../lib/readState';
import { errorMessageOf, formatPersianCode, formatPersianDate } from '../../../utils';
import { DecimalInput, refuseInvalidDecimalInputs } from '../../common/DecimalInput';
import { JalaliDateInput } from '../../common/JalaliDateInput';
import { Modal } from '../../common/Modal';
import { RialEquivalent } from '../../common/RialEquivalent';
import { FormError, LifeField, VoucherParts, fieldClass, labelClass, lifeMonthsOf, lifeTextOf, partsOf, plainClass, primaryClass } from './fixedAssetParts';

interface Props {
  setup: FixedAssetSetup;
  /** opened from a payment that no asset holds yet */
  from?: FixedAssetOpenVoucher;
  onClose: () => void;
}

/**
 * v12 evaluation: «ثبت دارایی». A new one names the payment its money is already in, so nothing is posted again; one older
 * than the books takes its cost and the depreciation of the years before, and gets an opening draft voucher.
 */
export const FixedAssetFormModal: React.FC<Props> = ({ setup, from, onClose }) => {
  const rial = useRialDisplay();
  const online = useOnlineStatus();
  const formRef = useRef<HTMLFormElement>(null);
  const groups = setup.groups.filter(g => g.isActive);
  const firstGroup = from ? groups.find(g => g.assetAccountId === from.accountId) : undefined;
  const [form, setForm] = useState({ name: '', note: '', groupId: firstGroup?.id ?? null as number | null, purchaseDate: from?.date ?? setup.today });
  const [life, setLife] = useState(lifeTextOf(firstGroup?.usefulLifeMonths ?? 0));
  const [chosen, setChosen] = useState<Record<number, string>>(from ? { [from.voucherId]: String(from.remaining) } : {});
  const [cost, setCost] = useState('');
  /** what the user wrote over the proposed figure; null while the proposal stands */
  const [accumulated, setAccumulated] = useState<string | null>(null);
  const [isOldByChoice, setIsOldByChoice] = useState(false);
  const [error, setError] = useState('');
  const mutation = useRegisterFixedAsset();
  const group = groups.find(g => g.id === form.groupId);
  const vouchers = useOpenAssetVouchers('purchase');
  const offered = (vouchers.data ?? []).filter(v => v.accountId === group?.assetAccountId);

  const openingDay = monthFirstDay(setup.openingMonth);
  const isBeforeBooks = form.purchaseDate !== '' && form.purchaseDate < monthFirstDay(FIXED_ASSET_BOOKS_START);
  const mayBeOld = form.purchaseDate !== '' && form.purchaseDate < openingDay;
  const isOld = isBeforeBooks || (mayBeOld && isOldByChoice);
  const lifeMonths = lifeMonthsOf(life);
  const proposed = useMemo(
    () => (isOld && Number(cost) > 0 && lifeMonths > 0 ? proposedOpeningAccumulated(cost, form.purchaseDate, lifeMonths, setup.openingMonth).toNumber() : 0),
    [isOld, cost, form.purchaseDate, lifeMonths, setup.openingMonth],
  );
  const opening = accumulated ?? String(proposed);
  const total = isOld ? fin(cost || 0) : partsOf(chosen).reduce((sum, p) => sum.add(p.amount || 0), fin(0));

  const close = useAskBeforeClose(onClose, { form, life, chosen, cost, accumulated });
  const change = (part: Partial<typeof form>) => { setForm(prev => ({ ...prev, ...part })); setError(''); };
  const pickGroup = (id: number | null) => {
    change({ groupId: id });
    const next = groups.find(g => g.id === id);
    if (next) setLife(lifeTextOf(next.usefulLifeMonths));
    if (next?.assetAccountId !== group?.assetAccountId) setChosen({});
  };

  const problem = (): string => {
    if (!form.name.trim()) return 'نام دارایی را بنویسید.';
    if (!group) return 'گروه دارایی را انتخاب کنید.';
    if (!form.purchaseDate) return 'تاریخ خرید را بنویسید.';
    if (isOld ? !total.isPositive() : partsOf(chosen).length === 0) return isOld ? 'بهای خرید را بنویسید.' : 'پرداختی را که این دارایی با آن خریده شده انتخاب کنید.';
    if (isOld && fin(opening || 0).greaterThan(total)) return 'استهلاک سال‌های قبل از بهای خرید بیشتر است.';
    return fixedAssetLifeProblem(lifeMonths) || fixedAssetMinCostProblem(total, group, rial.amount);
  };
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (refuseInvalidDecimalInputs(formRef.current)) return;
    const found = problem();
    setError(found);
    if (found || !group) return;
    try {
      const saved = await mutation.mutateAsync({
        name: form.name.trim(), note: form.note.trim(), groupId: group.id, purchaseDate: form.purchaseDate, usefulLifeMonths: lifeMonths,
        ...(isOld ? { opening: { cost, accumulated: opening || '0' } } : { vouchers: partsOf(chosen) }),
      });
      toast.success(saved.voucherNumber ? `دارایی ثبت شد و سند پیش‌نویس اول دوره‌اش شمارهٔ ${formatPersianCode(String(saved.voucherNumber))} است.` : 'دارایی ثبت شد و به سند خریدش وصل است.');
      onClose();
    } catch (err) {
      setError(errorMessageOf(err));
    }
  };

  return (
    <Modal isOpen onClose={close} size="xl" title="ثبت دارایی ثابت" subtitle="پول خرید دوباره ثبت نمی‌شود؛ دارایی به پرداختی که در دفتر هست وصل می‌شود" icon={<Factory className="w-5 h-5 text-indigo-600" />}
      closeOnEscape={!mutation.isPending} closeOnBackdropClick={false}
      footer={(
        <div className="flex justify-end gap-2 w-full">
          <button type="button" onClick={close} disabled={mutation.isPending} className={plainClass}>بستن</button>
          <button type="submit" form="fixed-asset-form" disabled={mutation.isPending || !online} title={online ? undefined : OFFLINE_SUBMIT_TITLE} className={primaryClass}>{mutation.isPending ? 'در حال ثبت...' : 'ثبت دارایی'}</button>
        </div>
      )}>
      <form id="fixed-asset-form" ref={formRef} onSubmit={submit} className="space-y-4" noValidate>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label htmlFor="asset-name" className={labelClass}>نام دارایی *</label>
            <input id="asset-name" type="text" value={form.name} maxLength={FIXED_ASSET_TEXT_MAX} onChange={e => change({ name: e.target.value })} className={fieldClass} placeholder="مثلاً کورهٔ ذوب کارگاه" />
          </div>
          <div>
            <label htmlFor="asset-group" className={labelClass}>گروه *</label>
            <select id="asset-group" value={form.groupId ?? ''} onChange={e => pickGroup(e.target.value ? Number(e.target.value) : null)} className={fieldClass}>
              <option value="">انتخاب گروه</option>
              {groups.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor="asset-date" className={labelClass}>تاریخ خرید *</label>
            <JalaliDateInput id="asset-date" value={form.purchaseDate} onChange={purchaseDate => change({ purchaseDate })} calendarPosition="bottom-right" className={`${fieldClass} text-center`} containerClassName="w-full" />
          </div>
          <LifeField id="asset-life" value={life} onChange={value => { setLife(value); setError(''); }} note={group ? `عمر معمول این گروه ${usefulLifeText(group.usefulLifeMonths)} است.` : undefined} />
        </div>

        {mayBeOld && !isBeforeBooks && (
          <label className="flex items-start gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
            <input type="checkbox" checked={isOldByChoice} onChange={e => setIsOldByChoice(e.target.checked)} className="mt-0.5" />
            <span>پرداخت این خرید در دفتر نیست؛ با بهای اول دوره ({formatPersianDate(openingDay)}) ثبت شود.</span>
          </label>
        )}

        {isOld ? (
          <section aria-label="بهای اول دوره" className="space-y-3">
            <p className="text-[11px] leading-6 text-slate-500 dark:text-slate-400">
              این دارایی پیش از {formatPersianDate(openingDay)} خریده شده است. یک سند پیش‌نویس با تاریخ همان روز ساخته می‌شود: بهای خرید و استهلاک سال‌های قبل، و مانده‌اش به «سرمایه اولیه».
            </p>
            {offered.some(v => v.date <= openingDay) && (
              <p className="text-[11px] leading-6 font-bold text-amber-700 dark:text-amber-300">
                روی حساب «{group?.assetAccountName}» از اول دوره مبلغی هست که دارایی ندارد. اگر بهای این دارایی را قبلاً در سند افتتاحیهٔ خودتان نوشته‌اید، اول آن ردیف را از آن سند بردارید تا دو بار شمرده نشود.
              </p>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="asset-cost" className={labelClass}>بهای خرید (ریال) *</label>
                <DecimalInput id="asset-cost" value={cost} min={0} onValueChange={value => { setCost(value); setError(''); }} className={fieldClass} />
                <RialEquivalent value={cost} />
              </div>
              <div>
                <label htmlFor="asset-opening" className={labelClass}>استهلاک سال‌های قبل (ریال)</label>
                <DecimalInput id="asset-opening" value={opening} min={0} onValueChange={value => { setAccumulated(value); setError(''); }} className={fieldClass} />
                <RialEquivalent value={opening} />
                {accumulated !== null && Number(accumulated || 0) !== proposed && (
                  <button type="button" onClick={() => setAccumulated(null)} className="mt-1 text-[11px] font-bold text-indigo-700 dark:text-indigo-300">برگشت به عدد پیشنهادی: {rial.amount(proposed)}</button>
                )}
              </div>
            </div>
          </section>
        ) : (
          <section aria-label="سند خرید" className="space-y-2">
            <h3 className={labelClass}>پول خرید در کدام سند است؟ *</h3>
            {group
              ? <VoucherParts vouchers={offered} read={readStateOf(vouchers)} chosen={chosen} onChange={value => { setChosen(value); setError(''); }}
                  empty={`روی حساب «${group.assetAccountName}» پرداختی نیست که هنوز به دارایی وصل نشده باشد. اول پرداخت خرید را در «خزانه‌داری» با نوع «متفرقه» و همین حساب ثبت کنید، یا آن را در «خرید نسیه» بنویسید.`} />
              : <p className="text-xs text-slate-500 dark:text-slate-400">اول گروه را انتخاب کنید.</p>}
          </section>
        )}

        {total.isPositive() && lifeMonths > 0 && (
          <p className="text-xs font-bold text-slate-700 dark:text-slate-200">بهای دارایی {rial.amount(total.toNumber())}، در {usefulLifeText(lifeMonths)} به مقدار برابر هر ماه کم می‌شود، از ماه بعد از خرید.</p>
        )}
        <div>
          <label htmlFor="asset-note" className={labelClass}>توضیح</label>
          <input id="asset-note" type="text" value={form.note} maxLength={FIXED_ASSET_TEXT_MAX} onChange={e => change({ note: e.target.value })} className={fieldClass} placeholder="شمارهٔ سریال، محل نگهداری یا هر چیز دیگر (اختیاری)" />
        </div>
        <FormError text={error} />
      </form>
    </Modal>
  );
};
