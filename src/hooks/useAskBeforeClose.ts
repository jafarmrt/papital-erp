import { useEffect, useRef, type RefObject } from 'react';
import { confirmAction } from '../components/ConfirmDialogHost';
import { useChangedByUser } from './useChangedByUser';

/**
 * Full review fixes, package 9: a window with a form asks before it throws the user's work away. Esc, «×», «انصراف» and a
 * click outside closed a half filled form without a word.
 *
 * The window passes every value its user can change, and closes through the function this hook returns:
 *
 *   const close = useAskBeforeClose(onClose, { title, lines, notes }, { open: isOpen });
 *   <DialogLayer onClose={close} disabled={saving} />
 *
 * The question comes only when a value is really different from what the window was opened with (typed and taken back is
 * no change). What the window fills in by itself (a default warehouse that arrives late) is not the user's work, see
 * `useChangedByUser`. After a save the owner calls its own `onClose`, so nothing is asked.
 */
export const UNSAVED_FORM_TITLE = 'نوشته‌ها ذخیره نشده';
export const UNSAVED_FORM_MESSAGE = 'نوشته‌های این پنجره ذخیره نشده و با بستن آن از دست می‌رود. بسته شود؟';
export const UNSAVED_FORM_CLOSE = 'بستن بی ذخیره';
export const UNSAVED_FORM_STAY = 'ادامه می‌دهم';

interface AskBeforeCloseOptions {
  /** false while the window is not on screen, for a component that stays mounted */
  open?: boolean;
  /** of `useCloseOfForm`, when the form is a child of the window that holds «×» and Esc */
  closeRef?: RefObject<(() => void) | null>;
}

/** The window's side when the form with the values is its child: it closes through the form while the form is shown. */
export function useCloseOfForm(onClose: () => void) {
  const closeRef = useRef<(() => void) | null>(null);
  return { closeRef, close: () => (closeRef.current ?? onClose)() };
}

/**
 * Asks, when the form was changed, before anything that throws it away, and runs it after the user's yes. For a button of
 * the window that goes on to another one; closing itself is `useAskBeforeClose`.
 */
export function useAskBeforeLosing(values: unknown, open = true): (then: () => void) => void {
  const changed = useChangedByUser(open, values);
  const asking = useRef<AbortController | null>(null);
  const latest = useRef(changed);
  useEffect(() => { latest.current = changed; });

  useEffect(() => {
    if (!open) return undefined;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (!latest.current()) return;
      event.preventDefault();
      // older browsers show their own question only when a value is set
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload);
      // the window closed while the question was open (its save finished): the question goes with it
      asking.current?.abort();
    };
  }, [open]);

  return then => {
    if (asking.current) return;
    if (!open || !latest.current()) {
      then();
      return;
    }
    const question = new AbortController();
    asking.current = question;
    void confirmAction({
      title: UNSAVED_FORM_TITLE,
      message: UNSAVED_FORM_MESSAGE,
      confirmText: UNSAVED_FORM_CLOSE,
      cancelText: UNSAVED_FORM_STAY,
      signal: question.signal,
    }).then(ok => {
      asking.current = null;
      if (ok && !question.signal.aborted) then();
    });
  };
}

export function useAskBeforeClose(onClose: () => void, values: unknown, { open = true, closeRef }: AskBeforeCloseOptions = {}): () => void {
  const ask = useAskBeforeLosing(values, open);
  const latest = useRef(onClose);
  useEffect(() => { latest.current = onClose; });
  const close = () => ask(() => latest.current());

  useEffect(() => {
    if (!closeRef) return undefined;
    closeRef.current = close;
    return () => { closeRef.current = null; };
  });
  return close;
}
