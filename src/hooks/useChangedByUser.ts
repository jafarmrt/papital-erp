import { useLayoutEffect, useRef } from 'react';
import { copyOfFormValues, sameFormValues, withLateAnswers } from '../lib/formValues';

/**
 * Whether the user changed the values of a form since it was opened (full review fixes, package 9).
 *
 * `opening` names what is open: a new opening gets a new value, and null or false means nothing is open. A form fills some
 * of its fields by itself, some of them late (the next code, the day of the books, a party's phone number), and that is not
 * the user's work: until the first key or press the values are simply followed, and after it a field the user has not
 * touched takes the value that arrives without a key or a press. A list that grows is always taken as the user's work, and
 * once the user has picked a file nothing is followed any more, because its upload answers late too.
 *
 * Both effects run before the browser paints: a key pressed as soon as the form is seen is the user's too.
 */
export const LATE_ANSWER_AFTER_MS = 100;

const USER_EVENTS = ['keydown', 'pointerdown', 'click', 'input', 'change', 'drop', 'paste'] as const;

const picksFile = (event: Event) => event.type === 'drop' || event.type === 'paste'
  || (event.type === 'change' && event.target instanceof HTMLInputElement && event.target.type === 'file');

export function useChangedByUser(opening: string | boolean | null, values: unknown): () => boolean {
  const openedWith = useRef(values);
  const latest = useRef(values);
  const state = useRef({ touched: false, acting: false, filePicked: false });

  useLayoutEffect(() => {
    const { touched, acting, filePicked } = state.current;
    if (!touched) openedWith.current = values;
    else if (!acting && !filePicked) openedWith.current = withLateAnswers(openedWith.current, latest.current, values);
    latest.current = values;
  });

  useLayoutEffect(() => {
    if (opening === null || opening === false) return undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onUserEvent = (event: Event) => {
      // a copy, so a form that changes one of its records in place can't change what it was opened with
      if (!state.current.touched) openedWith.current = copyOfFormValues(openedWith.current);
      state.current = { touched: true, acting: true, filePicked: state.current.filePicked || picksFile(event) };
      clearTimeout(timer);
      timer = setTimeout(() => { state.current.acting = false; }, LATE_ANSWER_AFTER_MS);
    };
    for (const name of USER_EVENTS) window.addEventListener(name, onUserEvent, true);
    return () => {
      clearTimeout(timer);
      state.current = { touched: false, acting: false, filePicked: false };
      for (const name of USER_EVENTS) window.removeEventListener(name, onUserEvent, true);
    };
  }, [opening]);

  return () => state.current.touched && !sameFormValues(openedWith.current, latest.current);
}
