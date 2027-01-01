import { eq, and, inArray } from 'drizzle-orm';
import { assertProjectNotCancelled } from '../accounting/projectCancelledGuard.js';
import { type DbExecutor } from '../../db/drizzle.js';
import { documents, documentItems, items, productionProjects, warehouses } from '../../db/schema.js';
import { resolveJalaliFiscalYear } from '../../lib/businessClock.js';
import { requireDocumentTimestamp, resolveDocumentTimestamp } from '../../lib/storageDate.js';
import { checkOccVersion, nextVersion, OptimisticLockError } from '../../lib/occHelper.js';
import { NotFoundError, ValidationError } from '../../errors/customErrors.js';
import { domainEventBus } from '../events/domainEventBus.js';
import { DomainEventType, type InvoiceEventPayload, type PurchaseEventPayload } from '../events/domainEvents.js';
import { documentEventAmounts } from './documentEventAmount.js';
import { OutboxService } from '../events/outboxService.js';
import { VoucherSyncService } from '../accounting/voucherSync.service.js';
import { syncStockAdjustmentVoucher } from '../accounting/stockAdjustmentVoucher.js';
import { syncPurchaseReturnVoucher } from '../accounting/purchaseReturnVoucher.js';
import { createWarehouseResolver } from '../inventory/warehouseResolver.js';
import { assertBookStocksUnchanged, assertStockCountLines } from '../inventory/stockCountSheet.js';
import { sortIdsForLocking } from '../../lib/lockOrder.js';
import { lockStockItems } from '../inventory/stockItemLocks.js';
import { countsInMainUnit } from '../inventory/enteredUnits.js';
import { documentLinesInMainUnit, enteredColumns } from './enteredLines.js';
import { DocumentRefNumberService } from './documentRefNumber.service.js';
import { checkedValidUntil, editedValidUntil, validUntilInput } from './proformaValidity.js';
import { assertManualRefAllowed } from './documentRecordRule.js';
import { editLinkedOrder, lockLinkedRequisition, recordLinkedOrderPrice } from './linkedOrderHooks.js';
import { isAutoRefNumber } from '../../lib/documents/documentRefRules.js';
import { ItemWarehouseStockService } from '../inventory/itemWarehouseStock.service.js';
import { DocumentStockEngine } from './documentStockEngine.service.js';
import { resolveDocumentVat, parseVatInput } from './documentVat.js';
import { resolveServiceCharge } from './documentServiceCharge.js';
import { discountColumns, documentDiscountPercentInput, editedDiscountPercent, linesWithDiscounts } from './documentDiscountPercent.js';
import { documentSeller, documentSellerInput } from './documentSeller.js';
import { resolveDocumentExchangeRate, stockUnitPriceInIrr } from './documentExchangeRate.js';
import { netLineUnitPrice } from '../../lib/transactions/stockUnitPrice.js';
import { assertDonatedLinesAreFree, assertIncomingLinesHaveCost, donatedItemsKept, isFreeIncomingLine } from './incomingLineCost.js';
import { assertStandaloneProductionReceipt } from './standaloneProductionReceipt.js';
import { assertReturnWithinSold, parseReturnOfDocumentId, resolveSalesReturnUnitCosts } from './salesReturnCost.js';
import { enforceReturnInvoiceTerms } from './salesReturnPrice.js';
import { resolveReturnVatFromInvoice } from './salesReturnVat.js';
import { assertPurchaseReturnRecord, assertSupplierOfReceipt, purchaseReturnTerms } from './purchaseReturn/purchaseReturnTerms.js';
import { PURCHASE_RETURN_TYPE } from '../../lib/documents/purchaseReturn.js';
import { applyDocumentLeadLink, documentLeadLinkOf, lockLeadsForDocumentLink, type LockedDocumentLeads } from '../crm/leadProforma.js';
import type { DbClient, CreateDocumentInput, UpdateDocumentInput } from './types.js';
import { releaseReservationsForDocument, type ProjectReservationRelease } from './projectReservationRelease.js';
import { AttachmentStorageService } from '../attachments/attachmentStorage.service.js';
import { money } from '../../lib/money.js';
import { fin, type FinancialDecimal } from '../../lib/financialDecimal.js';
import { assertPayableCoversSettlement, assertSettledDocumentIdentity, documentIsSettled } from './settledDocumentEdit.js';
import { stampDocumentRunningAccount, syncRunningAccountAfterFinalize } from './documentRunningAccount.js';
import { assertDocumentStatus, assertRecordableDocument, stockDirectionOf } from './documentRecordRule.js';
import { assertOutflowWithinSellable } from './documentSellableGate.js';
import { consumesProjectReservation } from '../../lib/transactions/projectIssueTypes.js';
import { assertDocumentNotInReview } from './documentReviewLock.js';
import { assertNoOpenSiteOrder } from './siteOrderLock.js';
import { assertReturnPartyOfInvoice, documentVoucherPartyId, hasPricedLine, linkKnownDocumentParty, parseDocumentPartyId, resolveDocumentParty, returnInvoicePartyId } from './documentParty.js';
import { documentAuditSnapshot, logDocumentCreated, type DocumentAuditActor, type DocumentAuditChange } from './documentAudit.js';
import { assertLiveRecipient, documentRecipientInput } from './documentRecipient.js';
import { idempotentTransaction } from '../../middleware/idempotency.js';
import { assertAfterAccountingLock } from '../accounting/accountingLock.service.js';
import { FiscalPeriodService } from '../accounting/fiscalPeriod.service.js';
import { assertRecordVersion } from '../recordVersion.js';
import { documentProjectInput, editedDocumentProject, lockLinkedProject } from './documentProjectLink.js';
import { takesProjectLink } from '../../lib/transactions/documentProject.js';
import { checkedDueDate, customerDueDate, documentDueDateInput, editedDueDate } from './documentDueDate.js';
import { documentPaperNumberInput } from './documentPaperNumber.js';

type DocumentLineRow = typeof documentItems.$inferInsert;

/** v7.0.72 (audit P3-5): حداکثر ردیف در هر INSERT چندردیفی اقلام سند */
const DOCUMENT_LINE_INSERT_CHUNK = 500;

/** v7.0.72 (audit P3-5): اقلام سند با INSERT چندردیفی پس از حلقه (قبلاً یک INSERT برای هر قلم) */
async function insertDocumentLines(tx: DbClient, rows: DocumentLineRow[]): Promise<void> {
  for (let i = 0; i < rows.length; i += DOCUMENT_LINE_INSERT_CHUNK) {
    await tx.insert(documentItems).values(rows.slice(i, i + DOCUMENT_LINE_INSERT_CHUNK));
  }
}

