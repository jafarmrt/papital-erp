import { eq } from 'drizzle-orm';
import { orm } from '../../db/drizzle.js';
import { customers, productionProjects, storefrontOrders } from '../../db/schema.js';
import { money } from '../../lib/money.js';
import type { TestCaseResult } from '../types.js';
import type { Harness, ShouldRun } from '../security/workflowTestHarness.js';
import { brief, docVersion, fixture } from './documentEntryTests.js';
import { runReservationCases } from './stockReservationTests.js';

/**
 * v12 (full review fixes, package 11): the production project of a sales document. The form names it on create and edit, a
 * recorded invoice is put on a project or taken off it, and no amount, stock or voucher moves with it. Through the real
 * Express routes.
 */
export async function runDocumentProjectLinkTests(shouldRun: ShouldRun): Promise<TestCaseResult[]> {
  return runReservationCases(shouldRun, [
    ['reg_document_project_link',
      'v12: a final invoice is put on a project and taken off it over the version it was read with; its amounts, stock and voucher stay, the change is in the activity log and `projectId=none` lists the ones without a project',
      ['documents', 'projects', 'package11', 'v12'], linkCase],
    ['reg_document_project_link_guards',
      'v12: the link refuses a stock document, a cancelled or missing project, an open site order\'s proforma and a user without documents.edit',
      ['documents', 'projects', 'package11', 'v12'], guardCase],
    ['reg_document_project_on_form',
      'v12: a proforma keeps the project of its form, changes and drops it with an edit, is still edited after its project was cancelled, and its lines do not use the project\'s reservation',
      ['documents', 'projects', 'package11', 'v12'], formCase],
    ['reg_document_project_delete',
      'v12: the refusal to delete a project with only sales documents asks to take them off it, not to void them, the delete then passes, and a new proforma is not left on a project being deleted',
      ['documents', 'projects', 'delete', 'package11', 'v12'], deleteCase],
  ]);
}

const DETACH = '«جدا کردن از پروژه»';
const VOID_THEM = 'سندها را باطل کنید';

let serial = 0;
const unique = (label: string) => `${label}-${Date.now().toString().slice(-6)}-${++serial}`;
const codeOf = (res: { body?: unknown }) => String((res.body as { code?: unknown } | undefined)?.code ?? '');

async function newProject(title = 'link project'): Promise<number> {
  const [row] = await orm.insert(productionProjects).values({ projectCode: unique('PRJ-LNK'), title: unique(title) } as never)
    .returning({ id: productionProjects.id });
  return row.id;
}

const cancel = (id: number) => orm.update(productionProjects).set({ status: 'cancelled' }).where(eq(productionProjects.id, id));

async function storedProject(h: Harness, docId: number): Promise<number | null> {
  const [row] = await h.q('SELECT project_id FROM documents WHERE id = $1', [docId]);
  return row?.project_id === null || row?.project_id === undefined ? null : Number(row.project_id);
}

export async function created(h: Harness, body: unknown): Promise<number> {
  const res = await h.post('/api/documents', body);
  const id = Number((res.body as { docId?: unknown })?.docId);
  if (res.status !== 200 || !Number.isInteger(id)) throw new Error(`setup: a document answered ${brief(res)}`);
  return id;
}

/** everything of an invoice the link may not move: its own amounts and date, its lines, its movements and its voucher rows */
export async function moneyAndStockOf(h: Harness, docId: number): Promise<string> {
  const doc = await h.q('SELECT ref_number, status, type, date, vat_amount, service_charge_amount, buyer_name, notes, party_id FROM documents WHERE id = $1', [docId]);
  const lines = await h.q('SELECT item_id, quantity, unit_price, discount, location FROM document_items WHERE document_id = $1 AND is_deleted = 0 ORDER BY id', [docId]);
  const moves = await h.q('SELECT item_id, type, quantity, unit_price, total_price FROM transactions WHERE document_id = $1 ORDER BY id', [docId]);
  const voucher = await h.q(
    `SELECT v.voucher_number, v.status, i.account_id, i.debit, i.credit, i.detailed_type, i.detailed_id FROM journal_vouchers v
     JOIN journal_voucher_items i ON i.voucher_id = v.id WHERE v.source_document_id = $1 ORDER BY v.id, i.id`, [docId]);
  if (moves.length === 0 || voucher.length === 0) throw new Error(`setup: the invoice has ${moves.length} movements and ${voucher.length} voucher rows`);
  return JSON.stringify({ doc, lines, moves, voucher });
}

