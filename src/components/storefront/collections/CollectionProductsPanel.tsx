import { useState } from 'react';
import { ImageOff, Minus, Plus, Search } from 'lucide-react';
import toast from 'react-hot-toast';
import {
  useChangeCollectionMembersMutation, useCollectionProductSearchQuery, useCollectionProductsQuery,
} from '../../../hooks/queries/useStorefrontCollectionQueries';
import { useDebounce } from '../../../hooks/useDebounce';
import { PRODUCT_CARD_LIMITS } from '../../../lib/media/productCard';
import type { CollectionProductRow } from '../../../lib/storefront/storefrontCollectionContracts';
import { errorMessageOf } from '../../../utils';
import { formatPersianCode, formatPersianNumber } from '../../../utils/persianNumber';
import { CodeText } from '../../common/CodeText';
import { SafeImage } from '../../SafeImage';

/**
 * Collections in bulk (owner request 2026-12-01, docs/roadmap/V12_SITE_NEXT_START_PLAN.md §12): the products of one
 * collection in «کالکشن‌های سایت». Each product shows whether it is on the site; with the product card's keys
 * (`products.edit` or `media.manage`) several can be ticked and taken out of the collection at once, and products
 * found by code or name ticked and added at once. A collection is a name on the products, so this is the same change
 * as writing the name in each product's «کالکشن‌ها» field.
 */

const CARD_COLLECTIONS_MAX = PRODUCT_CARD_LIMITS.collections;
const button = 'inline-flex min-h-9 items-center gap-1.5 rounded-xl px-3 text-xs font-bold disabled:cursor-not-allowed disabled:opacity-50';

