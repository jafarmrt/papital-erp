import { describe, expect, it } from 'vitest';
import { fin } from '../../lib/financialDecimal';
import { projectProfitExplanations, projectProfitWarnings, type ProjectProfitRow } from '../../lib/reports/projectProfitReport';
import type { ItemMovement, ProfitProject, ProjectProfitFacts, ProjectVoucherRow, SalesLine } from '../../services/managementView/projectProfitFacts';
import { projectProfitRows, voucherCosts } from '../../services/managementView/projectProfitFigures';
import { matchProjectStock, type StockMovement, type StockUse } from '../../services/managementView/projectStockMatching';

// v12: where the goods of a project went, and its cost, sales and profit (`GET /reports/project-profit`); every figure by hand
const P = 1;
const Q = 2;
const RING = 10;
const STONE = 20;

let nextId = 0;
const move = (day: number, quantity: number, use: StockUse): StockMovement => ({ id: ++nextId, day: `2026-05-${String(day).padStart(2, '0')}`, quantity: fin(quantity), use });
const made = (day: number, quantity: number, projectId = P) => move(day, quantity, { kind: 'delivery', projectId });
const bought = (day: number, quantity: number) => move(day, quantity, { kind: 'arrival' });
const sold = (day: number, quantity: number, documentId: number, projectId: number | null = null) => move(day, quantity, { kind: 'sale', documentId, projectId });
type IssuedBy = 'allocation' | 'remittance' | 'waste';
const issued = (day: number, quantity: number, by: IssuedBy = 'remittance', projectId = P) => move(day, quantity, { kind: 'project_issue', projectId, by });
const gone = (day: number, quantity: number) => move(day, quantity, { kind: 'outflow', documentId: null, projectId: null });
const wasted = (day: number, quantity: number) => move(day, quantity, { kind: 'waste' });

const list = (map: Map<number, unknown>) => Object.fromEntries([...map].map(([key, value]) => [key, Number(String(value))]));
function matchOf(movements: StockMovement[], projectId = P) {
  const match = matchProjectStock(movements).get(projectId);
  if (!match) return null;
  const parts = [...match.linkedSales.values(), ...match.estimatedSales.values(), match.wasted, match.otherOut, match.inStock];
  expect(parts.reduce((sum, part) => sum.add(part), fin(0)).toString()).toBe(match.delivered.toString());
  return {
    delivered: Number(match.delivered), linked: list(match.linkedSales), estimated: list(match.estimatedSales),
    wasted: Number(match.wasted), otherOut: Number(match.otherOut), inStock: Number(match.inStock),
  };
}

