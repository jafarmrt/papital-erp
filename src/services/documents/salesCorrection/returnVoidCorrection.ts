import { and, eq } from 'drizzle-orm';
import type { DbExecutor } from '../../../db/drizzle.js';
import { documents, salesCorrections } from '../../../db/schema.js';
import { lockSettlingCheques } from '../../accounting/treasury/settlementExcess.js';
import type { DocumentAuditActor } from '../documentAudit.js';
import { planAtPricesNow } from './salesCorrectionPlan.js';
import { readSalesInvoice } from './salesCorrectionState.js';
import { invoiceVatOf, writeSalesCorrection } from './salesCorrectionWrite.js';

/**
 * v12 request 9: goods that came back at one price and are out again at another. A return from before a correction kept its old
 * price, so once it is voided the invoice would hold those goods at that price while its price is another. The void records the
 * difference as a correction to the same prices, with its own voucher, in its own transaction: what the customer owes is always
 * the goods they have at the price of the last correction.
 */
interface VoidedReturn { type: string | null; status: string | null; returnOfDocumentId: number | null }

const invoiceOf = (doc: VoidedReturn): number | null => (doc.type === 'return' && doc.status === 'final' ? doc.returnOfDocumentId : null);

/** Before every other lock of the void: the cheques on the corrected invoice of the return */
export async function lockChequesOfReturnedInvoice(tx: DbExecutor, doc: VoidedReturn): Promise<ReadonlySet<number>> {
  const invoiceId = invoiceOf(doc);
  if (!invoiceId) return new Set();
  const [corrected] = await tx.select({ id: salesCorrections.id }).from(salesCorrections).where(eq(salesCorrections.documentId, invoiceId)).limit(1);
  return corrected ? lockSettlingCheques(tx, invoiceId) : new Set();
}

/** After the return is out of the books */
export async function correctAfterReturnVoid(
  tx: DbExecutor, doc: VoidedReturn & { refNumber: string }, { day, lockedCheques, username, actor }: { day: string; lockedCheques: ReadonlySet<number>; username: string; actor?: DocumentAuditActor },
): Promise<void> {
  const invoiceId = invoiceOf(doc);
  if (!invoiceId) return;
  const [invoice] = await tx.select().from(documents).where(and(eq(documents.id, invoiceId), eq(documents.isDeleted, 0))).for('no key update');
  if (!invoice) return;
  const state = await readSalesInvoice(tx, invoiceId);
  if (state.corrections.length === 0) return;
  const plan = planAtPricesNow(state, invoiceVatOf(invoice));
  if (!plan) return;
  await writeSalesCorrection(tx, {
    doc: invoice, plan, day, reason: `ابطال برگشت «${doc.refNumber}»`, lockedCheques,
    actor: { userId: actor?.userId ?? null, username: actor?.username || username, fullName: actor?.userFullName || username, ipAddress: actor?.ipAddress },
  });
}
