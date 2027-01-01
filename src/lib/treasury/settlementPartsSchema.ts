import { z } from 'zod';
import { decimalInput } from '../../middleware/validate.js';
import { MAX_SETTLEMENT_PARTS, type SettlementTarget } from './settlementAllocation.js';

/** The parts of a receipt, payment, cheque or colleague's purchase as a request sends them, shared by the routes that take them */
const PICK_TARGET = 'سند هر سهم را از فهرست انتخاب کنید';
const targetId = z.coerce.number().int().positive(PICK_TARGET).optional();

/** v12 request 20: a part names a document or a purchase on credit, exactly one of them */
type SentTarget = { documentId?: number; creditPurchaseId?: number };
const oneTarget = (part: SentTarget) => (part.documentId === undefined) !== (part.creditPurchaseId === undefined);
const asTarget = <T extends SentTarget>(part: T) => {
  const { documentId, creditPurchaseId, ...rest } = part;
  return { ...rest, ...(creditPurchaseId === undefined ? { documentId: Number(documentId) } : { creditPurchaseId }) } as Omit<T, keyof SentTarget> & SettlementTarget;
};

/** the documents a receipt, payment or cheque settles, in parts (the service checks the rest) */
export const settlementParts = z.array(z.object({
  documentId: targetId,
  creditPurchaseId: targetId,
  amount: decimalInput('مبلغ سهم')
    .refine(v => v !== undefined, 'مبلغ سهم الزامی است')
    .refine(v => v === undefined || Number(v) > 0, 'مبلغ هر سهم باید بزرگتر از صفر باشد'),
}).refine(oneTarget, { message: PICK_TARGET, path: ['documentId'] }).transform(asTarget)).max(MAX_SETTLEMENT_PARTS);

/** the parts a window opened on, as they were read (an amount may be a number the server sent) */
export const openedSettlementParts = z.array(z.object({ documentId: targetId, creditPurchaseId: targetId, amount: z.coerce.number().positive() })
  .refine(oneTarget, PICK_TARGET).transform(asTarget)).max(MAX_SETTLEMENT_PARTS);
