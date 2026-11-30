import { useId, useState } from 'react';
import { Save, X } from 'lucide-react';
import toast from 'react-hot-toast';
import { DecimalInput } from '../../common/DecimalInput';
import { JalaliDateInput } from '../../common/JalaliDateInput';
import { useSaveSaleMutation } from '../../../hooks/queries/useStorefrontSaleQueries';
import type { SaleInput, SaleRow, SalesView } from '../../../lib/storefront/storefrontSaleContracts';
import { SALE_ITEMS_MAX, SALE_PERCENT_MAX, SALE_PERCENT_MIN, SALE_SCOPES, SALE_SCOPE_TITLES, type SaleScope } from '../../../lib/storefront/storefrontSaleRules';
import { errorMessageOf } from '../../../utils';
import { formatPersianNumber } from '../../../utils/persianNumber';
import { StorefrontCampaignProducts, type ChosenProduct } from '../StorefrontCampaignProducts';

/**
 * v12 phase 11a (start plan §8.2): one timed sale of the site. A whole percent off the items of its scope, from its
 * first day to the end of its last (both required), for guests and retail accounts, and the buyer groups chosen here.
 * A new sale starts off; it lowers a price only while it is on and today is inside its days.
 */
const field = 'w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-base sm:text-sm';
const label = 'mb-1 block text-xs font-bold text-slate-700';
const check = 'flex min-h-11 items-center gap-2 text-sm text-slate-700';

export const EMPTY_SALE: SaleInput = {
  title: '', percent: 10, scope: 'items', itemIds: [], category: '', collection: '', groupIds: [], startsOn: '', endsOn: '', isActive: false,
};

