import { describe, expect, it } from 'vitest';
import { fin } from '../../lib/financialDecimal';
import { matchProjectStock, type StockMovement, type StockUse } from '../../services/managementView/projectStockMatching';

// v12: where the goods of a project went, for one item («سود پروژه‌ها»); every figure by hand
const P = 1;
const Q = 2;

let nextId = 0;
const move = (day: number, quantity: number, use: StockUse): StockMovement => ({ id: ++nextId, day: `2026-05-${String(day).padStart(2, '0')}`, quantity: fin(quantity), use });
const made = (day: number, quantity: number, projectId = P) => move(day, quantity, { kind: 'delivery', projectId });
const bought = (day: number, quantity: number) => move(day, quantity, { kind: 'arrival' });
const sold = (day: number, quantity: number, documentId: number, projectId: number | null = null) => move(day, quantity, { kind: 'sale', documentId, projectId });
type IssuedBy = 'allocation' | 'remittance' | 'waste';
const issued = (day: number, quantity: number, by: IssuedBy = 'remittance', projectId = P) => move(day, quantity, { kind: 'project_issue', projectId, by });
const gone = (day: number, quantity: number) => move(day, quantity, { kind: 'outflow', documentId: null, projectId: null });
const sentBack = (day: number, quantity: number) => move(day, quantity, { kind: 'supplier_return', documentId: 900 });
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

  it('takes goods that went back to their supplier from those that were bought, not from a project', () => {
    // all 5 bought went back, so the 5 sold after it are of the project, although its goods are the older ones
    expect(matchOf([made(1, 5), bought(2, 5), sentBack(3, 5), sold(4, 5, 101)])).toMatchObject({ estimated: { 101: 5 }, otherOut: 0, inStock: 0 });
    // the sale before it left them for the supplier too
    expect(matchOf([bought(1, 5), made(2, 5), sold(3, 6, 101), sentBack(4, 4)])).toMatchObject({ estimated: { 101: 5 }, otherOut: 0, inStock: 0 });
    // nothing else stands in stock: the rows do not agree with what was bought, and the project's goods are gone
    expect(matchOf([made(1, 5), sentBack(2, 2)])).toMatchObject({ otherOut: 2, inStock: 3 });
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
    const both = [made(1, 6), made(1, 6, Q), twelve, bought(3, 8), back(3, 8, twelve), sold(4, 8, 105), sold(5, 2, 106, P), sold(6, 6, 107, Q)];
    expect([matchOf(both), matchOf(both, Q)]).toMatchObject([{ linked: { 106: 2 }, estimated: { 104: 4 }, inStock: 0 }, { linked: { 107: 6 }, estimated: {}, inStock: 0 }]);
  });

  it('keeps what a project has of its returned goods when an invoice of another one finds less of them', () => {
    const [R, first, second, third] = [3, sold(2, 10, 101), sold(7, 2, 104), sold(9, 3, 105)];
    const back = (day: number, quantity: number, of: StockMovement) => move(day, quantity, { kind: 'return', of: of.id });
    const early = [made(1, 10), first, made(3, 10, Q), back(4, 4, first), sold(4, 4, 102), sold(5, 4, 103, P)];
    // the two of the third project came back twice, and its invoice finds both; the first two projects stay as they were
    const story = [...early, sold(5, 6, 108), made(6, 2, R), second, back(7, 2, second), bought(8, 3), third, back(9, 2, third), sold(10, 2, 106, R)];
    expect(matchOf(story, R)).toMatchObject({ linked: { 106: 2 }, estimated: {} });
    expect([matchOf(story), matchOf(story, Q)]).toMatchObject([{ linked: { 103: 4 }, estimated: { 101: 6 } }, { estimated: { 102: 4, 108: 6 }, otherOut: 0 }]);
    // one ring of the project came back, not two
    const [one, two] = [sold(2, 1, 101), sold(4, 2, 102)];
    const short = [made(1, 1), one, back(2, 1, one), made(3, 2, Q), two, back(4, 2, two), sold(5, 2, 103, P)];
    expect([matchOf(short), matchOf(short, Q)]).toMatchObject([{ linked: { 103: 1 }, estimated: {}, inStock: 0 }, { otherOut: 1, inStock: 1 }]);
  });

  it('gives back to each project what an invoice of another one had taken of it, and bought goods to an allocation', () => {
    const [R, ten, five] = [3, sold(2, 10, 101, P), sold(2, 5, 104)];
    const back = (day: number, quantity: number, of: StockMovement) => move(day, quantity, { kind: 'return', of: of.id });
    const story = [made(1, 6), made(1, 4, Q), ten, back(3, 4, ten), made(4, 4, R), sold(5, 4, 102), sold(6, 4, 103, Q)];
    expect([P, Q, R].map(id => matchOf(story, id))).toMatchObject([{ linked: { 101: 6 } }, { linked: { 103: 4 }, estimated: {}, otherOut: 0 }, { estimated: { 102: 4 }, otherOut: 0 }]);
    // the three that came back are enough for the waste, so the invoice before them took the oldest again
    const three = sold(2, 3, 106, Q);
    expect(matchOf([made(1, 5), three, bought(3, 6), sold(4, 2, 107, Q), back(5, 3, three), issued(6, 2, 'waste')])).toMatchObject({ wasted: 2, otherOut: 2, inStock: 1 });
    const own = [bought(1, 5), five, back(3, 5, five), made(4, 5), sold(5, 5, 105), issued(6, 5, 'allocation')];
    expect(matchOf(own)).toMatchObject({ delivered: 5, estimated: { 105: 5 }, inStock: 0 });
  });

  it('matches the rows again until what came back is what the claims were told', () => {
    const back = (day: number, quantity: number, of: StockMovement) => move(day, quantity, { kind: 'return', of: of.id });
    // both rings that came back are of the project, enough for its invoice, so the sale before it takes the oldest, its third
    const two = sold(3, 2, 101);
    expect(matchOf([made(1, 3), bought(2, 2), two, sold(4, 1, 102), back(5, 2, two), sold(6, 2, 103, P)]))
      .toEqual({ delivered: 3, linked: { 103: 2 }, estimated: { 101: 0, 102: 1 }, wasted: 0, otherOut: 0, inStock: 0 });
    // the invoice of each project finds its own goods, and the first sale takes the one the other project has beyond its invoice
    const both = sold(4, 2, 102);
    const story = [made(1, 2), made(2, 3, Q), sold(3, 1, 101), both, back(5, 2, both), sold(6, 2, 103, Q), sold(7, 2, 104, P)];
    expect([matchOf(story), matchOf(story, Q)]).toMatchObject([{ linked: { 104: 2 }, estimated: {}, otherOut: 0 }, { linked: { 103: 2 }, estimated: { 101: 1 }, inStock: 0 }]);
    // three rounds: the sale of day 7 leaves both rings of the project to its invoice
    const [first, second] = [sold(1, 2, 101), sold(3, 2, 102)];
    expect(matchOf([made(1, 2), first, bought(1, 2), back(1, 2, first), second, back(3, 2, second), sold(7, 1, 106), sold(8, 3, 107, P)]))
      .toMatchObject({ linked: { 107: 2 }, estimated: {}, inStock: 0 });
  });

  it('counts what comes back once, whether an invoice had claimed it or not', () => {
    const back = (day: number, quantity: number, of: StockMovement) => move(day, quantity, { kind: 'return', of: of.id });
    // the invoice of day 2 took two of the other project before its own came, and one of the two is back: that project has no more
    const [early, whole] = [sold(2, 2, 101, P), sold(5, 1, 102, Q)];
    const story = [made(1, 2, Q), early, back(3, 1, early), made(4, 2), whole, back(6, 1, whole), sold(7, 1, 105), sold(8, 2, 106, Q)];
    expect(matchOf(story, Q)).toMatchObject({ delivered: 2, linked: { 106: 1 }, estimated: { 105: 1 }, otherOut: 0, inStock: 0 });
    // taken by an invoice of its own project and back: claimed already, with no second claim on the ring of the other one
    const six = sold(7, 2, 106, Q);
    expect(matchOf([made(4, 2), six, made(8, 1, Q), back(9, 2, six), sold(10, 2, 109, Q), bought(11, 1), sold(11, 1, 110), sold(12, 1, 111, P)]))
      .toMatchObject({ linked: { 111: 1 }, estimated: {}, otherOut: 1, inStock: 0 });
    // a ring its own invoice had claimed and a ring of it that another sale took stand together after one return
    const one = sold(4, 1, 102, Q);
    const twice = sold(5, 1, 104, Q);
    expect(matchOf([made(2, 1, Q), one, back(4, 1, one), twice, bought(5, 2), back(6, 1, twice), sold(8, 1, 108), sold(8, 2, 109, Q)], Q))
      .toMatchObject({ linked: { 109: 1 }, estimated: {}, inStock: 0 });
    const [other, mixed] = [sold(2, 1, 103, Q), sold(3, 2, 105, P)];
    expect(matchOf([made(2, 2), other, bought(3, 1), mixed, back(5, 2, mixed), made(6, 1, Q), sold(8, 1, 108), sold(9, 2, 109, P)]))
      .toMatchObject({ linked: { 109: 2 }, estimated: {}, inStock: 0 });
  });

  it('answers with a matching that met every claim when the rounds never settle', () => {
    const back = (day: number, quantity: number, of: StockMovement) => move(day, quantity, { kind: 'return', of: of.id });
    const come = [bought(1, 1), bought(1, 1), made(2, 1, Q), made(2, 2, Q), made(3, 1, Q), made(3, 1), sold(4, 1, 101)];
    const [a, b, c] = [sold(4, 2, 102), sold(5, 1, 103), sold(6, 2, 104)];
    const story = [...come, a, b, c, made(7, 1), back(7, 1, a), sold(7, 1, 105), sold(7, 1, 106), back(7, 1, c), back(8, 1, c), back(8, 1, b),
      issued(9, 3, 'remittance', Q), issued(10, 1, 'allocation', Q)];
    // everything has left: the remittance found its three and the allocation the last one of the project
    expect(matchOf(story)).toEqual({ delivered: 2, linked: {}, estimated: { 105: 1, 106: 1 }, wasted: 0, otherOut: 0, inStock: 0 });
    expect(Number(matchProjectStock(story).get(Q)?.sentBack)).toBe(4);
  });

  it('counts the goods of several projects that can still be there together', () => {
    // five of the twenty were left when ten more came in, of a third project or bought
    for (const later of [made(3, 10, 3), bought(3, 10)]) {
      const rows = [made(1, 10), made(1, 10, Q), sold(2, 15, 101), later, issued(4, 5), issued(5, 5, 'remittance', Q)];
      expect([P, Q, 3].map(id => Number(matchProjectStock(rows).get(id)?.sentBack ?? 0))).toEqual([5, 0, 0]);
    }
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
      // some of the sales come back in part, on their day or later, and more leaves after that
      for (const sale of rows.filter(r => r.use.kind === 'sale' && next(2))) {
        rows.push(move(Number(sale.day.slice(-2)) + next(3), Math.min(Number(sale.quantity), (1 + next(8)) / 2), { kind: 'return', of: sale.id }), sold(7 + next(2), 1 + next(4), 300 + next(4), next(2) ? P : null));
      }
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
