import type { TestCaseResult } from '../types.js';
import type { Harness, ShouldRun } from '../security/workflowTestHarness.js';
import { brief } from './documentEntryTests.js';
import { returnSetup } from './purchaseReturnV12Tests.js';
import { correct, itemNow, type Q } from './purchaseCorrectionV12Tests.js';
import { createProject, runReservationCases } from './stockReservationTests.js';

/**
 * v12: random lives of an item whose goods go back to their supplier in between: receipts in rials and in euros, freight,
 * corrected prices, sales, sales returns, project goods, waste, counts, donated goods, and the undoing of any of them. After every
 * step the stock value equals the ledger, the Kardex replay gives the same average, and the suppliers are owed what was bought
 * less what went back, and a unit costs no less than the cheapest and no more than the dearest was bought at; what the rules allow is not refused, what they refuse is. At the end everything is undone and every
 * account is back at zero. The seeds are fixed, so a failure plays again.
 */
export async function runPurchaseReturnLivesTests(shouldRun: ShouldRun): Promise<TestCaseResult[]> {
  return runReservationCases(shouldRun, [
    ['reg_purchase_return_lives_v12',
      'v12: through random lives with returns to the supplier the stock value stays the ledger\'s, the suppliers are owed what was kept, and undoing everything leaves no account with a balance',
      ['purchase_return', 'inventory', 'accounting'], livesCase],
  ]);
}

const SEEDS = [3, 14, 58, 102];
const STEPS = 16;
const RIALS = 30;
const PAYABLES = '3001';
const EUR_RATE = 1_250_000;
interface Receipt { id: number; quantity: number; returned: number; cost: number; live: boolean; corrected: boolean; freight: number }
interface Movement { kind: string; id: number; quantity: number; live: boolean; of?: Receipt | Movement; returned: number }