async function linkCase(h: Harness, wrong: string[]): Promise<string> {
  const f = await fixture(h);
  const item = await f.item(20, 1_000);
  const project = await newProject();
  const invoice = await created(h, f.doc('invoice', 'final', [{ itemId: item, quantity: 2, unit_price: 5_000, location: f.wh }], { vatPercent: 10 }));
  const before = await moneyAndStockOf(h, invoice);
  const url = `/api/documents/${invoice}/project`;

  const listed = async (query: string) => ((await h.get(`/api/documents?types=invoice,proforma&limit=50&${query}`)).body as { data?: Array<{ id: number }> }).data?.some(d => d.id === invoice);
  if (!await listed('projectId=none')) wrong.push('projectId=none does not list the invoice without a project');

  const bare = await h.put(url, { projectId: project });
  if (bare.status !== 400) wrong.push(`a link without the version answered ${brief(bare)}, expected 400`);
  const opened = await docVersion(h, invoice);
  const linked = await h.put(url, { projectId: project, version: opened });
  if (linked.status !== 200 || (linked.body as { projectId?: number }).projectId !== project) wrong.push(`the link answered ${brief(linked)}, expected 200 with the project`);
  if ((linked.body as { version?: number }).version !== await docVersion(h, invoice)) wrong.push('the answer does not carry the stored version');
  if (await storedProject(h, invoice) !== project) wrong.push('the invoice was not put on the project');
  if (await listed('projectId=none')) wrong.push('projectId=none still lists the linked invoice');
  if (!await listed(`projectId=${project}`)) wrong.push('the list of the project does not hold the linked invoice');

  const detail = (await h.get(`/api/documents/${invoice}`)).body as { projectId?: number; projectTitle?: string; projectCode?: string };
  if (detail.projectId !== project || !detail.projectTitle?.startsWith('link project') || !detail.projectCode?.startsWith('PRJ-LNK')) wrong.push(`the document does not name its project: ${JSON.stringify([detail.projectId, detail.projectTitle, detail.projectCode])}`);

  const stale = await h.put(url, { projectId: null, version: opened });
  if (stale.status !== 409 || codeOf(stale) !== 'OCC_CONFLICT') wrong.push(`a link over an old version answered ${brief(stale)}, expected 409 OCC_CONFLICT`);
  if (await storedProject(h, invoice) !== project) wrong.push('the refused change was saved');

  const versionNow = await docVersion(h, invoice);
  const same = await h.put(url, { projectId: project, version: versionNow });
  if (same.status !== 200 || await docVersion(h, invoice) !== versionNow) wrong.push(`the same project again answered ${brief(same)} and version ${await docVersion(h, invoice)}, expected 200 and no change`);
  const off = await h.put(url, { projectId: null, version: versionNow });
  if (off.status !== 200 || await storedProject(h, invoice) !== null) wrong.push(`taking it off answered ${brief(off)}, expected 200 and no project`);

  if (await moneyAndStockOf(h, invoice) !== before) wrong.push('the link moved an amount, a movement or a voucher row of the invoice');
  if (await f.stock(item) !== 18) wrong.push(`the stock is ${await f.stock(item)}, expected 18`);
  const audits = await h.q(`SELECT details FROM activity_logs WHERE action = 'UPDATE' AND entity_id = $1 AND details::text LIKE '%projectId%' ORDER BY id`, [String(invoice)]);
  if (audits.length !== 2) wrong.push(`${audits.length} activity rows for one link and one unlink, expected 2`);
  return 'a final invoice went on a project and off it, over its version, with its amounts, stock and voucher as they were';
}

async function siteProforma(docId: number): Promise<void> {
  const [customer] = await orm.insert(customers).values({ name: unique('link buyer') } as never).returning({ id: customers.id });
  await orm.insert(storefrontOrders).values({
    orderNumber: `97${String(Date.now()).slice(-6)}`, accessSalt: 'a'.repeat(32), requestKey: unique('project-link'), requestHash: 'b'.repeat(64), documentId: docId, customerId: customer.id,
    status: 'awaiting_payment', recipientName: 'buyer', phone: '09120000000', phoneKey: '9120000000', province: 'Tehran', city: 'Tehran', address: 'a test address', postalCode: '1111111111',
    shippingMethodCode: 'post', shippingMethodTitle: 'post', itemsAmount: money(1_000), payableAmount: money(1_000), reserveUntil: new Date(Date.now() + 3_600_000).toISOString(),
  } as never);
}

