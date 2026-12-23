import React, { useEffect, useId, useState } from 'react';
import ConfirmModal from './ConfirmModal';
// V10-3.1: حذف دیالوگ‌های native — تایید استاندارد مبتنی بر ConfirmModal با API Promise
// مصرف در hooks: `if (!(await confirmAction({ title, message }))) return;`
interface ConfirmOptions {
  title?: string;
  message: string;
  confirmText?: string;
  cancelText?: string;
  /** aborting it takes the question back, as if the user had cancelled */
  signal?: AbortSignal;
}

/** a second choice of the same action, answered in the same window */
interface ConfirmTick {
  label: string;
  hint?: string;
  checked: boolean;
}

type PendingRequest = ConfirmOptions & { tick?: ConfirmTick; resolve: (ok: boolean, ticked?: boolean) => void };

let pendingResolver: PendingRequest | null = null;
let notifyListeners: ((req: PendingRequest | null) => void) | null = null;

function ask(request: PendingRequest): void {
  // اگر یک درخواست باز وجود دارد، آن را بسته شده (ردشده) نهایی کن
  if (pendingResolver) {
    pendingResolver.resolve(false);
  }
  pendingResolver = request;
  if (notifyListeners) notifyListeners(pendingResolver);
  request.signal?.addEventListener('abort', () => {
    if (pendingResolver !== request) return;
    pendingResolver = null;
    if (notifyListeners) notifyListeners(null);
    request.resolve(false);
  }, { once: true });
}

export function confirmAction(opts: ConfirmOptions): Promise<boolean> {
  if (!opts?.message) return Promise.resolve(false);
  return new Promise<boolean>((resolve) => { ask({ ...opts, resolve: ok => resolve(ok) }); });
}

/** a confirmation with one tick in it; null when the user cancels, else whether the tick was on */
export function confirmWithTick(opts: ConfirmOptions & { tick: ConfirmTick }): Promise<{ ticked: boolean } | null> {
  return new Promise((resolve) => { ask({ ...opts, resolve: (ok, ticked) => resolve(ok ? { ticked: ticked === true } : null) }); });
}

export function ConfirmDialogHost(): React.ReactElement {
  const [request, setRequest] = useState<PendingRequest | null>(null);
  const [ticked, setTicked] = useState(false);
  const tickHintId = useId();

  useEffect(() => {
    const show = (req: PendingRequest | null) => {
      setRequest(req);
      setTicked(req?.tick?.checked ?? false);
    };
    notifyListeners = show;
    if (pendingResolver) show(pendingResolver);
    return () => {
      notifyListeners = null;
    };
  }, []);

  const settle = (result: boolean) => {
    const req = request;
    setRequest(null);
    pendingResolver = null;
    if (req) req.resolve(result, ticked);
  };

  return (
    <ConfirmModal
      isOpen={request !== null}
      title={request?.title}
      message={request?.message || ''}
      onConfirm={() => settle(true)}
      onCancel={() => settle(false)}
      confirmText={request?.confirmText}
      cancelText={request?.cancelText}
    >
      {request?.tick && (
        <div className="mt-3 p-3 bg-amber-50 border border-amber-200 rounded-xl text-start">
          <label className="flex items-center gap-2 text-xs font-bold text-slate-800 cursor-pointer">
            <input type="checkbox" checked={ticked} onChange={e => setTicked(e.target.checked)} aria-describedby={request.tick.hint ? tickHintId : undefined} />
            {request.tick.label}
          </label>
          {request.tick.hint && <p id={tickHintId} className="mt-1 text-[11px] text-slate-600 leading-5">{request.tick.hint}</p>}
        </div>
      )}
    </ConfirmModal>
  );
}

export default ConfirmDialogHost;
