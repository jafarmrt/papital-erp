import { fin } from '../financialDecimal.js';
import { toPersianDigits } from '../../utils/persianNumber.js';
import { purchaseRefKeys } from './purchaseRef.js';
import { settlesDocuments } from './treasuryRelink.js';

/**
 * v11 phase 6.1t (M11 / U2, decision ت۵۲-۵): a receipt or payment of the treasury form, or a cheque, settles one or
 * more documents of its party in parts (`settlement_allocations`). One contract for the server and the forms.
 */

/** A cheque in one of these statuses came back to its drawer: its parts no longer settle anything */
export const LAPSED_CHEQUE_STATUSES = ['bounced', 'returned'] as const;

/**
 * A part sits only on an issued document: a final one, or a sales proforma (an advance). A draft is still changed freely,
 * so it is neither listed nor given a new part (review of M11). A draft a receipt or cheque already settles (a proforma
 * sent back to draft) stays listed for it, and its part may stay or come down but not go up.
 */
export const SETTLEABLE_DOCUMENT_STATUSES: readonly string[] = ['final', 'proforma'];

/** Whether a document of this status takes a new or a larger part (a status not given counts as issued) */
export function isSettleableStatus(status: string | null | undefined): boolean {
  return status === undefined || SETTLEABLE_DOCUMENT_STATUSES.includes(status ?? '');
}

type RoomDocument = Pick<OpenSettlementDocument, 'remaining' | 'allocatedHere'> & { status?: string };

/** Most parts one receipt or cheque is split into */
export const MAX_SETTLEMENT_PARTS = 50;

/**
 * What a part sits on: a document, or (v12 request 20) a purchase on credit that no warehouse receipt records. A receipt
 * sits only on documents; a payment or a paid cheque on either.
 */
export type SettlementTarget =
  | { documentId: number; creditPurchaseId?: undefined }
  | { documentId?: undefined; creditPurchaseId: number };

/** One part as the forms send it */
export type SettlementAllocationInput = SettlementTarget & { amount: number };

/** The type a credit purchase has in the list of what is open (`OpenSettlementDocument`) */
export const CREDIT_PURCHASE_TYPE = 'credit_purchase';

/** A text that is the same for the same target, for a map or a comparison of parts; documents sort before credit purchases */
export const settlementTargetKey = (target: { documentId?: number | null; creditPurchaseId?: number | null }): string =>
  (target.creditPurchaseId ? `purchase:${target.creditPurchaseId}` : `document:${target.documentId}`);

/** The target of a line of the open list */
export const targetOfOpen = (doc: { id: number; type?: string }): SettlementTarget =>
  (doc.type === CREDIT_PURCHASE_TYPE ? { creditPurchaseId: doc.id } : { documentId: doc.id });

const openKey = (doc: { id: number; type?: string }) => settlementTargetKey(targetOfOpen(doc));

/** One live part, as the document page and the allocation window read it */
export interface SettlementAllocationView {
  id: number;
  /** null for a part on a credit purchase (`creditPurchaseId`) */
  documentId: number | null;
  creditPurchaseId?: number | null;
  refNumber: string;
  amount: number;
  /**
   * v12 colleague sales: 'running_account' is the «تسویه از حساب جاری» of an invoice (`sourceId` the colleague's personnel
   * id); request 20: 'colleague_expense' is a purchase a colleague paid (`sourceId` the expense, `status` the colleague's name)
   */
  source: 'treasury' | 'cheque' | 'running_account' | 'colleague_expense';
  sourceId: number;
  /** the treasury row's number, the cheque's number or the voucher number of a colleague expense ('' for the running account) */
  sourceNumber: string;
  /** ISO day of the treasury row, or the cheque's issue day */
  date: string;
  /** the treasury row's method, or the cheque's status */
  status: string;
}

/** A document or credit purchase of the party that still has something left to settle (`GET /documents/settlement-options`) */
export interface OpenSettlementDocument {
  id: number;
  refNumber: string;
  type: string;
  status: string;
  /** ISO day */
  date: string;
  currency: string;
  payable: number;
  settled: number;
  /** what is left after settlements and final returns, never below zero */
  remaining: number;
  /** what this receipt or cheque already puts on the document (the allocation window lists it again) */
  allocatedHere: number;
}

/** The parts of one receipt or cheque and what is left of it on account */
export interface SourceAllocations {
  source: 'treasury' | 'cheque';
  sourceId: number;
  amount: number;
  allocations: SettlementAllocationView[];
  unallocated: number;
}

/**
 * The default split: the oldest documents first (the list comes sorted by day, then id), each up to what is left on it,
 * until the amount runs out. What is left of the amount stays on account.
 */
export function fillOldestFirst(
  docs: ReadonlyArray<RoomDocument & Pick<OpenSettlementDocument, 'id'> & { type?: string }>,
  amount: number,
): SettlementAllocationInput[] {
  let left = fin(amount);
  const parts: SettlementAllocationInput[] = [];
  for (const doc of docs) {
    if (!left.isPositive()) break;
    const room = fin(settlementRoom(doc));
    if (!room.isPositive()) continue;
    const part = left.greaterThan(room) ? room : left;
    parts.push({ ...targetOfOpen(doc), amount: part.toNumber() });
    left = left.subtract(part);
  }
  return parts;
}

