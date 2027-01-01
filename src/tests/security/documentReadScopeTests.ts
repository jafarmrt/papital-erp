import { toEnglishDigits } from '../../utils/persianNumber.js';
import { orm } from '../../db/drizzle.js';
import { TestCaseResult } from '../types.js';
import { runCase, type ShouldRun } from './workflowTestHarness.js';

/**
 * v12: the documents, their print and list, the return sheet and the search answer by one table of keys
 * (`documentsForReader` in `src/services/documents/documentReadScope.ts`), through the real routes with real sign-ins.
 */

const PRICE = 48_619;
const QUANTITY = 7;
const TOTAL = PRICE * QUANTITY;
/** what one payment puts on a document beside others */
const PART = 61_283;

/** numbers of a document that are no amount: whose it is, how much of what, and which day */
const NOT_AMOUNTS = new Set([
  'id', 'document_id', 'item_id', 'partyId', 'createdById', 'version', 'refFiscalYear', 'refNumber', 'ref_number', 'paperNumber', 'quantity', 'totalQuantity', 'itemsCount', 'discountPercent', 'sellerPersonnelId', 'system_stock', 'variance', 'isDeleted', 'voidCountedOnline',
]);

/** every number of an answer with its key, a number written as text too */
function numbersIn(value: unknown, key = ''): Array<[string, unknown]> {
  if (Array.isArray(value)) return value.flatMap(v => numbersIn(v, key));
  if (value !== null && typeof value === 'object') return Object.entries(value).flatMap(([k, v]) => numbersIn(v, k));
  const isNumber = typeof value === 'number' || (typeof value === 'string' && /^-?\d+(\.\d+)?$/.test(value));
  return isNumber ? [[key, value]] : [];
}

