import { sql } from 'drizzle-orm';
import { orm } from '../../db/drizzle.js';
import { brief, codeOf, ok } from './receiptsOnInvoicesV11Tests.js';
import { balanced, bodyOf, correct, debtOf, expectIs, reportsAgree, returnOf, send, sheetOf, type Admin, type World } from './salesCorrectionTestKit.js';

const CARTON = 'کارتن';

/**
 * v12 request 9, with the second unit of an item (request 7): a line sold by the carton at a price that does not divide by its
 * twelve pieces. Red with four decimals: a discount alone was refused, and the invoice never came back to its first price.
 */
export async function secondUnitCase(admin: Admin, w: World, problems: string[]): Promise<string> {
  await orm.execute(sql`UPDATE items SET unit = 'عدد', second_unit = ${CARTON}, second_unit_ratio = 0.083333333333 WHERE id = ${w.item.id}`);
  await w.doc('receipt', w.supplier, 1000, 'final', { items: [{ itemId: w.item.id, quantity: 100, unit_price: 1000 }] });
  const carton = { itemId: w.item.id, quantity: 1, unit_price: 1_000_000, enteredUnit: CARTON };
  const voided = async (what: string, id: number) => {
    const res = await admin.del(`/api/documents/${id}`);
    if (!ok(res)) problems.push(`voiding ${what} answered ${brief(res)}`);
  };

  const invoice = await w.doc('invoice', w.customer, 0, 'final', { items: [carton] });
  const [line] = (await sheetOf(admin, invoice)).lines;
  expectIs(problems, 'the line as written', [line.quantity, line.enteredQuantity, line.enteredUnit, line.unitPrice, line.issuedUnitPrice], [12, 1, CARTON, 1_000_000, 1_000_000]);
  expectIs(problems, 'a discount alone', (await correct(admin, w, invoice, [{ unitPrice: 1_000_000, discount: 50_000 }])).amount, -50_000);
  expectIs(problems, 'a price of the carton', (await correct(admin, w, invoice, [{ unitPrice: 700_000 }])).amount, -250_000);
  expectIs(problems, 'the record in the unit of the line', (await sheetOf(admin, invoice)).corrections[0].lines.map(l => [l.oldUnitPrice, l.newUnitPrice]), [[1_000_000, 700_000]]);
  const body = await bodyOf(admin, w, invoice, [{ unitPrice: 800_000 }]);
  const unsaid = await admin.post(`/api/documents/${invoice}/sales-corrections`, { ...body, lines: body.lines.map(l => ({ ...l, enteredUnit: undefined })) });
  if (unsaid.status !== 422 || codeOf(unsaid) !== 'SALES_CORRECTION_UNIT') problems.push(`a price without its unit answered ${brief(unsaid)}, expected 422 SALES_CORRECTION_UNIT`);
  expectIs(problems, 'the first price again', (await correct(admin, w, invoice, [{ unitPrice: 1_000_000 }])).amount, 300_000);
  const same = await send(admin, w, invoice, [{ unitPrice: 1_000_000 }]);
  if (codeOf(same) !== 'SALES_CORRECTION_NO_CHANGE') problems.push(`the same price answered ${brief(same)}, expected SALES_CORRECTION_NO_CHANGE`);
  await voided('the invoice at its first price', invoice);
  expectIs(problems, 'debt after the void', await debtOf(admin, w.customer.id), 0);

  // the same goods by the piece and by the carton: correcting the pieces leaves the price of the carton whole
  const mixed = await w.doc('invoice', w.customer, 0, 'final', { items: [{ itemId: w.item.id, quantity: 10, unit_price: 90_000 }, carton] });
  await correct(admin, w, mixed, [{ unitPrice: 85_000 }]);
  const back = await returnOf(admin, w, mixed, 2);
  if (!ok(back)) throw new Error(`setup: the return answered ${brief(back)}`);
  await voided('the return', Number(back.body.docId));
  expectIs(problems, 'corrections after the void of the return', (await sheetOf(admin, mixed)).corrections.length, 1);
  expectIs(problems, 'debt of both lines', await debtOf(admin, w.customer.id), 1_850_000);
  await correct(admin, w, mixed, [{ unitPrice: 90_000 }]);
  await reportsAgree(problems, admin, w, 'both lines');
  await voided('the invoice of both lines', mixed);
  expectIs(problems, 'debt at the end', await debtOf(admin, w.customer.id), 0);
  await balanced(problems, w, 'at the end');
  return 'a line sold by the carton is corrected by the carton, and comes back to its first price to the last rial';
}
