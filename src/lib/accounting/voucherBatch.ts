import { toPersianDigits } from '../../utils/persianNumber';

/**
 * v9.0.296 (TD-556، B03-14): نتیجه «قطعی‌سازی گروهی» اسناد حسابداری، مشترک میان سرور و صفحه اسناد. شمار فقط اسنادی است
 * که واقعاً دائم شدند و هر شناسه ردشده دلیل خودش را دارد (ناموجود، حذف‌شده، پیش‌تر قطعی، سال مالی بسته، نامتراز).
 */
export interface BatchFinalizeRefusal {
  id: number;
  voucherNumber: number | null;
  reason: string;
}

export interface BatchFinalizeResult {
  finalizedCount: number;
  /** شناسه اسنادی که دائم شدند */
  ids: number[];
  refused: BatchFinalizeRefusal[];
}

const LISTED_REFUSALS = 5;

function batchMessage(done: string, refusedAs: string, refusals: BatchFinalizeRefusal[] | undefined): string {
  const refused = Array.isArray(refusals) ? refusals : [];
  if (refused.length === 0) return `${done}.`;
  const listed = refused.slice(0, LISTED_REFUSALS)
    .map(r => `سند ${toPersianDigits(String(r.voucherNumber ?? r.id))} (${r.reason})`)
    .join('، ');
  const more = refused.length > LISTED_REFUSALS ? ` و ${toPersianDigits(String(refused.length - LISTED_REFUSALS))} سند دیگر` : '';
  return `${done}؛ ${toPersianDigits(String(refused.length))} سند ${refusedAs}: ${listed}${more}.`;
}

export function batchFinalizeMessage(result: Pick<BatchFinalizeResult, 'finalizedCount' | 'refused'>): string {
  return batchMessage(`${toPersianDigits(String(result.finalizedCount))} سند قطعی و دائم شد`, 'قطعی نشد', result.refused);
}

export interface BatchApproveResult {
  approvedCount: number;
  ids: number[];
  refused: BatchFinalizeRefusal[];
}

/** v12 request 23: the batch approval says each refused voucher with its reason, as the batch finalize does */
export function batchApproveMessage(result: Pick<BatchApproveResult, 'approvedCount' | 'refused'>): string {
  return batchMessage(`${toPersianDigits(String(result.approvedCount))} سند پیش‌نویس تأیید حسابداری شد`, 'تأیید نشد', result.refused);
}