describe('where the goods of a project went', () => {
  it('takes the oldest stock as sold first, across purchases and projects', () => {
    const rows = [bought(1, 5), made(2, 10), made(3, 10, Q), sold(4, 8, 101), sold(5, 9, 102), gone(6, 1)];
    // 101: 5 bought and 3 of P; 102: the last 7 of P and 2 of Q; the one that left without a sale is of Q
    expect(matchOf(rows)).toEqual({ delivered: 10, linked: {}, estimated: { 101: 3, 102: 7 }, wasted: 0, otherOut: 0, inStock: 0 });
    expect(matchOf(rows, Q)).toEqual({ delivered: 10, linked: {}, estimated: { 102: 2 }, wasted: 0, otherOut: 1, inStock: 7 });
  });

  it('gives an invoice of the project its own goods first, also when others were sold before it or older stock stood there', () => {
    const rows = [bought(1, 4), made(2, 10), sold(3, 5, 101), sold(4, 9, 102, P)];
    // 9 of the 10 are of invoice 102, so 101 took the 4 bought and the last one
    expect(matchOf(rows)).toEqual({ delivered: 10, linked: { 102: 9 }, estimated: { 101: 1 }, wasted: 0, otherOut: 0, inStock: 0 });
    // when its goods had run out before others came in, what the invoice sold is of the others
    expect(matchOf([made(1, 10), sold(2, 10, 101), bought(3, 10), sold(4, 10, 102, P)])).toMatchObject({ linked: {}, estimated: { 101: 10 }, inStock: 0 });
    // what the project's invoice sold beyond its own goods is of the older stock, here of another project
    expect(matchOf([made(1, 5, Q), made(2, 3), sold(3, 6, 103, P)], Q)).toMatchObject({ otherOut: 3, inStock: 2 });
  });

  it('gives an invoice of the project goods it delivered later, and a waiting sale the next goods that come in', () => {
    expect(matchOf([bought(1, 6), sold(2, 6, 101, P), made(3, 4), sold(4, 5, 102)])).toEqual({
      // 101 is of the 4 delivered later and 2 bought; 102 takes the 4 bought that are left and waits for one more
      delivered: 4, linked: { 101: 4 }, estimated: {}, wasted: 0, otherOut: 0, inStock: 0,
    });
    expect(matchOf([sold(1, 3, 101), made(2, 10)])).toMatchObject({ estimated: { 101: 3 }, inStock: 7 });
  });

  it('takes the project\'s own goods back to it off what it delivered, and its own waste as a loss', () => {
    const early = issued(1, 2);
    const rework = issued(4, 3);
    const rows = [bought(1, 2), early, made(3, 10), rework, issued(5, 1, 'waste'), made(6, 3)];
    expect(matchOf(rows)).toEqual({ delivered: 10, linked: {}, estimated: {}, wasted: 1, otherOut: 0, inStock: 9 });
    const own = matchProjectStock(rows).get(P)?.ownIssues;
    // the two taken before the project delivered anything are a material of it
    expect([own?.get(early.id), Number(own?.get(rework.id))]).toEqual([undefined, 3]);
  });

  it('takes waste without a project off the oldest goods as an estimated loss, and any other way out as neither', () => {
    const match = matchProjectStock([made(1, 5), made(2, 5, Q), wasted(3, 3), gone(4, 3), wasted(5, 1)]);
    const of = (projectId: number) => { const m = match.get(projectId); return [m?.wasted, m?.wastedEstimated, m?.otherOut, m?.inStock].map(Number); };
    expect([of(P), of(Q)]).toEqual([[3, 3, 2, 0], [1, 1, 1, 3]]);
    // waste that names the project is a fact, not an estimate
    expect(Number(matchProjectStock([made(1, 5), issued(2, 2, 'waste')]).get(P)?.wastedEstimated)).toBe(0);
  });

  it('gives back to a project only goods that can still be its own', () => {
    const again = issued(4, 4);
    // all ten were sold before four were bought: those four are a material
    const sellOut = [made(1, 10), sold(2, 10, 101), bought(3, 4), again];
    expect(matchOf(sellOut)).toEqual({ delivered: 10, linked: {}, estimated: { 101: 10 }, wasted: 0, otherOut: 0, inStock: 0 });
    expect(matchProjectStock(sellOut).get(P)?.ownIssues.size).toBe(0);
    // three of the ten were never sold, so three of the four that are taken are its own and one is of the four bought
    expect(matchOf([made(1, 10), sold(2, 7, 101), bought(3, 4), issued(4, 4)])).toMatchObject({ delivered: 7, estimated: { 101: 7 }, inStock: 0 });
    // the sale took the goods bought later, as the waste names the project's own
    expect(matchOf([made(1, 10), bought(2, 5), sold(3, 12, 101), issued(4, 3, 'waste')])).toMatchObject({ estimated: { 101: 7 }, wasted: 3, inStock: 0 });
    // a second issue finds only what the first left of its own, and ten more delivered into a stock of minus three are seven
    expect(matchOf([made(1, 5), bought(1, 5), issued(2, 3), issued(3, 4)])).toMatchObject({ delivered: 0, inStock: 0 });
    expect(matchOf([sold(1, 3, 101), made(2, 10), bought(3, 5), issued(4, 9)])).toMatchObject({ delivered: 3, estimated: { 101: 3 }, inStock: 0 });
    // registered before the receipt of the same day: its own once they come in, on a later day no more
    expect(matchOf([issued(1, 2), made(1, 10)])).toMatchObject({ delivered: 8, inStock: 8, otherOut: 0 });
    expect(matchOf([issued(1, 2), made(2, 10)])).toMatchObject({ delivered: 10, inStock: 8, otherOut: 2 });
    // waste of that day is a loss of its own then and no rework, and goods of another project are never its own
    expect(matchOf([issued(1, 2, 'waste'), made(1, 10)])).toMatchObject({ delivered: 10, wasted: 2, inStock: 8, otherOut: 0 });
    expect(matchOf([issued(1, 2, 'remittance', Q), made(1, 10)])).toMatchObject({ delivered: 10, inStock: 8, otherOut: 2 });
  });

  it('leaves to the later rows of a project no more than they need of what it delivered before them', () => {
    // ten were made, sold and followed by ten of another project; the invoice of the project is of the last five
    const batches = (last: StockMovement) => [made(1, 10), sold(2, 10, 101), made(3, 10, Q), made(4, 5), last];
    expect(matchOf(batches(sold(5, 5, 102, P)))).toMatchObject({ linked: { 102: 5 }, estimated: { 101: 10 }, inStock: 0 });
    expect(matchOf(batches(issued(5, 2, 'waste')))).toMatchObject({ estimated: { 101: 10 }, wasted: 2, inStock: 3 });
    expect(matchOf(batches(issued(5, 5)))).toMatchObject({ delivered: 10, estimated: { 101: 10 }, inStock: 0 });
    for (const last of [sold(5, 5, 102, P), issued(5, 2, 'waste'), issued(5, 5)]) expect(matchOf(batches(last), Q)).toMatchObject({ estimated: {}, inStock: 10 });
    // three more than that are of the other project, as the first ten were gone before its ten came in
    expect(matchOf(batches(sold(5, 8, 102, P)))).toMatchObject({ linked: { 102: 5 }, estimated: { 101: 10 }, inStock: 0 });
    expect(matchOf(batches(sold(5, 8, 102, P)), Q)).toMatchObject({ estimated: {}, otherOut: 3, inStock: 7 });
    // an invoice that needs more takes back only the rest from the last sale before it
    expect(matchOf([made(1, 6), bought(1, 9), sold(2, 3, 101), sold(3, 3, 102), sold(4, 4, 103, P)])).toMatchObject({ linked: { 103: 4 }, estimated: { 101: 2 }, inStock: 0 });
    // of its own goods that stand there it takes the oldest, so the next sale is of the goods that came in after them
    expect(matchOf([made(1, 5), bought(2, 5), made(3, 5), sold(4, 5, 101, P), sold(5, 5, 102)])).toMatchObject({ linked: { 101: 5 }, estimated: {}, inStock: 5 });
  });

  it('takes an allocation as materials, and as goods of the project only when nothing else is there', () => {
    // bought rings finished in two halves: the second half of the materials is not the first half of the products
    const halves = (by: IssuedBy) => [bought(1, 10), issued(2, 5, by), made(3, 5), issued(4, 5, by), made(5, 5), sold(6, 10, 101, P)];
    expect(matchOf(halves('allocation'))).toEqual({ delivered: 10, linked: { 101: 10 }, estimated: {}, wasted: 0, otherOut: 0, inStock: 0 });
    expect(matchOf(halves('remittance'))).toMatchObject({ delivered: 5, linked: { 101: 5 } });
    // also after its own were sold as the oldest, and although they were older than the materials
    expect(matchOf([made(1, 5), bought(2, 10), sold(3, 5, 101), issued(4, 10, 'allocation'), made(5, 10)])).toMatchObject({ delivered: 15, estimated: { 101: 5 }, inStock: 10 });
    expect(matchOf([made(1, 5), bought(2, 5), issued(3, 5, 'allocation')])).toMatchObject({ delivered: 5, otherOut: 0, inStock: 5 });
    // each half sold when it was ready: the sale leaves the bought ones for the second half
    expect(matchOf([bought(1, 10), issued(2, 5, 'allocation'), made(3, 5), sold(3, 5, 101), issued(4, 5, 'allocation'), made(5, 5), sold(5, 5, 102)])).toEqual({
      delivered: 10, linked: {}, estimated: { 101: 5, 102: 5 }, wasted: 0, otherOut: 0, inStock: 0,
    });
    // a material of a project that makes something else is the oldest stock, and goods of another project come before its own
    expect(matchOf([bought(1, 5), made(2, 10), sold(3, 5, 101), issued(4, 8, 'allocation', Q)])).toMatchObject({ estimated: {}, otherOut: 8, inStock: 2 });
    expect(matchOf([made(1, 5), made(2, 5, Q), issued(3, 7, 'allocation')])).toMatchObject({ delivered: 3, inStock: 3 });
    // eight are taken where three others stand: five of its own went back
    const rework = issued(3, 8, 'allocation');
    const rows = [bought(1, 3), made(2, 10), rework];
    expect(matchOf(rows)).toMatchObject({ delivered: 5, inStock: 5 });
    expect(Number(matchProjectStock(rows).get(P)?.ownIssues.get(rework.id))).toBe(5);
  });

  it('does not take goods a project delivered later as its own, when an invoice of another project took what it had used', () => {
    const rows = (invoice: StockMovement[]) => [made(1, 10, Q), issued(2, 2), made(3, 10), ...invoice];
    expect(matchOf(rows([]))).toMatchObject({ delivered: 10, otherOut: 0, inStock: 10 });
    expect(matchOf(rows([sold(4, 10, 101, Q)]))).toMatchObject({ delivered: 10, otherOut: 2, inStock: 8 });
  });

  it('gives what names a project no goods that its other rows have, or that had run out', () => {
    // ten of the twenty were sold before ten were bought, and the invoice has the other ten: the remittance took the bought ones
    const story = (last: StockMovement) => [made(1, 10), sold(2, 10, 101), made(3, 10), bought(3, 10), sold(4, 10, 102, P), last];
    expect(matchOf(story(issued(5, 10)))).toEqual({ delivered: 20, linked: { 102: 10 }, estimated: { 101: 10 }, wasted: 0, otherOut: 0, inStock: 0 });
    expect(matchOf(story(issued(5, 10, 'waste')))).toMatchObject({ estimated: { 101: 10 }, wasted: 0 });
    expect(matchOf([made(1, 10), sold(2, 10, 101), made(3, 10, Q), issued(4, 5, 'waste')])).toMatchObject({ estimated: { 101: 10 }, wasted: 0 });
    // the second remittance finds what the first and the sale left of the ten: three
    expect(matchOf([made(1, 10), bought(1, 5), sold(2, 8, 101), issued(3, 4), bought(4, 10), issued(5, 4)])).toMatchObject({ delivered: 3, estimated: { 101: 3 }, inStock: 0 });
  });

  it('puts what a customer returns back in stock from its day on', () => {
    const ten = sold(2, 10, 101);
    const back = (day: number, quantity: number, of: StockMovement) => move(day, quantity, { kind: 'return', of: of.id });
    // the four bought and issued before the return can't be the project's own
    const remittance = issued(4, 4);
    expect(matchOf([made(1, 10), ten, bought(3, 4), remittance, back(5, 4, ten)])).toEqual({ delivered: 10, linked: {}, estimated: { 101: 6 }, wasted: 0, otherOut: 0, inStock: 4 });
    // a sale in between is of the four bought too, and one after it of the oldest again
    expect(matchOf([made(1, 10), ten, bought(3, 4), sold(4, 4, 102), back(5, 4, ten)])).toMatchObject({ estimated: { 101: 6 }, inStock: 4 });
    expect(matchOf([made(1, 10), ten, bought(3, 4), back(4, 4, ten), sold(5, 5, 102)])).toMatchObject({ estimated: { 101: 6, 102: 4 }, inStock: 0 });
    // an invoice of the project gives back first what it took of others, and its own can go back to the project then
    const own = sold(2, 8, 103, P);
    expect(matchOf([made(1, 5), bought(1, 5), own, back(3, 4, own)])).toMatchObject({ linked: { 103: 4 }, inStock: 1 });
    expect(matchOf([made(1, 5), bought(1, 5), own, back(3, 4, own), issued(4, 1, 'waste')])).toMatchObject({ linked: { 103: 4 }, wasted: 1, inStock: 0 });
    expect(matchOf([made(1, 5), bought(1, 5), own, back(3, 4, own), sold(4, 4, 104), issued(5, 1)])).toMatchObject({ delivered: 4, linked: { 103: 4 }, estimated: {}, inStock: 0 });
    // what it took of others is no longer missing: what the project delivers next stays in stock
    expect(matchOf([made(1, 5), bought(1, 5), own, back(3, 4, own), sold(3, 6, 104), made(4, 3)])).toMatchObject({ delivered: 8, linked: { 103: 4 }, estimated: { 104: 1 }, inStock: 3 });
    // of a sale that waited, what never left comes back first
    const early = sold(1, 5, 105);
    expect(matchOf([early, back(2, 3, early), made(3, 10)])).toMatchObject({ estimated: { 105: 2 }, inStock: 8 });
  });

  it('leaves to the invoices of a project also those of its goods that a customer returned from a sale without a project', () => {
    const ten = sold(2, 10, 101);
    const back = (day: number, quantity: number, of = ten) => move(day, quantity, { kind: 'return', of: of.id });
    // the four that came back are still there for its invoice, so the sale before it took four of the other project
    const story = [made(1, 10), ten, made(3, 10, Q), back(4, 4), sold(5, 4, 102), sold(6, 4, 103, P)];
    expect(matchOf(story)).toEqual({ delivered: 10, linked: { 103: 4 }, estimated: { 101: 6 }, wasted: 0, otherOut: 0, inStock: 0 });
    expect(matchOf(story, Q)).toMatchObject({ linked: {}, estimated: { 102: 4 }, inStock: 6 });
    // without such an invoice the oldest goods leave first, and it finds no more of them than came back
    expect(matchOf(story.slice(0, 5))).toMatchObject({ estimated: { 101: 6, 102: 4 }, inStock: 0 });
    expect(matchOf([...story.slice(0, 5), sold(6, 6, 103, P)])).toMatchObject({ linked: { 103: 4 }, estimated: { 101: 6 } });
    // goods of both projects in one return, each for an invoice of its own
    const twelve = sold(2, 12, 104);
    const both = [made(1, 6), made(1, 6, Q), bought(1, 8), twelve, back(3, 8, twelve), sold(4, 8, 105), sold(5, 2, 106, P), sold(6, 6, 107, Q)];
    expect([matchOf(both), matchOf(both, Q)]).toMatchObject([{ linked: { 106: 2 }, estimated: { 104: 4 }, inStock: 0 }, { linked: { 107: 6 }, estimated: {}, inStock: 0 }]);
  });

  it('counts the goods of several projects that can still be there together', () => {
    const third = [made(1, 10), made(1, 10, Q), sold(2, 15, 101), made(3, 10, 3), issued(4, 5), issued(5, 5, 'remittance', Q)];
    expect([P, Q, 3].map(id => Number(matchProjectStock(third).get(id)?.sentBack))).toEqual([5, 0, 0]);
    const rows = [made(1, 10), made(1, 10, Q), sold(2, 15, 101), bought(3, 10), issued(4, 5), issued(5, 5, 'remittance', Q)];
    const back = [P, Q].map(id => Number(matchProjectStock(rows).get(id)?.sentBack));
    // five of the twenty were left when ten were bought
    expect(back).toEqual([5, 0]);
  });

  it('takes an invoice of the project without a rial amount off its own goods, and as no sale', () => {
    const unrated = (day: number, quantity: number, projectId: number) => move(day, quantity, { kind: 'outflow', documentId: 106, projectId });
    const rows = [bought(1, 5), made(2, 10), unrated(3, 5, P), sold(4, 5, 101)];
    expect(matchOf(rows)).toEqual({ delivered: 10, linked: {}, estimated: {}, wasted: 0, otherOut: 5, inStock: 5 });
    expect(list(matchProjectStock(rows).get(P)?.otherDocuments ?? new Map())).toEqual({ 106: 5 });
    // it waits for goods delivered later, and the rest of an invoice after such a delivery takes the oldest of the others
    expect(matchOf([unrated(1, 3, P), made(2, 10)])).toMatchObject({ otherOut: 3, inStock: 7 });
    expect(matchOf([made(1, 5, Q), sold(2, 6, 101, P), made(3, 4), made(4, 1, Q)], Q)).toMatchObject({ otherOut: 2, inStock: 4 });
  });

  it('keeps every unit in one place, whatever the order of the rows', () => {
    // a small generator with a fixed seed, so a failure comes back
    let seed = 20_261_223;
    const next = (below: number) => { seed = (seed * 48_271) % 2_147_483_647; return seed % below; };
    for (let round = 0; round < 1_500; round += 1) {
      const rows = Array.from({ length: 4 + next(10) }, () => {
        const [day, quantity, projectId] = [1 + next(6), (1 + next(16)) / 2, next(2) ? P : Q];
        return [made(day, quantity, projectId), bought(day, quantity), sold(day, quantity, 100 + next(4)), sold(day, quantity, 200 + next(2), projectId),
          issued(day, quantity, (['allocation', 'remittance', 'waste'] as const)[next(3)], projectId), wasted(day, quantity), gone(day, quantity)][next(7)];
      });
      const sale = rows.find(r => r.use.kind === 'sale');
      if (sale) rows.push(move(6, Math.min(Number(sale.quantity), (1 + next(8)) / 2), { kind: 'return', of: sale.id }));
      for (const [projectId, match] of matchProjectStock(rows)) {
        matchOf(rows, projectId);
        const cameIn = rows.filter(r => r.use.kind === 'delivery' && r.use.projectId === projectId).reduce((sum, r) => sum + Number(r.quantity), 0);
        expect(Number(match.delivered) + Number(match.sentBack), `round ${round}`).toBe(cameIn);
        for (const value of [match.delivered, match.wasted, match.wastedEstimated, match.otherOut, match.inStock]) expect(Number(value), `round ${round}`).toBeGreaterThanOrEqual(0);
        for (const [id, own] of match.ownIssues) expect(Number(own), `round ${round}`).toBeLessThanOrEqual(Number(rows.find(r => r.id === id)?.quantity));
      }
    }
  });

  it('orders the rows by day and then by registration', () => {
    const late = made(1, 2);
    expect(matchOf([made(2, 5, Q), sold(3, 4, 101), late])).toMatchObject({ estimated: { 101: 2 }, inStock: 0 });
  });
});

