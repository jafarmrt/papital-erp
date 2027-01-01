import type { TestCaseResult } from '../types.js';
import type { Harness, ShouldRun } from '../security/workflowTestHarness.js';
import type { ProcurementOrder } from '../../types.js';
import { testSupplier } from '../fixtures/factories.js';
import { brief } from './documentEntryTests.js';
import { approvedRequisition, fixture, formRow } from './procurementRequisitionTests.js';
import { expectThat, getOk, type Q } from './purchaseCorrectionV12Tests.js';
import { runReservationCases } from './stockReservationTests.js';

/**
 * v12: a received order whose price is corrected above the limit over the approved estimate. The correction is recorded by a
 * holder of the approve permission who gave the order no price, discount or rate.
 */
export async function runPurchaseCorrectionOrderTests(shouldRun: ShouldRun): Promise<TestCaseResult[]> {
  return runReservationCases(shouldRun, [
    ['reg_purchase_correction_order_v12',
      'v12: a price above the approved estimate is corrected by an approver who had no part in the price of the order, and the order list shows the corrected amount',
      ['purchase_correction', 'procurement'], orderCase],
  ]);
}

type Session = Harness['admin'];
interface OrderLine { item: number; quantity: number; price: number; discount?: number }

async function orderCase(h: Harness, wrong: string[]): Promise<string> {
  const f = await fixture(h);
  const is = expectThat(wrong);
  const supplier = await testSupplier(`correction ${h.tag}`);
  const keys = [
    'products.view', 'procurement.view', 'procurement.order', 'procurement.approve', 'warehouse.view', 'warehouse.in', 'documents.view', 'documents.edit', 'documents.finalize',
    'accounting.view', 'accounting.purchase_correction',
  ];
  const [buyer, editor, approver] = [await h.sessionWith(keys), await h.sessionWith(keys), await h.sessionWith(keys)];
  const must = async (what: string, attempt: Promise<{ status: number; body?: unknown }>) => {
    const res = await attempt;
    if (res.status >= 300) throw new Error(`setup: ${what} answered ${brief(res)}`);
    return res;
  };

  /** 10 stones at 1,000 and 5 clasps at 2,000, ordered by the buyer */
  const newOrder = async () => {
    const [stone, clasp] = [(await f.item()).id, (await f.item()).id].map(Number);
    const requisition = await approvedRequisition(h, f, [formRow({ id: stone } as never, 10, 1000), formRow({ id: clasp } as never, 5, 2000)]);
    const line = (itemId: number, quantity: number, unitPrice: number) => ({ itemId, quantity, unitPrice, unit: 'عدد' });
    const res = await must('the order', h.post(`/api/procurement/requisitions/${requisition.id}/convert-to-orders`, {
      orderGroups: [{ supplierName: supplier, targetWarehouse: f.wh, docType: 'receipt', status: 'draft', items: [line(stone, 10, 1000), line(clasp, 5, 2000)] }],
    }, buyer));
    const id = Number((res.body as { data?: { createdDocuments?: Array<{ id: number }> } }).data?.createdDocuments?.[0]?.id);
    const version = async () => Number((await h.q(`SELECT version FROM documents WHERE id = $1`, [id]))[0].version);
    return {
      id, stone, clasp, version, requisitionId: requisition.id,
      edit: async (body: Q, session: Session, lines?: OrderLine[]) => must('the edit', h.put(`/api/documents/${id}`, {
        ...body, version: await version(),
        ...(lines ? { items: lines.map(l => ({ itemId: l.item, quantity: l.quantity, unit_price: l.price, discount: l.discount ?? 0, location: f.wh })) } : {}),
      }, session)),
      finalize: async (body: Q, session: Session) => must('the finalize', h.put(`/api/documents/${id}/finalize`, { ...body, version: await version() }, session)),
      deliver: async () => must('the delivery', f.deliver(id, buyer)),
    };
  };
  type Order = Awaited<ReturnType<typeof newOrder>>;
  /** the status of a correction of the stones to ten times the estimate, for each user */
  const statuses = async (order: Order, unitPrice = 10_000) => {
    const answers: number[] = [];
    for (const session of [buyer, editor, approver]) {
      const sheet = (await h.get(`/api/documents/${order.id}/price-corrections`, session)).body as { version: number; lines: Array<{ documentItemId: number; itemId: number }> };
      const line = sheet.lines.find(l => l.itemId === order.stone);
      const res = await h.post(`/api/documents/${order.id}/price-corrections/preview`, {
        version: sheet.version, reason: 'the bill came later', lines: [{ documentItemId: line?.documentItemId, unitPrice, discount: 0 }],
      }, session);
      answers.push(res.status);
    }
    return answers.join();
  };

  const plain = await newOrder();
  // a note, a line taken off and another quantity are no price
  await plain.edit({ notes: 'waits at the door' }, editor);
  await plain.edit({}, buyer, [{ item: plain.stone, quantity: 10, price: 1000, discount: 100 }, { item: plain.clasp, quantity: 5, price: 2000 }]);
  await plain.edit({}, editor, [{ item: plain.stone, quantity: 8, price: 1000, discount: 100 }]);
  await plain.deliver();
  is('an order whose note, lines and quantity another user changed', await statuses(plain), '403,200,200');

  const priced = await newOrder();
  await priced.edit({}, editor, [{ item: priced.stone, quantity: 10, price: 1100 }, { item: priced.clasp, quantity: 5, price: 2000 }]);
  await priced.deliver();
  is('an order another user gave a price within the limit', await statuses(priced), '403,403,200');

  const foreign = await newOrder();
  await foreign.edit({ currency: 'USD', exchangeRate: 100_000 }, buyer, [{ item: foreign.stone, quantity: 10, price: 0.01 }, { item: foreign.clasp, quantity: 5, price: 0.02 }]);
  await foreign.finalize({ exchangeRate: 50_000 }, editor);
  is('an order that got another rate at the finalize', await statuses(foreign, 1), '403,403,200');

  // issued before the users of its price were kept: the name on it counts from its first edit on
  const older = await newOrder();
  await h.q(`UPDATE documents SET order_price_approval = NULL WHERE id = $1`, [older.id]);
  await older.edit({ notes: 'waits at the door' }, editor);
  await older.deliver();
  is('an order issued before its users were kept', await statuses(older), '403,200,200');

  const raised = await newOrder();
  await h.q(`UPDATE documents SET order_price_approval = NULL WHERE id = $1`, [raised.id]);
  await raised.edit({}, editor, [{ item: raised.stone, quantity: 10, price: 1500 }, { item: raised.clasp, quantity: 5, price: 2000 }]);
  await must('the approval of the price', h.post(`/api/procurement/orders/${raised.id}/approve-price`, { version: await raised.version() }, approver));
  await raised.deliver();
  is('an order another user raised above the limit, with an approval', await statuses(raised), '403,403,200');

  const sheet = (await h.get(`/api/documents/${plain.id}/price-corrections`, approver)).body as { version: number; lines: Array<{ documentItemId: number }> };
  const recorded = await h.post(`/api/documents/${plain.id}/price-corrections`, {
    version: sheet.version, reason: 'the bill came later', lines: [{ documentItemId: sheet.lines[0].documentItemId, unitPrice: 10_000, discount: 100 }],
  }, approver);
  if (recorded.status !== 201) wrong.push(`the correction of the approver answered ${brief(recorded)}`);
  const orders = await getOk<{ data: ProcurementOrder[] }>(h, `/api/procurement/orders?requisitionId=${plain.requisitionId}`);
  const row = orders.data.find(o => o.id === plain.id);
  // the amount of the list is before the discounts
  is('order list', `${row?.totalAmount} ${row?.priceCorrection} ${row?.items[0]?.unitPrice}`, '80000 72000 1000');
  return 'who gave the order a price or a rate does not correct it above the limit; another approver does';
}
