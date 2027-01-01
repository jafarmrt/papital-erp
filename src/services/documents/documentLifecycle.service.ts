import { terminateOpenWorkflows } from '../workflow/workflowTermination.js';
import { assertProjectNotCancelled } from '../accounting/projectCancelledGuard.js';
import { asc, eq, ne, and, inArray, isNull, sql } from 'drizzle-orm';
import { type DbExecutor, type DbTransaction } from '../../db/drizzle.js';
import { documents, documentItems, items, transactions, journalVouchers, productionProjects } from '../../db/schema.js';
import { businessNowIsoDateTime, resolveJalaliFiscalYear } from '../../lib/businessClock.js';
import { resolveDocumentVat } from './documentVat.js';
import { resolveDocumentExchangeRate, stockUnitPriceInIrr } from './documentExchangeRate.js';
import { netLineUnitPrice } from '../../lib/transactions/stockUnitPrice.js';
import { acceptIncomingLines } from './incomingLineCost.js';
import { assertReturnWithinSold, resolveSalesReturnUnitCosts } from './salesReturnCost.js';
import { enforceReturnInvoiceTerms } from './salesReturnPrice.js';
import { resolveReturnVatFromInvoice } from './salesReturnVat.js';
import { fin } from '../../lib/financialDecimal.js';
import { nextVersion } from '../../lib/occHelper.js';
import { NotFoundError, ValidationError } from '../../errors/customErrors.js';
import { VoucherSyncService } from '../accounting/voucherSync.service.js';
import { VoucherService } from '../accounting/voucher.service.js';
import { postVoidResidueVoucher, type VoidResidueLine } from '../accounting/voidResidueVoucher.js';
import { postPriceShareReturn, shareBroughtBack, type PriceShareReturn } from '../accounting/priceShareVoucher.js';
import { correctedShares, withCorrectedShare } from '../inventory/priceCorrectionShares.js';
import { insertVoidKardexRows } from '../inventory/voidKardexRows.js';
import { resolveWarehouseCode } from '../inventory/warehouseResolver.js';
import { LockHierarchyLevel, sortIdsForLocking, withOrderedLocks } from '../../lib/lockOrder.js';
import { logger } from '../../middleware/logger.js';
import { logActivity } from '../../lib/auditLogger.js';
import { DocumentStockEngine } from './documentStockEngine.service.js';
import { releaseReservationsForDocument, restoreReservationsForDocument } from './projectReservationRelease.js';
import { assertVoidKeepsStockHistory } from '../inventory/voidStockHistory.js';
import { assertVoidHasNoPriceCorrection, assertVoidHasNoReturns, assertVoidHasNoTreasuryRows, recordVoidEvents } from './voidDependents.js';
import { releaseAdvancesOfReceipt } from '../accounting/treasury/purchaseAdvances.js';
import { assertPayableCoversSettlement, documentIsSettled } from './settledDocumentEdit.js';
import { businessTodayIsoDate } from '../../lib/businessClock.js';
import { draftLinesInMainUnit } from './enteredLines.js';
import { stampDocumentRunningAccount, syncRunningAccountAfterFinalize } from './documentRunningAccount.js';
import { lockStockItems } from '../inventory/stockItemLocks.js';
import { assertTransferVoidKeepsReservations } from '../inventory/transferReservations.js';
import { finalizeDayTarget, finalizedDueDate, proformaInvoiceTarget } from './proformaInvoice.js';
import { recordFinalizeEvent } from './documentFinalizeEvents.js';
import { assertLinkedOrderPriceApproved, lockLinkedRequisition, voidLinkedOrder } from './linkedOrderHooks.js';
import { assertProductionReceiptNotFinalized, stockDirectionOf } from './documentRecordRule.js';
import { assertVoidOutsideClosedYears } from './voidClosedYear.js';
import { countVoidOnItsOwnDay } from './voidCountedOn.js';
import { assertOutflowWithinSellable } from './documentSellableGate.js';
import { consumesProjectReservation } from '../../lib/transactions/projectIssueTypes.js';
import { correctAfterReturnVoid, lockChequesOfReturnedInvoice } from './salesCorrection/returnVoidCorrection.js';
import { documentAuditSnapshot, type DocumentAuditChange, type DocumentAuditSnapshot, type DocumentVoidAudit } from './documentAudit.js';
import { assertNameNotOtherKind, hasPricedLine, linkKnownDocumentParty } from './documentParty.js';
import { assertLinkedLeadUnchanged, assertNoLeadLinkedMeanwhile, lockLinkedLead, markLinkedLeadSold, releaseLinkedLead } from './linkedLeadHooks.js';
import { assertNoOpenSiteOrder } from './siteOrderLock.js';
import { assertOpenProforma } from './openProformaGuard.js';
import { lockRequisitionOfOrder, releaseVoidedProcurementOrder } from './procurementOrderVoid.js';
import { documentVoidVoucherReason } from '../../lib/documents/documentTypeName.js';
import { idempotentTransaction } from '../../middleware/idempotency.js';
import { assertProjectWipStaysCovered } from '../accounting/projectDeliveredMaterials.js';