export async function runDocumentReadScopeTests(shouldRun: ShouldRun): Promise<TestCaseResult[]> {
  const results: TestCaseResult[] = [];

  if (shouldRun('sec_document_read_scope_v12', 'security', 'documents', 'permissions')) {
    await runCase(results, {
      id: 'sec_document_read_scope_v12',
      name: 'v12: every reading of a document follows the same keys as the item lists',
      details: 'list, whole list, record, record by number, return sheet, search by number and the edit, for four kinds of role and every document type',
    }, async (h, wrong) => {
      const { createTestItem, createTestWorkflow, testSupplier } = await import('../fixtures/factories.js');
      const { businessTodayIsoDate } = await import('../../lib/businessClock.js');
      const { getDefaultWarehouseCode } = await import('../../services/inventory/warehouseResolver.js');
      const { draftSalesDocument } = await import('./workflowTestHarness.js');
      const wh = String(await getDefaultWarehouseCode(orm));
      const today = await businessTodayIsoDate();
      const item = await createTestItem({ type: 'product', stocks: { [wh]: 100 }, weightedAverageCost: 10_000, code: `DRS-${h.tag}` } as never);
      const party = await testSupplier(`طرف ${h.tag}`, 'both');
      const record = async (docType: string, extra: Record<string, unknown> = {}) => {
        const res = await h.post('/api/documents', {
          docType, status: 'final', refNumber: 'auto', date: today, buyer_name: party,
          items: [{ itemId: item.id, quantity: QUANTITY, unit_price: PRICE, location: wh }], ...extra,
        });
        if (res.status !== 200) throw new Error(`recording ${docType} returned ${res.status}: ${JSON.stringify(res.body).slice(0, 160)}`);
        return Number(res.body?.docId);
      };
      const paid = (id: number, amount: number, currency: string) => h.q(
        `INSERT INTO treasury_transactions (transaction_number, type, method, amount, currency, date, status, document_id, party_name) VALUES ($1, 'payment', 'cash', $2, $3, $4, 'completed', $5, $6)`,
        [`DRS-${h.tag}-${id}`, amount, currency, today, id, party]);
      const receipt = await record('receipt', { inOut: 'in' });
      const waste = await record('waste', { inOut: 'out' });
      const draftReceipt = await record('receipt', { inOut: 'in', status: 'draft' });
      const invoice = await record('invoice');
      const back = await h.post('/api/documents', {
        docType: 'purchase_return', status: 'final', refNumber: 'auto', date: today, returnOfDocumentId: receipt,
        items: [{ itemId: item.id, quantity: 1, location: wh }],
      });
      if (back.status !== 200) throw new Error(`recording the return gave ${back.status}: ${JSON.stringify(back.body).slice(0, 160)}`);
      // a dollar receipt with a figure in every amount field, whose type then goes through the others
      const typed = await record('receipt', {
        inOut: 'in', currency: 'USD', exchangeRate: 713_531,
        items: [{ itemId: item.id, quantity: QUANTITY, unit_price: 31.25, discount: 11, location: wh }],
      });
      await h.q(`UPDATE documents SET service_charge_amount = 13, vat_percent = 9, vat_amount = 17 WHERE id = $1`, [typed]);
      await h.q(`INSERT INTO purchase_corrections (document_id, date, reason, currency, exchange_rate, amount, goods_rial, stock_rial) VALUES ($1, $2, 'آزمون', 'USD', 713531, 19, 0, 0)`, [typed, today]);
      await paid(typed, 23, 'USD');
      const costDocuments = [receipt, waste, draftReceipt, Number(back.body?.docId)];

      /** the figures of the documents in an answer: the price, its total and their parts */
      const figures = (body: unknown) => {
        const text = JSON.stringify(body);
        return [PRICE, TOTAL, TOTAL - PRICE].filter(n => new RegExp(`(?<!\\d)${n}(?!\\d)`).test(text));
      };
      type Session = Awaited<ReturnType<typeof h.sessionWith>>;
      const listed = async (url: string, session: Session) => {
        const res = await h.get(url, session);
        if (res.status !== 200) throw new Error(`${url} returned ${res.status}`);
        return (Array.isArray(res.body) ? res.body : res.body?.data ?? []) as Array<{ id: number; items?: unknown[]; amountsHidden?: boolean }>;
      };
      const check = async (label: string, session: Session, seesCosts: boolean, listsDocuments = true) => {
        const answers: Array<[string, unknown, boolean]> = [];
        for (const id of [...costDocuments, invoice]) {
          const res = await h.get(`/api/documents/${id}`, session);
          if (res.status !== 200) { wrong.push(`${label}: document ${id} returned ${res.status}`); continue; }
          if (!(res.body?.items?.length > 0) || Number(res.body.items[0].quantity) <= 0) wrong.push(`${label}: document ${id} came without its goods and quantities`);
          answers.push([`document ${id}`, res.body, seesCosts || id === invoice]);
        }
        const [{ ref }] = await h.q('SELECT ref_number AS ref FROM documents WHERE id = $1', [receipt]);
        answers.push(['by number', (await h.get(`/api/documents/by-ref/${encodeURIComponent(String(ref))}?type=receipt`, session)).body, seesCosts]);
        const sheet = await h.get(`/api/documents/${receipt}/purchase-return`, session);
        if (sheet.status !== 200 || Number(sheet.body?.goods?.[0]?.received) !== QUANTITY) wrong.push(`${label}: the return sheet gave ${sheet.status} without the quantity`);
        answers.push(['return sheet', sheet.body, seesCosts]);
        if (listsDocuments) {
          for (const url of ['/api/documents?limit=200', '/api/documents?export=true', '/api/documents?type=receipt&limit=200']) {
            const rows = await listed(url, session);
            for (const id of url.includes('type=') ? [receipt] : [...costDocuments, invoice]) {
              const row = rows.find(r => r.id === id);
              if (!row) wrong.push(`${label}: ${url} lacks document ${id}`);
              else answers.push([`${url} row ${id}`, row, seesCosts || id === invoice]);
            }
          }
          const found = await h.get(`/api/global-search?q=${TOTAL}`, session);
          const ids = ((found.body?.documents ?? []) as Array<{ id: number }>).map(d => d.id);
          if (!ids.includes(invoice)) wrong.push(`${label}: search did not find the invoice by its number`);
          if (ids.some(id => costDocuments.includes(id)) !== seesCosts) wrong.push(`${label}: search answered ${JSON.stringify(ids)} for the other documents`);
        }
        for (const [where, body, expected] of answers) {
          const shown = figures(body);
          if (expected !== shown.length > 0) wrong.push(`${label}: ${where} shows [${shown.join(', ')}]`);
          if (Boolean((body as { amountsHidden?: boolean })?.amountsHidden) === expected) wrong.push(`${label}: ${where} has the wrong mark`);
        }
      };

      const reader = await h.sessionWith(['documents.view']);
      await check('documents.view', reader, false);
      await check('documents.view with treasury', await h.sessionWith(['documents.view', 'accounting.treasury']), false);
      await check('workflow.view', await h.sessionWith(['workflow.view']), false, false);
      await check('documents.view with products.view', await h.sessionWith(['documents.view', 'products.view']), true);

      // every type that is not a sale: no number is left but the ones that are no amount, so a new amount field fails here
      const full = (await h.get(`/api/documents/${typed}`)).body as Record<string, unknown>;
      const empty = ['totalAmount', 'grossAmount', 'totalDiscount', 'vatAmount', 'vatPercent', 'serviceChargeAmount', 'exchangeRate', 'payableAmount', 'paidAmount', 'correctedAmount', 'remainingAmount']
        .filter(key => !Number(full[key]));
      if (empty.length > 0) wrong.push(`the full receipt has nothing in ${empty.join(', ')}`);
      for (const type of ['receipt', 'production_receipt', 'purchase', 'purchase_return', 'remittance', 'waste', 'conversion', 'transfer', 'audit']) {
        await h.q(`UPDATE documents SET type = $2, conversion_extra_cost = CASE WHEN $2 = 'conversion' THEN 29 ELSE 0 END WHERE id = $1`, [typed, type]);
        const one = (await h.get(`/api/documents/${typed}`, reader)).body;
        const inList = (await listed('/api/documents?export=true', reader)).find(r => r.id === typed);
        for (const [where, body] of [['record', one], ['list', inList]] as const) {
          const left = numbersIn(body).filter(([key]) => !NOT_AMOUNTS.has(key));
          if (!body || left.length > 0) wrong.push(`type ${type}: the ${where} shows ${JSON.stringify(left)}`);
        }
      }
      await h.q(`UPDATE documents SET type = 'receipt', conversion_extra_cost = 0 WHERE id = $1`, [typed]);

      // what a write answers and why it is refused name the document, not its figures
      const said = (what: string, res: { status: number; body?: unknown }, status: number, code?: string, figure?: number) => {
        const body = (res.body ?? {}) as { code?: string };
        if (res.status !== status || (code && body.code !== code)) wrong.push(`${what} gave ${res.status} ${String(body.code)}`);
        // the codes of this run and the request ids are no figures
        const text = toEnglishDigits(JSON.stringify(body)).replace(/DRS-[\w-]*|(req|corr)_[\da-f-]+/g, '').replace(/(?<=\d)[٬,](?=\d{3}(?!\d))/g, '');
        const shown = [PRICE, TOTAL, PART, 713_531, 90_001].filter(n => new RegExp(`(?<!\\d)${n}(?!\\d)`).test(text));
        if (figure === undefined ? shown.length > 0 : !shown.includes(figure)) wrong.push(`${what} says [${shown.join(', ')}]`);
      };
      const stockOut = await h.sessionWith(['warehouse.out']);
      const returned = (extra: Record<string, unknown>, of = receipt) => ({
        docType: 'purchase_return', status: 'final', refNumber: 'auto', date: today, returnOfDocumentId: of, items: [{ itemId: item.id, quantity: 1, location: wh, unit_price: 1 }], ...extra,
      });
      said('a return with another price', await h.post('/api/documents', returned({}), stockOut), 422, 'PURCHASE_RETURN_TERMS');
      said('a return with another rate', await h.post('/api/documents', returned({ currency: 'USD', exchangeRate: 5 }, typed), stockOut), 422, 'PURCHASE_RETURN_TERMS');
      const made = await createTestItem({ type: 'product', code: `DRS-M-${h.tag}`, name: `ساخته ${h.tag}` } as never);
      const conversion = { date: today, consumed: [{ itemId: item.id, quantity: 1, location: wh }], made: [{ itemId: made.id, quantity: 1, location: wh }], extraCost: 90_001 };
      const converted = await h.post('/api/documents/conversions', conversion, await h.sessionWith(['warehouse.in', 'warehouse.out']));
      said('a conversion', converted, 200);
      if ((converted.body as { totalCost?: unknown })?.totalCost !== undefined) wrong.push('the answer of a conversion has its cost');
      const heldItem = await createTestItem({ type: 'product', code: `DRS-V-${h.tag}`, name: `رسیده ${h.tag}` } as never);
      const held = await record('receipt', { inOut: 'in', items: [{ itemId: heldItem.id, quantity: QUANTITY, unit_price: PRICE, location: wh }] });
      await paid(held, TOTAL, 'IRR');
      said('the void of a paid receipt', await h.del(`/api/documents/${held}`, await h.sessionWith(['documents.void_stock'])), 409, 'DOCUMENT_HAS_TREASURY_ROWS');
      // its payment put on several documents counts by its part
      const [{ id: row }] = await h.q('UPDATE treasury_transactions SET document_id = NULL WHERE document_id = $1 RETURNING id', [held]);
      const part = (id: number) => h.q('INSERT INTO settlement_allocations (document_id, treasury_transaction_id, amount) VALUES ($1, $2, $3)', [id, row, PART]);
      await part(held);
      said('the void of a receipt paid in part', await h.del(`/api/documents/${held}`, await h.sessionWith(['documents.void_stock'])), 409, 'DOCUMENT_HAS_TREASURY_ROWS');
      const treasurer = await h.sessionWith(['documents.view', 'accounting.treasury']);
      for (const id of [held, typed]) {
        const { status, body } = await h.get(`/api/documents/${id}`, treasurer);
        const left = numbersIn(body).filter(([key]) => !NOT_AMOUNTS.has(key));
        if (status !== 200 || left.length > 0) wrong.push(`a treasury reader gets ${status} ${JSON.stringify(left)} of a receipt paid ${id === held ? 'in part' : 'by a payment of its own'}`);
      }
      const sold = await record('invoice');
      await part(sold);
      said('the void of an invoice paid in part', await h.del(`/api/documents/${sold}`), 409, 'DOCUMENT_HAS_TREASURY_ROWS', PART);
      const proforma = await record('invoice', { status: 'draft' });
      await h.q(`INSERT INTO treasury_transactions (transaction_number, type, method, amount, currency, date, status, document_id, party_name) VALUES ($1, 'receipt', 'cash', $2, 'IRR', $3, 'completed', $4, $5)`, [`DRS-S-${h.tag}`, TOTAL + PRICE, today, proforma, party]);
      await h.q(`UPDATE workflow_instances SET status = 'COMPLETED' WHERE entity_type = 'document' AND entity_id = $1`, [String(proforma)]);
      said('finalizing an invoice paid above its amount', await h.put(`/api/documents/${proforma}/finalize`, {}), 409, 'SETTLED_DOCUMENT_BELOW_SETTLED', TOTAL);

      // whoever sees the amounts finds these documents by them too: with the correction, and a conversion by what it made
      const seeker = await h.sessionWith(['documents.view', 'products.view']);
      const found = async (q: string) => (((await h.get(`/api/global-search?q=${encodeURIComponent(q)}`, seeker)).body?.documents ?? []) as Array<{ id: number }>).map(d => d.id);
      const convertedId = Number((converted.body as { documentId?: number })?.documentId);
      for (const [what, id] of [['corrected dollar receipt', typed], ['conversion', convertedId]] as const) {
        const { payableAmount } = (await h.get(`/api/documents/${id}`, seeker)).body as { payableAmount: number };
        if (!(await found(String(payableAmount))).includes(id)) wrong.push(`search did not find the ${what} by ${payableAmount}`);
      }

      // a list of conversions in the tests after this one holds theirs only
      const undone = await h.del(`/api/documents/${convertedId}`);
      if (undone.status !== 200 || (await listed('/api/documents?type=conversion&limit=5', seeker)).length > 0) wrong.push(`the void of the conversion gave ${undone.status} ${JSON.stringify(undone.body).slice(0, 160)}`);

      const prepaid = await record('receipt', { inOut: 'in', status: 'draft' });
      await paid(prepaid, TOTAL + PRICE, 'IRR');
      said('finalizing a receipt paid above its amount', await h.put(`/api/documents/${prepaid}/finalize`, {}, await h.sessionWith(['warehouse.in'])), 409, 'SETTLED_DOCUMENT_BELOW_SETTLED');

      // «سررسید گذشته» finds the documents whose payment state the reader sees
      await h.q(`UPDATE documents SET due_date = '2020-01-01' WHERE id = ANY($1::int[])`, [[receipt, invoice]]);
      const late = async (session: Session) => (await listed('/api/documents?overdue=true&limit=200', session)).map(r => r.id).filter(id => id === receipt || id === invoice).sort();
      if ((await late(reader)).join() !== String(invoice)) wrong.push(`the overdue list of documents.view is ${(await late(reader)).join()}`);
      if ((await late(await h.sessionWith(['documents.view', 'products.view']))).length !== 2) wrong.push('the overdue list with products.view lacks a document');

      // the workflow of such a document, its refused step and its inbox card, beside those of a sale
      const { definition, restore } = await createTestWorkflow({ definition: { entityType: 'document', code: `DRS_${h.tag}` } });
      try {
        await h.q(`UPDATE workflow_transitions SET rule_conditions_json = $2 WHERE workflow_definition_id = $1`, [definition.id, JSON.stringify({ matchType: 'ALL', rules: [{ field: 'totalAmount', operator: 'gt', value: 900_000_000 }] })]);
        const keys = ['workflow.view', 'workflow.approve', 'workflow.execute', 'documents.view'];
        const [signer, buyer] = [await h.sessionWith(keys), await h.sessionWith([...keys, 'products.view'])];
        const [purchase, sale] = [await record('receipt', { inOut: 'in', status: 'draft' }), await draftSalesDocument(h)];
        for (const [what, id, amount, session, sees] of [
          ['a receipt', purchase, TOTAL, signer, false], ['a receipt for products.view', purchase, TOTAL, buyer, true], ['a sale', sale, 5000, signer, true],
        ] as const) {
          await h.q(`UPDATE workflow_instances SET status = 'COMPLETED' WHERE entity_type = 'document' AND entity_id = $1`, [String(id)]);
          const started = await h.start({ workflowCode: definition.code, entityType: 'document', entityId: id });
          const instanceId = Number(started.body?.data?.id);
          if (!(instanceId > 0)) throw new Error(`starting the workflow of ${what} gave ${started.status}: ${JSON.stringify(started.body).slice(0, 160)}`);
          const wf = (await h.get(`/api/workflow/instance/document/${id}`, session)).body as { entityContext?: Record<string, unknown>; blockedTransitions?: Array<{ id: number; unmetConditions: string[] }> };
          if ((Number(wf.entityContext?.amount) === amount) !== sees) wrong.push(`the workflow of ${what} has the amount ${String(wf.entityContext?.amount)}`);
          const step = wf.blockedTransitions?.[0];
          const refusal = await h.post('/api/workflow/transition', { instanceId, transitionId: step?.id }, session);
          for (const [where, text] of [['blocked step', step?.unmetConditions.join()], ['refused step', JSON.stringify(refusal.body)]]) {
            const told = toEnglishDigits(String(text)).replace(/[٬,]/g, '');
            if (!told.includes('900000000')) wrong.push(`the ${where} of ${what} does not say its condition: ${told.slice(0, 200)}`);
            // the figure itself is said for a sale only
            if (told.includes(String(amount)) !== (id === sale)) wrong.push(`the ${where} of ${what} says ${told.slice(0, 200)}`);
          }
          const tasks = (await h.get(`/api/workflow/tasks/my-tasks?instanceId=${instanceId}`, session)).body as { data?: Array<{ amount?: number | null; amountsHidden?: boolean }> };
          const card = tasks.data?.[0];
          if (!card || (Number(card.amount) === amount) !== sees || Boolean(card.amountsHidden) === sees) wrong.push(`the inbox card of ${what} is ${JSON.stringify(card)?.slice(0, 300)}`);
        }
      } finally {
        await restore();
      }

      // an edit writes back what it read
      const lines = async () => JSON.stringify(await h.q('SELECT unit_price, quantity FROM document_items WHERE document_id = $1 AND is_deleted = 0', [draftReceipt]));
      const before = await lines();
      const [{ version }] = await h.q('SELECT version FROM documents WHERE id = $1', [draftReceipt]);
      const edit = { version: Number(version), date: today, items: [{ itemId: item.id, quantity: QUANTITY, unit_price: 0, location: wh }] };
      const refused = await h.put(`/api/documents/${draftReceipt}`, edit, await h.sessionWith(['documents.view', 'documents.edit']));
      if (refused.status !== 403 || refused.body?.code !== 'DOCUMENT_AMOUNTS_NOT_READABLE') wrong.push(`the edit gave ${refused.status} ${String(refused.body?.code)}, not 403`);
      if (await lines() !== before) wrong.push('the refused edit changed the lines');
      const missing = await h.put('/api/documents/99999999', edit, await h.sessionWith(['documents.view', 'documents.edit']));
      if (missing.status !== 404) wrong.push(`the edit of a missing document gave ${missing.status}, not 404`);
      const notes = await h.put(`/api/documents/${draftReceipt}/notes`, { notes: 'یادداشت', version: Number(version) }, await h.sessionWith(['documents.view', 'documents.edit']));
      if (notes.status !== 200) wrong.push(`writing the notes gave ${notes.status}`);
    });
  }

  return results;
}
