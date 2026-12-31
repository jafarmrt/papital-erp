import type { TestCaseResult } from '../types.js';
import type { Harness, ShouldRun } from '../security/workflowTestHarness.js';
import { brief } from './documentEntryTests.js';
import type { OpeningCorrectionSheet } from '../../lib/documents/openingCorrection.js';
import type { PurchaseCostSheet } from '../../lib/documents/purchaseCost.js';
import { accountCodes, correct, getOk, setup, type Q } from './purchaseCorrectionV12Tests.js';
import { createProject, runReservationCases } from './stockReservationTests.js';

/**
 * v12: random lives of an item, each played twice: once with receipts at a wrong price or none that are corrected on the way and
 * at the end, by another price or by a cost beside it, once with the right prices from the start. In some the first goods were
 * found at a stock count and got their cost there, where the other item bought them; in others both began with opening stock, on
 * one side at a wrong price. After the corrections, and after undoing every movement, both must have
 * the same average cost and the same balance on every account, but for a rial of rounding on each row. The seeds are fixed, so a
 * failure plays again.
 */
export async function runPurchaseCorrectionTwinTests(shouldRun: ShouldRun): Promise<TestCaseResult[]> {
  return runReservationCases(shouldRun, [
    ['reg_purchase_correction_twins_v12',
      'v12: an item with a corrected purchase price ends where the same item with the right price from the start does, through costs beside the price, goods found at a count, opening stock, sales, returns, projects, waste, counts, donated goods and their undoing',
      ['purchase_correction', 'inventory', 'documents', 'accounting'], twinsCase],
  ]);
}

/** the lives of which the first goods were found */
const FOUND_SEEDS = [19, 203];
/** the lives that began with opening stock */
const OPENING_SEEDS = [7, 61, 310];
const SEEDS = [5, 11, 27, 42, 104, ...FOUND_SEEDS, ...OPENING_SEEDS];
type Start = 'bought' | 'found' | 'opening';
/** stands for the opening stock among the goods typed wrong, which no document names */
const OPENING = 0;
const STEPS = 12;
const RIALS = 30;
type Side = 'typed' | 'right';
const SIDES: Side[] = ['typed', 'right'];
interface Movement { kind: string; ids: Record<Side, number>; quantity: number; live: boolean; invoice?: Movement; returned: number }