export class DocumentLifecycleService {
  /**
   * Finalizes a draft or proforma document in a strict 4-step atomic orchestration:
   * 1. Pre-flight validation & hierarchical row-level locking (ITEMS_STOCK: 40 -> DOCUMENTS: 60)
   * 2. Inventory & Kardex Stock Movement (WAC preserved via applyStockMovement)
   * 3. Document status commitment (draft/proforma -> final) & Domain Event outbox
   * 4. Double-entry accounting voucher generation (strict mode by default, Rule DB-008)
   *
   * If any step fails (e.g. insufficient inventory or accounting error), the entire
   * transaction rolls back and the document status remains unchanged.
   */
  static async finalizeDocument(
    id: number,
    user?: string,
    externalTx?: DbExecutor,
    /** v12: `donatedItemIds`, the items whose zero-price lines the user confirms as donated goods now (a draft saved before the question was asked); `paidNow`: paid in full with this, so no payment days of the customer apply */
    options?: { strict?: boolean; vatAmount?: number; vatPercent?: number; exchangeRate?: number; allowBackdate?: boolean; atFinalizeDay?: boolean; donatedItemIds?: readonly number[]; actorId?: number; paidNow?: boolean }
  ): Promise<DocumentAuditChange | null> {
    const isStrict = options?.strict !== false;
    // v9.0.337 (TD-785): سند پیش از نهایی‌سازی (زیر قفل) و پس از آن برای ردیف ممیزی؛ `null` اگر سند از پیش قطعی بود
    let auditBefore: DocumentAuditSnapshot | null = null;

    const execute = async (tx: DbExecutor): Promise<DocumentAuditChange | null> => {
      // Step 1: Pre-flight lookup & validation without holding locks
      const [docPeek] = await tx.select({
        id: documents.id, status: documents.status, type: documents.type, refNumber: documents.refNumber, projectId: documents.projectId,
      }).from(documents)
        .where(and(eq(documents.id, id), eq(documents.isDeleted, 0)));

      if (!docPeek) throw new NotFoundError(`سند با شناسه ${id} یافت نشد`);
      if (docPeek.status === 'final') {
        logger.info({ message: `[DocumentLifecycleService.finalizeDocument] Document #${id} already finalized — skipping (concurrent call prevention)`, documentId: id });
        return null;
      }
      // v8.0.3 (TD-263): انبارگردانی هنگام ثبت موجودی را اصلاح کرده است؛ نهایی‌سازی آن کل مقدار شمارش‌شده را
      // دوباره از انبار خارج می‌کرد. انبارگردانی پیش‌نویسِ پیش از v8.0.3 نهایی نمی‌شود (ابطال و ثبت دوباره).
      if (docPeek.type === 'audit') {
        throw new ValidationError(`سند انبارگردانی «${docPeek.refNumber || id}» نهایی‌سازی نمی‌شود؛ انبارگردانی هنگام ثبت اعمال شده است. برای اصلاح، آن را ابطال و دوباره ثبت کنید.`);
      }
      // v9.0.325 (TD-780) / v10.1.6 (N-06): رسید تولید پیش‌نویس (از پیش از v9.0.325) قطعی نمی‌شود؛ رسید تولید فقط قطعی ثبت می‌شود
      assertProductionReceiptNotFinalized(docPeek.type, docPeek.refNumber || String(id));

      // Pre-flight: verify line items existence and validity
      const rawLines = await tx.select({
        id: documentItems.id,
        itemId: documentItems.itemId,
        quantity: documentItems.quantity,
        unitPrice: documentItems.unitPrice,
        location: documentItems.location,
      }).from(documentItems)
        .where(and(eq(documentItems.documentId, id), eq(documentItems.isDeleted, 0)));

      if (!rawLines || rawLines.length === 0) {
        throw new ValidationError(`سند شماره «${docPeek.refNumber || id}» فاقد هرگونه قلم کالا برای نهایی‌سازی است.`);
      }

      for (const item of rawLines) {
        const qty = Number(item.quantity);
        if (!Number.isFinite(qty) || qty <= 0) {
          throw new ValidationError(`مقدار قلم کالا (شناسه ${item.itemId}) در سند شماره «${docPeek.refNumber || id}» باید عددی بزرگ‌تر از صفر باشد.`);
        }
        const price = Number(item.unitPrice || 0);
        if (!Number.isFinite(price) || price < 0) {
          throw new ValidationError(`قیمت واحد قلم کالا (شناسه ${item.itemId}) در سند شماره «${docPeek.refNumber || id}» نمی‌تواند منفی باشد.`);
        }
      }

      // v11 phase 6.4 (C3): the lead whose proforma this is, locked first like the void (lead → items → project → document)
      const lead = await lockLinkedLead(tx, docPeek);

      // V6 Sub-phase 5.1 (TD-159): Enforce strict LockHierarchyLevel (ITEMS_STOCK: 40 -> DOCUMENTS: 60)
      // Sort item IDs in ascending order to prevent deadlocks when concurrent documents share items
      const sortedItemIds = sortIdsForLocking(rawLines.map(line => line.itemId));

      // Acquire ordered locks strictly: Items (Level 40) -> Documents (Level 60)
      await withOrderedLocks(
        tx,
        [
          { table: items, ids: sortedItemIds, level: LockHierarchyLevel.ITEMS_STOCK, name: 'items' },
          // v7.0.102 (TD-233): پروژه حواله خروج پیش از سند قفل می‌شود (کسر رزرو در همین تراکنش)
          ...(docPeek.projectId ? [{ table: productionProjects, id: Number(docPeek.projectId), level: LockHierarchyLevel.PRODUCTION, name: 'production_projects' }] : []),
          { table: documents, id, level: LockHierarchyLevel.DOCUMENTS, name: 'documents' }
        ],
        async () => {
          // Re-fetch document with locks held
          const [doc] = await tx.select().from(documents)
            .where(and(eq(documents.id, id), eq(documents.isDeleted, 0)));

          if (!doc) {
            throw new NotFoundError(`سند با شناسه ${id} یافت نشد`);
          }
          if (doc.status === 'final') {
            logger.info({ message: `[DocumentLifecycleService.finalizeDocument] Document #${id} already finalized — skipping (concurrent call prevention)`, documentId: id });
            return;
          }
          // v10.0.184 (TD-921): پیش‌نویس روی پروژه‌ای که پس از آن لغو شد نهایی نمی‌شود
          if (doc.projectId) await assertProjectNotCancelled(tx, Number(doc.projectId), 'سند');
          // v11 phase 6.4 (C3, review): the lead locked first still links this document
          await assertLinkedLeadUnchanged(tx, doc, lead);
          // v12 phase 7: an open site order's proforma is finalized only by its payment or on-account confirmation
          await assertNoOpenSiteOrder(tx, id);
          auditBefore = await documentAuditSnapshot(tx, id);

          const targetType = doc.type === 'proforma' ? 'invoice' : doc.type;
          const storedLines = await tx.select().from(documentItems)
            .where(and(eq(documentItems.documentId, id), eq(documentItems.isDeleted, 0))).orderBy(asc(documentItems.id));
          // v10.0.107 (TD-910، تصمیم ت۷ الف): هر سند در وضعیت پیش‌فاکتور، چه نوع `proforma` چه `invoice` (پیش‌فاکتوری که دارنده
          // documents.finalize ثبت کرده)، همین قاعده را دارد؛ پیش‌تر نوع `invoice` تاریخ و شماره پیش‌فاکتور را نگه می‌داشت
          const isProformaToInvoice = doc.type === 'proforma' || (doc.type === 'invoice' && doc.status === 'proforma');
          // v12 (request 7): what was written in a second unit is turned beside the stock of the day it moves
          const movesOn = isProformaToInvoice || options?.atFinalizeDay ? await businessTodayIsoDate() : String(doc.date);
          const docLines = await draftLinesInMainUnit(tx, targetType, storedLines, movesOn);
          // v10.0.98 (TD-1194): پیش‌نویس بی شناسه طرف حساب با نام طرف حسابی از نوع دیگر نهایی نمی‌شود
          if (!doc.partyId) await assertNameNotOtherKind(tx, targetType, doc.buyerName);
          // v11 phase 6.1b (C8, S16): a typed name is linked to its party or refused; a priced purchase needs its supplier
          doc.partyId = await linkKnownDocumentParty(tx, {
            id, docType: targetType, partyId: doc.partyId, buyerName: doc.buyerName, pricedLines: hasPricedLine(docLines.map(l => ({ price: l.unitPrice, quantity: l.quantity, discount: l.discount }))),
          });
          // v8.0.51 / v8.0.119 (TD-317 / TD-410، تصمیم مالک محصول): فاکتورِ حاصل از پیش‌فاکتور شماره بعدی سری فاکتور و
          // تاریخ روز نهایی‌سازی را می‌گیرد؛ شماره و تاریخ پیش‌فاکتور در یادداشت می‌ماند (proformaInvoice.ts)
          // v10.0.236 (TD-914، تصمیم ت۹ الف): سفارش تدارکات روز تحویل را می‌گیرد (`atFinalizeDay`)، مانند پیش‌فاکتور
          const proformaTarget = isProformaToInvoice ? await proformaInvoiceTarget(doc, tx) : (options?.atFinalizeDay ? await finalizeDayTarget(doc, tx) : null);
          const finalDate = proformaTarget?.date ?? doc.date;
          const finalRefNumber = proformaTarget?.refNumber ?? doc.refNumber;
          // v8.0.10 (TD-267): سند خرید (purchase) هم ورودی است، همان قاعده ثبت سند (documentCreation)
          const inOut = stockDirectionOf(targetType);

          // Pre-flight stock availability & reservation check for exit documents (TD-118). v9.0.239 (TD-775): جمع مقدار هر
          // (کالا، انبار)، موجودی و رزرو یک‌جا و fail-closed، همان تابع ثبت سند (documentSellableGate.ts)
          if (inOut === 'out') {
            // v10.0.207 (TD-947): رزرو پروژه فقط برای حواله و ضایعات همان پروژه آزاد است، نه فاکتور فروش
            await assertOutflowWithinSellable(tx, docLines, {
              excludeDocumentId: id, projectId: doc.projectId && consumesProjectReservation(targetType) ? Number(doc.projectId) : null,
            });
          }

          // v9.0.273 (TD-788، تصمیم ت۱۰ الف): پیش‌نویس برگشتِ دارای فاکتور مرجع فقط با ارز، نرخ و قیمت خالص همان فاکتور نهایی
          // می‌شود؛ پیش‌نویس قدیمی که با آن نمی‌خواند ۴۲۲ می‌گیرد و باید ویرایش شود
          const returnTerms = targetType === 'return' && doc.returnOfDocumentId
            ? await enforceReturnInvoiceTerms(tx, Number(doc.returnOfDocumentId), {
              currency: doc.currency,
              rate: { exchangeRate: options?.exchangeRate ?? doc.exchangeRate?.toString() },
              lines: docLines.map(l => ({ itemId: l.itemId, quantity: l.quantity, unit_price: fin(l.unitPrice).toString(), discount: fin(l.discount).toString() })),
              stage: 'finalize',
            })
            : null;

          // v7.0.63 (TD-198): سند ارزی بدون نرخ تسعیر نهایی نمی‌شود (پیش از گردش انبار، چون قیمت ورود با آن به ریال می‌رود)؛ نرخ ارسالی روی خود سند ذخیره می‌شود
          const finalExchangeRate = resolveDocumentExchangeRate({
            currency: doc.currency,
            input: { exchangeRate: returnTerms ? returnTerms.exchangeRate : options?.exchangeRate },
            existing: doc.exchangeRate,
          });

          // v12: a procurement order priced far above the approved estimate waits for another user's approval, on every path
          if (doc.procurementRequisitionId !== null) {
            await assertLinkedOrderPriceApproved(tx, {
              documentId: id, refNumber: doc.refNumber, requisitionId: doc.procurementRequisitionId, approval: doc.orderPriceApproval,
              order: { currency: doc.currency, exchangeRate: finalExchangeRate, items: docLines }, storedRate: doc.exchangeRate, issuedBy: doc.user, actorId: options?.actorId ?? null,
            });
          }

          // Step 2: Inventory & Kardex Stock Movement (WAC preserved)
          // v7.0.81 (TD-230): برگشت از فروش با بهای خروج فاکتور اصلی (یا WAC جاری بدون فاکتور مرجع)، نه قیمت فروش
          // v8.0.8 (TD-253): نهایی‌سازی برگشت با فاکتور مرجع از مانده قابل برگشت همان فاکتور بیشتر نمی‌شود
          if (targetType === 'return' && doc.returnOfDocumentId) {
            await assertReturnWithinSold(tx, Number(doc.returnOfDocumentId), docLines, returnTerms?.invoiceVersion);
          }
          const returnUnitCosts = targetType === 'return'
            ? await resolveSalesReturnUnitCosts(tx, doc.returnOfDocumentId ?? null, docLines.map(l => l.itemId))
            : null;
          // v7.0.69 (TD-227): قیمت سند ارزی با نرخ تسعیر سند به ریال تبدیل می‌شود (WAC ریالی است)
          // v8.0.9 (TD-250): ورود با قیمت خالص پس از تخفیف ردیف (همان مبلغ سند حسابداری خرید)
          const stockUnitPriceOf = (item: (typeof docLines)[number]) => returnUnitCosts?.get(item.itemId) ?? stockUnitPriceInIrr(
            inOut === 'in' ? netLineUnitPrice(item.unitPrice ?? 0, Number(item.quantity), item.discount) : (item.unitPrice ?? 0), doc.currency, finalExchangeRate);
          // v9.0.453 (TD-906 / TD-916، تصمیم ت۲ الف): کالای بی میانگین موزون بها با بهای صفر نهایی نمی‌شود (تحویل سفارش تدارکات هم)
          if (inOut === 'in') await acceptIncomingLines(tx, { ...doc, type: targetType }, docLines, stockUnitPriceOf, options?.donatedItemIds);
          for (const item of docLines) {
            const targetLoc = await resolveWarehouseCode(tx, item.location ? String(item.location).trim() : '');

            await DocumentStockEngine.applyStockMovement(tx, {
              itemId: item.itemId,
              documentId: id,
              inOut,
              quantity: Number(item.quantity),
              price: stockUnitPriceOf(item),
              date: finalDate,
              documentType: targetType,
              documentRef: finalRefNumber,
              user: user || doc.user || 'system',
              targetLoc,
              // v8.0.4 (TD-257): پیش‌نویسی که تاریخش از آخرین گردش کالا عقب‌تر است فقط با مجوز نهایی می‌شود
              allowBackdate: options?.allowBackdate === true,
            });
          }

          // v7.0.102 (TD-233): کسر رزرو پروژه حواله خروج در همان تراکنش نهایی‌سازی؛ خطا نهایی‌سازی را برمی‌گرداند
          if (inOut === 'out' && doc.projectId && consumesProjectReservation(targetType)) {
            await releaseReservationsForDocument(tx, Number(doc.projectId), id, docLines, user || doc.user || undefined);
          }

          // Step 3: Document Status Commitment & Domain Event Outbox
          // v7.0.32 (TD-197 / audit P1-7): مالیاتی که هنگام نهایی‌سازی ارسال شود روی خود سند ذخیره می‌شود تا
          // فاکتور و سند حسابداری همیشه از یک مقدار (documents.vat_amount) استفاده کنند.
          // v9.0.274 (TD-774، تصمیم ت۵ الف): برگشتِ دارای فاکتور مرجع مالیات را زیر قفل فاکتور (assertReturnWithinSold) به نسبت
          // از مالیات همان فاکتور می‌گیرد، با برگشت‌های نهایی همین لحظه
          const vatInput = { vatPercent: options?.vatPercent, vatAmount: options?.vatAmount };
          const finalVat = targetType === 'return' && doc.returnOfDocumentId
            ? await resolveReturnVatFromInvoice(tx, {
              invoiceId: Number(doc.returnOfDocumentId), returnId: id, lines: docLines, input: vatInput, currency: doc.currency, stage: 'finalize',
            })
            : resolveDocumentVat({
              docType: targetType,
              input: vatInput,
              lines: docLines,
              existing: { vatPercent: Number(doc.vatPercent) || 0, vatAmount: doc.vatAmount },
              currency: doc.currency,
            });
          await tx.update(documents).set({ 
            status: 'final',
            type: targetType,
            ...(proformaTarget ? {
              date: finalDate,
              refNumber: finalRefNumber,
              refFiscalYear: resolveJalaliFiscalYear(finalDate),
              notes: [doc.notes, proformaTarget?.note].filter(Boolean).join('\n'),
            } : {}),
            vatPercent: finalVat.vatPercent,
            vatAmount: finalVat.vatAmount,
            exchangeRate: finalExchangeRate,
            dueDate: options?.paidNow ? doc.dueDate : await finalizedDueDate(tx, doc, targetType, finalDate),
            version: nextVersion(doc.version)
          }).where(eq(documents.id, id));
          // v11 phase 6.1t (review of M11): the VAT sent with the finalize does not drop a settled proforma below what
          // settles it (409 `SETTLED_DOCUMENT_BELOW_SETTLED`, as on the edit); the document is held `FOR UPDATE` above
          if (await documentIsSettled(tx, id)) await assertPayableCoversSettlement(tx, id, 'finalize');

          const isSales = targetType === 'invoice' || targetType === 'proforma';
          const isPurchase = ['receipt', 'production_receipt', 'purchase'].includes(targetType);
          const safeUser = user || doc.user || 'system';

          // v11 phase 6.4 (C3): the final invoice is the lead's sale: the lead moves to «فروش موفق» in this transaction
          if (targetType === 'invoice') await markLinkedLeadSold(tx as DbTransaction, lead, { id, refNumber: finalRefNumber }, user || doc.user || 'سیستم');

          // v9.0.407 (TD-713): رویداد نهایی‌سازی با مبلغ قابل پرداخت و شماره نهایی سند (documentFinalizeEvents.ts)
          await recordFinalizeEvent(tx, { id, type: targetType, refNumber: finalRefNumber, buyerName: doc.buyerName, currency: doc.currency, itemCount: docLines.length, user: safeUser });

          // Step 4: Auto-generate double-entry accounting voucher (Rule DB-008, Strict Mode)
          if (isSales) {
            // v12 colleague sales: stamped once, at the first finalize, from the party's link
            await stampDocumentRunningAccount(tx, id);
            await VoucherSyncService.syncSalesInvoiceVoucher(id, {
              username: safeUser,
              strict: isStrict,
              exchangeRate: options?.exchangeRate,
            }, tx);
          } else if (isPurchase) {
            await VoucherSyncService.syncPurchaseInvoiceVoucher(id, {
              username: safeUser,
              strict: isStrict,
            }, tx);
          } else if (['remittance', 'waste', 'return'].includes(targetType)) {
            await VoucherSyncService.syncWarehouseDocumentVoucher(id, {
              username: safeUser,
              strict: isStrict,
            }, tx);
          }
          // v12 colleague sales: a stamped invoice (or the invoice of a return) is settled from the running account
          await syncRunningAccountAfterFinalize(tx, id, { username: safeUser });
        }
      );
      return auditBefore ? { before: auditBefore, after: await documentAuditSnapshot(tx, id) } : null;
    };

    return externalTx ? execute(externalTx) : idempotentTransaction(execute);
  }

