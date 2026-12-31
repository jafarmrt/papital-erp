import type { TestCaseResult } from '../types.js';
import type { Harness, ShouldRun } from '../security/workflowTestHarness.js';
import type { StockImportResult, StockImportRow } from '../../lib/historyImport/stockHistoryImport.js';
import { createTestCustomer, createTestItem } from '../fixtures/factories.js';
import { brief, docVersion, fixture } from './documentEntryTests.js';
import { created, moneyAndStockOf } from './documentProjectLinkTests.js';
import { runReservationCases } from './stockReservationTests.js';

/**
 * v12 request 23: a final sales invoice whose price is not sure waits for its own approval («منتظر تأیید»). Its voucher is then
 * approved and finalized by no path until the invoice is approved; no amount, stock or voucher row moves with the mark or the
 * approval. Through the real Express routes. Red before this change: the import refused the field `awaitingApproval`, the route
 * `PUT /documents/:id/approval` did not exist and the voucher of any invoice was approved.
 */
export async function runInvoiceApprovalV12Tests(shouldRun: ShouldRun): Promise<TestCaseResult[]> {
  return runReservationCases(shouldRun, [
    ['reg_invoice_approval_import_v12',
      'v12: of three imported invoices one is marked: approving the three vouchers together approves two and refuses the third with its invoice number; alone, finalized alone or together and by its workflow it is refused too; after the approval of the invoice the voucher is still a draft and is approved, with stock, customer debt and voucher as they were',
      ['documents', 'invoice_approval', 'history_import', 'vouchers', 'v12'], importCase],
    ['reg_invoice_approval_mark_v12',
      'v12: a final invoice with a draft voucher is marked and approved over its version by a holder of documents.finalize, the reason, note, names and times stay in its record, the list finds it, and an approved voucher, a proforma, a purchase and a user without the key are refused',
      ['documents', 'invoice_approval', 'permission', 'v12'], markCase],
    ['reg_invoice_approval_race_v12',
      'v12: marking an invoice and approving its voucher at the same moment leave either a marked invoice with a draft voucher or an approved voucher without a mark, never both',
      ['documents', 'invoice_approval', 'concurrency', 'v12'], raceCase],
  ]);
}

const AWAITING = 'INVOICE_AWAITING_APPROVAL';
const persian = (text: string) => text.replace(/\d/g, d => '۰۱۲۳۴۵۶۷۸۹'[Number(d)]);
const codeOf = (res: { body?: unknown }) => String((res.body as { code?: unknown } | undefined)?.code ?? '');
const textOf = (res: { body?: unknown }) => JSON.stringify(res.body ?? null);

async function voucherOf(h: Harness, documentId: number): Promise<{ id: number; status: string }> {
  const rows = await h.q('SELECT id, status FROM journal_vouchers WHERE source_document_id = $1 AND is_deleted = 0', [documentId]);
  if (rows.length !== 1) throw new Error(`setup: document ${documentId} has ${rows.length} vouchers`);
  return { id: Number(rows[0].id), status: String(rows[0].status) };
}

const approval = async (h: Harness, id: number, awaiting: boolean, text?: string, s?: Parameters<Harness['put']>[2]) =>
  h.put(`/api/documents/${id}/approval`, { awaiting, version: await docVersion(h, id), ...(text === undefined ? {} : { text }) }, s);

/** the customer's debt and every number of the documents: what the mark must never move */
async function footprint(h: Harness, partyId: number, documentIds: number[]): Promise<string> {
  const card = await h.get(`/api/customers/${partyId}/account-card`);
  const debt = (card.body as { draftRows?: { balanceWithDrafts?: number } }).draftRows?.balanceWithDrafts;
  if (card.status !== 200 || !debt) throw new Error(`setup: the customer card answered ${brief(card)}`);
  return JSON.stringify([debt, ...await Promise.all(documentIds.map(id => moneyAndStockOf(h, id)))]);
}