const project = (more: Partial<ProfitProject> = {}): ProfitProject => ({
  id: P, projectCode: 'PRJ-1', title: 'انگشتر', customerName: '', status: 'in_progress', products: [{ item_id: RING, quantity: 10 }], itemId: null, itemName: '', quantity: 1, unit: '', ...more,
});
const kardex = (type: 'in' | 'out', day: number, quantity: number, more: Partial<ItemMovement> = {}): ItemMovement => ({
  id: ++nextId, itemId: RING, day: `2026-05-${String(day).padStart(2, '0')}`, type, quantity: fin(quantity), value: fin(0), documentType: '', documentId: null, documentKind: null,
  documentProjectId: null, returnOfDocumentId: null, allocationProjectId: null, allocationReleased: false, ...more,
});
const receipt = (day: number, quantity: number, value: number, more: Partial<ItemMovement> = {}) =>
  kardex('in', day, quantity, { documentKind: 'production_receipt', documentProjectId: P, value: fin(value), ...more });
const invoiced = (day: number, quantity: number, documentId: number, more: Partial<ItemMovement> = {}) => kardex('out', day, quantity, { documentKind: 'invoice', documentId, ...more });
const sale = (documentId: number, quantity: number, net: number, more: Partial<SalesLine> = {}): SalesLine => ({
  documentId, itemId: RING, kind: 'sale', returnOfDocumentId: null, projectId: null, quantity: fin(quantity), net: fin(net), cost: fin(0), ...more,
});
function row(facts: Partial<ProjectProfitFacts>): ProjectProfitRow {
  return projectProfitRows({
    projects: [project()], issues: [], movements: [], sales: [], vouchers: [], wages: new Map(), items: new Map([[RING, { code: 'R', name: 'انگشتر', unit: 'عدد' }]]), unratedInvoices: new Map(), ...facts,
  })[0];
}
const pair = (value: { withoutWages: string; withWages: string } | null) => value && [Number(value.withoutWages), Number(value.withWages)];
const issue = (cost: number, more: { waste?: boolean; itemId?: number; movementId?: number; quantity?: number } = {}) => ({
  projectId: P, movementId: ++nextId, itemId: STONE, waste: false, quantity: fin(1), cost: fin(cost), ...more, ...(more.quantity ? { quantity: fin(more.quantity) } : {}),
} as ProjectProfitFacts['issues'][number]);
const EXPENSE = 7001;
const VARIANCE = 6005;
let nextVoucher = 0;
/** one row of a voucher of its own that names a project on an expense account, or on its work in progress */
const entry = (projectId: number, amount: number, more: Partial<ProjectVoucherRow> = {}): ProjectVoucherRow => ({
  projectId, voucherId: --nextVoucher, day: '2026-05-10', accountId: more.onWorkInProgress ? 1402 : EXPENSE, source: 'manual', onWorkInProgress: false, amount: fin(amount), ...more,
});
const costs = { issues: [issue(4_000), issue(200, { waste: true })], vouchers: [entry(P, 800, { source: 'automatic' })], wages: new Map([[P, { total: fin(5_000), count: 3 }]]) };

