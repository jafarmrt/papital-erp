import { z } from 'zod';
import { CHEQUE_UNDO_REASON_MIN } from '../../lib/treasury/chequeClearingUndo.js';

/** v12 (full review fixes, package 7): «لغو وصول» of a cheque, with its reason and the version on the screen (AGENTS §2.7) */
export const undoChequeClearingSchema = z.object({
  params: z.object({ id: z.string().regex(/^\d+$/, 'شناسه چک باید عددی باشد') }),
  body: z.object({
    reason: z.string().trim().min(CHEQUE_UNDO_REASON_MIN, 'دلیل لغو وصول را بنویسید (دست‌کم ۳ حرف)').max(500, 'دلیل لغو وصول حداکثر ۵۰۰ حرف است'),
    version: z.coerce.number().int().positive('نسخه چک فرستاده نشده است؛ صفحه را تازه کنید'),
  }),
});