  /**
   * Soft deletes a document and performs a cascade soft-delete on associated documentItems and transactions,
   * reverting any finalized inventory changes and recording audit logs.
   */
  static async deleteDocument(id: number, user?: string, externalTx?: DbExecutor, audit?: DocumentVoidAudit): Promise<void> {
    const execute = async (tx: DbExecutor): Promise<void> => {
      const [peek] = await tx.select().from(documents).where(and(eq(documents.id, id), eq(documents.isDeleted, 0)));
      if (!peek) return;
      const lockedCheques = await lockChequesOfReturnedInvoice(tx, peek);
      // v9.0.12 (TD-423), v12 (request 24): the lead first (lead, items, project, document), on every path that voids
      const leadNote = await releaseLinkedLead(tx, { id, refNumber: peek.refNumber }, audit?.actor?.userFullName || user || 'سیستم');
      // v10.0.99 (TD-1195): درخواست خرید سفارش پیش از کالاها و سند، همان ترتیب تحویل سفارش
      await lockRequisitionOfOrder(tx, peek.procurementRequisitionId);

      // v8.0.67 (TD-320): قفل‌ها به همان ترتیب نهایی‌سازی — کالاها (یک‌جا، به ترتیب شناسه) ← پروژه ← سند — و پیش از درج
      // ردیف کاردکس معکوس. پیش‌تر سند اول قفل می‌شد، ردیف معکوس درج می‌شد و کالاها به ترتیب ردیف‌های کاردکس قفل می‌شدند؛
      // دو ابطال هم‌کالا یا ابطال و فاکتوری با ترتیب دیگر کالاها به بن‌بست (40P01) می‌رسیدند.
      const kardexItems = await tx.select({ itemId: transactions.itemId }).from(transactions)
        .where(and(eq(transactions.documentId, id), eq(transactions.isDeleted, 0)));
      const lineItems = await tx.select({ itemId: documentItems.itemId }).from(documentItems)
        .where(and(eq(documentItems.documentId, id), eq(documentItems.isDeleted, 0)));
      // v10.0.237 (TD-912): درخواست خرید سفارش پیش از کالاها قفل می‌شود (همان ترتیب تحویل) و پس از ابطال به‌روز می‌شود
      const orderRequisitionId = await lockLinkedRequisition(tx, id);
      await lockStockItems(tx, [...kardexItems, ...lineItems].map(r => r.itemId));
      // v7.0.105 (TD-237): پروژه پیش از سند قفل می‌شود (سلسله‌مراتب PRODUCTION → DOCUMENTS)، چون رزرو کسرشده حواله نهایی
      // در همین تراکنش برمی‌گردد؛ از v8.0.67 بی‌توجه به وضعیت پیش از قفل، چون نهایی‌سازی هم‌زمان می‌تواند آن را نهایی کند
      if (peek.projectId) {
        await tx.select({ id: productionProjects.id }).from(productionProjects).where(eq(productionProjects.id, Number(peek.projectId))).for('update');
      }

      const [doc] = await tx.select().from(documents)
        .where(and(eq(documents.id, id), eq(documents.isDeleted, 0)))
        .for('update');
      if (!doc) return;
      if (audit?.openOnly) assertOpenProforma(doc, audit.openOnly);
      await assertNoLeadLinkedMeanwhile(tx, id);
      // v12 phase 7: an open site order's proforma is voided only by cancelling the order (its SMS, discount use and
      // receipts). A document that is no longer a proforma (finalized or made a draft before this guard) may still be
      // voided here: that is the way out for its order, which the reservation sweep then cancels.
      if (doc.status === 'proforma') await assertNoOpenSiteOrder(tx, doc.id);

      // v11 phase 6.1j (M10): a document with stock movements in a closed fiscal year is not voided (409 DOCUMENT_IN_CLOSED_YEAR)
      await assertVoidOutsideClosedYears(tx, { id: doc.id, refNumber: doc.refNumber, type: doc.type });
      // v9.0.271 (TD-773، ت۴ الف): فاکتوری که برگشت ابطال‌نشده دارد باطل نمی‌شود (۴۰۹ با فهرست برگشت‌ها). v12: before the
      // stock, because goods that went back to the supplier are also goods of the receipt that left it
      await assertVoidHasNoReturns(tx, { id: doc.id, refNumber: doc.refNumber });
      // v8.0.6 (TD-265، تصمیم مالک محصول): ابطال سند ورودی‌ای که موجودی‌اش با خروجِ تاریخ‌دار بعدی مصرف شده رد می‌شود
      // (پیش از هر نوشتن)؛ پیش‌تر فقط موجودی لحظه ابطال سنجیده می‌شد و کاردکس به ترتیب تاریخ منفی می‌ماند
      await assertVoidKeepsStockHistory(tx, { id: doc.id, type: doc.type, refNumber: doc.refNumber });
      await assertVoidHasNoPriceCorrection(tx, { id: doc.id, type: doc.type, refNumber: doc.refNumber });
      // v12 request 18: the payment made before the goods of this receipt waits for its number again
      await releaseAdvancesOfReceipt(tx, { id: doc.id, refNumber: doc.refNumber }, { username: user, ...audit?.actor });
      // v9.0.272 (TD-779، ت۴ الف): و نه سندی که دریافت یا پرداخت زنده خزانه دارد (۴۰۹ با فهرست آن‌ها)
      await assertVoidHasNoTreasuryRows(tx, { id: doc.id, type: doc.type, refNumber: doc.refNumber });
      // v9.0.337 (TD-785): سند و ردیف‌هایش پیش از ابطال برای تنها ردیف ممیزی ابطال
      const auditBefore = await documentAuditSnapshot(tx, id);

      const deletedByUser = user || doc.user || 'system';
      // v10.0.229 (TD-931): رویداد ابطال فاکتور فروش با مبلغ‌های پیش از ابطال، و نوع و شماره سند برای گردش‌های معکوس
      const reversalEvent = await recordVoidEvents(tx, doc, deletedByUser);
      // V10-1.1: زمان حذف/برگشت‌ها از ساعت توافقی (بدون Z تا مقایسه لغوی ستون date سازگار بماند)
      const nowIso = await businessNowIsoDateTime();
      const today = nowIso.slice(0, 10); // one day for the Kardex, the vouchers and the reports, also over midnight

      // Fetch active document items before soft-deleting
      const docLines = await tx.select().from(documentItems).where(and(eq(documentItems.documentId, id), eq(documentItems.isDeleted, 0)));

      // 1. Soft-delete document with deletedAt & deletedBy
      // v11 phase 7.2 (finding F4 of the v11 full test): `deleted_at` is a timestamptz server time, so it takes the real
      // instant (`now()`); the business wall clock written before was read as UTC and stored 3.5 hours ahead (migration 0007
      // repairs the old rows)
      await tx.update(documents).set({ isDeleted: 1, deletedAt: sql`now()`, deletedBy: deletedByUser }).where(eq(documents.id, id));
      // v12 colleague sales: a voided stamped invoice drops its «تسویه از حساب جاری»; a voided return gives it back to its invoice
      if (doc.status === 'final') await syncRunningAccountAfterFinalize(tx, id, { username: deletedByUser });

      // v9.0.40 (TD-447، ت۵): فرایند تأیید در جریان سند در همان تراکنش ابطال بسته می‌شود (سند پیش از نمونه قفل شده است)
      await terminateOpenWorkflows(tx, { entityType: 'document', entityId: id, actionKey: 'terminate', actionTitle: 'بستن فرایند با ابطال سند', comment: 'ابطال سند', userName: deletedByUser });

      // 2. Cascade soft-delete document_items
      await tx.update(documentItems).set({ isDeleted: 1 }).where(eq(documentItems.documentId, id));
      await releaseVoidedProcurementOrder(tx, { ...doc, lineItemIds: docLines.map(l => l.itemId) }, deletedByUser);

      // 3. Cascade soft-delete transactions + ثبت تراکنش‌های معکوس مطابق الگوی DB-009
      const originalTxs = await tx.select().from(transactions)
        .where(and(eq(transactions.documentId, doc.id), eq(transactions.isDeleted, 0)));
      // ردیف کاردکسی که پس از خواندن بالا (پیش از قفل سند) ثبت شده باشد هم پیش از درج معکوس قفل می‌شود (بی‌اثر اگر قفل باشد)
      await lockStockItems(tx, originalTxs.map(t => t.itemId));
      // v11 phase 6.1j (S4, review): a transfer's void takes the stock back out of the warehouse it went to
      await assertTransferVoidKeepsReservations(tx, originalTxs.filter(t => t.documentType === 'transfer' && t.type === 'in' && !t.reversalOfId));

      await tx.update(transactions).set({ isDeleted: 1 }).where(eq(transactions.documentId, doc.id));
      // v12: goods whose purchase price was corrected since they moved come back (or leave again) at the corrected cost
      const priceShares = await correctedShares(tx, originalTxs.map(t => t.id));

      await insertVoidKardexRows(tx, doc, originalTxs, priceShares, { date: nowIso, username: deletedByUser });
      const voucherActions: Array<'deleted' | 'reversed'> = [];

      // 4. Revert stock for final documents
      // v8.0.3 (TD-263): انبارگردانی پیش‌نویسِ پیش از v8.0.3 هم موجودی را عوض کرده بود؛ ابطال آن گردش‌هایش را برمی‌گرداند
      // (پیش‌تر فقط کاردکس معکوس می‌شد و موجودی انبار با کاردکس ناهمخوان می‌ماند)
      if (doc.status === 'final' || (doc.type === 'audit' && originalTxs.length > 0)) {
        const defaultWh = await resolveWarehouseCode(tx, '');
        // v10.0.84 (TD-1147): what each reversal leaves in the inventory accounts with no stock behind it
        const residues: VoidResidueLine[] = [];
        const returnedShares: PriceShareReturn[] = [];

        // C-01 & F3: موجودی انبار منحصراً بر اساس گردش واقعی تراکنش‌های ثبت‌شده (originalTxs) معکوس می‌شود؛
        // در اسناد انبارگردانی فقط انحراف (variance) ثبت شده بود و نباید کل physical_stock برگشت داده شود.
        if (originalTxs.length > 0) {
          for (const orig of originalTxs) {
            const origQty = Number(orig.quantity) || 0;
            if (origQty > 0) {
              const targetLoc = (orig.location || '').trim() || defaultWh;
              const share = priceShares.get(orig.id);
              const reversed = await DocumentStockEngine.applyStockReversal(tx, {
                itemId: orig.itemId,
                quantity: origQty,
                originalDirection: orig.type as 'in' | 'out',
                unitPrice: withCorrectedShare(orig.unitPrice, share).toString(),
                location: targetLoc,
                // v9.0.80 (TD-489): حواله انتقال بین انبارها فقط مقدار را جابه‌جا کرده بود؛ ابطالش هم WAC را تغییر نمی‌دهد
                quantityOnly: orig.documentType === 'transfer', ...reversalEvent,
              });
              residues.push(reversed);
              if (share) returnedShares.push(shareBroughtBack(reversed.itemType, share, orig.type === 'in'));
            }
          }
        } else if (doc.type !== 'audit') {
          // v11 phase 6.1j (review): the direction of the type's own table, so a legacy `purchase` goes back out; before, only
          // receipts, production receipts and returns were incoming here and voiding a purchase raised the stock
          const docDirection = stockDirectionOf(doc.type);
          for (const item of docLines) {
            const targetLoc = (item.location || '').trim() || defaultWh;
            residues.push(await DocumentStockEngine.applyStockReversal(tx, {
              itemId: item.itemId,
              quantity: item.quantity,
              originalDirection: docDirection,
              // v7.0.69 (TD-227): سند قدیمی ارزی بدون نرخ با همان قیمت ثبت‌شده برگردانده می‌شود
              // v8.0.11 (TD-254): خروجِ سند قدیمی بی‌ردیف کاردکس بهای ثبت‌شده ندارد (قیمت ردیف قیمت فروش است)؛ بی‌بها
              // (null) برمی‌گردد تا WAC مثل قبل بی‌تغییر بماند
              unitPrice: docDirection === 'out' ? null
                : (fin(doc.exchangeRate).isPositive() ? stockUnitPriceInIrr(item.unitPrice ?? 0, doc.currency, doc.exchangeRate) : (item.unitPrice ?? 0)),
              location: targetLoc, ...reversalEvent }));
          }
        }

        // v7.0.105 (TD-237، تصمیم «برگردد»): رزرو پروژه‌ای که همین حواله کسر کرده بود دوباره برای همان پروژه رزرو می‌شود
        await restoreReservationsForDocument(tx, id, deletedByUser);

        // V9-1.1 & V6.0.5: برگشت اسناد حسابداری متناظر (صدور سند معکوس) در همان تراکنش برای کلیه انواع اسناد
        // v7.0.31 (TD-193 / audit P1-8): سند حسابداری اصلی از پیوند صریح source_document_id؛ اسناد تکراری قدیمی
        // بدون پیوند (هم‌شماره با سند) نیز معکوس می‌شوند مگر حسابدار قبلاً معکوسشان کرده باشد. اسناد معکوس/اصلاحی که
        // reference_id آن‌ها شناسه «سند حسابداری مبدأ» است دیگر به‌اشتباه به‌عنوان سند این فاکتور انتخاب نمی‌شوند.
        const primaryVouchers = await tx.select({ id: journalVouchers.id, voucherNumber: journalVouchers.voucherNumber })
          .from(journalVouchers)
          .where(and(eq(journalVouchers.sourceDocumentId, id), eq(journalVouchers.isDeleted, 0)));
        const legacyVouchers = await tx.select({ id: journalVouchers.id, voucherNumber: journalVouchers.voucherNumber })
          .from(journalVouchers)
          .where(and(
            inArray(journalVouchers.referenceModule, ['invoice', 'purchase', 'inventory', 'warehouse', 'document', 'production']),
            eq(journalVouchers.referenceId, id),
            eq(journalVouchers.referenceNumber, doc.refNumber),
            isNull(journalVouchers.sourceDocumentId),
            eq(journalVouchers.isDeleted, 0)
          ));
        const linkedVouchers = [...primaryVouchers];
        for (const lv of legacyVouchers) {
          const [alreadyReversed] = await tx.select({ id: journalVouchers.id }).from(journalVouchers)
            .where(and(
              eq(journalVouchers.referenceId, lv.id),
              eq(journalVouchers.referenceNumber, `REV-V${lv.voucherNumber}`),
              ne(journalVouchers.status, 'draft'), // v12: a draft reversal has not taken the voucher out of the books yet
              eq(journalVouchers.isDeleted, 0)
            ));
          if (!alreadyReversed) linkedVouchers.push(lv);
        }

        // v8.0.2 (TD-251، تصمیم مالک محصول): سند حسابداری پیش‌نویس حذف نرم می‌شود؛ تأییدشده یا دائم سند معکوس می‌گیرد
        for (const lv of linkedVouchers) {
          const { action } = await VoucherService.voidSourceVoucher({
            voucherId: lv.id,
            date: today,
            reason: documentVoidVoucherReason(doc.type, doc.refNumber || String(id)), // TD-1241: the type's Persian name, never its code
            username: deletedByUser,
            externalTx: tx,
          });
          voucherActions.push(action);
        }
        await postPriceShareReturn(tx, { sourceId: id, refNumber: doc.refNumber || String(id), date: today, username: deletedByUser }, returnedShares);
        // v10.0.84 (TD-1147, ت۱۵ الف): the value left behind goes to «کسری و اضافات انبار» as a draft voucher
        await postVoidResidueVoucher({ documentId: id, refNumber: doc.refNumber || String(id), date: today, username: deletedByUser }, residues, tx);
        // v12 request 9: goods that are out again stand at the price of the last correction of their invoice
        await correctAfterReturnVoid(tx, doc, { day: today, lockedCheques, username: deletedByUser, actor: audit?.actor });
      }

      // v11 phase 6.1ث (decision ت۵۲-۳): a project remittance takes out of the project's 1402 only what its receipts left
      // there (409 with the receipts once its voucher is voided)
      if (doc.type === 'remittance' && doc.status === 'final' && doc.projectId) {
        await assertProjectWipStaysCovered(tx, Number(doc.projectId), 'remittance');
      }

      const voidCountedOn = await countVoidOnItsOwnDay(tx, doc, { lineIds: docLines.map(l => l.id), voucherActions, today });

      // 5. Audit log — v8.0.77 (TD-324): در همان تراکنش (پیش‌تر اتصال دوم استخر و ردیف ممیزی ماندگار حتی با برگشت ابطال)
      // v9.0.337 (TD-785): تنها ردیف ابطال (مسیر کاربر دیگر ردیف دومی نمی‌نویسد)، با سند پیش از ابطال از پایگاه‌داده
      await logActivity({
        tx,
        userId: audit?.actor?.userId,
        username: audit?.actor?.username || deletedByUser,
        userFullName: audit?.actor?.userFullName,
        ipAddress: audit?.actor?.ipAddress,
        action: 'DELETE',
        entity: 'اسناد انبار',
        entityId: id,
        description: `ابطال سند شماره "${doc.refNumber || id}" (نوع: ${doc.type || ''}، خریدار: ${doc.buyerName || '—'})${[audit?.note, leadNote].filter(Boolean).map(note => ` — ${note}`).join('')}`,
        details: {
          documentId: id,
          refNumber: doc.refNumber,
          docType: doc.type,
          before: auditBefore,
          deletedAt: nowIso,
          deletedBy: deletedByUser,
          ...(voidCountedOn ? { voidCountedOn } : {}),
        }
      });
      await voidLinkedOrder(tx, { documentId: id, requisitionId: orderRequisitionId, user: deletedByUser });
    };

    if (externalTx) {
      await execute(externalTx);
    } else {
      await idempotentTransaction(execute);
    }
  }
}