export class DocumentCreationService {
  /**
   * Updates the notes of a specific document.
   * v9.0.337 (TD-785): در تراکنش فراخواننده و با سند پیش و پس از تغییر، تا ردیف ممیزی همان تراکنش نوشته شود
   * (پیش‌تر یادداشت سند قطعی بی هیچ ردیف ممیزی عوض می‌شد)
   */
  static async updateDocumentNotes(id: number, notes: string, externalTx?: DbExecutor, expectedVersion?: number): Promise<DocumentAuditChange> {
    const execute = async (tx: DbExecutor): Promise<DocumentAuditChange> => {
      const [doc] = await tx.select().from(documents).where(and(eq(documents.id, id), eq(documents.isDeleted, 0))).for('update');
      if (!doc) throw new NotFoundError('سند مورد نظر یافت نشد.');
      assertRecordVersion(doc, expectedVersion, `سند ${doc.refNumber || id}`);
      const before = await documentAuditSnapshot(tx, id);
      await tx.update(documents).set({ notes, version: nextVersion(doc.version) }).where(eq(documents.id, id));
      return { before, after: await documentAuditSnapshot(tx, id) };
    };
    return externalTx ? execute(externalTx) : idempotentTransaction(execute);
  }

  /**
   * Updates an existing document (proforma or draft) and its line items.
   * v9.0.337 (TD-785): در تراکنش فراخواننده؛ سند پیش از تغییر زیر قفل ردیف و پس از تغییر برای ردیف ممیزی برمی‌گردد
   */
  static async updateDocument(id: number, body: UpdateDocumentInput, externalTx?: DbExecutor): Promise<DocumentAuditChange> {
    const { 
      refNumber, date, user,
      buyer_name, buyer_city, buyer_phone, buyer_address,
      status, notes, location, currency, items: sentLines
    } = body;

    const leadTarget = documentLeadLinkOf(body.crmLeadId);
    const requestedPartyId = parseDocumentPartyId(body.partyId);
    const requestedProjectId = documentProjectInput(body.projectId);
    const requestedDueDate = documentDueDateInput(body.dueDate);
    const requestedValidUntil = validUntilInput(body.validUntil);

    const execute = async (tx: DbExecutor): Promise<DocumentAuditChange> => {
      // v10.0.238 (TD-913): درخواست خرید سفارشی که سطرهایش ویرایش می‌شود پیش از ردیف سند قفل می‌شود (ترتیب تبدیل و تحویل)
      const orderRequisitionId = Array.isArray(sentLines) ? await lockLinkedRequisition(tx, id) : null;
      // v9.0.323 (TD-776): پیوند پرونده فروش درون همین تراکنش؛ پرونده‌ها پیش از ردیف سند قفل و سنجیده می‌شوند (۴۲۲ پیش از
      // هر نوشتن). پیش‌فاکتور بودن از نوع سند و وضعیت پس از این ویرایش است.
      let leadLock: LockedDocumentLeads | null = null;
      let leadDocIsProforma = false;
      if (leadTarget !== undefined) {
        const [stored] = await tx.select({ type: documents.type, status: documents.status }).from(documents)
          .where(and(eq(documents.id, id), eq(documents.isDeleted, 0)));
        if (!stored) throw new NotFoundError('سند مورد نظر یافت نشد.');
        leadDocIsProforma = stored.type === 'proforma' || (status || stored.status) === 'proforma';
        leadLock = await lockLeadsForDocumentLink(tx, id, leadTarget, leadDocIsProforma);
      }
      // v12: a newly named project is locked and checked between the lead and the document; the one it already has is not
      // checked again, so a proforma of a project cancelled since is still edited
      if (requestedProjectId) {
        const [stored] = await tx.select({ projectId: documents.projectId }).from(documents).where(eq(documents.id, id));
        if (stored?.projectId !== requestedProjectId) await lockLinkedProject(tx, requestedProjectId);
      }

      // V6 Sub-phase 5.2 (TD-154): Read document under row lock (.for('update')) to prevent concurrent lost updates
      // and race conditions with concurrent finalizeDocument calls.
      const [existingDoc] = await tx
        .select()
        .from(documents)
        .where(and(eq(documents.id, id), eq(documents.isDeleted, 0)))
        .for('update');

      if (!existingDoc) {
        throw new NotFoundError('سند مورد نظر یافت نشد.');
      }

      if (existingDoc.status === 'final') {
        throw new ValidationError('امکان ویرایش مستقیم سند نهایی‌شده وجود ندارد.');
      }
      // v10.0.86 (TD-1138، ت۱۳): سندی که در گام بازبینی گردش کار است تا پایان بازبینی ویرایش نمی‌شود
      await assertDocumentNotInReview(tx, id);
      await assertNoOpenSiteOrder(tx, id);
      const projectId = editedDocumentProject(existingDoc, requestedProjectId);
      const before = await documentAuditSnapshot(tx, id);
      // v11 phase 6.1t (review of M11): a document a receipt or cheque settles keeps its party, currency and cover
      const settled = await documentIsSettled(tx, id);

      if (status === 'final') {
        throw new ValidationError(
          'نهایی‌سازی سند از مسیر ویرایش مجاز نیست؛ عملیات نهایی‌سازی باید از مسیر «نهایی‌سازی و تأیید» انجام شود تا کسر موجودی انبار، صدور سند حسابداری و گردش کار به‌درستی اجرا گردند.'
        );
      }

      // v10.0.108 (TD-972): مسیر ویرایش (`PUT /documents/:id`) بدون نسخه ۴۰۰ می‌دهد؛ نسخه کهنه اینجا ۴۰۹ می‌گیرد
      if (body.expectedVersion !== undefined || body.version !== undefined) {
        checkOccVersion(existingDoc, {
          entityType: 'Document',
          entityId: id,
          expectedVersion: Number(body.expectedVersion ?? body.version)
        });
      }

      const newVer = nextVersion(existingDoc.version);

      // v8.0.50 (TD-313، تصمیم مالک محصول — گزینه الف): تاریخ نامعتبر رد می‌شود؛ پیش‌نویس یا پیش‌فاکتوری که تاریخش به
      // سال مالی دیگری برود شماره بعدی همان سال را می‌گیرد (مگر شماره تازه‌ای داده شده باشد). پیش‌تر شماره و سال
      // شماره‌گذاری سال قبل می‌ماند.
      const newDocDate = date ? requireDocumentTimestamp(date, 'سند') : null;
      // v9.0.327 (TD-783، تصمیم ت۹ الف): شماره سند فروش (فاکتور، برگشت) فقط از سری سرور است و در ویرایش عوض نمی‌شود؛ شماره
      // دستی تازه سند انبار اگر در همان نوع و سال گرفته شده باشد ۴۰۹ با پیام فارسی (پیش‌تر خطای کلی «مقدار تکراری»)
      const requestedRef = isAutoRefNumber(refNumber) ? null : String(refNumber).trim();
      const refChanged = requestedRef !== null && requestedRef !== String(existingDoc.refNumber);
      if (refChanged) assertManualRefAllowed(existingDoc.type, requestedRef);
      let nextRefNumber = refChanged ? requestedRef : existingDoc.refNumber;
      let nextRefFiscalYear: number | undefined;
      const currentFiscalYear = existingDoc.refFiscalYear ?? resolveJalaliFiscalYear(existingDoc.date);
      // v11 phase 3.1 (M23): a draft never moves into another fiscal year that is closed, and a proforma never turns into a
      // draft in one, where it could be saved but never finalized; a proforma is exempt, since it takes the finalize day
      // (proformaInvoice.ts), and so is a procurement order edited inside its own year, since its delivery takes the delivery day
      const draftDate = newDocDate ?? existingDoc.date;
      if (existingDoc.type !== 'proforma' && (status || existingDoc.status) !== 'proforma') {
        if (existingDoc.status === 'proforma' || resolveJalaliFiscalYear(draftDate) !== resolveJalaliFiscalYear(existingDoc.date)) {
          await FiscalPeriodService.assertOpen(draftDate, tx);
        } else if (draftDate.slice(0, 10) !== existingDoc.date.slice(0, 10)) {
          await assertAfterAccountingLock(draftDate, tx); // v12: nor onto a locked day of its own year
        }
      }
      if (newDocDate) {
        const newFiscalYear = resolveJalaliFiscalYear(newDocDate);
        if (newFiscalYear !== currentFiscalYear) {
          if (!refChanged) {
            nextRefNumber = await DocumentRefNumberService.getNextRef(existingDoc.type, newDocDate, tx);
          }
          nextRefFiscalYear = newFiscalYear;
        }
      }
      if (refChanged) {
        await DocumentRefNumberService.assertRefNumberFree(tx, {
          docType: existingDoc.type, refFiscalYear: nextRefFiscalYear ?? currentFiscalYear, refNumber: String(nextRefNumber), excludeDocumentId: id,
        });
      }

      const discountPercent = editedDiscountPercent(existingDoc.discountPercent, documentDiscountPercentInput(existingDoc.type, body.discountPercent), Array.isArray(sentLines));
      const docLines = Array.isArray(sentLines)
        ? await documentLinesInMainUnit(tx, existingDoc.type, linesWithDiscounts(existingDoc.type, sentLines, discountPercent, currency || existingDoc.currency), { location: '', date: '', final: false })
        : sentLines;
      // v9.0.273 (TD-788، تصمیم ت۱۰ الف): پیش‌نویس برگشتِ دارای فاکتور مرجع هم ارز، نرخ و قیمت خالص را از همان فاکتور می‌گیرد
      const returnTerms = existingDoc.type === 'return' && existingDoc.returnOfDocumentId
        ? await enforceReturnInvoiceTerms(tx, Number(existingDoc.returnOfDocumentId), {
          currency, rate: body, lines: Array.isArray(docLines) ? docLines : null,
        })
        : null;
      const lines = returnTerms?.lines ?? docLines;
      const docCurrency = returnTerms?.currency ?? (currency || existingDoc.currency);

      // v7.0.32 (TD-197 / audit P1-7): مالیات ساختاریافته پیش‌فاکتور/پیش‌نویس در ویرایش نیز ذخیره می‌شود؛
      // اگر فقط درصد داده شود یا اقلام تغییر کند، مبلغ از جمع خالص اقلام جدید (یا فعلی) دوباره محاسبه می‌شود.
      const vatInput = parseVatInput(body);
      const linesChanged = Array.isArray(lines);
      let vatLines: Array<{ quantity: unknown; unitPrice?: unknown; unit_price?: unknown; price?: unknown; discount?: unknown }> = linesChanged ? lines! : [];
      if (!linesChanged && vatInput.vatPercent !== undefined) {
        vatLines = await tx.select({ quantity: documentItems.quantity, unitPrice: documentItems.unitPrice, discount: documentItems.discount })
          .from(documentItems)
          .where(and(eq(documentItems.documentId, id), eq(documentItems.isDeleted, 0)));
      }
      // v9.0.274 (TD-774): پیش‌نویس برگشتِ دارای فاکتور مرجع مالیات را به نسبت از فاکتور می‌گیرد (ردیف‌های تازه یا ذخیره‌شده)
      if (returnTerms && !linesChanged) {
        vatLines = await tx.select({ quantity: documentItems.quantity, unitPrice: documentItems.unitPrice, discount: documentItems.discount })
          .from(documentItems)
          .where(and(eq(documentItems.documentId, id), eq(documentItems.isDeleted, 0)));
      }
      const docVat = returnTerms
        ? await resolveReturnVatFromInvoice(tx, {
          invoiceId: Number(existingDoc.returnOfDocumentId), returnId: id, lines: vatLines, input: body, currency: docCurrency,
        })
        : resolveDocumentVat({
          docType: existingDoc.type,
          input: body,
          lines: vatLines,
          existing: { vatPercent: Number(existingDoc.vatPercent) || 0, vatAmount: existingDoc.vatAmount },
          linesChanged,
          currency: docCurrency,
        });

      // v7.0.63 (TD-198): نرخ تسعیر ساختاریافته؛ برای ارز غیرریالی الزامی (ورودی یا نرخ ذخیره‌شده)
      const docExchangeRate = resolveDocumentExchangeRate({
        currency: docCurrency,
        input: returnTerms ? { exchangeRate: returnTerms.exchangeRate } : body,
        existing: existingDoc.exchangeRate,
      });

      // v9.0.336 (TD-778، تصمیم ت۶ الف): طرف حساب با شناسه؛ بی شناسه و با نام تازه دوباره یافته می‌شود، وگرنه همان می‌ماند.
      // برگشت با فاکتور مرجع طرف حساب همان فاکتور را نگه می‌دارد
      const returnInvoiceId = existingDoc.type === 'return' && existingDoc.returnOfDocumentId ? Number(existingDoc.returnOfDocumentId) : null;
      const nameChanged = buyer_name !== undefined && buyer_name !== existingDoc.buyerName;
      const party = requestedPartyId !== undefined || nameChanged
        ? await resolveDocumentParty(tx, {
          docType: existingDoc.type,
          partyId: requestedPartyId === undefined && returnInvoiceId !== null ? await returnInvoicePartyId(tx, returnInvoiceId) : requestedPartyId,
          // شناسه تازه بی نام: نام طرف حساب تازه، نه نام طرف حساب پیشین
          buyerName: buyer_name ?? (requestedPartyId ? '' : existingDoc.buyerName ?? ''),
        })
        : { partyId: existingDoc.partyId ?? null, buyerName: existingDoc.buyerName ?? '' };
      if (returnInvoiceId !== null && requestedPartyId !== undefined) await assertReturnPartyOfInvoice(tx, returnInvoiceId, party.partyId);
      if (settled) {
        assertSettledDocumentIdentity(
          { refNumber: existingDoc.refNumber, partyId: existingDoc.partyId ?? null, buyerName: existingDoc.buyerName, currency: existingDoc.currency },
          { partyId: party.partyId, buyerName: party.buyerName, currency: docCurrency },
        );
      }

      // v10.0.238 (TD-913، تصمیم ت۹ الف): ویرایش سفارش وصل همان قاعده «سفارش بیش از درخواست با دلیل» را دارد و مقدار
      // سفارش‌شده درخواست را با سطرهای تازه دوباره می‌سازد؛ دلیل در یادداشت سند هم می‌ماند
      const orderEdit = orderRequisitionId !== null && Array.isArray(lines)
        ? await editLinkedOrder(tx, {
          documentId: id, requisitionId: orderRequisitionId, newLines: lines.map(l => ({ itemId: Number(l.itemId), quantity: String(l.quantity) })),
          overOrderReason: body.overOrderReason, user: user || existingDoc.user || 'سیستم',
        })
        : null;
      const nextNotes = notes !== undefined ? notes : existingDoc.notes;

      // v7.0.56 (audit P2-9): فایل پیوست‌ها روی دیسک؛ ستون attachments فقط فراداده
      const storedAttachments = body.attachments !== undefined
        ? await AttachmentStorageService.normalizeForRecord(tx, 'document', id, body.attachments, user || existingDoc.user || '')
        : (existingDoc.attachments || []);

      // Atomic update with OCC WHERE clause to guarantee no concurrent modification slipped through
      const [updatedDoc] = await tx.update(documents).set({
        refNumber: nextRefNumber,
        ...(nextRefFiscalYear !== undefined ? { refFiscalYear: nextRefFiscalYear } : {}),
        date: newDocDate ?? existingDoc.date,
        dueDate: editedDueDate(existingDoc, requestedDueDate, newDocDate),
        paperNumber: documentPaperNumberInput(existingDoc.type, body.paperNumber) ?? (body.paperNumber === undefined ? existingDoc.paperNumber : null),
        validUntil: editedValidUntil(existingDoc, requestedValidUntil, newDocDate),
        sellerPersonnelId: await documentSeller(tx, existingDoc.type, { requested: documentSellerInput(existingDoc.type, body.sellerPersonnelId), stored: existingDoc.sellerPersonnelId, leadId: leadTarget }),
        discountPercent,
        user: user || existingDoc.user,
        notes: orderEdit?.note ? [nextNotes, orderEdit.note].filter(Boolean).join('\n') : nextNotes,
        projectId,
        partyId: party.partyId,
        buyerName: party.buyerName,
        buyerCity: buyer_city !== undefined ? buyer_city : existingDoc.buyerCity,
        buyerPhone: buyer_phone !== undefined ? buyer_phone : existingDoc.buyerPhone,
        buyerAddress: buyer_address !== undefined ? buyer_address : existingDoc.buyerAddress,
        status: status || existingDoc.status,
        currency: docCurrency,
        exchangeRate: docExchangeRate,
        vatPercent: docVat.vatPercent,
        vatAmount: docVat.vatAmount,
        serviceChargeAmount: money(resolveServiceCharge(existingDoc.type, body.serviceChargeAmount, existingDoc.serviceChargeAmount)),
        attachments: storedAttachments,
        version: newVer
      }).where(and(eq(documents.id, id), eq(documents.version, existingDoc.version)))
        .returning({ id: documents.id, version: documents.version });

      if (!updatedDoc) {
        throw new OptimisticLockError({
          entityType: 'Document',
          entityId: id,
          expectedVersion: existingDoc.version,
          message: `سند #${id} به دلیل ویرایش همزمان توسط کاربر دیگر تغییر یافته است.`
        });
      }

      if (Array.isArray(lines)) {
        // V6.0.21 (TD-157): Soft-delete old line items instead of physical hard delete (RULE 09)
        const replaced = await tx.update(documentItems).set({ isDeleted: 1 }).where(and(eq(documentItems.documentId, id), eq(documentItems.isDeleted, 0)))
          .returning({ itemId: documentItems.itemId, donated: documentItems.donated });
        const keepsDonated = donatedItemsKept(existingDoc.type, replaced, lines);

        const docLocation = location ? String(location).trim() : '';
        const resolveWh = await createWarehouseResolver(tx);

        const lineRows: DocumentLineRow[] = [];
        for (const item of lines) {
          const { itemId, quantity, unit_price, unitPrice, discount, location: itemLoc } = item;
          const price = unit_price ?? unitPrice ?? 0;
          const disc = discount || 0;
          const qty = Number(quantity);
          const targetLoc = resolveWh(itemLoc || docLocation || '');

          if (!Number.isFinite(qty) || qty <= 0) {
            throw new ValidationError(`مقدار/تعداد برای کالای با شناسه ${itemId} باید عددی بزرگ‌تر از صفر باشد.`);
          }
          if (!Number.isFinite(Number(price)) || Number(price) < 0) {
            throw new ValidationError(`قیمت واحد برای کالای با شناسه ${itemId} نمی‌تواند منفی یا نامعتبر باشد.`);
          }

          lineRows.push({
            documentId: id,
            itemId: Number(itemId),
            quantity: qty,
            unitPrice: money(price),
            discount: money(disc),
            ...discountColumns(item),
            location: targetLoc,
            donated: Number(item.donated ?? (keepsDonated.has(Number(itemId)) && isFreeIncomingLine(existingDoc.type, { itemId, quantity: qty, unitPrice: price, discount: disc }))),
            ...enteredColumns(item),
          });
        }
        assertDonatedLinesAreFree(existingDoc.type, lineRows.map(row => ({ ...row, unitPrice: row.unitPrice ?? 0 })));
        await insertDocumentLines(tx, lineRows);
      }

      if (settled) await assertPayableCoversSettlement(tx, id);

      if (leadLock) {
        await applyDocumentLeadLink(tx, { id, refNumber: nextRefNumber, isProforma: leadDocIsProforma }, leadLock, user || existingDoc.user || 'سیستم');
      }
      const after = await documentAuditSnapshot(tx, id);
      if (existingDoc.procurementRequisitionId !== null && after) {
        await recordLinkedOrderPrice(tx, {
          documentId: id, refNumber: after.refNumber, requisitionId: existingDoc.procurementRequisitionId, approval: existingDoc.orderPriceApproval,
          before, after, issuedBy: existingDoc.user, actorId: body.actorId ?? null,
        });
      }
      return { before, after };
    };
    return externalTx ? execute(externalTx) : idempotentTransaction(execute);
  }