function ProductLine({ row, picked, onPick, disabled, note }: {
  row: CollectionProductRow; picked: boolean; onPick?: (on: boolean) => void; disabled?: boolean; note?: string;
}) {
  const body = (
    <>
      <span className="h-10 w-10 shrink-0 overflow-hidden rounded-lg border border-slate-200 bg-slate-50">
        {row.picture ? <SafeImage src={row.picture} alt={row.name} className="h-full w-full object-cover" fallbackIcon={<ImageOff size={16} />} />
          : <span className="flex h-full w-full items-center justify-center text-slate-300"><ImageOff size={16} aria-hidden /></span>}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-xs font-bold text-slate-800">{row.name}</span>
        <span className="block truncate text-xs text-slate-500"><CodeText value={row.code} />{row.category ? ` · ${row.category}` : ''}{note ? ` · ${note}` : ''}</span>
      </span>
      <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-bold ${row.onSite ? 'bg-emerald-50 text-emerald-800' : 'bg-slate-100 text-slate-600'}`}>
        {row.onSite ? 'روی سایت' : 'روی سایت نیست'}
      </span>
    </>
  );
  if (!onPick) return <li className="flex items-center gap-3 py-2">{body}</li>;
  return (
    <li>
      <label className={`flex items-center gap-3 py-2 ${disabled ? 'opacity-60' : 'cursor-pointer'}`}>
        <input type="checkbox" className="h-4 w-4 shrink-0" checked={picked} disabled={disabled} onChange={e => onPick(e.target.checked)} aria-label={`${row.name} ${formatPersianCode(row.code)}`} />
        {body}
      </label>
    </li>
  );
}

const toggled = (list: readonly number[], id: number, on: boolean) => (on ? [...list.filter(x => x !== id), id] : list.filter(x => x !== id));

export function CollectionProductsPanel({ name, canChange, startAdding = false, onChanged }: {
  name: string; canChange: boolean;
  /** a collection started on the screen opens with the search for its first products */
  startAdding?: boolean;
  onChanged?: () => void;
}) {
  const members = useCollectionProductsQuery(name, true);
  const change = useChangeCollectionMembersMutation();
  const [leavingPicked, setLeaving] = useState<number[]>([]);
  const [joiningPicked, setJoining] = useState<number[]>([]);
  const [search, setSearch] = useState('');
  const [adding, setAdding] = useState(startAdding);
  const q = useDebounce(search.trim());
  const found = useCollectionProductSearchQuery(name, q, canChange && adding);
  const rows = members.data?.data ?? [];
  const candidates = found.data?.data ?? [];
  // only ticks on screen count (review of 12-1): a product gone from the list after a refusal, or out of a changed
  // search, is neither counted nor sent
  const leaving = leavingPicked.filter(id => rows.some(r => r.itemId === id));
  const joining = joiningPicked.filter(id => candidates.some(r => r.itemId === id));

  const run = (input: { add: number[]; remove: number[] }) => {
    change.mutate({ name, ...input }, {
      onSuccess: (result) => {
        const said = [
          result.added > 0 ? `${formatPersianNumber(result.added)} محصول به کالکشن «${result.name}» افزوده شد` : '',
          result.removed > 0 ? `${formatPersianNumber(result.removed)} محصول از کالکشن «${result.name}» برداشته شد` : '',
        ].filter(Boolean).join('؛ ');
        toast.success(said || 'تغییری لازم نبود؛ محصولات از پیش همین‌طور بودند.');
        setLeaving([]);
        setJoining([]);
        onChanged?.();
      },
      onError: (error) => { toast.error(errorMessageOf(error)); },
    });
  };

  return (
    <section className="space-y-3" aria-label={`محصولات کالکشن ${name}`}>
      <h3 className="text-xs font-black text-slate-700">محصولات این کالکشن</h3>
      {members.isLoading && <p className="text-xs text-slate-500">در حال خواندن…</p>}
      {members.isError && <p className="text-xs text-rose-700">{errorMessageOf(members.error)}</p>}
      {members.data && rows.length === 0 && <p className="text-xs text-slate-500">هنوز هیچ محصولی در این کالکشن نیست.</p>}
      {rows.length > 0 && (
        <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white px-3">
          {rows.map(row => (
            <ProductLine key={row.itemId} row={row} picked={leaving.includes(row.itemId)}
              onPick={canChange ? on => setLeaving(list => toggled(list, row.itemId, on)) : undefined} />
          ))}
        </ul>
      )}
      {members.data?.more && <p className="text-xs text-amber-800">فقط بخشی از محصولات این کالکشن نشان داده شده است.</p>}
      {canChange && rows.length > 0 && (
        <button type="button" className={`${button} border border-rose-200 bg-rose-50 text-rose-800`} disabled={leaving.length === 0 || change.isPending}
          onClick={() => run({ add: [], remove: leaving })}>
          <Minus size={14} aria-hidden />
          {leaving.length > 0 ? `برداشتن ${formatPersianNumber(leaving.length)} محصول از کالکشن` : 'برداشتن از کالکشن'}
        </button>
      )}

      {canChange && !adding && (
        <div>
          <button type="button" className={`${button} border border-violet-200 bg-violet-50 text-violet-800`} onClick={() => setAdding(true)}>
            <Plus size={14} aria-hidden /> افزودن محصول به این کالکشن
          </button>
        </div>
      )}
      {canChange && adding && (
        <div className="space-y-2 rounded-xl border border-violet-100 bg-violet-50/40 p-3">
          <label className="block text-xs font-bold text-slate-700">
            <span className="mb-1 flex items-center gap-1"><Search size={14} aria-hidden /> جست‌وجوی محصول با کد یا نام</span>
            <input className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm" value={search} onChange={e => setSearch(e.target.value)}
              placeholder="خالی: تازه‌ترین محصولات" />
          </label>
          {found.isLoading && <p className="text-xs text-slate-500">در حال جست‌وجو…</p>}
          {found.isError && <p className="text-xs text-rose-700">{errorMessageOf(found.error)}</p>}
          {found.data && candidates.length === 0 && <p className="text-xs text-slate-500">محصولی پیدا نشد (یا همه در این کالکشن‌اند).</p>}
          {candidates.length > 0 && (
            <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white px-3">
              {candidates.map((row) => {
                const full = row.collectionCount >= CARD_COLLECTIONS_MAX;
                return (
                  <ProductLine key={row.itemId} row={row} picked={joining.includes(row.itemId)} disabled={full}
                    note={full ? `${formatPersianNumber(CARD_COLLECTIONS_MAX)} کالکشن دارد و کالکشن تازه نمی‌پذیرد` : undefined}
                    onPick={on => setJoining(list => toggled(list, row.itemId, on))} />
                );
              })}
            </ul>
          )}
          {found.data?.more && <p className="text-xs text-slate-500">محصولات بیشتری هست؛ جست‌وجو را دقیق‌تر کنید.</p>}
          <div className="flex flex-wrap gap-2">
            <button type="button" className={`${button} bg-violet-600 text-white`} disabled={joining.length === 0 || change.isPending}
              onClick={() => run({ add: joining, remove: [] })}>
              <Plus size={14} aria-hidden />
              {joining.length > 0 ? `افزودن ${formatPersianNumber(joining.length)} محصول به کالکشن` : 'افزودن به کالکشن'}
            </button>
            <button type="button" className={`${button} border border-slate-200 bg-white text-slate-700`} onClick={() => { setAdding(false); setJoining([]); setSearch(''); }}>
              بستن جست‌وجو
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
