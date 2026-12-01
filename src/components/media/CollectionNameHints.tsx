import { useEffect, useState } from 'react';
import { fetchCollectionNames } from '../../lib/media/mediaApi';
import { collectionHints, lookalikeCollection, typedCollections, withHint, withNamesInUse } from '../../lib/media/collectionNames';

/**
 * Collections in bulk (owner request 2026-12-01, docs/roadmap/V12_SITE_NEXT_START_PLAN.md §12): under a «کالکشن‌ها»
 * field, the names already in use that hold what is being typed (a tap puts one in), and a warning for a name that looks
 * like one in use but is spelled otherwise (a tap puts the name in use instead). Nothing here is required: a new name is
 * a new collection, and a list that cannot be read shows nothing.
 */
/** one read shared by the fields of a screen, read again after a minute (the item form and the library need no query cache) */
const FRESH_MS = 60_000;
let cached: { at: number; names: Promise<string[]> } | null = null;
function namesInUse(): Promise<string[]> {
  if (!cached || Date.now() - cached.at > FRESH_MS) {
    const names = fetchCollectionNames().catch(() => {
      cached = null;
      return [] as string[];
    });
    cached = { at: Date.now(), names };
  }
  return cached.names;
}

export function CollectionNameHints({ value, onChange }: { value: string; onChange: (next: string) => void }) {
  const [inUse, setInUse] = useState<readonly string[]>([]);
  useEffect(() => {
    let live = true;
    void namesInUse().then(names => { if (live) setInUse(names); });
    return () => { live = false; };
  }, []);
  if (inUse.length === 0) return null;
  const hints = collectionHints(value, inUse);
  const lookalikes = typedCollections(value).flatMap(name => {
    const other = lookalikeCollection(name, inUse);
    return other ? [{ name, other }] : [];
  });
  if (hints.length === 0 && lookalikes.length === 0) return null;
  return (
    <div className="mt-1.5 space-y-1.5">
      {lookalikes.length > 0 && (
        <div role="status" className="rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-xs leading-6 text-amber-900">
          {lookalikes.map(({ name, other }) => <p key={name}>{`«${name}» شبیه کالکشن موجود «${other}» است ولی یکی نیست؛ با این نام کالکشن جدایی ساخته می‌شود.`}</p>)}
          <button type="button" className="font-bold underline" onClick={() => onChange(withNamesInUse(value, inUse))}>نام‌های موجود را بگذار</button>
        </div>
      )}
      {hints.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5" aria-label="کالکشن‌های موجود">
          <span className="text-xs text-slate-500">کالکشن‌های موجود:</span>
          {hints.map(name => (
            <button key={name} type="button" className="rounded-full border border-slate-200 bg-white px-2.5 py-0.5 text-xs text-slate-700 hover:border-violet-300 hover:text-violet-800"
              onClick={() => onChange(withHint(value, name))}>
              {name}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