  /**
   * Creates a new document and applies associated inventory changes.
   */
  static async createDocument(body: CreateDocumentInput): Promise<number> {
    return (await DocumentCreationService.createDocumentWithDetails(body)).docId;
  }

  /**
   * همان createDocument به‌همراه نتیجه کسر رزرو پروژه. v7.0.102 (TD-233، تصمیم مالک محصول «کسر در سرور»): رزرو پروژه
   * در همان تراکنش حواله خروج نهایی کم می‌شود و اگر کسر شکست بخورد، سند ثبت نمی‌شود.
   */
  static async createDocumentWithDetails(
    body: CreateDocumentInput,
    actor: {
      userId?: number;
      allowBackdate?: boolean;
      /**
       * TD-943: a service that records the document inside its own transaction (the project delivery's production receipt)
       * asks for the CREATE audit row here, written with the same `tx`; `POST /documents` writes its own row
       */
      createdAudit?: { actor: DocumentAuditActor & { req?: unknown }; note: string; details?: Record<string, unknown> };
    } = {}
  ): Promise<{ docId: number; projectReservation: ProjectReservationRelease | null }> {
    const { 
      docType: rawDocType, type: rawType, refNumber, date, items: sentLines, user, inOut,
      buyer_name, buyerName, buyer_city, buyerCity, buyer_phone, buyerPhone, buyer_address, buyerAddress,
      status, notes, location, currency, externalTx
    } = body;

    const docType = rawDocType || rawType || 'invoice';
    // v9.0.238 (TD-770، تصمیم ت۲ الف): جهت گردش فقط از نوع سند؛ `inOut` ناسازگار ۴۲۲، انتقال پذیرفته نمی‌شود و نوع ناشناخته
    // ردیف نمی‌گیرد. پیش‌تر «رسید» با `inOut: out` کالا را خارج و سند حسابداری خرید صادر می‌کرد، و `transfer` بی ردیف مقصد خارج می‌کرد
    assertRecordableDocument(docType, inOut);
    // P0-02 (F17 & ACC-03): تعیین امن وضعیت سند؛ پیش‌فاکتور هرگز نباید به عنوان سند نهایی ثبت شود
    const docStatus = status || (docType === 'proforma' ? 'proforma' : 'final');
    assertDocumentStatus(docStatus);

    if (docType === 'proforma' && docStatus === 'final') {
      throw new ValidationError('پیش‌فاکتور نمی‌تواند مستقیماً با وضعیت نهایی (final) صادر شود. لطفاً پیش‌فاکتور را صادر کرده و سپس از طریق فرآیند نهایی‌سازی اقدام فرمایید.');
    }
    // v8.0.3 (TD-263): انبارگردانی موجودی را هنگام ثبت اصلاح می‌کند، پس فقط نهایی ثبت می‌شود. پیش‌تر انبارگردانی
    // «پیش‌نویس» هم موجودی را عوض می‌کرد و نهایی‌سازی بعدی کل مقدار شمارش‌شده را یک بار دیگر از انبار خارج می‌کرد.
    if (docType === 'audit' && docStatus !== 'final') {
      throw new ValidationError('سند انبارگردانی فقط با وضعیت نهایی ثبت می‌شود؛ پیش‌نویس یا پیش‌فاکتور انبارگردانی مجاز نیست.');
    }
    const docLocation = location ? String(location).trim() : '';
    // v8.0.50 (TD-313): تاریخ سند پیش از هر کاری نرمال و اعتبارسنجی می‌شود؛ سال شماره‌گذاری و گردش انبار از همین مقدار
    const normalizedDocDate = await resolveDocumentTimestamp(date, 'سند');

    const requestedDueDate = documentDueDateInput(body.dueDate);
    const writtenDueDate = checkedDueDate(docType, normalizedDocDate, requestedDueDate);
    const paperNumber = documentPaperNumberInput(docType, body.paperNumber) ?? null;
    const validUntil = checkedValidUntil({ type: docType, status: docStatus, date: normalizedDocDate }, validUntilInput(body.validUntil));

    // V3.1.46 (TD-070): لینک رسمی سند به پروژه — اعتبارسنجی وجود پروژه پیش از درج (FK انسانی)
    const rawProjectId = body.projectId ?? body.project_id;
    let finalProjectId: number | null = null;
    if (rawProjectId !== undefined && rawProjectId !== null && String(rawProjectId).trim() !== '') {
      finalProjectId = Number(rawProjectId);
      if (isNaN(finalProjectId) || finalProjectId <= 0) {
        throw new ValidationError(`شناسه پروژه (projectId) نامعتبر است: ${rawProjectId}`);
      }
    }

    // v7.0.81 (TD-230): پیوند برگشت از فروش به فاکتور فروش اصلی
    const returnOfDocumentId = parseReturnOfDocumentId(body.returnOfDocumentId ?? body.return_of_document_id);
    if (returnOfDocumentId !== null && docType !== 'return' && docType !== PURCHASE_RETURN_TYPE) {
      throw new ValidationError('سند مرجع فقط برای برگشت از فروش و برگشت از خرید قابل ثبت است.');
    }
    assertPurchaseReturnRecord(docType, docStatus, returnOfDocumentId);

    // v7.0.103 (TD-191) / v10.0.260 (TD-1136): هزینه ارسال و کارمزد فقط روی فاکتور فروش، نامنفی
    const serviceChargeAmount = resolveServiceCharge(docType, body.serviceChargeAmount);

    // v8.0.103 (TD-380): تخفیف هر ردیف حداکثر برابر مبلغ همان ردیف
    const discountPercent = documentDiscountPercentInput(docType, body.discountPercent) ?? null;
    const pricedLines = linesWithDiscounts(docType, sentLines, discountPercent, currency);
    const requestedSeller = documentSellerInput(docType, body.sellerPersonnelId);

    const finalBuyerName = buyerName || buyer_name || '';
    const requestedPartyId = parseDocumentPartyId(body.partyId);
    // v10.1.37 (N-01, TD-1283, decision ت۴ الف): the remittance's recipient, who confirms it in the workshop cartable
    const recipientPersonnelId = documentRecipientInput(docType, body.recipientPersonnelId);
    const finalBuyerCity = buyerCity || buyer_city || '';
    const finalBuyerPhone = buyerPhone || buyer_phone || '';
    const finalBuyerAddress = buyerAddress || buyer_address || '';

    let projectReservation: ProjectReservationRelease | null = null;

    const execute = async (tx: DbClient): Promise<number> => {
      // v8.0.67 (TD-320): کالاهای سند نهایی پیش از شماره سند و هر نوشتن دیگر، یک‌جا و به ترتیب صعودی شناسه قفل می‌شوند
      // (همان ترتیب نهایی‌سازی و ابطال)؛ پیش‌تر رسید کالاها را به ترتیب سطرها قفل می‌کرد و با فاکتور یا ابطالِ همان
      // کالاها به ترتیب دیگر به بن‌بست می‌رسید
      if (docStatus === 'final') await lockStockItems(tx, (sentLines || []).map(l => l.itemId));
      // v12 (request 7): a line written in the second unit of its item goes on in the main one; a stock count has its own way below
      const docLines = docType === 'audit' ? sentLines : await documentLinesInMainUnit(tx, docType, pricedLines, { location: docLocation, date: normalizedDocDate, final: docStatus === 'final' });
      // v11 phase 3.1 (M23): a draft or final document is never dated in a closed fiscal year (a draft there could be saved but
      // never finalized); a proforma is exempt, since it takes the finalize day (proformaInvoice.ts)
      if (docType !== 'proforma' && docStatus !== 'proforma') await FiscalPeriodService.assertOpen(normalizedDocDate, tx);
      if (takesProjectLink(docType)) await lockLinkedProject(tx, finalProjectId);
      else if (finalProjectId !== null) {
        const [projExists] = await tx
          .select({ id: productionProjects.id })
          .from(productionProjects)
          .where(and(eq(productionProjects.id, finalProjectId), eq(productionProjects.isDeleted, 0)));
        if (!projExists) {
          throw new NotFoundError(`پروژه با شناسه ${finalProjectId} یافت نشد.`);
        }
        // v10.0.184 (TD-921): سند تازه روی پروژه لغوشده ثبت نمی‌شود
        await assertProjectNotCancelled(tx, finalProjectId, 'سند');
      }
      // v10.1.6 (N-06، TD-1262، تصمیم ت۲۶): رسید تولید بی پروژه فقط قطعی، ریالی و برای محصول نهایی
      await assertStandaloneProductionReceipt(tx, { docType, projectId: finalProjectId, status: docStatus, currency: currency || 'IRR', lines: docLines });
      // v7.0.21 (TD-178 / audit P0-2): شماره عطف و سال مالی پارتیشن شماره‌گذاری؛ از v9.0.80 (TD-489) در
      // DocumentRefNumberService.assignDocumentRefNumber، مشترک با حواله انتقال بین انبارها
      const { refNumber: finalRefNumber, refFiscalYear } = await DocumentRefNumberService.assignDocumentRefNumber(
        tx, docType, normalizedDocDate, refNumber
      );

      // v7.0.32 (TD-197 / audit P1-7): مالیات بر ارزش افزوده در ستون‌های ساختاریافته ذخیره می‌شود و دیگر در متن
      // یادداشت نوشته/از آن خوانده نمی‌شود (پیش‌تر سند حسابداری مبلغ مالیات را با Regex از یادداشت استخراج می‌کرد).
      const finalNotes = notes || '';
      // v9.0.273 (TD-788، تصمیم ت۱۰ الف): برگشت با فاکتور مرجع ارز، نرخ و قیمت خالص هر واحد را از همان فاکتور می‌گیرد؛
      // مقدار دیگر در بدنه ۴۲۲. ابطال فاکتور با برگشت زنده رد می‌شود (TD-773)؛ v12: a price corrected between this read and the lock is refused by `assertReturnWithinSold`
      // v12: goods that go back to their supplier take the terms of their receipt, which is locked here
      const supplierReturn = docType === PURCHASE_RETURN_TYPE && returnOfDocumentId !== null
        ? await purchaseReturnTerms(tx, returnOfDocumentId, { date: normalizedDocDate, currency, rate: body, location: docLocation, lines: docLines || [] })
        : null;
      const soldInvoiceId = supplierReturn ? null : returnOfDocumentId;
      const soldTerms = soldInvoiceId !== null
        ? await enforceReturnInvoiceTerms(tx, soldInvoiceId, { currency, rate: body, lines: docLines || [] })
        : null;
      const returnTerms = supplierReturn ?? soldTerms;
      const docCurrency = returnTerms?.currency ?? (currency || 'IRR');
      const lines = returnTerms?.lines ?? docLines;
      // v8.0.8 (TD-253): برگشت نهایی با فاکتور مرجع از مانده قابل برگشت همان فاکتور بیشتر نمی‌شود؛ از v9.0.274 (TD-774) پیش از
      // مالیات، چون قفل فاکتور برگشت‌های هم‌زمان را پشت سر هم می‌گذارد و مالیات هر برگشت از خالص برگشت‌های نهایی قبلی است
      if (soldInvoiceId !== null && docStatus === 'final') await assertReturnWithinSold(tx, soldInvoiceId, lines, soldTerms?.invoiceVersion);
      // v9.0.274 (TD-774، تصمیم ت۵ الف): مالیات برگشتِ دارای فاکتور مرجع به نسبت از مالیات همان فاکتور
      const docVat = soldInvoiceId !== null
        ? await resolveReturnVatFromInvoice(tx, { invoiceId: soldInvoiceId, returnId: null, lines, input: body, currency: docCurrency })
        : resolveDocumentVat({ docType, input: body, lines: lines || [], currency: docCurrency });
      const docExchangeRate = resolveDocumentExchangeRate({
        currency: docCurrency,
        input: returnTerms ? { exchangeRate: returnTerms.exchangeRate } : body,
      });
      // v9.0.336 (TD-778، تصمیم ت۶ الف): طرف حساب با شناسه؛ برگشت با فاکتور مرجع طرف حساب همان فاکتور را می‌گیرد
      const party = await resolveDocumentParty(tx, {
        docType,
        partyId: (supplierReturn || requestedPartyId === undefined) && returnOfDocumentId !== null
          ? await returnInvoicePartyId(tx, returnOfDocumentId)
          : requestedPartyId,
        buyerName: supplierReturn ? supplierReturn.receipt.buyerName ?? '' : finalBuyerName,
      });
      if (returnOfDocumentId !== null && requestedPartyId !== undefined) {
        await assertReturnPartyOfInvoice(tx, returnOfDocumentId, party.partyId);
      }
      // v11 phase 6.1b (C8, S16): a document registered as final follows the finalize rule (a known party or none)
      if (docStatus === 'final') {
        party.partyId = await linkKnownDocumentParty(tx, {
          docType, partyId: party.partyId, buyerName: party.buyerName, pricedLines: hasPricedLine((lines || []).map(l => ({ price: l.unit_price ?? l.unitPrice ?? l.price, quantity: l.quantity, discount: l.discount }))),
        });
      }
      if (supplierReturn) assertSupplierOfReceipt(supplierReturn.receipt, party.partyId, requestedPartyId);
      await assertLiveRecipient(tx, recipientPersonnelId);

      const [insertedDoc] = await tx.insert(documents).values({
        type: docType,
        refNumber: String(finalRefNumber),
        refFiscalYear,
        date: normalizedDocDate,
        dueDate: requestedDueDate === undefined && docStatus === 'final' ? await customerDueDate(tx, docType, party.partyId, normalizedDocDate) : writtenDueDate,
        paperNumber,
        validUntil,
        sellerPersonnelId: await documentSeller(tx, docType, { requested: requestedSeller, leadId: documentLeadLinkOf(body.crmLeadId) }),
        discountPercent,
        createdById: actor.userId ?? null,
        user,
        notes: finalNotes,
        partyId: party.partyId,
        recipientPersonnelId,
        buyerName: party.buyerName,
        buyerCity: finalBuyerCity,
        buyerPhone: finalBuyerPhone,
        buyerAddress: finalBuyerAddress,
        status: docStatus,
        currency: docCurrency,
        exchangeRate: docExchangeRate,
        vatPercent: docVat.vatPercent,
        vatAmount: docVat.vatAmount,
        serviceChargeAmount: money(serviceChargeAmount),
        attachments: [],
        projectId: finalProjectId ?? undefined,
        returnOfDocumentId,
        // v9.0.323 (TD-776): پیوند پرونده فروش همراه درج سند (route پرونده را پیش از سند قفل و سنجیده است)
        crmLeadId: documentLeadLinkOf(body.crmLeadId) ?? undefined,
        isDeleted: 0
      }).returning({ id: documents.id });
      const docId = insertedDoc.id;
      // v7.0.56 (audit P2-9): فایل پیوست‌ها روی دیسک؛ ستون attachments فقط فراداده
      await AttachmentStorageService.attachToNewRecord(tx, 'document', docId, body.attachments, user || '');

      if (docType === 'audit') {
        // H-06 & TD-159: اخذ قفل سطری ردیف‌های کالا بر اساس شناسه مرتب‌شده جهت جلوگیری از بن‌بست همروندی (Deadlock)
        const sortedAuditItemIds = sortIdsForLocking(docLines.map(l => Number(l.itemId)).filter(id => !isNaN(id) && id > 0));
        const lockedAuditItems = await tx
          .select({
            id: items.id,
            code: items.code,
            name: items.name,
            weightedAverageCost: items.weightedAverageCost,
            currentStock: items.currentStock,
          })
          .from(items)
          .where(and(inArray(items.id, sortedAuditItemIds), eq(items.isDeleted, 0)))
          .for('no key update');
        const auditItemMap = new Map(lockedAuditItems.map(it => [it.id, it]));
        // v7.0.45 (audit P2-1): موجودی ثبت‌شده هر انبار از جدول موجودی انبارها (منبع حقیقت)
        const auditStockMap = await ItemWarehouseStockService.getStocksForItems(tx, sortedAuditItemIds);

        // TD-164: حذف کوئری‌های تکراری N+1 انبار در حلقه انبارگردانی
        const resolveWh = await createWarehouseResolver(tx);

        const counted = await countsInMainUnit(tx, docLines, line => line.physical_stock,
          line => auditStockMap.get(Number(line.itemId))?.byCode[resolveWh(line.location || docLocation || '')] ?? 0);

        const warehouseNames = new Map((await tx.select({ code: warehouses.code, name: warehouses.name }).from(warehouses)).map(w => [w.code, w.name]));
        // v9.0.324 (TD-777): هر ردیف شمارش دارد و هر (کالا، انبار) یک ردیف؛ پیش از هر گردش انبار
        assertStockCountLines(docLines.map(line => {
          const target = auditItemMap.get(Number(line.itemId));
          return {
            itemId: Number(line.itemId),
            code: target?.code ?? String(line.itemId),
            name: target?.name ?? String(line.itemId),
            location: resolveWh(line.location || docLocation || ''),
            locationName: warehouseNames.get(resolveWh(line.location || docLocation || '')),
            physical: line.physical_stock,
          };
        }));

        // v9.0.55 (TD-480، تصمیم ت۷ الف): موجودی دفتری‌ای که برگه نشان داده (`system_stock`) زیر قفل کالاها با موجودی
        // همین لحظه سنجیده می‌شود؛ اگر فرق کند ثبت ۴۰۹ می‌گیرد و هیچ گردشی ثبت نمی‌شود
        assertBookStocksUnchanged(docLines.map(line => {
          const target = auditItemMap.get(Number(line.itemId));
          const loc = resolveWh(line.location || docLocation || '');
          return {
            itemId: Number(line.itemId),
            code: target?.code ?? String(line.itemId),
            name: target?.name ?? String(line.itemId),
            shown: line.system_stock,
            current: auditStockMap.get(Number(line.itemId))?.byCode[loc] ?? 0,
          };
        }));

        const auditLineRows: DocumentLineRow[] = [];
        for (const [place, item] of docLines.entries()) {
          const { itemId, location: itemLoc } = item;
          const main = counted.get(place);
          const targetLoc = resolveWh(itemLoc || docLocation || '');
          const targetItem = auditItemMap.get(Number(itemId));

          // P1-04 (H-05): محاسبه انحراف انبارگردانی در سمت سرور بر مبنای موجودی ثبت‌شده واقعی در پایگاه‌داده تحت قفل
          // v7.0.45 (audit P2-1): موجودی همین انبار از جدول نرمال؛ انبار بدون ردیف یعنی صفر. پیش‌تر اگر JSONB کلیدی
          // برای این انبار نداشت، موجودی کل کالا (همه انبارها) مبنای انحراف قرار می‌گرفت.
          const dbStock = auditStockMap.get(Number(itemId))?.byCode[targetLoc] ?? 0;

          const physicalQty = Number(main?.quantity ?? item.physical_stock ?? 0);
          const variance = physicalQty - dbStock;

          auditLineRows.push({
            documentId: docId,
            itemId: Number(itemId),
            quantity: physicalQty,
            unitPrice: money(0),
            discount: money(0),
            location: targetLoc,
            ...main?.entered,
          });

          if (variance !== 0) {
            const txType = variance > 0 ? 'in' : 'out';
            const absVariance = Math.abs(variance);
            const txNotes = variance > 0 ? 'اضافی انبارگردانی دوره‌ای' : 'کسری انبارگردانی دوره‌ای';

            // v8.0.3 (TD-255، تصمیم مالک محصول): کسری و اضافی با WAC کالا ارزش‌گذاری می‌شود؛ کالای بدون WAC با بهای صفر.
            // پیش‌تر اضافی کالای بدون WAC با قیمت فهرست فروش وارد انبار می‌شد و WAC را برابر قیمت فروش می‌کرد.
            const auditMovementPrice = fin(targetItem?.weightedAverageCost);

            await DocumentStockEngine.applyStockMovement(tx, {
              itemId: Number(itemId),
              documentId: docId,
              inOut: txType,
              quantity: absVariance,
              price: auditMovementPrice.isPositive() ? auditMovementPrice : fin(0),
              date: normalizedDocDate,
              documentType: 'audit',
              documentRef: String(finalRefNumber),
              user: user || 'system',
              notes: txNotes,
              targetLoc,
              allowBackdate: actor.allowBackdate === true,
            });
          }
        }
        await insertDocumentLines(tx, auditLineRows);
      } else {
        // TD-164: ایجاد حل‌کننده انبار قبل از ورود به حلقه‌ها
        const resolveWh = await createWarehouseResolver(tx);

        // V6 Sub-phase 2.4 (TD-139) & P1-05 (H-02): گیت رزرویشن Fail-Closed در تراکنش خروج قطعی. v9.0.239 (TD-775): با جهت
        // نوع سند (نه `inOut` بدنه) و جمع مقدار هر (کالا، انبار)، همان تابع نهایی‌سازی (documentSellableGate.ts)
        const stockDirection = stockDirectionOf(docType);
        if (docStatus === 'final' && stockDirection === 'out') {
          await assertOutflowWithinSellable(tx, lines, {
            docLocation,
            excludeDocumentId: body.excludeDocumentId ? Number(body.excludeDocumentId) : null,
            // v10.0.207 (TD-947): رزرو پروژه فقط برای حواله و ضایعات همان پروژه آزاد است، نه فاکتور فروش
            projectId: consumesProjectReservation(docType) ? finalProjectId : null,
          });
        }

        // v7.0.81 (TD-230، تصمیم مالک محصول): کالای برگشت از فروش با بهای خروج فاکتور اصلی (یا WAC جاری بدون فاکتور
        // مرجع) وارد انبار می‌شود، نه با قیمت فروش
        let returnUnitCosts: Map<number, FinancialDecimal> | null = null;
        if (docType === 'return' && docStatus === 'final') {
          returnUnitCosts = await resolveSalesReturnUnitCosts(tx, returnOfDocumentId, lines.map(l => Number(l.itemId)));
        }

        const linePriceOf = (item: (typeof lines)[number]) => {
          const { unit_price, price: directPrice, unitPrice: camelUnitPrice } = item;
          return unit_price !== undefined ? unit_price : (camelUnitPrice !== undefined ? camelUnitPrice : (directPrice || 0));
        };
        // v7.0.69 (TD-227): قیمت سند ارزی با نرخ تسعیر سند به ریال تبدیل می‌شود (WAC ریالی است)
        // v8.0.9 (TD-250): ورود با قیمت خالص پس از تخفیف ردیف (همان مبلغ سند حسابداری خرید)
        const stockUnitPriceOf = (item: (typeof lines)[number]) => {
          const price = linePriceOf(item);
          return returnUnitCosts?.get(Number(item.itemId)) ?? stockUnitPriceInIrr(
            stockDirection === 'in' ? netLineUnitPrice(price, Number(item.quantity), item.discount || 0) : price, docCurrency, docExchangeRate);
        };
        // v9.0.453 (TD-906 / TD-916، تصمیم ت۲ الف): کالای بی میانگین موزون بها با بهای صفر وارد انبار نمی‌شود
        // v12: a purchase order too, though it is a draft: its delivery would stop at a rule the order could have asked about
        if (stockDirection === 'in' && (docStatus === 'final' || body.costBeforeFinal)) {
          await assertIncomingLinesHaveCost(tx, docType, lines.map(item => ({ itemId: item.itemId, unitCostIrr: stockUnitPriceOf(item), donated: item.donated })));
        }
        assertDonatedLinesAreFree(docType, lines.map(item => ({ ...item, unitPrice: linePriceOf(item) })));

        const lineRows: DocumentLineRow[] = [];
        for (const item of lines) {
          const { itemId, quantity, discount, location: itemLoc } = item;
          const price = linePriceOf(item);
          const disc = discount || 0;
          const qty = Number(quantity);
          const targetLoc = resolveWh(itemLoc || docLocation || '');

          if (docStatus === 'final') {
            await DocumentStockEngine.applyStockMovement(tx, {
              itemId: Number(itemId),
              documentId: docId,
              inOut: stockDirection,
              quantity: qty,
              price: stockUnitPriceOf(item),
              date: normalizedDocDate,
              documentType: docType,
              documentRef: String(finalRefNumber || ''),
              user: user || '',
              targetLoc,
              // v8.0.4 (TD-257): مجوز تاریخ گذشته فقط از actor (بررسی مجوز در مسیر)، هرگز از بدنه درخواست
              allowBackdate: actor.allowBackdate === true,
              costToSupplier: supplierReturn?.costs.get(item),
            });
          }

          lineRows.push({
            documentId: docId,
            itemId: Number(itemId),
            quantity: qty,
            unitPrice: money(price),
            discount: money(disc),
            ...discountColumns(item),
            location: targetLoc,
            donated: Number(item.donated ?? false),
            ...enteredColumns(item),
          });
        }
        await insertDocumentLines(tx, lineRows);

        // v7.0.102 (TD-233): کسر رزرو پروژه در همان تراکنش خروج قطعی؛ خطا کل سند را برمی‌گرداند
        if (docStatus === 'final' && stockDirection === 'out' && finalProjectId !== null && consumesProjectReservation(docType)) {
          projectReservation = await releaseReservationsForDocument(tx, finalProjectId, docId, lines, user, actor.userId);
        }
      }

      // Phase 12 - Transactional Outbox (Guarantees atomic event persistence with document creation)
      const isApproved = docStatus === 'final';
      if (docType === 'invoice' || docType === 'proforma') {
        const invEvent = domainEventBus.createEvent<InvoiceEventPayload>(
          isApproved ? DomainEventType.INVOICE_APPROVED : DomainEventType.INVOICE_CREATED,
          'Document',
          String(docId),
          {
            documentId: docId,
            refNumber: String(finalRefNumber),
            docType,
            // v9.0.407 (TD-713): the payable amount of the stored document (the event used to carry no amount)
            ...await documentEventAmounts(tx, docId),
            // v9.0.337 (TD-785): نام ذخیره‌شده خریدار (پیش‌تر فقط `buyer_name`؛ با `buyerName` یا شناسه طرف حساب خالی بود)
            buyerName: party.buyerName || '',
            currency: docCurrency,
            itemCount: docLines?.length || 0,
            status: docStatus
          },
          { userName: user }
        );
        // v10.0.230 (TD-935، تصمیم ت۱۱): ثبت مستقیم قطعی (و فاکتور ووکامرس) هم «ثبت فاکتور» را پیش از «صدور قطعی» می‌نویسد
        if (isApproved) {
          await OutboxService.saveToOutbox(tx, domainEventBus.createEvent<InvoiceEventPayload>(DomainEventType.INVOICE_CREATED, 'Document', String(docId), invEvent.payload, { userName: user }));
        }
        await OutboxService.saveToOutbox(tx, invEvent);
      } else if (docType === 'receipt' || docType === 'purchase') {
        // v10.0.29 (TD-942): a production receipt (project delivery) is not a purchase and publishes no purchase event with an
        // empty supplier; its stock entry is published as StockReceived by the stock engine
        const purchEvent = domainEventBus.createEvent<PurchaseEventPayload>(
          isApproved ? DomainEventType.PURCHASE_APPROVED : DomainEventType.PURCHASE_CREATED,
          'Document',
          String(docId),
          {
            documentId: docId,
            refNumber: String(finalRefNumber),
            ...await documentEventAmounts(tx, docId),
            supplierName: party.buyerName || '',
            currency: docCurrency,
            itemCount: docLines?.length || 0,
            status: docStatus
          },
          { userName: user }
        );
        await OutboxService.saveToOutbox(tx, purchEvent);
      }

      if (docStatus === 'final' && !body.skipVoucherSync) {
        const isStrict = body.strict !== false;
        if (docType === 'invoice' || docType === 'proforma') {
          // v12 colleague sales: the invoice of a party linked to a colleague or partner is stamped with that running account
          await stampDocumentRunningAccount(tx, docId);
          // مبلغ مالیات از ستون ذخیره‌شده vat_amount همین سند خوانده می‌شود (TD-197)
          await VoucherSyncService.syncSalesInvoiceVoucher(docId, {
            username: user,
            strict: isStrict,
          }, tx);
        } else if (['receipt', 'production_receipt', 'purchase'].includes(docType)) {
          await VoucherSyncService.syncPurchaseInvoiceVoucher(docId, { username: user, strict: isStrict }, tx);
        } else if (['remittance', 'waste', 'return'].includes(docType)) {
          await VoucherSyncService.syncWarehouseDocumentVoucher(docId, { username: user, strict: isStrict }, tx);
        } else if (docType === PURCHASE_RETURN_TYPE) {
          await syncPurchaseReturnVoucher(docId, await documentVoucherPartyId(tx, party), { userId: actor.userId, username: user }, tx);
        } else if (docType === 'audit') {
          // v8.0.3 (TD-255): کسری/اضافی انبارگردانی با بهای کاردکس به «کسری و اضافات انبار» (سند پیش‌نویس)
          await syncStockAdjustmentVoucher({
            documentId: docId,
            date: normalizedDocDate.slice(0, 10),
            refNumber: String(finalRefNumber),
            description: `انبارگردانی شماره ${finalRefNumber}`,
            userId: actor.userId,
            username: user,
          }, tx);
        }
        // v12 colleague sales: a stamped invoice (or the invoice of a return) is settled from the running account
        await syncRunningAccountAfterFinalize(tx, docId, { userId: actor.userId, username: user || 'سیستم' });
      }

      if (actor.createdAudit) await logDocumentCreated(tx, actor.createdAudit.actor, docId, actor.createdAudit);
      return docId;
    };

    // V9-P0: پشتیبانی از تراکنش خارجی (externalTx) برای اجرای اتمیک در تراکنش فراخواننده
    const docId = externalTx ? await execute(externalTx) : await idempotentTransaction(execute);
    return { docId, projectReservation };
  }
}