async function guardCase(h: Harness, wrong: string[]): Promise<string> {
  const f = await fixture(h);
  const item = await f.item(30, 1_000);
  const line = [{ itemId: item, quantity: 1, unit_price: 5_000, location: f.wh }];
  const [open, other, cancelled] = [await newProject(), await newProject(), await newProject()];
  const invoice = await created(h, f.doc('invoice', 'final', line));
  const remittance = await created(h, f.doc('remittance', 'final', [{ ...line[0], unit_price: 0 }], { projectId: open }));
  const site = await created(h, f.doc('invoice', 'proforma', line));
  await cancel(cancelled);
  await siteProforma(site);

  const expectRefusal = async (docId: number, projectId: number | null, status: number, code: string, what: string) => {
    const was = await storedProject(h, docId);
    const res = await h.put(`/api/documents/${docId}/project`, { projectId, version: await docVersion(h, docId) });
    if (res.status !== status || (code && codeOf(res) !== code)) wrong.push(`${what} answered ${brief(res)}, expected ${status} ${code}`);
    if (await storedProject(h, docId) !== was) wrong.push(`${what} was saved`);
  };
  await expectRefusal(remittance, other, 422, 'DOCUMENT_PROJECT_SALES_ONLY', 'moving a remittance to another project');
  await expectRefusal(remittance, null, 422, 'DOCUMENT_PROJECT_SALES_ONLY', 'taking a remittance off its project');
  await expectRefusal(invoice, cancelled, 422, 'PROJECT_CANCELLED', 'a link to a cancelled project');
  await expectRefusal(invoice, 2_000_000_000, 404, '', 'a link to a missing project');
  await expectRefusal(site, open, 409, 'DOCUMENT_SITE_ORDER_OPEN', 'a link of an open site order\'s proforma');

  const reader = await h.sessionWith(['documents.view', 'documents.create']);
  const refused = await h.put(`/api/documents/${invoice}/project`, { projectId: open, version: await docVersion(h, invoice) }, reader);
  if (refused.status !== 403 || await storedProject(h, invoice) !== null) wrong.push(`a user without documents.edit answered ${brief(refused)}, expected 403`);
  const editor = await h.sessionWith(['documents.edit']);
  const taken = await h.put(`/api/documents/${invoice}/project`, { projectId: open, version: await docVersion(h, invoice) }, editor);
  if (taken.status !== 200) wrong.push(`a user with documents.edit answered ${brief(taken)}, expected 200`);
  const picks = await h.get('/api/projects/options', editor);
  if (picks.status !== 200) wrong.push(`the project pick list answered ${brief(picks)} to documents.edit, expected 200`);

  // an invoice on a project cancelled since still comes off it
  await cancel(open);
  const off = await h.put(`/api/documents/${invoice}/project`, { projectId: null, version: await docVersion(h, invoice) });
  if (off.status !== 200 || await storedProject(h, invoice) !== null) wrong.push(`taking an invoice off a cancelled project answered ${brief(off)}, expected 200`);
  return 'a stock document, a cancelled or missing project, an open site order and a user without the permission are refused; an invoice still leaves a cancelled project';
}

/** Taking a sales document off is enough to delete its project, and the refusal says so instead of asking for a void */
async function deleteCase(h: Harness, wrong: string[]): Promise<string> {
  const f = await fixture(h);
  const item = await f.item(10, 1_000);
  const line = [{ itemId: item, quantity: 1, unit_price: 5_000, location: f.wh }];
  const project = await newProject();
  const invoice = await created(h, f.doc('invoice', 'final', line, { projectId: project }));
  const refused = await h.del(`/api/projects/${project}`);
  const text = JSON.stringify(refused.body);
  if (refused.status !== 409 || codeOf(refused) !== 'PROJECT_HAS_LEDGER_ITEMS') wrong.push(`deleting a project with an invoice answered ${brief(refused)}, expected 409 PROJECT_HAS_LEDGER_ITEMS`);
  if (!text.includes(DETACH) || text.includes(VOID_THEM)) wrong.push(`the refusal of a project with only an invoice reads ${text}`);

  const stock = await newProject();
  await created(h, f.doc('remittance', 'final', [{ ...line[0], unit_price: 0 }], { projectId: stock }));
  const stockText = JSON.stringify((await h.del(`/api/projects/${stock}`)).body);
  if (stockText.includes(DETACH) || !stockText.includes(VOID_THEM)) wrong.push(`the refusal of a project with only a remittance reads ${stockText}`);

  // an expense booked on the project is voided even when the rest are invoices
  const spent = await newProject();
  await created(h, f.doc('invoice', 'proforma', line, { projectId: spent }));
  await h.q(`WITH v AS (INSERT INTO journal_vouchers (voucher_number, date, description, status, voucher_type) VALUES ($2, $3, 'link expense', 'draft', 'general') RETURNING id),
    a AS (SELECT id FROM accounts WHERE code = '7001' LIMIT 1)
    INSERT INTO journal_voucher_items (voucher_id, account_id, debit, credit, detailed_type, detailed_id) SELECT v.id, a.id, 9000, 0, 'project', $1 FROM v, a`, [spent, 900_000 + serial, f.today]);
  const spentText = JSON.stringify((await h.del(`/api/projects/${spent}`)).body);
  if (!spentText.includes(DETACH) || !spentText.includes(VOID_THEM)) wrong.push(`the refusal of a project with an invoice and an expense reads ${spentText}`);

  const off = await h.put(`/api/documents/${invoice}/project`, { projectId: null, version: await docVersion(h, invoice) });
  const deleted = await h.del(`/api/projects/${project}`);
  if (off.status !== 200 || deleted.status !== 200) wrong.push(`after the unlink (${off.status}) the delete answered ${brief(deleted)}, expected 200`);

  // a new proforma waits for a delete of its project that is under way, and is then refused
  const going = await newProject();
  let racing: ReturnType<Harness['post']> | null = null;
  await orm.transaction(async (tx) => {
    await tx.update(productionProjects).set({ isDeleted: 1 }).where(eq(productionProjects.id, going));
    racing = Promise.resolve(h.post('/api/documents', f.doc('invoice', 'proforma', line, { projectId: going })));
    await new Promise(resolve => setTimeout(resolve, 400));
  });
  const late = await racing!;
  if (late.status !== 404) wrong.push(`a proforma of a project being deleted answered ${brief(late)}, expected 404`);
  return 'a project with only sales documents is deleted once they are taken off it; a proforma is never left on a deleted project';
}