async function importCase(h: Harness, wrong: string[]): Promise<string> {
  const { WorkflowDefinitionService } = await import('../../services/workflow/workflowDefinitionService.js');
  await WorkflowDefinitionService.seedDefaultWorkflows();
  const item = await createTestItem({ type: 'product', stocks: {}, weightedAverageCost: 0 });
  const customer = await createTestCustomer({ partyType: 'customer' });
  const SALES = 'اقلام فاکتور';
  const refs = [1, 2, 3].map(n => `9${h.tag}${n}`);
  const sale = (rowNo: number, invoiceRef: string, extra: Partial<StockImportRow> = {}): StockImportRow =>
    ({ rowNo, sheet: SALES, date: '1405-03-21', kind: 'sale', itemCode: item.code, quantity: '1', unitPrice: '1000000', invoiceRef, customerId: customer.id, ...extra });
  const reason = 'نرخ یورو قطعی نیست';
  const rows: StockImportRow[] = [
    { rowNo: 2, sheet: 'ورود به انبار', date: '1405-01-01', kind: 'opening', itemCode: item.code, quantity: '20', unitCost: '50000' },
    sale(2, refs[0]), sale(3, refs[1]), sale(4, refs[2], { awaitingApproval: true, awaitingReason: reason }), sale(5, refs[2], { quantity: '2' }),
  ];
  const url = '/api/inventory/history-import';
  const preview = await h.post(url, { commit: false, rows });
  const marks = async () => Number((await h.q('SELECT count(*)::int AS n FROM invoice_approvals a JOIN documents d ON d.id = a.document_id WHERE d.party_id = $1', [customer.id]))[0].n);
  if (preview.status !== 200 || await marks() !== 0) wrong.push(`the preview answered ${brief(preview)} and left ${await marks()} marks, expected 200 and none`);
  const posted = await h.post(url, { commit: true, rows });
  const result = posted.body as StockImportResult;
  if (posted.status !== 200 || !result.committed) throw new Error(`the import answered ${posted.status} ${textOf(posted)}`);

  const documentIds: number[] = [];
  for (const ref of refs) documentIds.push(Number((await h.q(`SELECT document_id FROM history_import_refs WHERE kind = 'sales_invoice' AND excel_ref = $1`, [ref]))[0]?.document_id));
  const [first, second, marked] = documentIds;
  const vouchers = [await voucherOf(h, first), await voucherOf(h, second), await voucherOf(h, marked)];
  const ids = vouchers.map(v => v.id);
  const number = String((await h.q('SELECT ref_number FROM documents WHERE id = $1', [marked]))[0].ref_number);
  if (await marks() !== 1) wrong.push(`${await marks()} marks for one ticked invoice, expected 1`);
  const before = await footprint(h, customer.id, [marked]);

  const names = (res: { body?: unknown }) => textOf(res).includes(persian(number));
  const refusedOne = (res: { status: number; body?: unknown }, what: string) => {
    if (res.status !== 409 || codeOf(res) !== AWAITING || !names(res)) wrong.push(`${what} of the marked invoice's voucher answered ${brief(res)}, expected 409 ${AWAITING} with the invoice number`);
  };
  const batch = await h.post('/api/accounting/vouchers/batch-approve', { ids });
  const body = batch.body as { approvedCount?: number; refused?: Array<{ id: number }> };
  if (batch.status !== 200 || body.approvedCount !== 2 || body.refused?.length !== 1 || body.refused[0].id !== ids[2] || !names(batch)) {
    wrong.push(`approving the three vouchers answered ${brief(batch)}, expected two approved and the third refused with its invoice number`);
  }
  refusedOne(await h.put(`/api/accounting/vouchers/${ids[2]}/status`, { status: 'approved' }), 'approving');
  refusedOne(await h.put(`/api/accounting/vouchers/${ids[2]}/status`, { status: 'permanent' }), 'making permanent');
  refusedOne(await h.post(`/api/accounting/vouchers/${ids[2]}/finalize`, {}), 'finalizing');
  const batchFinal = await h.post('/api/accounting/vouchers/batch-finalize', { ids });
  if ((batchFinal.body as { finalizedCount?: number }).finalizedCount !== 2 || !names(batchFinal)) wrong.push(`finalizing the three vouchers answered ${brief(batchFinal)}, expected two and the third refused with its invoice number`);
  const started = await h.start({ workflowCode: 'JOURNAL_VOUCHER_WORKFLOW', entityType: 'journal_voucher', entityId: ids[2] });
  if (started.status !== 200) throw new Error(`setup: the voucher workflow answered ${brief(started)}`);
  const instance = Number(started.body.data?.id);
  const step = await h.walk(instance, ['approve_voucher'], h.admin);
  if (step[0] !== 409) wrong.push(`the workflow step answered ${step.join()}, expected 409`);
  const state = (await voucherOf(h, marked)).status;
  if (state !== 'draft') wrong.push(`the refused voucher is ${state}, expected draft`);
  const listed = await h.get(`/api/accounting/vouchers/${ids[2]}`);
  if ((listed.body as { awaitingInvoice?: string }).awaitingInvoice !== number) wrong.push(`the voucher reads ${brief(listed)}, expected awaitingInvoice ${number}`);
  if (await footprint(h, customer.id, [marked]) !== before) wrong.push('the refusals moved a number');

  const approved = await approval(h, marked, false, 'با مشتری نهایی شد');
  if (approved.status !== 200) wrong.push(`the approval of the invoice answered ${brief(approved)}, expected 200`);
  if ((await voucherOf(h, marked)).status !== 'draft') wrong.push('approving the invoice approved its voucher');
  if (await footprint(h, customer.id, [marked]) !== before) wrong.push('the approval of the invoice moved a number');
  const after = await h.walk(instance, ['approve_voucher'], h.admin);
  if (after[0] !== 200 || (await voucherOf(h, marked)).status !== 'approved') wrong.push(`after the approval the workflow step answered ${after.join()} and left the voucher ${(await voucherOf(h, marked)).status}`);
  const [record] = await h.q('SELECT reason, approval_note, approved_at FROM invoice_approvals WHERE document_id = $1', [marked]);
  if (record?.reason !== reason || record.approval_note !== 'با مشتری نهایی شد' || !record.approved_at) wrong.push(`the record reads ${JSON.stringify(record)}`);
  return 'two vouchers were approved, the third waited on every path for its invoice, and nothing but the approval changed';
}

