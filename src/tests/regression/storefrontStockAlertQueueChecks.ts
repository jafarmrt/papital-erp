import net from 'net';
import { asc, eq, inArray, sql } from 'drizzle-orm';
import type request from 'supertest';
import { orm } from '../../db/drizzle.js';
import { storefrontSmsMessages, storefrontStockAlerts } from '../../db/schema.js';
import { phoneMatchKey } from '../../lib/search/phoneMatchKey.js';
import { EMAIL_TEST_SMTP_ENV } from '../../services/storefront/storefrontEmailClient.js';
import { sendDueMessagesOnce } from '../../services/storefront/storefrontSms.service.js';
import { checkStockAlertsOnce, sendDueStockEmailsOnce } from '../../services/storefront/storefrontStockAlertWorker.js';

/**
 * v12 phase 12d reviews (rounds 2 to 4), a part of `storefrontStockAlertsV12Tests.ts` kept apart for its length: the email
 * queue of «موجود شد خبرم کن». A queued email whose product is out of stock again waits again (or is closed when the
 * buyer asked anew); a server's refusal for now is tried again, one for good is not; a sent email its row cannot record
 * is never sent again; texts of the kind wait while the switch is off; a failure recorded nowhere counts once; the
 * shop's own server failing gives the tries back; a row at its most tries or queued a day is closed. Each wrong outcome
 * is added to `wrong`.
 */
type Caller = { get: (url: string) => request.Test; post: (url: string, body?: Record<string, unknown>) => request.Test };
export interface EmailQueueContext {
  site: (session?: string) => Caller;
  erp: { get: (url: string) => request.Test; put: (url: string, body: Record<string, unknown>) => request.Test };
  tokenB: string;
  S: string;
  slugBand: string;
  slugGem: string;
  slugHidden: string;
  band: { id: number };
  gem: { id: number };
  hidden: { id: number };
  accountB: { id: number };
  phoneA: string;
  mail: { received: Array<{ data: string }>; answers: { rcpt: string; dropAfterData: boolean }; port: number };
  restock: (itemId: number, qty: number) => Promise<void>;
  alertsOf: (accountId: number) => Promise<Array<typeof storefrontStockAlerts.$inferSelect>>;
}

