import { errorMessageOf } from '../../utils';

/** `fetchJson` says of any lost POST that it may have been saved; asking for the preview of an Excel file saves nothing */
export function previewFailure(err: unknown): string {
  const lost = (err as { code?: unknown } | null)?.code === 'NETWORK_ERROR';
  return lost ? 'ارتباط با سامانه قطع شد. چیزی ثبت نشده است.' : errorMessageOf(err) || 'پاسخی از سامانه نرسید.';
}
