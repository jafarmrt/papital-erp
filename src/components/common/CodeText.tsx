import type { ReactNode } from 'react';
import { formatPersianCode } from '../../utils';

/**
 * Full review, package 9: a code (item, project, warehouse, account) as it is written, on one line. In a right-to-left
 * line `1405-N-060-01` was shown from its end to its start, and a narrow column broke it after a dash. In a text that
 * is not an element (an option label, a message) `codeInText` does the same.
 */
export function CodeText({ value, fallback = '' }: { value: string | number | null | undefined; fallback?: ReactNode }) {
  const code = formatPersianCode(value);
  return code ? <bdi dir="ltr" className="whitespace-nowrap">{code}</bdi> : <>{fallback}</>;
}
