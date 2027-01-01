import request from 'supertest';
import { and, eq, inArray } from 'drizzle-orm';
import { TestCaseResult, makeTestCase } from '../types.js';
import { orm } from '../../db/drizzle.js';
import { transfers } from '../../db/schema.js';

/**
 * Package 6 (inventory and Kardex), TD-493 / B06-14: a deleted transfer design is no longer read (404 when no product
 * uses its code), and saving its code again revives the same row under its row lock instead of failing on the unique
 * constraint. On v9.0.94 the deleted row was still returned with its image and saving it again answered 409 «مقدار وارد
 * شده تکراری است».
 */
export async function runTransferCodeLifecycleTests(shouldRun: (id: string, ...extra: string[]) => boolean): Promise<TestCaseResult[]> {
  const results: TestCaseResult[] = [];
  const id = 'reg_transfer_code_lifecycle_td_493';
  if (!shouldRun(id, 'td493', 'transfer', 'design', 'package6')) return results;

  const name = 'v9.0.95: a deleted transfer design answers 404 and saving its code again revives the same row (TD-493)';
  const tStart = Date.now();
  const code = `T493${Date.now() % 1000000}`;
  const storedInPersian = `${code}P`.replace(/[0-9]/g, d => String.fromCharCode(0x06F0 + Number(d)));
  try {
    const { getTestApp, getAdminSession } = await import('../fixtures/httpTestHelper.js');
    const app = await getTestApp();
    const admin = await getAdminSession();
    const save = (body: Record<string, unknown>) => request(app).post('/api/transfers')
      .set('Cookie', admin.cookie).set('x-csrf-token', admin.csrfToken).send(body);

    const wrong: string[] = [];
    const created = await save({ code, title: 'td493 design', version: null, image: '/uploads/td493.webp', notes: 'td493' });
    if (created.status !== 200) throw new Error(`create answered ${created.status}: ${JSON.stringify(created.body).slice(0, 200)}`);
    const firstId = Number(created.body?.data?.id);

    const deleted = await request(app).delete(`/api/transfers/${code}`).set('Cookie', admin.cookie).set('x-csrf-token', admin.csrfToken);
    if (deleted.status !== 200) wrong.push(`delete answered ${deleted.status}`);

    const read = await request(app).get(`/api/transfers/${code}`).set('Cookie', admin.cookie);
    if (read.status !== 404) wrong.push(`GET of the deleted design answered ${read.status} (image ${read.body?.data?.image})`);

    // v12 evaluation: the code typed in Persian digits is the same code
    const typedInPersian = code.replace(/[0-9]/g, d => String.fromCharCode(0x06F0 + Number(d)));
    const again = await save({ code: typedInPersian, title: 'td493 again', version: null, notes: 'td493 again' });
    if (again.status !== 200) wrong.push(`saving the deleted code again answered ${again.status}: ${JSON.stringify(again.body).slice(0, 200)}`);
    const rows = await orm.select().from(transfers).where(eq(transfers.code, code));
    const live = rows.filter(r => r.isDeleted === 0);
    if (rows.length !== 1 || live.length !== 1 || live[0].id !== firstId || live[0].title !== 'td493 again' || live[0].image !== '') {
      wrong.push(`rows after saving again ${JSON.stringify(rows.map(r => ({ id: r.id, d: r.isDeleted, t: r.title, i: r.image })))}, expected the revived row ${firstId} without the old image`);
    }
    const reread = await request(app).get(`/api/transfers/${code}`).set('Cookie', admin.cookie);
    if (reread.status !== 200 || reread.body?.data?.title !== 'td493 again') wrong.push(`GET after reviving answered ${reread.status} ${reread.body?.data?.title}`);

    // a design stored with Persian digits before is edited as the record it is, never copied to the Latin code
    await orm.insert(transfers).values({ code: storedInPersian, title: 'stored before' });
    const bothCodes = [storedInPersian, `${code}P`];
    const edited = await save({ code: storedInPersian, title: 'edited', version: 1 });
    const both = await orm.select().from(transfers).where(inArray(transfers.code, bothCodes));
    if (edited.status !== 200 || both.length !== 1 || both[0].title !== 'edited') {
      wrong.push(`editing a code stored in Persian digits answered ${edited.status}: ${JSON.stringify(both.map(r => ({ c: r.code, t: r.title })))}`);
    }

    // deleted after the form was opened: the edit is refused, and no design of the Latin code appears
    await orm.update(transfers).set({ isDeleted: 1 }).where(eq(transfers.code, storedInPersian));
    const late = await save({ code: storedInPersian, title: 'too late', version: both[0]?.version ?? 1 });
    const stillLive = await orm.select().from(transfers).where(and(inArray(transfers.code, bothCodes), eq(transfers.isDeleted, 0)));
    if (late.status !== 409 || stillLive.length !== 0) wrong.push(`editing a deleted design answered ${late.status} and left ${stillLive.length} live`);

    if (wrong.length > 0) throw new Error(wrong.join('; '));
    results.push(makeTestCase({
      id, name, layer: 'regression', executionType: 'real_database', passed: true, durationMs: Date.now() - tStart,
      details: 'deleted design 404; same code saved again revived row with the new title; read back 200',
    }));
  } catch (err) {
    results.push(makeTestCase({
      id, name, layer: 'regression', executionType: 'real_database', passed: false, durationMs: Date.now() - tStart,
      error: err instanceof Error ? err.message : String(err),
    }));
  } finally {
    await orm.update(transfers).set({ isDeleted: 1 }).where(and(inArray(transfers.code, [code, storedInPersian]), eq(transfers.isDeleted, 0))).catch(() => undefined);
  }
  return results;
}
