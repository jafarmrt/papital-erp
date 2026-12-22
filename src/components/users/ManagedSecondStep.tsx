import { useEffect } from 'react';
import toast from 'react-hot-toast';
import { useSecondStepQuery, useTurnOffManagedSecondStepMutation } from '../../hooks/queries/useSecondStepQueries';
import { errorMessageOf } from '../../utils';
import { useAuth } from '../../contexts/AuthContext';
import { confirmAction } from '../ConfirmDialogHost';

/** On the users page: whether a user's second sign-in step is on, and turning it off when their phone is lost */
export function ManagedSecondStep({ userId, userName, onBusyChange }: {
  userId: number;
  userName: string;
  /** the window holding it keeps Esc and close off while the change is being sent, so its answer is seen */
  onBusyChange?: (busy: boolean) => void;
}) {
  const query = useSecondStepQuery(userId);
  const turnOff = useTurnOffManagedSecondStepMutation(userId);
  const own = useAuth().user?.id === userId;
  const busy = turnOff.isPending;
  useEffect(() => { onBusyChange?.(busy); }, [busy, onBusyChange]);
  useEffect(() => () => { onBusyChange?.(false); }, [onBusyChange]);
  if (!query.data) return query.isError ? <p className="rounded-xl bg-red-50 p-3 text-xs text-red-700">{errorMessageOf(query.error)}</p> : null;

  const handleTurnOff = async () => {
    const ok = await confirmAction({
      title: 'خاموش کردن ورود دومرحله‌ای',
      message: `«${userName}» از این پس تنها با رمز وارد می‌شود، تا خودش دوباره از نمایه روشنش کند. پیش از آن مطمئن شوید درخواست از خود اوست.`,
      confirmText: 'خاموش کردن',
      cancelText: 'انصراف',
    });
    if (!ok) return;
    turnOff.mutate(undefined, {
      onSuccess: () => toast.success('ورود دومرحله‌ای این کاربر خاموش شد.'),
      onError: err => toast.error(errorMessageOf(err)),
    });
  };

  return (
    <section aria-label="ورود دومرحله‌ای" className="flex flex-wrap items-center gap-3 border-t border-slate-200 pt-4 text-xs text-slate-700">
      <p className="flex-1">
        ورود دومرحله‌ای: <span className="font-bold">{query.data.enabled ? 'روشن' : 'خاموش'}</span>
        {query.data.enabled && own && <span className="block text-slate-500">برای حساب خودتان، از «نمایه» و با کد خاموشش کنید.</span>}
      </p>
      {query.data.enabled && !own && (
        <button type="button" disabled={busy} onClick={() => { void handleTurnOff(); }}
          className="min-h-[44px] rounded-lg border border-red-200 px-3 py-1.5 font-bold text-red-600 hover:bg-red-50 disabled:opacity-50 md:min-h-0">
          خاموش کردن (گوشی گم شده)
        </button>
      )}
    </section>
  );
}