/** mulberry32: a small seeded random source */
const randomOf = (seed: number) => () => {
  seed = (seed + 0x6D2B79F5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

async function twinsCase(h: Harness, wrong: string[]): Promise<string> {
  let played = 0;
  for (const seed of SEEDS) {
    const problem = await twinLife(h, randomOf(seed), FOUND_SEEDS.includes(seed) ? 'found' : OPENING_SEEDS.includes(seed) ? 'opening' : 'bought', () => { played += 1; });
    if (problem) wrong.push(`seed ${seed}: ${problem}`);
  }
  return `${played} movements of ${SEEDS.length} pairs`;
}

/** plays one life on both items; the first difference with the movements before it, or null */
async function twinLife(h: Harness, random: () => number, start: Start, count: () => void): Promise<string | null> {
  const found = start === 'found';
  const s = await setup(h);
  const { testSupplier } = await import('../fixtures/factories.js');
  const [carrier] = await h.q(`SELECT id FROM customers WHERE name = $1 AND is_deleted = 0`, [await testSupplier(`P7 carrier ${h.tag}`)]);
  // what was bought on one side and found on the other is owed to a supplier here and a stock difference there
  const { AccountMappingService } = await import('../../services/accounting/accountMapping.service.js');
  const merged = found ? [(await accountCodes()).count, String((await AccountMappingService.getTradePayablesAccount())?.code)] : [];
  const balanceOf = (side: Side, code: string) => accounts[side].get(code) ?? 0;
  const between = (from: number, to: number) => from + Math.floor(random() * (to - from + 1));
  const type = random() < 0.5 ? 'raw_material' : 'product';
  const item = { typed: await s.item(type), right: await s.item(type) };
  const newProject = () => createProject(h, { sections: [], manualPurchaseItems: [], isFinalized: false });
  const project = { typed: await newProject(), right: await newProject() };
  const accounts: Record<Side, Map<string, number>> = { typed: new Map(), right: new Map() };
  const log: string[] = [];

  const balances = async () => new Map((await h.q(
    `SELECT a.code, SUM(vi.debit - vi.credit)::float8 AS n FROM journal_voucher_items vi JOIN journal_vouchers v ON v.id = vi.voucher_id JOIN accounts a ON a.id = vi.account_id
      WHERE v.is_deleted = 0 AND vi.is_deleted = 0 AND v.id > $1 GROUP BY a.code`, [s.mark.voucherIdAfter])).map(r => [String(r.code), Number(r.n)]));
  let before = await balances();
  const onAccountsOf = async (side: Side, attempt: Promise<{ status: number; body?: unknown }>) => {
    const res = await attempt;
    const now = await balances();
    for (const [code, n] of now) accounts[side].set(code, (accounts[side].get(code) ?? 0) + n - (before.get(code) ?? 0));
    for (const [code, n] of before) if (!now.has(code)) accounts[side].set(code, (accounts[side].get(code) ?? 0) - n);
    before = now;
    return res;
  };
  /** the same request for both items; null when both were refused */
  const both = async (what: string, request: (side: Side) => Promise<{ status: number; body?: unknown }>): Promise<Record<Side, Q> | null> => {
    log.push(what);
    count();
    const [typed, right] = [await onAccountsOf('typed', request('typed')), await onAccountsOf('right', request('right'))];
    if (typed.status < 300 && right.status < 300) return { typed: typed.body as Q, right: right.body as Q };
    if (typed.status < 300 || right.status < 300) throw new Error(`${what}: the typed item answered ${brief(typed)}, the right one ${brief(right)}`);
    log.push('refused');
    return null;
  };
  const difference = async (when: string): Promise<string | null> => {
    const problems = await s.problems(when);
    const codes = [...new Set([...accounts.typed.keys(), ...accounts.right.keys()])].filter(code => !merged.includes(code));
    for (const group of [...codes.map(code => [code]), ...(merged.length > 0 ? [merged] : [])]) {
      const [typed, right] = SIDES.map(side => group.reduce((sum, code) => sum + balanceOf(side, code), 0));
      const code = group.join(' and ');
      if (Math.abs(typed - right) > RIALS) problems.push(`account ${code} is ${typed}, with the right price ${right}`);
    }
    const books = async (side: Side) => (await h.q(`SELECT current_stock::float8 AS stock, weighted_average_cost::float8 AS average FROM items WHERE id = $1`, [item[side]]))[0];
    const [typed, right] = [await books('typed'), await books('right')];
    if (Math.abs(Number(typed.average) - Number(right.average)) > RIALS / 2) problems.push(`the average is ${typed.average}, with the right price ${right.average}`);
    return problems.length === 0 ? null : `${problems.join('; ')} (${log.join(', ')})`;
  };

  const movements: Movement[] = [];
  const post = async (kind: string, docType: string, quantity: number, line: Q, extra: (side: Side) => Q = () => ({}), invoice?: Movement) => {
    const res = await both(`${kind} ${quantity}`, side => h.post('/api/documents', s.f.doc(docType, 'final', [{ itemId: item[side], quantity, unit_price: 0, location: s.f.wh, ...line }], extra(side))));
    if (!res) return;
    movements.push({ kind, ids: { typed: Number(res.typed.docId), right: Number(res.right.docId) }, quantity, live: true, invoice, returned: 0 });
    if (invoice) invoice.returned += quantity;
  };
  const allocate = async (quantity: number) => {
    if (!await both(`allocation ${quantity}`, side => h.post('/api/inventory/allocations/allocate', { projectId: project[side], allocations: [{ itemId: item[side], quantity }] }))) return;
    const idOf = async (side: Side) => Number((await h.q(`SELECT MAX(id) AS id FROM project_bom_allocations WHERE item_id = $1`, [item[side]]))[0].id);
    movements.push({ kind: 'allocation', ids: { typed: await idOf('typed'), right: await idOf('right') }, quantity, live: true, returned: 0 });
  };
  const undo = async (m: Movement) => {
    const res = await both(`undo of ${m.kind} ${m.quantity}`, side => (m.kind === 'allocation'
      ? h.post(`/api/inventory/allocations/${m.ids[side]}/release`, { reason: 'not needed' }) : h.del(`/api/documents/${m.ids[side]}`)));
    if (!res) return;
    m.live = false;
    if (m.invoice) m.invoice.returned -= m.quantity;
  };

  const rightPrice = between(100_000, 9_999_999);
  const wrongPrice = () => Math.round(rightPrice * [10, 0.1, 1.37, 3][between(0, 3)]);
  /** the receipts typed wrong: corrected, never undone */
  const mistyped: Array<{ id: number; right: number }> = [];
  const mistype = async (quantity: number, right: number, typed: number) => {
    const line = (side: Side): Q => (side === 'right' ? { unit_price: right } : typed > 0 ? { unit_price: typed } : { unit_price: 0, donated: true });
    const receipt = await both(`receipt ${quantity} at ${typed} instead of ${right}`, side =>
      h.post('/api/documents', s.f.doc('receipt', 'final', [{ itemId: item[side], quantity, location: s.f.wh, ...line(side) }])));
    if (!receipt) throw new Error(`a receipt was refused (${log.join(', ')})`);
    mistyped.push({ id: Number(receipt.typed.docId), right });
  };
  const correctionOf = async (what: string, attempt: () => Promise<{ status: number; body?: unknown }>) => {
    log.push(what);
    const res = await onAccountsOf('typed', attempt());
    if (res.status >= 300) throw new Error(`the ${what} answered ${brief(res)} (${log.join(', ')})`);
  };
  /** the goods of a receipt come to cost `unitPrice` each: by another price, or by a cost beside it that is taken back when it is too much */
  const correctTo = async (receiptId: number, unitPrice: number) => {
    if (receiptId === OPENING) {
      const url = `/api/items/${item.typed}/opening-corrections`;
      const { version, lines: [line] } = await getOk<OpeningCorrectionSheet>(h, url);
      if (line.unitPrice !== unitPrice) await correctionOf(`opening stock to ${unitPrice}`, () => h.post(url, { version, reason: 'typed wrong', lines: [{ transactionId: line.transactionId, unitPrice }] }));
      return;
    }
    const [line] = (await s.sheet(receiptId)).lines;
    const place = mistyped.findIndex(r => r.id === receiptId) + 1;
    const url = `/api/documents/${receiptId}/purchase-costs`;
    const costSheet = async () => getOk<PurchaseCostSheet>(h, url);
    const costs = found && place === 1 ? [] : (await costSheet()).costs.filter(c => !c.canceled);
    let beside = costs.reduce((sum, c) => sum + c.goodsRial, 0) / line.quantity;
    if (line.unitPrice + beside === unitPrice) return;
    if (!(found && place === 1) && line.unitPrice > 0 && unitPrice > line.unitPrice + beside && unitPrice % 2 === 0) {
      const { version } = await costSheet();
      await correctionOf(`cost of ${place} up to ${unitPrice}`, () => h.post(url, {
        version, title: 'freight', partyId: Number(carrier.id), basis: 'value', currency: 'IRR', amount: (unitPrice - line.unitPrice - beside) * line.quantity,
      }));
      return;
    }
    if (beside >= unitPrice) {
      for (const cost of costs) {
        const { version } = await costSheet();
        await correctionOf(`end of a cost of ${place}`, () => h.post(`${url}/${cost.id}/cancel`, { version, reason: 'not of this receipt' }));
      }
      beside = 0;
    }
    if (line.unitPrice + beside === unitPrice) return;
    await correctionOf(`correction of ${place} to ${unitPrice}`, () => correct(h, s, receiptId, [{ documentItemId: line.documentItemId, unitPrice: unitPrice - beside }]));
  };
  const find = async (quantity: number, right: number, typed: number) => {
    const goods = (side: Side) => (side === 'right'
      ? s.f.doc('receipt', 'final', [{ itemId: item.right, quantity, location: s.f.wh, unit_price: right }])
      : s.f.doc('audit', 'final', [{ itemId: item.typed, quantity, physical_stock: quantity, system_stock: 0, location: s.f.wh, unit_price: 0 }], { location: s.f.wh }));
    const entered = await both(`${quantity} found and priced ${typed} instead of ${right}`, side => h.post('/api/documents', goods(side)));
    if (!entered) throw new Error(`the found goods were refused (${log.join(', ')})`);
    mistyped.push({ id: Number(entered.typed.docId), right });
    await correctTo(mistyped[0].id, typed);
  };
  const open = async (quantity: number, right: number, typed: number) => {
    const entered = await both(`${quantity} opening stock at ${typed} instead of ${right}`, async side => {
      const [{ code }] = await h.q(`SELECT code FROM items WHERE id = $1`, [item[side]]);
      return h.post('/api/inventory/history-import', { commit: true, rows: [{ rowNo: 2, sheet: 'opening', date: '1405-01-01', kind: 'opening', itemCode: code, quantity: String(quantity), unitCost: String(side === 'right' ? right : typed), warehouse: s.f.wh }] });
    });
    if (!entered || entered.typed.committed !== true || entered.right.committed !== true) throw new Error(`the opening stock was refused: ${JSON.stringify(entered)}`);
    mistyped.push({ id: OPENING, right });
  };
  await { bought: mistype, found: find, opening: open }[start](between(6, 12), rightPrice, wrongPrice());

  const step = async () => {
    const [row] = await h.q(`SELECT current_stock::float8 AS stock FROM items WHERE id = $1`, [item.right]);
    const stock = Number(row.stock);
    const out = Math.min(stock, random() < 0.3 ? stock : between(1, 4));
    const sales = movements.filter(m => m.kind === 'sale' && m.live && m.quantity > m.returned);
    const live = movements.filter(m => m.live);
    const choice = Math.min(12, between(0, 13));
    if (choice === 12) return correctTo(mistyped[between(0, mistyped.length - 1)].id, Math.round(rightPrice * [0.5, 1, 4][between(0, 2)]));
    if (choice <= 1 && out > 0) return post('sale', 'invoice', out, { unit_price: 3_000_000 });
    if (choice <= 4 && sales.length > 0) {
      const sale = sales[between(0, sales.length - 1)];
      return post('return', 'return', between(1, sale.quantity - sale.returned), { unit_price: 3_000_000 }, side => ({ returnOfDocumentId: sale.ids[side] }), sale);
    }
    if (choice <= 6 && live.length > 0) return undo(live[between(0, live.length - 1)]);
    if (choice === 7 && out > 0) return allocate(out);
    if (choice === 8 && out > 0) return post('remittance', 'remittance', out, {}, side => (out % 2 ? { projectId: project[side] } : {}));
    if (choice === 9) return post('free return', 'return', between(1, 3), { unit_price: 3_000_000 });
    if (choice === 10) return post('donated goods', 'receipt', between(1, 3), { donated: true });
    if (choice === 11) {
      const counted = Math.max(0, stock + between(-2, 3));
      if (counted !== stock) return post('count', 'audit', counted, { physical_stock: counted, system_stock: stock }, () => ({ location: s.f.wh }));
    }
    return post('receipt', 'receipt', between(1, 9), { unit_price: rightPrice });
  };

  for (let n = 0; n < STEPS; n++) {
    if (n === 2 || n === 5) await mistype(between(2, 6), Math.round(rightPrice * (0.5 + random())), random() < 0.5 ? 0 : wrongPrice());
    else await step();
  }
  for (const { id, right } of mistyped) await correctTo(id, right);
  const first = await difference('after the corrections');
  if (first) return first;
  for (const movement of [...movements].reverse()) if (movement.live) await undo(movement);
  return difference('after undoing every movement');
}