/** How the forms split a receipt or cheque: the default, the user's own choice, or nothing (all on account) */
export type SettlementMode = 'oldest' | 'manual' | 'none';

/** The kinds of documents a receipt or payment settles, by the rule of a direct link */
export const SETTLEMENT_DOCUMENT_TYPE_LABELS: Readonly<Record<string, string>> = Object.freeze({
  invoice: 'فاکتور فروش',
  proforma: 'پیش‌فاکتور',
  purchase: 'فاکتور خرید',
  receipt: 'رسید ورود',
  [CREDIT_PURCHASE_TYPE]: 'خرید نسیه',
});

/**
 * What a document can still take from this receipt or cheque: its remaining plus what this one already puts on it; a
 * draft no more than what this one already puts on it. At the four decimals a part is stored with, half up, as the server
 * compares it: a payable of 1,500.00015 takes a part of 1,500.0002 (delta review of M11).
 */
export function settlementRoom(doc: RoomDocument): number {
  const room = isSettleableStatus(doc.status) ? fin(doc.remaining).add(doc.allocatedHere ?? 0) : fin(doc.allocatedHere ?? 0);
  return room.round(4).toNumber();
}

/** v12 request 20: the open purchases on credit whose number is the payment's own reference come first; the rest keeps its order */
export function namedCreditFirst<T extends { type?: string; refNumber?: string }>(docs: readonly T[], reference: string): T[] {
  const keys = purchaseRefKeys(reference);
  const isNamed = (doc: T) => doc.type === CREDIT_PURCHASE_TYPE && purchaseRefKeys(doc.refNumber).some(key => keys.includes(key));
  return keys.length === 0 ? [...docs] : [...docs.filter(isNamed), ...docs.filter(doc => !isNamed(doc))];
}

/** The parts the form sends in each mode; a manual part of a document no longer listed, or of zero, is dropped */
export function settlementPartsFor(
  mode: SettlementMode,
  docs: ReadonlyArray<RoomDocument & Pick<OpenSettlementDocument, 'id'> & { type?: string }>,
  amount: number,
  manual: ReadonlyArray<SettlementAllocationInput>,
): SettlementAllocationInput[] {
  if (mode === 'none') return [];
  if (mode === 'oldest') return fillOldestFirst(docs, amount);
  const listed = new Set(docs.map(openKey));
  return manual.filter(p => listed.has(settlementTargetKey(p)) && fin(p.amount || 0).isPositive()).map(p => ({ ...p }));
}

/**
 * Why the form refuses these parts, or null: more than the amount in all, or more than a document can take. The server
 * checks the same, and each document's remaining again under its locks.
 */
export function settlementPartsProblem(
  parts: ReadonlyArray<SettlementAllocationInput>,
  amount: number,
  docs: ReadonlyArray<RoomDocument & Pick<OpenSettlementDocument, 'id' | 'refNumber'> & { type?: string }>,
): string | null {
  if (parts.length > MAX_SETTLEMENT_PARTS) return `یک دریافت یا چک روی بیش از ${toPersianDigits(MAX_SETTLEMENT_PARTS)} سند نمی‌نشیند.`;
  if (fin(allocationTotal(parts)).greaterThan(amount || 0)) return 'جمع سهم سندها از مبلغ بیشتر است.';
  for (const part of parts) {
    const doc = docs.find(d => openKey(d) === settlementTargetKey(part));
    if (!doc || !fin(part.amount).greaterThan(settlementRoom(doc))) continue;
    return isSettleableStatus(doc.status)
      ? `سهم سند «${toPersianDigits(doc.refNumber)}» از مانده آن بیشتر است.`
      : `سند «${toPersianDigits(doc.refNumber)}» پیش‌نویس است؛ سهم آن می‌ماند یا کم می‌شود اما بیشتر نمی‌شود.`;
  }
  return null;
}

/** The sum of the parts, exact */
export function allocationTotal(parts: ReadonlyArray<Pick<SettlementAllocationInput, 'amount'>>): number {
  return parts.reduce((sum, p) => sum.add(p.amount || 0), fin(0)).toNumber();
}

/**
 * Which receipt or cheque can be put on documents: a live receipt from a customer or payment to a supplier of the
 * treasury form (not a payslip or reversal; the rule of the move to another document), and a cheque received from a
 * customer or paid to a supplier that has not come back. The server checks the same rule under its locks.
 */
export const canAllocateTreasuryRow = settlesDocuments;

export function canAllocateCheque(cheque: { type?: string | null; partyType?: string | null; status?: string | null }): boolean {
  if ((LAPSED_CHEQUE_STATUSES as readonly string[]).includes(String(cheque.status ?? ''))) return false;
  const partyType = cheque.partyType || (cheque.type === 'paid' ? 'supplier' : 'customer');
  return (cheque.type === 'received' && partyType === 'customer') || (cheque.type === 'paid' && partyType === 'supplier');
}

/** v12 colleague sales: what a part of a document's settlement is called on screen */
export function settlementSourceLabel(source: SettlementAllocationView['source']): string {
  if (source === 'cheque') return 'چک';
  if (source === 'running_account') return 'تسویه از حساب جاری';
  if (source === 'colleague_expense') return 'پرداخت همکار از جیب خود';
  return 'دریافت یا پرداخت';
}
