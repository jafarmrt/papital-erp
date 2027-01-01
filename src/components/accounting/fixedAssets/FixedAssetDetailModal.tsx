import React, { useState } from 'react';
import { Factory } from 'lucide-react';
import { toast } from 'react-hot-toast';
import { useFixedAsset, useUndoFixedAsset, useUpdateFixedAsset } from '../../../hooks/accounting/useFixedAssetQueries';
import { useRialDisplay } from '../../../hooks/useAppCurrency';
import { useAskBeforeClose } from '../../../hooks/useAskBeforeClose';
import { FIXED_ASSET_TEXT_MAX, fixedAssetLifeProblem, usefulLifeText, type FixedAssetDetail } from '../../../lib/accounting/fixedAssets';
import { readStateOf, type ReadState } from '../../../lib/readState';
import { errorMessageOf, formatPersianDate, jalaliMonthLabel } from '../../../utils';
import { ListState, ReadGate } from '../../common/ListState';
import { Modal } from '../../common/Modal';
import { FixedAssetDisposeModal } from './FixedAssetDisposeModal';
import { FormError, LifeField, VoucherNumber, fieldClass, headClass, labelClass, lifeMonthsOf, lifeTextOf, plainClass, primaryClass } from './fixedAssetParts';

const VOUCHER_LABELS: Record<FixedAssetDetail['vouchers'][number]['kind'], string> = { opening: 'سند اول دوره', purchase: 'پول خرید', sale: 'پول فروش', disposal: 'سند بیرون رفتن از دفتر' };

/** v12 evaluation: one fixed asset: its figures, its vouchers and months, and what may be done with it */
export const FixedAssetDetailModal: React.FC<{ id: number; accountName: (groupId: number) => string; onClose: () => void }> = ({ id, accountName, onClose }) => {
  const query = useFixedAsset(id);
  const [typed, setTyped] = useState<unknown>(null);
  const [isDisposing, setIsDisposing] = useState(false);
  const close = useAskBeforeClose(onClose, typed);
  const asset = query.data;
  const read = readStateOf(query);
  return (
    <>
      <Modal isOpen onClose={close} size="xl" title={asset?.name ?? 'دارایی ثابت'} subtitle={asset?.groupName} icon={<Factory className="w-5 h-5 text-indigo-600" />} closeOnBackdropClick={false}
        footer={(
          <div className="flex flex-wrap justify-end gap-2 w-full">
            {asset?.status === 'active' && <button type="button" onClick={() => setIsDisposing(true)} className={plainClass}>فروش یا کنار گذاشتن</button>}
            <button type="button" onClick={close} className={plainClass}>بستن</button>
          </div>
        )}>
        <ReadGate read={read} failedTitle="این دارایی از سرور خوانده نشد">
          {asset && (
            <div className="space-y-6">
              <Figures asset={asset} />
              <EditForm key={asset.version} asset={asset} onTyped={setTyped} />
              <Vouchers asset={asset} />
              <Months asset={asset} read={read} />
              <UndoForm key={`undo-${asset.version}`} asset={asset} onDone={asset.status === 'active' ? onClose : () => setTyped(null)} />
            </div>
          )}
        </ReadGate>
      </Modal>
      {isDisposing && asset && <FixedAssetDisposeModal asset={asset} accountName={accountName(asset.groupId)} onClose={() => setIsDisposing(false)} onDone={() => setIsDisposing(false)} />}
    </>
  );
};

