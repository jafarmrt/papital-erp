import { ConflictError } from '../errors/customErrors.js';

/** 409 `OCC_CONFLICT`: `label` names the record, «نقش «انباردار»» */
export function recordVersionConflict(label: string, versions: { expectedVersion?: number | null; currentVersion?: number }): ConflictError {
  return new ConflictError(
    `${label} را پس از باز شدن این فرم کس دیگری تغییر داده است و تغییر شما ذخیره نشد؛ آن را دوباره باز کنید تا تازه‌ترین نسخه را ببینید.`,
    versions, 'OCC_CONFLICT',
  );
}

/**
 * An edit is written only over the version its form was built from; a colleague's save in between answers 409 `OCC_CONFLICT`.
 * Call it on the row read `FOR UPDATE`, before anything is compared with the stored values. `expected` is undefined only for a
 * caller that is no form (a job, a service of the same transaction), and null for a form that saw no record at all; every
 * edit route requires it in its schema.
 */
export function assertRecordVersion(row: { version: number | null }, expected: number | null | undefined, label: string): void {
  if (expected === undefined) return;
  const current = row.version ?? 1;
  if (current !== expected) throw recordVersionConflict(label, { expectedVersion: expected, currentVersion: current });
}
