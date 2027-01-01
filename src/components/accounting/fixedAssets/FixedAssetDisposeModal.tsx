import React, { useRef, useState } from 'react';
import { PackageX } from 'lucide-react';
import { toast } from 'react-hot-toast';
import { useDisposeFixedAsset, useOpenAssetVouchers } from '../../../hooks/accounting/useFixedAssetQueries';
import { useRialDisplay } from '../../../hooks/useAppCurrency';
import { useAskBeforeClose } from '../../../hooks/useAskBeforeClose';
import { FIXED_ASSET_TEXT_MAX, disposalResult, type FixedAsset } from '../../../lib/accounting/fixedAssets';
import { fin } from '../../../lib/financialDecimal';
import { readStateOf } from '../../../lib/readState';
import { errorMessageOf, getTodayIsoDate } from '../../../utils';
import { refuseInvalidDecimalInputs } from '../../common/DecimalInput';
import { JalaliDateInput } from '../../common/JalaliDateInput';
import { Modal } from '../../common/Modal';
import { FormError, VoucherParts, fieldClass, labelClass, partsOf, plainClass, primaryClass } from './fixedAssetParts';

/** v12 evaluation: «فروش یا کنار گذاشتن»: the money of a sale is the receipt the treasury already has; what is left is the profit or loss */
export const FixedAssetDisposeModal: React.FC<{ asset: FixedAsset; accountName: string; onClose: () => void; onDone: () => void }> = ({ asset, accountName, onClose, onDone }) => {
  const rial = useRialDisplay();
  const formRef = useRef<HTMLFormElement>(null);
  const [kind, setKind] = useState<'sale' | 'retired'>('sale');
  const [date, setDate] = useState(getTodayIsoDate);
  const [reason, setReason] = useState('');
  const [chosen, setChosen] = useState<Record<number, string>>({});
  const [error, setError] = useState('');
  const receipts = useOpenAssetVouchers('sale', asset.groupId);
  const mutation = useDisposeFixedAsset();
  const close = useAskBeforeClose(onClose, { kind, reason, chosen });
  const isSale = kind === 'sale';
  const proceeds = isSale ? partsOf(chosen).reduce((sum, p) => sum.add(p.amount || 0), fin(0)) : fin(0);
  const result = disposalResult(asset.cost, asset.accumulated, proceeds).toNumber();

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (refuseInvalidDecimalInputs(formRef.current)) return;
    const problem = isSale && partsOf(chosen).length === 0 ? 'دریافتی را که پول فروش در آن است انتخاب کنید.' : !reason.trim() ? 'توضیح را بنویسید.' : '';
    setError(problem);
    if (problem) return;
    try {
      const done = await mutation.mutateAsync({ id: asset.id, kind, date, reason: reason.trim(), version: asset.version, ...(isSale ? { vouchers: partsOf(chosen) } : {}) });
      toast.success(`دارایی از دفتر بیرون رفت${done.result === 0 ? '' : done.result > 0 ? ` و سودش ${rial.amount(done.result)} ثبت شد` : ` و زیانش ${rial.amount(-done.result)} ثبت شد`}.`);
      onDone();
    } catch (err) {
      setError(errorMessageOf(err));
    }
  };

  return (
    <Modal isOpen onClose={close} size="lg" title={`فروش یا کنار گذاشتن «${asset.name}»`} subtitle={`ارزش باقی‌مانده در دفتر: ${rial.amount(asset.bookValue)}`} icon={<PackageX className="w-5 h-5 text-rose-600" />}
      closeOnEscape={!mutation.isPending} closeOnBackdropClick={false}
      footer={(
        <div className="flex justify-end gap-2 w-full">
          <button type="button" onClick={close} disabled={mutation.isPending} className={plainClass}>انصراف</button>
          <button type="submit" form="asset-dispose-form" disabled={mutation.isPending} className={primaryClass}>{mutation.isPending ? 'در حال ثبت...' : isSale ? 'ثبت فروش' : 'کنار گذاشتن'}</button>
        </div>
      )}>
      <form id="asset-dispose-form" ref={formRef} onSubmit={submit} className="space-y-4" noValidate>
        <fieldset className="flex flex-wrap gap-4 text-xs font-bold text-slate-700 dark:text-slate-200">
          <legend className="sr-only">چه شده است؟</legend>
          <label className="flex items-center gap-2 cursor-pointer"><input type="radio" name="asset-disposal" checked={isSale} onChange={() => { setKind('sale'); setError(''); }} />فروخته شد</label>
          <label className="flex items-center gap-2 cursor-pointer"><input type="radio" name="asset-disposal" checked={!isSale} onChange={() => { setKind('retired'); setError(''); }} />کنار گذاشته شد (خراب، گم یا دورریز)</label>
        </fieldset>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label htmlFor="asset-disposal-date" className={labelClass}>تاریخ *</label>
            <JalaliDateInput id="asset-disposal-date" value={date} onChange={setDate} calendarPosition="bottom-right" className={`${fieldClass} text-center`} containerClassName="w-full" />
          </div>
          <div>
            <label htmlFor="asset-disposal-reason" className={labelClass}>{isSale ? 'خریدار یا توضیح *' : 'دلیل *'}</label>
            <input id="asset-disposal-reason" type="text" value={reason} maxLength={FIXED_ASSET_TEXT_MAX} onChange={e => { setReason(e.target.value); setError(''); }} className={fieldClass} />
          </div>
        </div>
        {isSale && (
          <section aria-label="پول فروش" className="space-y-2">
            <h3 className={labelClass}>پول فروش در کدام سند است؟ *</h3>
            <VoucherParts vouchers={receipts.data ?? []} read={readStateOf(receipts)} chosen={chosen} onChange={value => { setChosen(value); setError(''); }}
              empty={`هنوز دریافتی روی حساب «${accountName}» نیست. اول پول فروش را در «خزانه‌داری» به‌صورت دریافت «متفرقه» روی همین حساب ثبت کنید، بعد به اینجا برگردید.`} />
          </section>
        )}
        {(!isSale || proceeds.isPositive()) && (
          <p className="text-xs font-bold text-slate-700 dark:text-slate-200">
            {result === 0 ? 'نه سود دارد نه زیان.' : result > 0 ? `سود: ${rial.amount(result)}` : `زیان: ${rial.amount(-result)}`}
            <span className="ms-1 font-normal text-slate-500 dark:text-slate-400">(سند پیش‌نویسش خودکار ساخته می‌شود)</span>
          </p>
        )}
        <FormError text={error} />
      </form>
    </Modal>
  );
};
