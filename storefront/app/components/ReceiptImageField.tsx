import { useEffect, useRef, useState, type ChangeEvent } from 'react';

/**
 * v11 phase 8.2: the receipt's photo or screenshot. A phone photo is often several megabytes, more than the ERP takes
 * (3 MB), so with JavaScript the chosen picture is redrawn at most 1600 pixels wide as a JPEG before it is sent. Without
 * JavaScript (or where the browser cannot redraw it) the file goes as it is, and the server says so if it is too big.
 */
const SIDE_MAX = 1600;
const SHRINK_ABOVE = 1_200_000;

async function shrink(file: File): Promise<File | null> {
  if (typeof createImageBitmap !== 'function' || typeof DataTransfer !== 'function') return null;
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, SIDE_MAX / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext('2d')?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.82));
  return blob ? new File([blob], 'receipt.jpg', { type: 'image/jpeg' }) : null;
}

async function onPick(event: ChangeEvent<HTMLInputElement>) {
  const input = event.currentTarget;
  const file = input.files?.[0];
  if (!file || file.size <= SHRINK_ABOVE) return;
  try {
    const smaller = await shrink(file);
    if (!smaller || smaller.size >= file.size) return;
    const list = new DataTransfer();
    list.items.add(smaller);
    input.files = list.files;
  } catch {
    // the picture goes as it is
  }
}

/**
 * `error` (site design piece 8a): the words the photo was refused with, under it, the field outlined red. Site design
 * piece 8b: the browser's own picker says «Choose File» in English, so once the page's script runs the file input is kept
 * for screen readers and the keyboard only, inside a Persian button-like box the whole of which opens it, naming the
 * file picked. Until then (and without JS) the browser's own picker shows, so a buyer always sees what was picked.
 */
export function ReceiptImageField({ error }: { error?: string } = {}) {
  const [ready, setReady] = useState(false);
  const [picked, setPicked] = useState('');
  const input = useRef<HTMLInputElement>(null);
  // a photo picked before the script ran is named too
  useEffect(() => { setReady(true); setPicked(input.current?.files?.[0]?.name ?? ''); }, []);
  const action = picked ? 'عوض کردن عکس' : 'انتخاب عکس';
  return (
    <div className="space-y-2">
      <label htmlFor="field-image" id="field-image-label" className="block text-base font-bold">عکس رسید (اختیاری)</label>
      <label
        className={`flex min-h-12 w-full cursor-pointer items-center gap-3 rounded-control border bg-card px-3 py-2 text-base has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring ${error ? 'border-destructive' : 'border-muted-foreground'}`}
      >
        <input
          ref={input} id="field-image" name="image" type="file" accept="image/jpeg,image/png,image/webp"
          className={ready ? 'sr-only' : 'min-w-0 flex-1 text-base file:me-3 file:rounded-control file:border-0 file:bg-muted file:px-3 file:py-1.5'}
          onChange={e => { setPicked(e.currentTarget.files?.[0]?.name ?? ''); void onPick(e); }}
          // the name says the box's own word too, so «انتخاب عکس» said aloud finds it
          aria-labelledby={ready ? 'field-image-label field-image-action' : 'field-image-label'}
          aria-describedby={error ? 'field-image-error field-image-hint' : 'field-image-hint'} aria-invalid={error ? true : undefined}
        />
        {ready ? <span id="field-image-action" aria-hidden className="shrink-0 rounded-control bg-muted px-3 py-1.5 font-bold">{action}</span> : null}
        {ready && picked ? <span aria-hidden data-file-name dir="auto" className="min-w-0 truncate text-sm text-muted-foreground">{picked}</span> : null}
      </label>
      {error ? <p id="field-image-error" data-field-error className="text-sm font-bold leading-6 text-destructive">{error}</p> : null}
      <p id="field-image-hint" className="text-sm leading-6 text-muted-foreground">عکس یا تصویر صفحهٔ رسید بانک؛ JPEG، PNG یا WEBP.</p>
    </div>
  );
}
