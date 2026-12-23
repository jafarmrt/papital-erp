import { useEffect, useState } from 'react';
import { useChangedByUser } from './useChangedByUser';

/**
 * Whether the record a page is editing differs from what it was opened with (full review fixes, package 9); false while
 * nothing is edited (`opening` null). `opening` names the record and its version, so the same record read again after a
 * colleague's change starts afresh.
 */
export function useEditedRecordDirty(opening: string | null, values: unknown): boolean {
  const changed = useChangedByUser(opening, values);
  const [dirty, setDirty] = useState(false);
  // `changed` is new in every render, so this reads the values after each of them
  useEffect(() => { setDirty(opening !== null && changed()); }, [opening, changed]);
  return dirty && opening !== null;
}