const Figures: React.FC<{ asset: FixedAssetDetail }> = ({ asset }) => {
  const rial = useRialDisplay();
  const figures: Array<[string, string]> = [
    ['تاریخ خرید', formatPersianDate(asset.purchaseDate)],
    ['بهای خرید', rial.amount(asset.cost)],
    ['عمر مفید', usefulLifeText(asset.usefulLifeMonths)],
    ...(asset.isOld ? [['استهلاک سال‌های قبل', rial.amount(asset.openingAccumulated)] as [string, string]] : []),
    ['استهلاک تا امروز', rial.amount(asset.accumulated)],
    ...(asset.disposal
      ? [
        [asset.disposal.kind === 'sale' ? 'فروخته‌شده در' : 'کنار گذاشته‌شده در', formatPersianDate(asset.disposal.date)] as [string, string],
        ...(asset.disposal.kind === 'sale' ? [['پول فروش', rial.amount(asset.disposal.proceeds)] as [string, string]] : []),
        [asset.disposal.result < 0 ? 'زیان' : 'سود', rial.amount(Math.abs(asset.disposal.result))] as [string, string],
        ['توضیح', asset.disposal.reason] as [string, string],
      ]
      : [['ارزش باقی‌مانده', rial.amount(asset.bookValue)] as [string, string], ['استهلاک ماه بعد', asset.monthlyAmount > 0 ? rial.amount(asset.monthlyAmount) : 'تمام شده'] as [string, string]]),
  ];
  return (
    <dl className="grid grid-cols-2 sm:grid-cols-3 gap-3">
      {figures.map(([label, value]) => (
        <div key={label} className="min-w-0">
          <dt className="text-[11px] text-slate-500 dark:text-slate-400">{label}</dt>
          <dd className="text-xs font-bold text-slate-900 dark:text-white break-words">{value}</dd>
        </div>
      ))}
    </dl>
  );
};

const EditForm: React.FC<{ asset: FixedAssetDetail; onTyped: (values: unknown) => void }> = ({ asset, onTyped }) => {
  const [form, setForm] = useState({ name: asset.name, note: asset.note, life: lifeTextOf(asset.usefulLifeMonths) });
  const [error, setError] = useState('');
  const mutation = useUpdateFixedAsset();
  const months = lifeMonthsOf(form.life);
  const isChanged = form.name !== asset.name || form.note !== asset.note || months !== asset.usefulLifeMonths;
  const change = (part: Partial<typeof form>) => { const next = { ...form, ...part }; setForm(next); setError(''); onTyped(next); };
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const problem = form.name.trim() ? fixedAssetLifeProblem(months) : 'نام دارایی را بنویسید.';
    setError(problem);
    if (problem) return;
    try {
      await mutation.mutateAsync({ id: asset.id, name: form.name.trim(), note: form.note.trim(), usefulLifeMonths: months, version: asset.version });
      toast.success('دارایی ذخیره شد.');
      onTyped(null);
    } catch (err) {
      setError(errorMessageOf(err));
    }
  };
  return (
    <form onSubmit={save} className="space-y-3" noValidate aria-label="ویرایش دارایی">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label htmlFor="asset-edit-name" className={labelClass}>نام دارایی</label>
          <input id="asset-edit-name" type="text" value={form.name} maxLength={FIXED_ASSET_TEXT_MAX} onChange={e => change({ name: e.target.value })} className={fieldClass} />
        </div>
        <div>
          <label htmlFor="asset-edit-note" className={labelClass}>توضیح</label>
          <input id="asset-edit-note" type="text" value={form.note} maxLength={FIXED_ASSET_TEXT_MAX} onChange={e => change({ note: e.target.value })} className={fieldClass} />
        </div>
        {asset.status === 'active' && (
          <LifeField id="asset-edit-life" value={form.life} onChange={life => change({ life })} note="با عمر دیگر، فقط ماه‌های بعد عوض می‌شود؛ استهلاکی که ثبت شده همان می‌ماند." />
        )}
      </div>
      <FormError text={error} />
      {isChanged && <button type="submit" disabled={mutation.isPending} className={primaryClass}>{mutation.isPending ? 'در حال ذخیره...' : 'ذخیره'}</button>}
    </form>
  );
};