async function markCase(h: Harness, wrong: string[]): Promise<string> {
  const f = await fixture(h);
  const item = await f.item(30, 1_000);
  const line = [{ itemId: item, quantity: 2, unit_price: 5_000, location: f.wh }];
  const { id: partyId, name } = await createTestCustomer({ partyType: 'customer' });
  const invoice = await created(h, f.doc('invoice', 'final', line, { vatPercent: 10, partyId, buyer_name: name }));
  const before = await footprint(h, partyId, [invoice]);
  const url = `/api/documents/${invoice}/approval`;
  const opened = await docVersion(h, invoice);

  const outsider = await h.sessionWith(['documents.view', 'documents.edit', 'documents.create', 'accounting.vouchers_approve']);
  for (const awaiting of [true, false]) {
    const res = await h.put(url, { awaiting, version: opened }, outsider);
    if (res.status !== 403) wrong.push(`a user without documents.finalize (${awaiting}) answered ${brief(res)}, expected 403`);
  }
  if ((await h.put(url, { awaiting: true })).status !== 400) wrong.push('a mark without the version was taken');
  if ((await h.put(url, { awaiting: true, version: opened, text: 'x'.repeat(501) })).status !== 400) wrong.push('a reason of 501 characters was taken');

  const holder = await h.sessionWith(['documents.view', 'documents.finalize']);
  const marked = await h.put(url, { awaiting: true, version: opened, text: '  قیمت از مشتری پرسیده شود ' }, holder);
  const answer = marked.body as { awaiting?: boolean; version?: number };
  if (marked.status !== 200 || answer.awaiting !== true || answer.version !== opened + 1 || await docVersion(h, invoice) !== opened + 1) wrong.push(`the mark answered ${brief(marked)}, expected 200 and version ${opened + 1}`);
  const stale = await h.put(url, { awaiting: false, version: opened }, holder);
  if (stale.status !== 409 || codeOf(stale) !== 'OCC_CONFLICT') wrong.push(`an approval over an old version answered ${brief(stale)}, expected 409 OCC_CONFLICT`);
  const again = await approval(h, invoice, true, 'دلیل دیگر', holder);
  if (again.status !== 200 || await docVersion(h, invoice) !== opened + 1) wrong.push(`a second mark answered ${brief(again)} with version ${await docVersion(h, invoice)}, expected 200 and no change`);

  const other = await created(h, f.doc('invoice', 'final', line));
  const listed = async (query: string) => ((await h.get(`/api/documents?limit=100&${query}`)).body as { data?: Array<{ id: number; awaitingApproval?: { reason: string } | null }> }).data ?? [];
  const waiting = await listed('awaitingApproval=true');
  if (!waiting.some(d => d.id === invoice) || waiting.some(d => d.id === other || !d.awaitingApproval) || waiting.find(d => d.id === invoice)?.awaitingApproval?.reason !== 'قیمت از مشتری پرسیده شود') wrong.push(`the filter lists ${JSON.stringify(waiting.map(d => [d.id, d.awaitingApproval]))}, expected ${invoice} and not ${other}`);
  if ((await listed('type=invoice')).find(d => d.id === other)?.awaitingApproval !== null) wrong.push('the list does not say an unmarked invoice is unmarked');
  const voucherList = (await h.get('/api/accounting/vouchers?limit=50')).body as { data?: Array<{ id: number; awaitingInvoice?: string | null }> };
  const own = await voucherOf(h, invoice);
  if (!voucherList.data?.find(v => v.id === own.id)?.awaitingInvoice) wrong.push('the voucher list does not show the mark');
  if (await footprint(h, partyId, [invoice]) !== before) wrong.push('the mark moved a number');

  // marked twice in its life: both stay in its record
  if ((await approval(h, invoice, false, undefined, holder)).status !== 200) wrong.push('the approval was refused');
  if ((await approval(h, invoice, false, 'دوباره', holder)).status !== 200) wrong.push('a repeated approval was refused');
  if ((await approval(h, invoice, true, 'دوباره', holder)).status !== 200) wrong.push('a second mark after the approval was refused');
  if ((await approval(h, invoice, false, 'تمام', holder)).status !== 200) wrong.push('the second approval was refused');
  const record = (await h.get(`/api/documents/${invoice}`)).body as { awaitingApproval?: unknown; approvals?: Array<Record<string, unknown>> };
  const told = record.approvals?.map(a => [a.reason, a.approvalNote, Boolean(a.markedByName && a.approvedByName) && [a.markedAt, a.approvedAt].every(at => Math.abs(Date.parse(String(at)) - Date.now()) < 600_000 && /Z$/.test(String(at)))]);
  if (record.awaitingApproval !== null || JSON.stringify(told) !== JSON.stringify([['قیمت از مشتری پرسیده شود', '', true], ['دوباره', 'تمام', true]])) wrong.push(`the record reads ${JSON.stringify(record.approvals)}`);
  const audits = await h.q(`SELECT id FROM activity_logs WHERE action = 'UPDATE' AND entity_id = $1 AND details::text LIKE '%awaitingApproval%'`, [String(invoice)]);
  if (audits.length !== 4) wrong.push(`${audits.length} activity rows for two marks and two approvals, expected 4`);
  if (await footprint(h, partyId, [invoice]) !== before) wrong.push('the approvals moved a number');

  const approvedVoucher = await h.put(`/api/accounting/vouchers/${own.id}/status`, { status: 'approved' });
  if (approvedVoucher.status !== 200) wrong.push(`the voucher of the approved invoice answered ${brief(approvedVoucher)}, expected 200`);
  const late = await approval(h, invoice, true);
  if (late.status !== 409 || codeOf(late) !== 'INVOICE_VOUCHER_APPROVED') wrong.push(`a mark over an approved voucher answered ${brief(late)}, expected 409 INVOICE_VOUCHER_APPROVED`);

  // a voucher from before `source_document_id` is still the invoice's own
  const legacy = await created(h, f.doc('invoice', 'final', line));
  const legacyVoucher = (await voucherOf(h, legacy)).id;
  await h.q('UPDATE journal_vouchers SET source_document_id = NULL WHERE id = $1', [legacyVoucher]);
  if ((await approval(h, legacy, true)).status !== 200) wrong.push('the invoice with an old voucher was not marked');
  const held = await h.put(`/api/accounting/vouchers/${legacyVoucher}/status`, { status: 'approved' });
  if (held.status !== 409 || codeOf(held) !== AWAITING) wrong.push(`the old voucher of a marked invoice answered ${brief(held)}, expected 409 ${AWAITING}`);
  await approval(h, legacy, false);
  await h.put(`/api/accounting/vouchers/${legacyVoucher}/status`, { status: 'approved' });
  const lateLegacy = await approval(h, legacy, true);
  if (lateLegacy.status !== 409 || codeOf(lateLegacy) !== 'INVOICE_VOUCHER_APPROVED') wrong.push(`a mark over an approved old voucher answered ${brief(lateLegacy)}, expected 409 INVOICE_VOUCHER_APPROVED`);

  const reversed = await h.post(`/api/accounting/vouchers/${legacyVoucher}/reverse`, { reason: 'Entered twice' });
  const afterReversal = await approval(h, legacy, true);
  if (reversed.status >= 300 || afterReversal.status !== 200) wrong.push(`after its old voucher was reversed (${brief(reversed)}) the mark answered ${brief(afterReversal)}, expected 200`);

  const proforma = await created(h, f.doc('invoice', 'proforma', line));
  const purchase = await created(h, f.doc('receipt', 'final', line));
  for (const [id, what] of [[proforma, 'a proforma'], [purchase, 'a purchase']] as const) {
    const res = await approval(h, id, true);
    if (res.status !== 422 || codeOf(res) !== 'INVOICE_APPROVAL_FINAL_ONLY') wrong.push(`${what} answered ${brief(res)}, expected 422 INVOICE_APPROVAL_FINAL_ONLY`);
  }

  // a marked invoice is voided like any other, and its mark goes with it
  if ((await approval(h, other, true)).status !== 200) wrong.push('the other invoice was not marked');
  const voided = await h.del(`/api/documents/${other}`);
  if (voided.status !== 200 || (await listed('awaitingApproval=true')).some(d => d.id === other)) wrong.push(`voiding a marked invoice answered ${brief(voided)}, expected 200 and out of the list`);
  return 'the mark and the approval follow the version, the permission and the voucher, and stay in the record of the invoice';
}