export async function emailQueueChecks(ctx: EmailQueueContext, wrong: string[]): Promise<void> {
  const { site, erp, tokenB, S, slugBand, slugGem, slugHidden, band, gem, hidden, accountB, phoneA, mail, restock, alertsOf } = ctx;
  // 8b) round 2: a queued email whose product is out again waits again; a server's refusal for now is tried again, one
  //     for good is not; a row claimed its most times, or queued over a day, is closed
  const bandOfB = async () => (await alertsOf(accountB.id)).filter(r => r.itemId === band.id).at(-1);
  if ((await site(tokenB).post(`${S}/${slugBand}`)).status !== 200) wrong.push('B could not ask for band again');
  await restock(band.id, 1);
  await checkStockAlertsOnce();
  if ((await bandOfB())?.status !== 'queued') wrong.push(`B's second band email was not queued: ${(await bandOfB())?.status}`);
  await restock(band.id, 0);
  const outAgain = await sendDueStockEmailsOnce();
  const waitsAgain = await bandOfB();
  if (outAgain.sent !== 0 || waitsAgain?.status !== 'waiting' || waitsAgain.channel !== '' || waitsAgain.attempts !== 0) wrong.push(`out of stock again before the email: ${JSON.stringify(outAgain)} ${JSON.stringify(waitsAgain)}`);
  await restock(band.id, 1);
  await checkStockAlertsOnce();
  mail.answers.rcpt = '450 4.2.0 greylisted, try again later';
  const greylisted = await sendDueStockEmailsOnce();
  const triedOnce = await bandOfB();
  if (greylisted.sent !== 0 || triedOnce?.status !== 'queued' || triedOnce.attempts !== 1) wrong.push(`a refusal for now: ${JSON.stringify(greylisted)} ${triedOnce?.status} ${triedOnce?.attempts}`);
  await orm.update(storefrontStockAlerts).set({ nextAttemptAt: sql`now() - interval '1 minute'` }).where(eq(storefrontStockAlerts.id, triedOnce?.id ?? 0));
  mail.answers.rcpt = '550 5.1.1 no such mailbox';
  await sendDueStockEmailsOnce();
  if ((await bandOfB())?.status !== 'failed') wrong.push(`a refusal for good was not failed: ${(await bandOfB())?.status}`);
  mail.answers.rcpt = '250 ok';
  // round 3: out of stock again while the buyer asked anew meanwhile: the queued one is closed, never stuck
  await restock(band.id, 0);
  if ((await site(tokenB).post(`${S}/${slugBand}`)).status !== 200) wrong.push('B could not ask for band a third time');
  await restock(band.id, 1);
  await checkStockAlertsOnce();
  const queuedBand = await bandOfB();
  await restock(band.id, 0);
  if ((await site(tokenB).post(`${S}/${slugBand}`)).status !== 200) wrong.push('B could not ask anew while an email was queued');
  await sendDueStockEmailsOnce();
  const [closedBand] = await orm.select({ status: storefrontStockAlerts.status }).from(storefrontStockAlerts).where(eq(storefrontStockAlerts.id, queuedBand?.id ?? 0));
  if (queuedBand?.status !== 'queued' || closedBand?.status !== 'failed' || (await bandOfB())?.status !== 'waiting') wrong.push(`out again beside a new request: ${queuedBand?.status} ${closedBand?.status} ${(await bandOfB())?.status}`);
  // round 3: a sent email whose row cannot take the address it went to is still marked sent, and never sent again
  await restock(band.id, 1);
  await checkStockAlertsOnce();
  await orm.execute(sql`ALTER TABLE storefront_stock_alerts ADD CONSTRAINT chk_test_no_sent_to CHECK (sent_to = '') NOT VALID`);
  const mailsBefore = mail.received.length;
  const unrecorded = await sendDueStockEmailsOnce();
  await orm.execute(sql`ALTER TABLE storefront_stock_alerts DROP CONSTRAINT IF EXISTS chk_test_no_sent_to`);
  await orm.update(storefrontStockAlerts).set({ nextAttemptAt: sql`now() - interval '1 minute'` }).where(eq(storefrontStockAlerts.id, (await bandOfB())?.id ?? 0));
  await sendDueStockEmailsOnce();
  const keptSent = await bandOfB();
  if (unrecorded.sent !== 1 || keptSent?.status !== 'sent' || keptSent.sentTo !== '' || mail.received.length !== mailsBefore + 1) {
    wrong.push(`a sent email its row could not take: ${JSON.stringify(unrecorded)} ${keptSent?.status} '${keptSent?.sentTo}' ${mail.received.length - mailsBefore} mails`);
  }
  // round 3: «موجود شدن کالا» texts wait while the switch is off, the other texts go; on again, they go too
  await erp.put('/api/storefront/stock-alerts/site', { enabled: false });
  const [heldText, otherText] = await orm.insert(storefrontSmsMessages).values([
    { kind: 'stock_back', phone: phoneA, phoneKey: phoneMatchKey(phoneA), params: '{"PRODUCT":"Y"}', status: 'queued', provider: 'smsir' as const },
    { kind: 'order_paid', phone: phoneA, phoneKey: phoneMatchKey(phoneA), params: '{}', status: 'queued', provider: 'smsir' as const },
  ]).returning({ id: storefrontSmsMessages.id });
  await sendDueMessagesOnce();
  const textsOf = async () => orm.select({ id: storefrontSmsMessages.id, status: storefrontSmsMessages.status, attempts: storefrontSmsMessages.attempts })
    .from(storefrontSmsMessages).where(inArray(storefrontSmsMessages.id, [heldText.id, otherText.id])).orderBy(asc(storefrontSmsMessages.id));
  const whileOff = await textsOf();
  if (whileOff[0]?.status !== 'queued' || whileOff[0]?.attempts !== 0 || whileOff[1]?.status !== 'sent') wrong.push(`the texts while the switch was off: ${JSON.stringify(whileOff)}`);
  await erp.put('/api/storefront/stock-alerts/site', { enabled: true });
  await sendDueMessagesOnce();
  if ((await textsOf())[0]?.status !== 'sent') wrong.push(`the held text once the switch was on: ${JSON.stringify(await textsOf())}`);
  // round 4: a failure recorded nowhere is counted once (the row cannot take its error: it stays claimed)
  const [unwritable] = await orm.insert(storefrontStockAlerts).values({
    accountId: accountB.id, itemId: gem.id, productName: 'آزمون', productSlug: slugGem, status: 'queued', channel: 'email', notifiedAt: sql`now()`,
  }).returning({ id: storefrontStockAlerts.id });
  mail.answers.rcpt = '550 5.1.1 no such mailbox';
  await orm.execute(sql`ALTER TABLE storefront_stock_alerts ADD CONSTRAINT chk_test_no_error CHECK (error = '') NOT VALID`);
  const once = await sendDueStockEmailsOnce();
  await orm.execute(sql`ALTER TABLE storefront_stock_alerts DROP CONSTRAINT IF EXISTS chk_test_no_error`);
  mail.answers.rcpt = '250 ok';
  if (once.failed !== 1) wrong.push(`a failure its row could not take was counted ${once.failed} times`);
  await orm.update(storefrontStockAlerts).set({ status: 'failed', error: 'آزمون' }).where(eq(storefrontStockAlerts.id, unwritable.id));
  // round 4: the shop's own side fails (here: a server this test does not allow): the tries are given back, nothing
  // is closed, and the pass stops
  const shopDown = await orm.insert(storefrontStockAlerts).values([0, 1].map(() => ({
    accountId: accountB.id, itemId: gem.id, productName: 'آزمون', productSlug: slugGem, status: 'queued', channel: 'email', notifiedAt: sql`now()`,
  }))).returning({ id: storefrontStockAlerts.id });
  process.env[EMAIL_TEST_SMTP_ENV] = '127.0.0.1:1';
  const downRun = await sendDueStockEmailsOnce();
  process.env[EMAIL_TEST_SMTP_ENV] = `127.0.0.1:${mail.port}`;
  const downRows = await orm.select({ status: storefrontStockAlerts.status, attempts: storefrontStockAlerts.attempts }).from(storefrontStockAlerts)
    .where(inArray(storefrontStockAlerts.id, shopDown.map(r => r.id)));
  if (downRun.sent !== 0 || downRun.failed !== 1 || downRows.some(r => r.status !== 'queued' || r.attempts !== 0)) wrong.push(`the shop's server failing: ${JSON.stringify(downRun)} ${JSON.stringify(downRows)}`);
  await orm.update(storefrontStockAlerts).set({ status: 'failed', error: 'آزمون' }).where(inArray(storefrontStockAlerts.id, shopDown.map(r => r.id)));
  // round 6: the shop's mail server down (its port closed, as nodemailer meets it): the tries are given back too
  const closedPort = await new Promise<number>((resolve) => {
    const probe = net.createServer();
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as net.AddressInfo;
      probe.close(() => resolve(port));
    });
  });
  const pointTo = async (port: number) => {
    const view = (await erp.get('/api/storefront/email/settings')).body.data;
    process.env[EMAIL_TEST_SMTP_ENV] = `127.0.0.1:${port}`;
    const saved = await erp.put('/api/storefront/email/settings', {
      enabled: true, host: '127.0.0.1', port, security: 'none', username: '', password: '', clearPassword: true,
      fromAddress: view.fromAddress, fromName: view.fromName, version: view.version,
    });
    // a setting left wrong would only mislead every check after it: the run stops here
    if (saved.status !== 200) throw new Error(`point the email settings to ${port}: ${saved.status} ${JSON.stringify(saved.body)}`);
  };
  const refused = await orm.insert(storefrontStockAlerts).values([0, 1].map(() => ({
    accountId: accountB.id, itemId: gem.id, productName: 'آزمون', productSlug: slugGem, status: 'queued', channel: 'email', notifiedAt: sql`now()`,
  }))).returning({ id: storefrontStockAlerts.id });
  // the settings go back to the test's mail server whatever happens; a failure of the run itself is the one reported
  const refusedRun = await (async () => {
    try {
      await pointTo(closedPort);
      return await sendDueStockEmailsOnce();
    } catch (err) {
      await pointTo(mail.port).catch(() => undefined);
      throw err;
    }
  })();
  await pointTo(mail.port);
  const refusedRows = await orm.select({ status: storefrontStockAlerts.status, attempts: storefrontStockAlerts.attempts }).from(storefrontStockAlerts)
    .where(inArray(storefrontStockAlerts.id, refused.map(r => r.id)));
  if (refusedRun.failed !== 1 || refusedRows.some(r => r.status !== 'queued' || r.attempts !== 0)) wrong.push(`the shop's mail server down: ${JSON.stringify(refusedRun)} ${JSON.stringify(refusedRows)}`);
  await orm.update(storefrontStockAlerts).set({ status: 'failed', error: 'آزمون' }).where(inArray(storefrontStockAlerts.id, refused.map(r => r.id)));
  // round 5: the connection lost after the message was handed over: that email keeps its try (it may have gone), the
  // pass stops, and the rest of its batch get theirs back
  const dropped = await orm.insert(storefrontStockAlerts).values([0, 1].map(() => ({
    accountId: accountB.id, itemId: gem.id, productName: 'آزمون', productSlug: slugGem, status: 'queued', channel: 'email', notifiedAt: sql`now()`,
  }))).returning({ id: storefrontStockAlerts.id });
  mail.answers.dropAfterData = true;
  const dropRun = await sendDueStockEmailsOnce();
  mail.answers.dropAfterData = false;
  const dropRows = await orm.select({ status: storefrontStockAlerts.status, attempts: storefrontStockAlerts.attempts }).from(storefrontStockAlerts)
    .where(inArray(storefrontStockAlerts.id, dropped.map(r => r.id))).orderBy(asc(storefrontStockAlerts.id));
  if (dropRun.failed !== 1 || dropRows[0]?.status !== 'queued' || dropRows[0]?.attempts !== 1 || dropRows[1]?.status !== 'queued' || dropRows[1]?.attempts !== 0) {
    wrong.push(`a connection lost after the message: ${JSON.stringify(dropRun)} ${JSON.stringify(dropRows)}`);
  }
  await orm.update(storefrontStockAlerts).set({ status: 'failed', error: 'آزمون' }).where(inArray(storefrontStockAlerts.id, dropped.map(r => r.id)));
  await restock(band.id, 0);
  const [claimedOut] = await orm.insert(storefrontStockAlerts).values({
    accountId: accountB.id, itemId: gem.id, productName: 'آزمون', productSlug: slugGem, status: 'queued', channel: 'email', attempts: 3, nextAttemptAt: sql`now() - interval '1 minute'`, notifiedAt: sql`now()`,
  }).returning({ id: storefrontStockAlerts.id });
  const [stale] = await orm.insert(storefrontStockAlerts).values({
    accountId: accountB.id, itemId: hidden.id, productName: 'آزمون', productSlug: slugHidden, status: 'queued', channel: 'email', notifiedAt: sql`now() - interval '25 hours'`,
  }).returning({ id: storefrontStockAlerts.id });
  const closedRun = await sendDueStockEmailsOnce();
  const closedRows = await orm.select({ id: storefrontStockAlerts.id, status: storefrontStockAlerts.status, error: storefrontStockAlerts.error }).from(storefrontStockAlerts)
    .where(inArray(storefrontStockAlerts.id, [claimedOut.id, stale.id])).orderBy(asc(storefrontStockAlerts.id));
  if (closedRun.sent !== 0 || closedRows.some(r => r.status !== 'failed') || !closedRows[0]?.error.includes('نامعلوم') || !closedRows[1]?.error.includes('یک روز')) {
    wrong.push(`a row at its most tries or queued a day: ${JSON.stringify(closedRun)} ${JSON.stringify(closedRows)}`);
  }
}