const Vouchers: React.FC<{ asset: FixedAssetDetail }> = ({ asset }) => {
  const rial = useRialDisplay();
  return (
    <section aria-label="سندهای دارایی" className="space-y-2">
      <h3 className={labelClass}>سندها</h3>
      <ul className="text-xs divide-y divide-slate-100 dark:divide-slate-700">
        {asset.vouchers.map(v => (
          <li key={`${v.kind}-${v.voucherId}`} className="py-2 flex flex-wrap items-center justify-between gap-2">
            <span>{VOUCHER_LABELS[v.kind]}، شمارهٔ <VoucherNumber number={v.voucherNumber} />، {formatPersianDate(v.date)}</span>
            <span className="font-bold whitespace-nowrap">{rial.amount(v.amount)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
};

const Months: React.FC<{ asset: FixedAssetDetail; read: ReadState }> = ({ asset, read }) => {
  const rial = useRialDisplay();
  return (
    <section aria-label="استهلاک ثبت‌شده" className="space-y-2">
      <h3 className={labelClass}>استهلاک ثبت‌شده</h3>
      {asset.months.length === 0 ? <ListState read={read} empty="هنوز سند استهلاکی برای این دارایی ساخته نشده است." className="text-xs" /> : (
        <div className="max-h-60 overflow-auto border border-slate-200 dark:border-slate-700 rounded-xl">
          <table className="w-full text-[11px] text-right">
            <thead className={headClass}><tr><th className="p-2">ماه</th><th className="p-2">مبلغ</th><th className="p-2">سند</th></tr></thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-700">
              {asset.months.map(m => (
                <tr key={m.month}>
                  <td className="p-2">{jalaliMonthLabel(m.month)}{m.voucherMonth !== m.month && <span className="block text-slate-500">در سند {jalaliMonthLabel(m.voucherMonth)}</span>}</td>
                  <td className="p-2 whitespace-nowrap">{rial.amount(m.amount)}</td>
                  <td className="p-2"><VoucherNumber number={m.voucherNumber} status={m.voucherStatus} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
};

/** «لغو ثبت» of an asset registered by mistake, or «برگرداندن به دفتر» of a disposed one */
const UndoForm: React.FC<{ asset: FixedAssetDetail; onDone: () => void }> = ({ asset, onDone }) => {
  const [isOpen, setIsOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const mutation = useUndoFixedAsset();
  const isActive = asset.status === 'active';
  const label = isActive ? 'لغو ثبت این دارایی' : 'برگرداندن به دفتر';
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reason.trim()) { setError('دلیل را بنویسید.'); return; }
    try {
      await mutation.mutateAsync({ id: asset.id, what: isActive ? 'unregister' : 'undo-disposal', reason: reason.trim(), version: asset.version });
      toast.success(isActive ? 'ثبت دارایی لغو شد و سند خریدش آزاد است.' : 'دارایی به دفتر برگشت؛ استهلاک ماه‌های بعدش را در «استهلاک ماهانه» بسازید.');
      onDone();
    } catch (err) {
      setError(errorMessageOf(err));
    }
  };
  if (!isOpen) return <button type="button" onClick={() => setIsOpen(true)} className="text-[11px] font-bold text-rose-700 dark:text-rose-300">{label}</button>;
  return (
    <form onSubmit={submit} className="space-y-2" noValidate aria-label={label}>
      <label htmlFor="asset-undo-reason" className={labelClass}>دلیل {label}</label>
      <input id="asset-undo-reason" type="text" value={reason} maxLength={FIXED_ASSET_TEXT_MAX} onChange={e => { setReason(e.target.value); setError(''); }} className={fieldClass} />
      <FormError text={error} />
      <div className="flex gap-2">
        <button type="submit" disabled={mutation.isPending} className="px-4 py-2 text-xs font-bold bg-rose-600 hover:bg-rose-500 text-white rounded-xl disabled:opacity-50">{label}</button>
        <button type="button" onClick={() => { setIsOpen(false); setReason(''); setError(''); }} className={plainClass}>انصراف</button>
      </div>
    </form>
  );
};