export function SaleEditor({ sale, view, onClose }: { sale: SaleRow | null; view: SalesView; onClose: () => void }) {
  const id = useId();
  const save = useSaveSaleMutation();
  const [form, setForm] = useState<SaleInput>(() => {
    if (!sale) return { ...EMPTY_SALE };
    const { id: _id, items: _items, status: _status, itemsOnSite: _count, version: _version, ...input } = sale;
    return input;
  });
  const [chosen, setChosen] = useState<ChosenProduct[]>(() => (sale?.items ?? []).map(({ itemId, code, name, onSite, removed }) => ({
    itemId, code, name, note: removed ? 'از ERP حذف شده است' : onSite ? '' : 'اکنون روی سایت نیست',
  })));
  // a group removed since the sale was saved: shown so it can be taken off
  const goneGroups = form.groupIds.filter(g => !view.groups.some(v => v.id === g));
  const set = <K extends keyof SaleInput>(key: K, value: SaleInput[K]) => setForm(f => ({ ...f, [key]: value }));
  const toggleGroup = (groupId: number) => set('groupIds', form.groupIds.includes(groupId) ? form.groupIds.filter(g => g !== groupId) : [...form.groupIds, groupId]);

  const submit = () => {
    const input: SaleInput = { ...form, itemIds: form.scope === 'items' ? chosen.map(c => c.itemId) : [] };
    save.mutate({ id: sale?.id ?? null, version: sale?.version ?? 0, input }, {
      onSuccess: (saved) => { toast.success(`حراج «${saved.title}» ذخیره شد.`); onClose(); },
      onError: (err) => toast.error(errorMessageOf(err)),
    });
  };

  return (
    <form aria-label={sale ? `ویرایش حراج ${sale.title}` : 'حراج تازه'} className="space-y-4 rounded-2xl border border-violet-200 bg-violet-50/40 p-4 sm:p-5"
      onSubmit={(e) => { e.preventDefault(); submit(); }}>
      <div className="flex items-center justify-between">
        <h4 className="text-sm font-black text-slate-800">{sale ? `ویرایش «${sale.title}»` : 'حراج تازه'}</h4>
        <button type="button" onClick={onClose} aria-label="بستن" className="rounded-lg p-2 text-slate-500 hover:bg-white"><X className="h-4 w-4" /></button>
      </div>
      <fieldset disabled={save.isPending} className="grid gap-3 md:grid-cols-2">
        <div>
          <label htmlFor={`${id}-title`} className={label}>نام حراج</label>
          <input id={`${id}-title`} className={field} value={form.title} onChange={e => set('title', e.target.value)} placeholder="حراج شب یلدا" />
        </div>
        <div>
          <label htmlFor={`${id}-percent`} className={label}>{`درصد تخفیف (${SALE_PERCENT_MIN.toLocaleString('fa-IR')} تا ${SALE_PERCENT_MAX.toLocaleString('fa-IR')})`}</label>
          <DecimalInput id={`${id}-percent`} className={field} grouped={false} value={form.percent} min={SALE_PERCENT_MIN} max={SALE_PERCENT_MAX} step={1}
            onValueChange={v => set('percent', Number(v) || 0)} />
        </div>
        <div>
          <label htmlFor={`${id}-starts`} className={label}>از روز</label>
          <JalaliDateInput id={`${id}-starts`} className={field} value={form.startsOn} onChange={v => set('startsOn', v)} />
        </div>
        <div>
          <label htmlFor={`${id}-ends`} className={label}>تا پایان روز</label>
          <JalaliDateInput id={`${id}-ends`} className={field} value={form.endsOn} onChange={v => set('endsOn', v)} />
        </div>
        <div className="md:col-span-2">
          <label htmlFor={`${id}-scope`} className={label}>روی چه کالاهایی</label>
          <select id={`${id}-scope`} className={field} value={form.scope} onChange={e => set('scope', e.target.value as SaleScope)}>
            {SALE_SCOPES.map(s => <option key={s} value={s}>{SALE_SCOPE_TITLES[s]}</option>)}
          </select>
        </div>
        {form.scope === 'items' && (
          <div className="md:col-span-2">
            <StorefrontCampaignProducts chosen={chosen} onChange={setChosen} max={SALE_ITEMS_MAX} title="کالاهای حراج" ordered={false} />
          </div>
        )}
        {form.scope === 'category' && (
          <div className="md:col-span-2">
            <label htmlFor={`${id}-category`} className={label}>دسته</label>
            <select id={`${id}-category`} className={field} value={form.category} onChange={e => set('category', e.target.value)}>
              <option value="">انتخاب کنید</option>
              {view.categories.map(c => <option key={c} value={c}>{c}</option>)}
            </select>
          </div>
        )}
        {form.scope === 'collection' && (
          <div className="md:col-span-2">
            <label htmlFor={`${id}-collection`} className={label}>کالکشن</label>
            <select id={`${id}-collection`} className={field} value={form.collection} onChange={e => set('collection', e.target.value)}>
              <option value="">انتخاب کنید</option>
              {view.collections.map(c => <option key={c} value={c}>{c}</option>)}
            </select>
          </div>
        )}
        <fieldset className="md:col-span-2">
          <legend className={label}>برای چه کسی</legend>
          <p className="text-xs leading-6 text-slate-500">حراج همیشه برای خریداران تکی (با حساب یا بی حساب) است. اگر گروه خریداری را برگزینید، درصد حراج روی قیمت گروه آن‌ها هم کم می‌شود.</p>
          {(view.groups.length > 0 || goneGroups.length > 0) && (
            <div className="flex flex-wrap gap-2 pt-1">
              {view.groups.map(g => (
                <button key={g.id} type="button" aria-pressed={form.groupIds.includes(g.id)} onClick={() => toggleGroup(g.id)}
                  className={`min-h-11 rounded-full border px-3.5 text-xs font-bold ${form.groupIds.includes(g.id) ? 'border-violet-700 bg-violet-700 text-white' : 'border-slate-200 bg-white text-slate-600'}`}>
                  {g.title}
                </button>
              ))}
              {goneGroups.map(g => (
                <button key={g} type="button" aria-pressed onClick={() => toggleGroup(g)} title="این گروه حذف شده است؛ برای برداشتن بزنید"
                  className="min-h-11 rounded-full border border-amber-300 bg-amber-50 px-3.5 text-xs font-bold text-amber-800">
                  {`گروه حذف‌شده ${formatPersianNumber(g)}`}
                </button>
              ))}
            </div>
          )}
        </fieldset>
        <label className={`${check} md:col-span-2`}><input type="checkbox" checked={form.isActive} onChange={e => set('isActive', e.target.checked)} />حراج روشن است</label>
      </fieldset>
      <button type="submit" disabled={save.isPending} className="inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2 text-sm font-bold text-white disabled:opacity-50 sm:w-auto">
        <Save className="h-4 w-4" />
        {save.isPending ? 'در حال ذخیره…' : 'ذخیرهٔ حراج'}
      </button>
    </form>
  );
}