async function formCase(h: Harness, wrong: string[]): Promise<string> {
  const f = await fixture(h);
  const item = await f.item(10, 1_000);
  const line = [{ itemId: item, quantity: 2, unit_price: 5_000, location: f.wh }];
  const [first, second] = [await newProject(), await newProject()];
  const proforma = await created(h, f.doc('invoice', 'proforma', line, { projectId: first }));
  if (await storedProject(h, proforma) !== first) wrong.push('the proforma was saved without the project of its form');

  const edit = async (extra: Record<string, unknown>) => h.put(`/api/documents/${proforma}`, { ...f.doc('invoice', 'proforma', line), version: await docVersion(h, proforma), ...extra });
  const kept = await edit({});
  if (kept.status !== 200 || await storedProject(h, proforma) !== first) wrong.push(`an edit that does not name a project answered ${brief(kept)} and left project ${await storedProject(h, proforma)}, expected ${first}`);
  const moved = await edit({ projectId: second });
  if (moved.status !== 200 || await storedProject(h, proforma) !== second) wrong.push(`an edit to another project answered ${brief(moved)} and left ${await storedProject(h, proforma)}, expected ${second}`);

  await cancel(second);
  const afterCancel = await edit({ projectId: second, notes: 'after the cancel' });
  if (afterCancel.status !== 200) wrong.push(`an edit of a proforma whose project was cancelled since answered ${brief(afterCancel)}, expected 200`);
  await cancel(first);
  const toCancelled = await edit({ projectId: first });
  if (toCancelled.status !== 422 || codeOf(toCancelled) !== 'PROJECT_CANCELLED') wrong.push(`an edit to a cancelled project answered ${brief(toCancelled)}, expected 422 PROJECT_CANCELLED`);
  const dropped = await edit({ projectId: null });
  if (dropped.status !== 200 || await storedProject(h, proforma) !== null) wrong.push(`an edit without a project answered ${brief(dropped)} and left ${await storedProject(h, proforma)}, expected none`);

  const draft = await created(h, f.doc('remittance', 'draft', [{ ...line[0], unit_price: 0 }]));
  const target = await newProject();
  const stockEdit = await h.put(`/api/documents/${draft}`, { ...f.doc('remittance', 'draft', [{ ...line[0], unit_price: 0 }]), version: await docVersion(h, draft), projectId: target });
  if (stockEdit.status !== 422 || codeOf(stockEdit) !== 'DOCUMENT_PROJECT_SALES_ONLY') wrong.push(`an edit that moves a draft remittance to a project answered ${brief(stockEdit)}, expected 422 DOCUMENT_PROJECT_SALES_ONLY`);

  // the reservation of the project is not free stock for its own invoice, at the gate and in the approver's window alike
  const reserving = await newProject();
  await h.q(`UPDATE production_projects SET inventory_control = $2::jsonb WHERE id = $1`, [reserving, JSON.stringify({ isFinalized: true, reservedItems: [{ itemId: item, reservedQty: 4 }] })]);
  const { documentLineStock } = await import('../../services/documents/documentSellableGate.js');
  const own = await created(h, f.doc('invoice', 'proforma', line, { projectId: reserving }));
  const plain = await created(h, f.doc('invoice', 'proforma', line));
  const [ownRow] = await documentLineStock(orm, own);
  const [plainRow] = await documentLineStock(orm, plain);
  // stock 10, 4 kept for the project and 2 by each of the other two proformas
  if (ownRow?.sellable !== 2 || plainRow?.sellable !== 2) wrong.push(`the approver's window shows ${ownRow?.sellable} sellable for the project's invoice and ${plainRow?.sellable} for another, expected 2 for both`);
  return 'the project of the form is saved, changed and dropped by an edit, survives a later cancel, and gives the invoice no share of the project\'s reservation';
}