/** mulberry32: a small seeded random source */
const randomOf = (seed: number) => () => {
  seed = (seed + 0x6D2B79F5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

async function livesCase(h: Harness, wrong: string[]): Promise<string> {
  let returns = 0;
  for (const seed of SEEDS) {
    const problem = await life(h, wrong, randomOf(seed), () => { returns += 1; });
    if (problem) wrong.push(`seed ${seed}: ${problem}`);
  }
  if (returns < SEEDS.length) wrong.push(`only ${returns} returns were recorded`);
  return `${returns} returns in ${SEEDS.length} lives`;
}

/** plays one life; the first difference with the steps before it, or null */
async function life(h: Harness, wrong: string[], random: () => number, countReturn: () => void): Promise<string | null> {
  const { s, send, add } = await returnSetup(h, wrong);
  const between = (from: number, to: number) => from + Math.floor(random() * (to - from + 1));
  const item = await s.item(random() < 0.5 ? 'raw_material' : 'product');
  const project = await createProject(h, { sections: [], manualPurchaseItems: [], isFinalized: false });
  const price = between(100_000, 9_999_999);
  const receipts: Receipt[] = [];
  const movements: Movement[] = [];
  const log: string[] = [];

  /** records the step; `expected` says if the rules allow it, undefined when the life does not know */
  const attempt = async (what: string, request: Promise<{ status: number; body?: unknown }>, expected?: boolean): Promise<Q | null> => {
    const res = await request;
    log.push(res.status < 300 ? what : `${what} refused`);
    if (expected !== undefined && (res.status < 300) !== expected) throw new Error(`${what} answered ${brief(res)} (${log.join(', ')})`);
    return res.status < 300 ? (res.body ?? {}) as Q : null;
  };
  const payableRials = async () => Number((await h.q(
    `SELECT COALESCE(SUM((vi.debit - vi.credit) * COALESCE(vi.exchange_rate, 1)), 0)::float8 AS n FROM journal_voucher_items vi
       JOIN journal_vouchers v ON v.id = vi.voucher_id JOIN accounts a ON a.id = vi.account_id
      WHERE v.is_deleted = 0 AND vi.is_deleted = 0 AND v.id > $1 AND a.code = $2`, [s.mark.voucherIdAfter, PAYABLES]))[0].n);
  const stockNow = async () => Number((await itemNow(h, item)).split(' ')[0]);
  const difference = async (): Promise<string | null> => {
    const problems = await s.problems('now');
    const owed = receipts.filter(r => r.live).reduce((sum, r) => sum + r.cost * (r.quantity - r.returned) + r.freight, 0);
    const payable = -(await payableRials());
    if (Math.abs(payable - owed) > 5) problems.push(`the suppliers are owed ${payable}, not ${owed}`);
    // the void of a receipt takes its whole cost along, also of the goods that left at the average before it
    const [stock, average] = (await itemNow(h, item)).split(' x ').map(Number);
    if (stock > 0 && receipts.every(r => r.live)) {
      const costs = receipts.map(r => r.cost + r.freight / r.quantity);
      if (average < Math.min(...costs) - RIALS || average > Math.max(...costs) + RIALS) problems.push(`a unit costs ${average}, bought at ${costs.join(', ')}`);
    }
    return problems.length === 0 ? null : `${problems.join('; ')} (${log.join(', ')})`;
  };

  const buy = async () => {
    const [quantity, euro] = [between(3, 12), random() < 0.25];
    const each = euro ? between(1, 9) : Math.round(price * (0.4 + random() * 1.6));
    const res = await attempt(`receipt ${quantity} at ${each}${euro ? ' euros' : ''}`, h.post('/api/documents', s.f.doc('receipt', 'final',
      [{ itemId: item, quantity, unit_price: each, location: s.f.wh }], euro ? { currency: 'EUR', exchangeRate: EUR_RATE } : {})), true);
    receipts.push({ id: Number(res?.docId), quantity, returned: 0, cost: euro ? each * EUR_RATE : each, live: true, corrected: euro, freight: 0 });
  };
  const giveBack = async () => {
    const own = receipts.filter(r => r.live);
    if (own.length === 0) return;
    const [receipt, stock] = [own[between(0, own.length - 1)], await stockNow()];
    const quantity = random() < 0.3 ? receipt.quantity - receipt.returned : between(1, 6);
    if (quantity <= 0) return;
    const res = await attempt(`${quantity} of receipt ${receipts.indexOf(receipt) + 1} back`, send(receipt.id, [{ itemId: item, quantity }]),
      quantity <= receipt.quantity - receipt.returned && quantity <= stock);
    if (!res) return;
    countReturn();
    receipt.returned += quantity;
    movements.push({ kind: 'supplier return', id: Number(res.docId), quantity, live: true, of: receipt, returned: 0 });
  };
  const post = async (kind: string, docType: string, quantity: number, line: Q, extra: Q = {}, of?: Movement) => {
    const res = await attempt(`${kind} ${quantity}`, h.post('/api/documents', s.f.doc(docType, 'final', [{ itemId: item, quantity, unit_price: 0, location: s.f.wh, ...line }], extra)));
    if (!res) return;
    if (of) of.returned += quantity;
    movements.push({ kind, id: Number(res.docId), quantity, live: true, of, returned: 0 });
  };
  const undo = async (m: Movement) => {
    // goods that came back may be gone again, and a document with a live return is not voided
    if (!await attempt(`undo of ${m.kind} ${m.quantity}`, h.del(`/api/documents/${m.id}`), m.kind === 'supplier return' ? true : undefined)) return;
    m.live = false;
    if (m.of) m.of.returned -= m.quantity;
  };
  const undoReceipt = async (receipt: Receipt) => {
    if (await attempt(`undo of receipt ${receipts.indexOf(receipt) + 1}`, h.del(`/api/documents/${receipt.id}`), receipt.returned > 0 ? false : undefined)) receipt.live = false;
  };
  const reprice = async (receipt: Receipt) => {
    const [line] = (await s.sheet(receipt.id)).lines;
    const cost = Math.round(price * (0.3 + random() * 3));
    const done = await attempt(`receipt ${receipts.indexOf(receipt) + 1} at ${cost}`, correct(h, s, receipt.id, [{ documentItemId: line.documentItemId, unitPrice: cost }]), receipt.returned === 0 && cost !== receipt.cost);
    if (done) Object.assign(receipt, { cost, corrected: true });
  };
  const step = async () => {
    const stock = await stockNow();
    const out = Math.min(stock, random() < 0.3 ? stock : between(1, 4));
    const own = receipts.filter(r => r.live);
    const some = own[between(0, Math.max(0, own.length - 1))];
    const sales = movements.filter(m => m.kind === 'sale' && m.live && m.quantity > m.returned);
    const live = movements.filter(m => m.live);
    const choice = between(0, 15);
    if (choice <= 4) return giveBack();
    if (choice <= 6 && out > 0) return post('sale', 'invoice', out, { unit_price: 3_000_000 });
    if (choice === 7 && sales.length > 0) {
      const sale = sales[between(0, sales.length - 1)];
      return post('sales return', 'return', between(1, sale.quantity - sale.returned), { unit_price: 3_000_000 }, { returnOfDocumentId: sale.id }, sale);
    }
    if (choice === 8 && live.length > 0) return undo(live[between(0, live.length - 1)]);
    if (choice === 9 && some) return undoReceipt(some);
    if (choice === 10 && some && !some.corrected) return reprice(some);
    if (choice === 11 && some) {
      const amount = between(10_000, 900_000);
      if (await attempt(`freight ${amount} of receipt ${receipts.indexOf(some) + 1}`, add(some.id, { amount }))) some.freight += amount;
      return undefined;
    }
    if (choice === 12 && out > 0) return post('goods of a project', 'remittance', out, {}, out % 2 ? { projectId: project } : {});
    if (choice === 13 && out > 0) return post('waste', 'waste', out, {});
    if (choice === 14) {
      const counted = Math.max(0, stock + between(-2, 3));
      if (counted !== stock) return post('count', 'audit', counted, { physical_stock: counted, system_stock: stock }, { location: s.f.wh });
    }
    if (choice === 15) return post('donated goods', 'receipt', between(1, 3), { donated: true });
    return buy();
  };

  await buy();
  for (let n = 0; n < STEPS; n++) {
    await step();
    const problem = await difference();
    if (problem) return problem;
  }
  for (const movement of [...movements].reverse()) {
    if (!movement.live) continue;
    await undo(movement);
    if (movement.live) throw new Error(`${movement.kind} ${movement.quantity} could not be undone (${log.join(', ')})`);
  }
  const problem = await difference();
  if (problem) return `after undoing it all: ${problem}`;
  const left = (await h.q(
    `SELECT a.code, SUM(vi.debit * COALESCE(vi.exchange_rate, 1) - vi.credit * COALESCE(vi.exchange_rate, 1))::float8 AS n
       FROM journal_voucher_items vi JOIN journal_vouchers v ON v.id = vi.voucher_id JOIN accounts a ON a.id = vi.account_id
      WHERE v.is_deleted = 0 AND vi.is_deleted = 0 AND v.id > $1 AND a.code <> ALL($2) GROUP BY a.code`, [s.mark.voucherIdAfter, [PAYABLES, ...await stockAccounts()]]))
    .filter(row => Math.abs(Number(row.n)) > RIALS);
  return left.length === 0 ? null : `after undoing it all ${left.map(row => `account ${String(row.code)} is ${String(row.n)}`).join(', ')} (${log.join(', ')})`;
}

async function stockAccounts(): Promise<string[]> {
  const { AccountMappingService } = await import('../../services/accounting/accountMapping.service.js');
  const found = await Promise.all([AccountMappingService.getInventoryRawMaterialsAccount(), AccountMappingService.getInventoryFinishedGoodsAccount()]);
  return found.map(account => String(account?.code));
}
