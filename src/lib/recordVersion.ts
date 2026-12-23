import { z } from 'zod';

/**
 * The version a form was opened with (AGENTS.md §2.7), shared by every edit route whose record two people can have open at the
 * same time: without it 400, with a stale one 409 `OCC_CONFLICT` (`assertRecordVersion` in `src/services/recordVersion.ts`).
 */
export const RECORD_VERSION_REQUIRED = 'نسخهٔ این مورد فرستاده نشده است؛ صفحه را تازه کنید، آن را دوباره باز کنید و تغییر را ذخیره کنید.';

export const recordVersionInput = z.coerce.number({ error: RECORD_VERSION_REQUIRED })
  .int(RECORD_VERSION_REQUIRED).positive(RECORD_VERSION_REQUIRED);

/** Whether a save was refused because a colleague changed the record meanwhile; the screen then reads its list again */
export function isRecordConflict(err: unknown): boolean {
  return (err as { code?: unknown } | null)?.code === 'OCC_CONFLICT';
}
