import { useEffect } from 'react';
import { invalidMessage } from '../lib/fieldChecks';

type Checked = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

/** what the words of one place stand under, and the fields they speak of (a group of choices has one place) */
interface Note { words: HTMLParagraphElement; fields: Set<Checked> }

const isChecked = (target: EventTarget | null): target is Checked =>
  target instanceof HTMLInputElement || target instanceof HTMLSelectElement || target instanceof HTMLTextAreaElement;

/**
 * Where the words go: under a group of choices (its fieldset), under a box a field is drawn inside (a tick of
 * consent, the receipt picker whose own input is hidden), else under the field itself.
 */
function placeOf(field: Checked): HTMLElement {
  if (field instanceof HTMLInputElement && field.type === 'radio') return field.closest('fieldset') ?? field.closest('label') ?? field;
  return field.closest('label') ?? field;
}

const kindOf = (field: Checked) => (field instanceof HTMLSelectElement ? 'select' : field instanceof HTMLTextAreaElement ? 'textarea' : field.type);

/**
 * Site review fix 3b (ر۲): once the script runs, a field the browser would not send (empty and required, or an email
 * that is no email) no longer gets the browser's own bubble, which most phones write in English and which stands under
 * the sticky header. Its words are written under it in Persian, in the red of a refusal of the server (site design piece
 * 8a), it is refused (`aria-invalid`, the words in its `aria-describedby`), and the first such field of a press is
 * brought to the middle of the screen when it is out of sight below the header and takes the focus. The words go with
 * the field's first change. Without the script the browser's own check stops the form as before.
 */
export function useFieldChecks() {
  useEffect(() => {
    const notes = new Map<HTMLElement, Note>();
    let count = 0;
    let brought = false;

    const clear = (place: HTMLElement) => {
      const note = notes.get(place);
      if (!note) return;
      notes.delete(place);
      note.words.remove();
      for (const field of note.fields) {
        delete field.dataset.fieldCheck;
        if (field.dataset.fieldCheckSet !== undefined) {
          field.removeAttribute('aria-invalid');
          delete field.dataset.fieldCheckSet;
        }
        const rest = (field.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(id => id && id !== note.words.id);
        if (rest.length > 0) field.setAttribute('aria-describedby', rest.join(' '));
        else field.removeAttribute('aria-describedby');
      }
    };

    const bring = (field: Checked, place: HTMLElement) => {
      // a field not laid out (a hidden input) is shown by its place
      const target = field.getClientRects().length > 0 && place === field ? field : place;
      const header = document.querySelector('[data-site-header]')?.getBoundingClientRect().bottom ?? 0;
      const { top, bottom } = target.getBoundingClientRect();
      if (top < Math.max(0, header) || bottom > window.innerHeight) target.scrollIntoView({ block: 'center' });
      field.focus({ preventScroll: true });
    };

    const onInvalid = (event: Event) => {
      const field = event.target;
      if (!isChecked(field) || !field.form) return;
      // the browser's own bubble is not shown: these words are
      event.preventDefault();
      const place = placeOf(field);
      let note = notes.get(place);
      if (!note) {
        const words = document.createElement('p');
        words.id = `field-check-${++count}`;
        words.dataset.fieldCheckWords = '';
        words.className = 'text-sm font-bold leading-6 text-destructive';
        place.after(words);
        note = { words, fields: new Set() };
        notes.set(place, note);
      }
      note.words.textContent = invalidMessage({ valueMissing: field.validity.valueMissing, typeMismatch: field.validity.typeMismatch, kind: kindOf(field) });
      if (!note.fields.has(field)) {
        note.fields.add(field);
        field.dataset.fieldCheck = '';
        if (field.getAttribute('aria-invalid') !== 'true') {
          field.setAttribute('aria-invalid', 'true');
          field.dataset.fieldCheckSet = '';
        }
        const described = (field.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean);
        field.setAttribute('aria-describedby', [note.words.id, ...described].join(' '));
      }
      // the browser checks a form's fields one after another in its order: the first of a press is the one to go to
      if (!brought) {
        brought = true;
        bring(field, place);
        window.setTimeout(() => { brought = false; }, 0);
      }
    };

    const onChange = (event: Event) => {
      if (isChecked(event.target)) clear(placeOf(event.target));
    };

    // `invalid` does not bubble: it is heard on its way down
    document.addEventListener('invalid', onInvalid, true);
    document.addEventListener('input', onChange, true);
    document.addEventListener('change', onChange, true);
    return () => {
      document.removeEventListener('invalid', onInvalid, true);
      document.removeEventListener('input', onChange, true);
      document.removeEventListener('change', onChange, true);
      for (const place of [...notes.keys()]) clear(place);
    };
  }, []);
}
