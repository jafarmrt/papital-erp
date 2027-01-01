import type { DbExecutor } from '../../db/drizzle.js';
import { AppError } from '../../errors/customErrors.js';

/**
 * v12 evaluation: what a sales file needs of its proforma or invoice. The CRM package does not import the documents package
 * (scripts/ratchets/PACKAGE_MAP.txt); the composition root (`registerWorkflowDomainActions`) registers the implementation,
 * as the documents package gets the CRM's (`linkedLeadHooks.ts`).
 */
export interface LeadDocument {
  id: number;
  refNumber: string;
  type: string;
  status: string;
  date: string;
  /** the last day the proforma holds its goods; null holds them without an end */
  validUntil: string | null;
  currency: string;
  /** in the document's own currency */
  payable: number;
  version: number;
}

export interface LeadDocumentActor {
  userId?: number;
  username?: string;
  userFullName?: string;
  ipAddress?: string;
}

/** What a won sales file sold for: the payable of its final invoice, in the invoice's own currency */
export interface LeadSale {
  amount: number;
  currency: string;
}

export interface LeadDocumentPort {
  /** the live document, or null when it is voided */
  read(db: DbExecutor, documentId: number): Promise<LeadDocument | null>;
  /** the sale of each of these documents that is a live final invoice; the others are not in the answer */
  sales(db: DbExecutor, documentIds: number[]): Promise<Map<number, LeadSale>>;
  /** the user recorded it, or the sales file is theirs */
  isOwn(db: DbExecutor, documentId: number, userId: number | undefined): Promise<boolean>;
  /** voids it while it is an open proforma; the lead is locked by the caller */
  cancel(tx: DbExecutor, documentId: number, actor: LeadDocumentActor, note: string): Promise<{ refNumber: string }>;
}

let port: LeadDocumentPort | null = null;

export function registerLeadDocumentPort(next: LeadDocumentPort): void {
  port = next;
}

export function leadDocuments(): LeadDocumentPort {
  if (!port) throw new AppError('سندهای پرونده فروش در دسترس نیست؛ سامانه را دوباره راه‌اندازی کنید.', 500, 'LEAD_DOCUMENT_PORT_MISSING');
  return port;
}