async function raceCase(h: Harness, wrong: string[]): Promise<string> {
  const f = await fixture(h);
  const item = await f.item(30, 1_000);
  const seen = new Set<string>();
  for (let round = 0; round < 4; round += 1) {
    const invoice = await created(h, f.doc('invoice', 'final', [{ itemId: item, quantity: 1, unit_price: 5_000, location: f.wh }]));
    const voucher = await voucherOf(h, invoice);
    const version = await docVersion(h, invoice);
    const [mark, approve] = await Promise.all([
      h.put(`/api/documents/${invoice}/approval`, { awaiting: true, version }),
      round % 2 ? h.post('/api/accounting/vouchers/batch-approve', { ids: [voucher.id] }) : h.put(`/api/accounting/vouchers/${voucher.id}/status`, { status: 'approved' }),
    ]);
    const open = (await h.q('SELECT id FROM invoice_approvals WHERE document_id = $1 AND approved_at IS NULL', [invoice])).length;
    const { status } = await voucherOf(h, invoice);
    seen.add(`${open} ${status}`);
    if (!((open === 1 && status === 'draft') || (open === 0 && status === 'approved'))) wrong.push(`round ${round}: ${open} open marks and a ${status} voucher (mark ${brief(mark)}, approval ${brief(approve)})`);
    if (mark.status >= 500 || approve.status >= 500) wrong.push(`round ${round}: a server error, ${brief(mark)} / ${brief(approve)}`);
  }
  return `every round ended in one of the two allowed states (${[...seen].join(', ')})`;
}