describe('cost, sales and profit of a project', () => {
  it('works out the example of the plan: 10 made, 6 sold, 4 in stock', () => {
    const made10 = receipt(1, 10, 4_000);
    const result = row({ ...costs, movements: [made10, invoiced(2, 4, 101), invoiced(3, 2, 102)], sales: [sale(101, 4, 7_200), sale(102, 2, 3_600, { projectId: P })] });
    expect(result).toMatchObject({ finished: true, gap: null, cost: { materials: '4000', waste: '200', expenses: '800', wages: '5000', withoutWages: '5000', withWages: '10000' } });
    expect(result.sales).toEqual({ linked: '3600', otherGoods: '0', estimated: '7200', total: '10800' });
    // 500 and 1,000 a unit; 6 of them sold for 1,800 each
    expect([pair(result.soldCost), pair(result.profit), pair(result.inStockCost)]).toEqual([[3_000, 6_000], [7_800, 4_800], [2_000, 4_000]]);
    expect(result.products[0]).toMatchObject({ delivered: '10', soldLinked: '2', soldEstimated: '4', inStock: '4', sales: '10800', unitCost: { withoutWages: '500', withWages: '1000' } });
    expect(projectProfitWarnings(result)).toEqual([]);
  });

  it('gives no profit before the project is finished, has delivered and has sold', () => {
    const half = { ...costs, movements: [receipt(1, 5, 4_000), invoiced(2, 1, 101)], sales: [sale(101, 1, 1_800)] };
    const open = row(half);
    expect([open.gap, open.profit, open.products[0].unitCost, open.sales.total, open.cost.withWages]).toEqual(['unfinished', null, null, '1800', '10000']);
    // finished by its status: the cost is shared by the five units that came in, and the five missing are named
    const closed = row({ ...half, projects: [project({ status: 'completed' })] });
    expect([closed.gap, pair(closed.profit)]).toEqual([null, [800, -200]]);
    expect(projectProfitWarnings(closed)[0]).toContain('۵ عدد «انگشتر»');
    expect(row({ ...costs, projects: [project({ status: 'cancelled' })] })).toMatchObject({ gap: 'nothing_delivered', profit: null });
    const unsold = row({ ...costs, movements: [receipt(1, 10, 4_000)] });
    expect([unsold.gap, pair(unsold.products[0].unitCost)]).toEqual(['nothing_sold', [500, 1_000]]);
  });

  it('takes a return off its invoice, and what an invoice of the project sold beyond its own goods at its own cost', () => {
    const result = row({
      ...costs,
      movements: [receipt(1, 10, 4_000), invoiced(2, 5, 101), kardex('in', 3, 3, { documentKind: 'return', documentId: 103, returnOfDocumentId: 101 })],
      sales: [
        sale(101, 5, 10_000), sale(103, 3, 6_000, { kind: 'return', returnOfDocumentId: 101 }),
        sale(102, 2, 900, { itemId: STONE, projectId: P, cost: fin(600) }),
        sale(104, 1, 300, { itemId: STONE, projectId: P, kind: 'return', cost: fin(200) }),
      ],
    });
    expect(result.sales).toEqual({ linked: '600', otherGoods: '600', estimated: '4000', total: '4600' });
    // two rings at 500 (1,000 with wages), and stones for 600 less the 200 that came back
    expect([pair(result.soldCost), pair(result.profit), result.products[0].inStock]).toEqual([[1_400, 2_400], [3_200, 2_200], '8']);
  });

  it('puts a return in stock on its own day and not on that of the sale', () => {
    // the five bought and handed to the project on day 3 were the only rings then, so they are no goods of its own
    const result = row({
      ...costs,
      movements: [receipt(1, 10, 4_000), invoiced(2, 10, 101), kardex('in', 3, 5, { documentKind: 'receipt' }), kardex('out', 3, 5, { documentKind: 'remittance', documentId: 105, documentProjectId: P }),
        kardex('in', 5, 4, { documentKind: 'return', documentId: 103, returnOfDocumentId: 101 })],
      sales: [sale(101, 10, 20_000), sale(103, 4, 8_000, { kind: 'return', returnOfDocumentId: 101 })],
    });
    expect(result.products[0]).toMatchObject({ delivered: '10', sentBack: '0', soldEstimated: '6', inStock: '4', sales: '12000' });
  });

  it('does not count its own goods again as a material, and shares the cost of several products by their value', () => {
    const own = kardex('out', 2, 2, { documentKind: 'waste', documentId: 105, documentProjectId: P });
    const pearl = { itemId: 11 };
    const result = row({
      projects: [project({ products: [{ item_id: RING, quantity: 10 }, { item_id: 11, quantity: 5 }] })],
      issues: [issue(6_000), issue(999, { waste: true, itemId: RING, movementId: own.id, quantity: 2 })],
      movements: [receipt(1, 10, 3_000), own, receipt(1, 5, 1_000, pearl), invoiced(3, 5, 101, pearl), invoiced(3, 1, 101)],
      sales: [sale(101, 5, 4_000, pearl), sale(101, 1, 700)],
    });
    expect([result.cost.waste, result.cost.withoutWages]).toEqual(['0', '6000']);
    // rings carry three quarters: 450 each; pearls a quarter: 300 each; two rings are a loss of 900
    expect(result.products.map(p => [p.code, pair(p.unitCost)?.[0], pair(p.profit)?.[0]])).toEqual([['R', 450, -650], ['', 300, 2_500]]);
    expect([pair(result.wastedCost)?.[0], pair(result.profit)?.[0]]).toEqual([900, 1_850]);
  });

  it('leaves transfers, released allocations and a sale without a rial amount out of the sales', () => {
    const result = row({
      ...costs,
      movements: [
        receipt(1, 10, 4_000), kardex('out', 2, 3, { documentType: 'transfer' }), kardex('in', 2, 3, { documentType: 'transfer' }),
        kardex('out', 2, 2, { allocationProjectId: Q, allocationReleased: true }), kardex('in', 3, 2, { documentType: 'آزادسازی تخصیص BOM' }),
        invoiced(4, 1, 106), invoiced(5, 1, 101),
      ],
      sales: [sale(101, 1, 1_800)], unratedInvoices: new Map([[106, { projectId: null, refNumber: 'INV-9' }], [107, { projectId: Q, refNumber: 'INV-10' }], [108, { projectId: null, refNumber: 'INV-11' }]]),
    });
    expect(result.products[0]).toMatchObject({ soldEstimated: '1', otherOut: '1', inStock: '8' });
    expect(projectProfitWarnings(result)).toEqual(['فاکتور ارزی بی نرخ تبدیل در فروش این پروژه نیست: INV-۹.']);
  });

  it('takes waste without a project off the profit, and names the cost of what left in another way beside it', () => {
    const result = row({
      issues: [issue(10_000)], movements: [receipt(1, 10, 10_000), invoiced(2, 5, 101), kardex('out', 3, 3, { documentKind: 'waste', documentId: 109 }), kardex('out', 4, 1, { documentKind: 'remittance', documentId: 110 })],
      sales: [sale(101, 5, 10_000)],
    });
    expect([result.soldCost, result.wastedCost, result.otherOutCost, result.inStockCost, result.profit].map(value => pair(value)?.[0])).toEqual([5_000, 3_000, 1_000, 1_000, 2_000]);
    expect(result.products[0]).toMatchObject({ wasted: '3', wastedEstimated: '3', otherOut: '1', inStock: '1' });
    const notes = projectProfitExplanations(result).join(' ');
    expect([notes.includes('ضایعاتی که سند آن نام پروژه ندارد'), notes.includes('«خروج دیگر»')]).toEqual([true, true]);
  });

  it('names the cost of what was wasted and is in stock before the first sale, and says nothing of a profit then', () => {
    const lost = row({ issues: [issue(8_000)], movements: [receipt(1, 10, 8_000), kardex('out', 2, 10, { documentKind: 'waste', documentId: 109 })] });
    expect([lost.gap, lost.profit, pair(lost.wastedCost), pair(lost.inStockCost)]).toEqual(['nothing_sold', null, [8_000, 8_000], [0, 0]]);
    expect(projectProfitExplanations(lost).join(' ')).not.toContain('سود');
  });

  it('tells goods that went back to the project from goods that never came in', () => {
    const back = (quantity: number) => kardex('out', 2, quantity, { documentKind: 'remittance', documentId: 111, documentProjectId: P });
    const part = row({ ...costs, projects: [project({ status: 'completed' })], movements: [receipt(1, 9, 4_000), back(2), invoiced(3, 1, 101)], sales: [sale(101, 1, 900)] });
    expect(part.products[0]).toMatchObject({ planned: '10', delivered: '7', sentBack: '2' });
    const [returned, missing] = projectProfitWarnings(part);
    expect([returned.startsWith('۲ عدد «انگشتر» پس از ورود به انبار'), missing.includes('۱ عدد «انگشتر» وارد انبار نشده')]).toEqual([true, true]);
    // nothing of the plan is missing: two more came in, or the two came in again
    const whole = row({ ...costs, movements: [receipt(1, 12, 4_000), back(2), invoiced(3, 1, 101)], sales: [sale(101, 1, 900)] });
    expect([whole.products[0].delivered, whole.products[0].sentBack, projectProfitWarnings(whole)]).toEqual(['10', '2', []]);
    const all = row({ ...costs, projects: [project({ status: 'completed' })], movements: [receipt(1, 10, 4_000), back(10)] });
    expect([all.gap, projectProfitWarnings(all).length]).toEqual(['nothing_delivered', 1]);
  });

  it('counts goods that are partly the project\'s own by the rest, and warns of missing materials by materials alone', () => {
    const own = kardex('out', 2, 3, { documentKind: 'waste', documentId: 105, documentProjectId: P });
    const more = { movements: [receipt(1, 2, 4_000), kardex('in', 1, 1), own], projects: [project({ status: 'completed' })] };
    // two of the three wasted rings are its own, the third was bought: a third of the 900
    const partly = row({ ...more, issues: [issue(900, { waste: true, itemId: RING, movementId: own.id, quantity: 3 })] });
    expect([partly.cost.waste, partly.products[0].wasted, partly.notes.issues]).toEqual(['300', '2', 1]);
    const wholly = row({ ...more, movements: [receipt(1, 4, 4_000), own], issues: [issue(0, { waste: true, itemId: RING, movementId: own.id, quantity: 3 })] });
    expect([wholly.notes.issues, wholly.notes.issuesWithoutCost]).toEqual([0, 0]);
    expect(projectProfitWarnings(wholly).join(' ')).toContain('هیچ ماده‌ای');
    const sentBack = row({ ...more, movements: [receipt(1, 4, 4_000), kardex('out', 2, 4, { documentKind: 'remittance', documentId: 111, documentProjectId: P })] });
    expect([sentBack.gap, projectProfitWarnings(sentBack).join(' ').includes('هیچ ماده‌ای')]).toEqual(['nothing_delivered', true]);
    // a project cancelled before any work has no cost to miss, and none to share
    const empty = row({ projects: [project({ status: 'cancelled' })] });
    expect([projectProfitWarnings(empty), empty.inStockCost]).toEqual([[], null]);
    const none = issue(0);
    expect(row({ issues: [{ ...none, quantity: fin(0) }, none] }).notes.issuesWithoutCost).toBe(1);
  });

  it('shares the cost by quantity when the receipts have no value, and takes rework off the value of a receipt', () => {
    const pearl = { itemId: 11 };
    const two = { projects: [project({ products: [{ item_id: RING, quantity: 6 }, { item_id: 11, quantity: 4 }] })], issues: [issue(1_000)] };
    const unit = (movements: ItemMovement[]) => row({ ...two, projects: [{ ...two.projects[0], status: 'completed' }], movements }).products.map(p => pair(p.unitCost)?.[0]);
    expect(unit([receipt(1, 6, 0), receipt(1, 4, 0, pearl)])).toEqual([100, 100]);
    // 3 of the 6 rings went back: 300 of their 600 stay beside the 200 of the pearls, 3:2
    expect(unit([receipt(1, 6, 600), receipt(1, 4, 200, pearl), kardex('out', 2, 3, { documentKind: 'remittance', documentId: 111, documentProjectId: P })])).toEqual([200, 100]);
  });

  it('counts a manual voucher on the work in progress once', () => {
    const voucher = (expenses: number, workInProgress: number) => {
      const own = { voucherId: --nextVoucher };
      return [entry(P, expenses, own), entry(P, workInProgress, { ...own, onWorkInProgress: true })];
    };
    const of = (...vouchers: ProjectVoucherRow[][]) => figuresOf(vouchers.flat())[0];
    expect(of(voucher(300, 0), voucher(0, 200))).toEqual([300, 200, 0, 0]);
    // moved from the work in progress to an expense of the project: the issues count it already
    expect(of(voucher(500, -500))).toEqual([0, 0, 0, 0]);
    expect(of(voucher(700, -500))).toEqual([200, 0, 0, 0]);
    // taken off without an expense: named, and no saving
    expect(of(voucher(100, 0), voucher(0, -400))).toEqual([100, 0, 400, 0]);
  });

  it('moves a cost from one project to another, so all of them together stay the same', () => {
    const side = (projectId: number, expenses: number, workInProgress: number) => [
      entry(projectId, expenses, { voucherId: 1 }), entry(projectId, workInProgress, { voucherId: 1, onWorkInProgress: true }),
    ];
    const of = (...sides: ProjectVoucherRow[][]) => figuresOf(sides.flat(), [P, Q, 3]).map(values => values.slice(0, 3));
    expect(of(side(P, 0, -5_000), side(Q, 0, 5_000))).toEqual([[0, -5_000, 0], [0, 5_000, 0], []]);
    expect(of(side(P, 0, -5_000), side(Q, 3_000, 0))).toEqual([[0, -3_000, 2_000], [3_000, 0, 0], []]);
    // more charged than taken off: the rest is a cost of its own
    expect(of(side(P, 0, -1_000), side(Q, 0, 5_000))).toEqual([[0, -1_000, 0], [0, 5_000, 0], []]);
    // 2,000 of the 5,000 come off an expense of the first, so only 3,000 of the 5,000 taken off its work in progress were moved
    expect(of(side(P, -2_000, -5_000), side(Q, 5_000, 0))).toEqual([[-2_000, -3_000, 2_000], [5_000, 0, 0], []]);
    // two projects give 1,000 and 3,000 to a third that takes 2,000: a quarter and three quarters of it
    expect(of(side(P, 0, -1_000), side(Q, 0, -3_000), side(3, 2_000, 0))).toEqual([[0, -500, 500], [0, -1_500, 1_500], [2_000, 0, 0]]);
    // an amount taken off both has no other side
    expect(of(side(P, 0, -400), side(Q, 0, -600))).toEqual([[0, 0, 400], [0, 0, 600], []]);
  });

  it('counts what the receipts of a project left on an account, and the manual voucher that clears it, as no cost', () => {
    const receiptRow = entry(P, -4_000, { accountId: VARIANCE, source: 'receipt' });
    const onVariance = (amount: number, more: Partial<ProjectVoucherRow> = {}) => entry(P, amount, { accountId: VARIANCE, ...more });
    expect(figuresOf([receiptRow])[0]).toEqual([]);
    expect(figuresOf([receiptRow, onVariance(3_000), onVariance(1_500)])[0]).toEqual([500, 0, 0, 4_000]);
    expect(figuresOf([entry(P, 700, { accountId: VARIANCE, source: 'receipt' }), onVariance(-700)])[0]).toEqual([0, 0, 0, 700]);
    // an expense paid from the treasury is one on any account, as is a manual one of a project without a difference, or on its side
    expect(figuresOf([receiptRow, onVariance(300, { source: 'automatic' })])[0]).toEqual([300, 0, 0, 0]);
    expect(figuresOf([receiptRow, entry(Q, 300, { accountId: VARIANCE })])[1]).toEqual([300, 0, 0, 0]);
    expect(figuresOf([receiptRow, onVariance(-200)])[0]).toEqual([-200, 0, 0, 0]);
    // a difference on one account is not cleared on another
    expect(figuresOf([receiptRow, entry(P, 300)])[0]).toEqual([300, 0, 0, 0]);
  });

  it('leaves the cost of a project alone when the difference of its receipts moves to another account of it', () => {
    const own = { accountId: VARIANCE, voucherId: 1 };
    const beside = (amount: number, more: Partial<ProjectVoucherRow> = {}) => entry(P, amount, { voucherId: 1, ...more });
    const left = (amount: number) => entry(P, amount, { accountId: VARIANCE, source: 'receipt' });
    // an expense of 4,000 that the typed cost held already: 6005 is cleared by the account of the expense
    expect(figuresOf([entry(P, 4_000), left(-4_000), entry(P, 4_000, own), beside(-4_000)])[0]).toEqual([4_000, 0, 0, 0]);
    expect(figuresOf([left(700), entry(P, -700, own), beside(700)])[0]).toEqual([0, 0, 0, 0]);
    expect(figuresOf([left(700), entry(P, -700, own), beside(700, { onWorkInProgress: true })])[0]).toEqual([0, 0, 0, 0]);
    expect(figuresOf([left(-4_000), entry(P, 4_000, own), beside(-4_000, { onWorkInProgress: true })])[0]).toEqual([0, 0, 0, 0]);
    // a part of it moves and the rest leaves the project; an expense in the same voucher stays one
    expect(figuresOf([left(-4_000), entry(P, 4_000, own), beside(-1_000), beside(500, { accountId: 7002 })])[0]).toEqual([500, 0, 0, 3_000]);
    // moved to another expense and cleared there: no saving; an expense there later is one
    const later = { accountId: 6003, voucherId: 2 };
    expect(figuresOf([left(3_000), entry(P, -3_000, own), beside(3_000, { accountId: 6003 }), entry(P, -3_000, later)])[0]).toEqual([0, 0, 0, 3_000]);
    expect(figuresOf([entry(P, 4_000), left(-4_000), entry(P, 4_000, own), beside(-4_000), entry(P, 500, { voucherId: 2 })])[0]).toEqual([4_500, 0, 0, 0]);
  });

  it('counts a difference that moves to another project for both, so all of them together stay the same', () => {
    const [own, others] = [{ accountId: VARIANCE, voucherId: 1 }, { voucherId: 1 }];
    const left = (projectId: number, amount: number) => entry(projectId, amount, { accountId: VARIANCE, source: 'receipt' });
    // 3,000 of the real cost of the first was a cost of the second
    expect(figuresOf([left(P, 3_000), entry(P, -3_000, own), entry(Q, 3_000, others)])).toEqual([[-3_000, 0, 0, 0], [3_000, 0, 0, 0]]);
    expect(figuresOf([left(P, 3_000), entry(P, -3_000, own), entry(Q, 3_000, { ...others, onWorkInProgress: true })])).toEqual([[-3_000, 0, 0, 0], [0, 3_000, 0, 0]]);
    // the typed cost of the second held 3,000 that left the work in progress of the first
    const typed = [left(Q, -3_000), entry(Q, 3_000, own), entry(P, -3_000, { ...others, onWorkInProgress: true })];
    expect(figuresOf(typed)).toEqual([[0, -3_000, 0, 0], [3_000, 0, 0, 0]]);
    // its own row stands against its own difference first: nothing moves between the two
    expect(figuresOf([left(P, -3_000), entry(P, 3_000, own), ...typed]).map(values => values.slice(0, 2))).toEqual([[0, 0], [0, 0]]);
    // two differences against each other are both cleared
    expect(figuresOf([left(P, -3_000), left(Q, 3_000), entry(P, 3_000, own), entry(Q, -3_000, own)])).toEqual([[0, 0, 0, 3_000], [0, 0, 0, 3_000]]);
  });

  it('clears each difference by a voucher of its day or later, and those above and below zero apart', () => {
    const left = (amount: number, day: string) => entry(P, amount, { accountId: VARIANCE, source: 'receipt', day });
    const byHand = (amount: number, day: string) => entry(P, amount, { accountId: VARIANCE, day });
    expect(figuresOf([left(-4_000, '2026-05-01'), left(1_000, '2026-05-02'), byHand(4_000, '2026-05-03')])[0]).toEqual([0, 0, 0, 4_000]);
    expect(figuresOf([byHand(800, '2026-04-30'), left(-1_000, '2026-05-01'), byHand(1_000, '2026-05-01')])[0]).toEqual([800, 0, 0, 1_000]);
    expect(figuresOf([byHand(800, '2026-04-30'), left(-1_000, '2026-05-01')])[0]).toEqual([800, 0, 0, 0]);
    expect(figuresOf([left(-600, '2026-05-01'), left(-400, '2026-05-02'), byHand(1_000, '2026-05-03')])[0]).toEqual([0, 0, 0, 1_000]);
    // one voucher with what the two leave together clears both, so what comes later on the account is a cost
    const net = [left(-4_000, '2026-05-01'), left(1_000, '2026-05-02'), byHand(3_000, '2026-05-03')];
    expect([1_000, -1_000].map(later => figuresOf([...net, byHand(later, '2026-05-04')])[0])).toEqual([[1_000, 0, 0, 3_000], [-1_000, 0, 0, 3_000]]);
    expect(figuresOf([...net.slice(0, 2), byHand(2_000, '2026-05-03'), byHand(1_000, '2026-05-04'), byHand(500, '2026-05-05')])[0]).toEqual([500, 0, 0, 3_000]);
  });
});

function figuresOf(vouchers: ProjectVoucherRow[], ids = [P, Q]): number[][] {
  const found = voucherCosts(vouchers);
  return ids.map(id => { const c = found.get(id); return c ? [c.expenses, c.workInProgress, c.withdrawn, c.cleared].map(Number) : []; });
}
