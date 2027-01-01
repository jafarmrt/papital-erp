import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { toast } from 'react-hot-toast';
import { useCostCenters, useSaveCostCenter } from '../../../hooks/accounting/useCostCenters';
import { useAskBeforeClose } from '../../../hooks/useAskBeforeClose';
import { COST_CENTER_NAME_MAX, GENERAL_COST_CENTER, type CostCenter } from '../../../lib/accounting/costCenters';
import { errorMessageOf } from '../../../utils';
import { ErrorStateView } from '../../common/ErrorStateView';
import { Modal } from '../../common/Modal';

const INPUT = 'flex-1 min-w-0 px-3 py-2 text-xs bg-white dark:bg-slate-700 border border-slate-300 dark:border-slate-600 rounded-xl text-slate-900 dark:text-white';
const BUTTON = 'px-3 py-2 rounded-xl text-xs font-bold cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed';

/** v12: the names of the cost centres. One that is no longer used is put aside: forms stop offering it, its past costs stay. */
export function CostCenterManager({ onClose }: { onClose: () => void }) {
  const { data: centers, error, refetch } = useCostCenters();
  const save = useSaveCostCenter();
  const [names, setNames] = useState<Record<number, string>>({});
  const [newName, setNewName] = useState('');
  const changed = (centers ?? []).filter(center => names[center.id] !== undefined && names[center.id].trim() !== center.name);
  const close = useAskBeforeClose(onClose, { newName: newName.trim(), changed: changed.map(center => names[center.id]) });

  const store = async (change: Parameters<typeof save.mutateAsync>[0], done: string) => {
    try {
      await save.mutateAsync(change);
      toast.success(done);
      if ('id' in change) setNames(prev => Object.fromEntries(Object.entries(prev).filter(([id]) => Number(id) !== change.id)));
      else setNewName('');
    } catch (e) {
      toast.error(errorMessageOf(e) || 'ذخیره نشد');
    }
  };
  const change = (center: CostCenter, part: { name?: string; isActive?: boolean }, done: string) =>
    store({ id: center.id, name: center.name, isActive: center.isActive, version: center.version, ...part }, done);

  return (
    <Modal isOpen onClose={close} closeDisabled={save.isPending} size="md" title="نام مرکزهای هزینه">
      {error && !centers ? (
        <ErrorStateView compact title="مرکزهای هزینه خوانده نشد" error={error instanceof Error ? error : String(error)} onRetry={() => void refetch()} />
      ) : !centers ? (
        <div className="flex justify-center py-8"><Loader2 className="w-5 h-5 animate-spin text-indigo-500" aria-label="در حال خواندن" /></div>
      ) : (
        <div className="space-y-4 text-xs">
          <p className="leading-6 text-slate-600 dark:text-slate-300">
            نام تازه روی هزینه‌های گذشتهٔ همان مرکز هم دیده می‌شود. مرکزی که کنار گذاشته شود در فرم‌ها پیشنهاد نمی‌شود، ولی هزینه‌های گذشته‌اش در گزارش می‌ماند. «{GENERAL_COST_CENTER}» نام هزینه‌های بی مرکز است و عوض نمی‌شود.
          </p>
          <ul className="space-y-2">
            {centers.map(center => {
              const name = names[center.id] ?? center.name;
              return (
                <li key={center.id} className="flex flex-wrap items-center gap-2">
                  <input aria-label={`نام مرکز ${center.name}`} value={name} maxLength={COST_CENTER_NAME_MAX} onChange={e => setNames(prev => ({ ...prev, [center.id]: e.target.value }))} className={`${INPUT} ${center.isActive ? '' : 'opacity-60'}`} />
                  {changed.includes(center) && (
                    <button type="button" disabled={save.isPending || !name.trim()} onClick={() => void change(center, { name: name.trim() }, 'نام مرکز عوض شد')} className={`${BUTTON} bg-indigo-600 text-white hover:bg-indigo-700`}>ذخیره</button>
                  )}
                  <button type="button" disabled={save.isPending} onClick={() => void change(center, { isActive: !center.isActive }, center.isActive ? `«${center.name}» کنار گذاشته شد` : `«${center.name}» دوباره به کار گرفته شد`)}
                    className={`${BUTTON} border border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-200`}>
                    {center.isActive ? 'کنار گذاشتن' : 'به کار گرفتن'}
                  </button>
                </li>
              );
            })}
          </ul>
          <form onSubmit={e => { e.preventDefault(); if (newName.trim()) void store({ name: newName.trim() }, 'مرکز تازه افزوده شد'); }} className="flex items-center gap-2 pt-3 border-t border-slate-200 dark:border-slate-700">
            <input aria-label="نام مرکز تازه" value={newName} maxLength={COST_CENTER_NAME_MAX} onChange={e => setNewName(e.target.value)} placeholder="نام مرکز تازه" className={INPUT} />
            <button type="submit" disabled={save.isPending || !newName.trim()} className={`${BUTTON} bg-indigo-600 text-white hover:bg-indigo-700`}>افزودن</button>
          </form>
        </div>
      )}
    </Modal>
  );
}
