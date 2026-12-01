import request from 'supertest';
import { and, desc, eq, inArray, like } from 'drizzle-orm';
import { TestCaseResult, makeTestCase } from '../types.js';
import { orm } from '../../db/drizzle.js';
import { activityLogs, appSettings, crmActivities, crmLeadStageHistory, crmLeads, notifications, storefrontForms, storefrontMessages, storefrontPages } from '../../db/schema.js';
import { invalidateSettingsCache } from '../../lib/memoryCache.js';
import { readPricingStrategies } from '../../lib/items/pricingStrategies.js';
import { formStampOf } from '../../services/storefront/storefrontFormStamp.js';

/**
 * v12 phase 10f, part 3 (docs/roadmap/V12_SITE_NEXT_START_PLAN.md §7.2 «۱۰و»): a form of «فرم‌های سایت» as the site
 * reads it, alone (`GET /api/storefront/v1/forms/:key`) and as the «فرم» part of a page, on real Express routes and
 * PostgreSQL. Only a form that is on the site goes out, and only what a visitor sees and sends: no row id, no «پروندهٔ
 * فروش هم بساز», no editor. A page's «فرم» part names a form that is still one of «فرم‌های سایت»; a part without a form
 * keeps the page off the site; a form that is turned off leaves the page without that part and comes back with the
 * form; a form a page shows (in its draft or on the site) cannot be removed, and its screen names those pages. A row
 * changed by hand into another shape is not sent at all.
 */
interface Session { cookie: string; csrfToken: string }
type Body = Record<string, unknown>;

export async function runStorefrontFormOnSiteV12Tests(shouldRun: (id: string, ...extra: string[]) => boolean): Promise<TestCaseResult[]> {
  const results: TestCaseResult[] = [];
  const id = 'reg_storefront_form_on_site_v12_p10f';
  if (!shouldRun(id, 'v12', 'phase10', 'storefront', 'forms', 'pages', 'security')) return results;

  const name = 'v12 phase 10f: the site reads a form only while it is on the site and only what a visitor sees, a page shows it as a part that follows the form on and off, and a form a page shows is not removed';
  const tStart = Date.now();
  const wrong: string[] = [];
  const tag = String(Date.now()).slice(-7);
  const keyOf = (word: string) => `${word}-${tag}`;
  const pageIds: number[] = [];
  const leadIds: number[] = [];
  const savedSettings = await orm.select().from(appSettings).where(like(appSettings.key, 'sf\\_%'));
  const savedStrategies = await orm.select().from(appSettings).where(eq(appSettings.key, 'pricing_strategies'));
  try {
    const { getTestApp, getAdminSession } = await import('../fixtures/httpTestHelper.js');
    const app = await getTestApp();
    const admin: Session = await getAdminSession();
    const erp = {
      get: (url: string) => request(app).get(url).set('Cookie', admin.cookie).set('x-csrf-token', admin.csrfToken),
      put: (url: string, body: Body) => request(app).put(url).set('Cookie', admin.cookie).set('x-csrf-token', admin.csrfToken).send(body),
      post: (url: string, body: Body = {}) => request(app).post(url).set('Cookie', admin.cookie).set('x-csrf-token', admin.csrfToken).send(body),
      del: (url: string) => request(app).delete(url).set('Cookie', admin.cookie).set('x-csrf-token', admin.csrfToken),
    };
    const keys = (value: unknown) => Object.keys((value ?? {}) as Body).sort().join(',');

    // the site on, with its key
    const retailList = `تکی فرم ${tag}`;
    const current = readPricingStrategies(savedStrategies[0]?.value);
    const strategies = 'titles' in current ? current.titles : [];
    await orm.insert(appSettings).values({ key: 'pricing_strategies', value: JSON.stringify([...strategies, retailList]) })
      .onConflictDoUpdate({ target: appSettings.key, set: { value: JSON.stringify([...strategies, retailList]) } });
    invalidateSettingsCache();
    const shop = (enabled: boolean, version: number): Body => ({
      cardNumber: '', cardHolder: '', bankName: '', iban: '', freeShippingThreshold: '', reservationHours: 24, retailPriceList: retailList,
      wholesalePriceList: '', lowStockThreshold: 3, stockDisplay: 'status', warehouseCode: '', whatsappNumber: '', whatsappEnabled: false,
      enabled, ordersEnabled: false, treasuryAccountId: 0, openOrdersPerPhone: 3, version,
    });
    const on = await erp.put('/api/storefront/settings', shop(true, (await erp.get('/api/storefront/settings')).body.data.version));
    if (on.status !== 200) throw new Error(`turning the site on: ${on.status} ${JSON.stringify(on.body)}`);
    const apiKey = String((await erp.post('/api/storefront/api-key')).body.data?.apiKey ?? '');
    const site = (url: string) => request(app).get(`/api/storefront/v1${url}`).set('Authorization', `Bearer ${apiKey}`);

    // a form with a few fields, not yet on the site
    const MARKUP = '<script>alert(1)</script> نام';
    const formKey = keyOf('shown');
    const made = await erp.post('/api/storefront/forms', { title: `فرم صفحه ${tag}`, key: formKey, template: null });
    const formId = Number(made.body.data?.id);
    const fields = [
      { id: 'f1', kind: 'shortText', label: MARKUP, required: true, help: 'راهنما', options: [] },
      { id: 'f2', kind: 'choice', label: 'موضوع', required: false, help: '', options: ['فروش', 'پشتیبانی'] },
      { id: 'f3', kind: 'consent', label: 'قوانین را می‌پذیرم', required: true, help: '', options: [] },
    ];
    const saved = await erp.put(`/api/storefront/forms/${formId}`, { key: formKey, title: `فرم صفحه ${tag}`, intro: 'بند یک\n\nبند دو', fields, submitLabel: 'بفرست', successMessage: 'رسید', version: 1 });
    if (saved.status !== 200) throw new Error(`saving the form: ${saved.status} ${JSON.stringify(saved.body)}`);
    let formVersion = Number(saved.body.data?.version);
    const formIs = async (enabled: boolean) => {
      const res = await erp.put(`/api/storefront/forms/${formId}/enabled`, { enabled, version: formVersion });
      if (res.status !== 200) throw new Error(`turning the form ${enabled ? 'on' : 'off'}: ${res.status} ${JSON.stringify(res.body)}`);
      formVersion = Number(res.body.data?.version);
    };

    // 1) the site reads a form only while it is on the site, and only with the site's key
    const whileOff = await site(`/forms/${formKey}`);
    await formIs(true);
    const read = await site(`/forms/${formKey}`);
    const closed = [
      `${whileOff.status}:${String(whileOff.body.code)}`, `${(await site(`/forms/${keyOf('nobody')}`)).status}`, `${(await site('/forms/Bad%20Key')).status}`,
      `${(await request(app).get(`/api/storefront/v1/forms/${formKey}`)).status}`, `${(await request(app).get(`/api/storefront/v1/forms/${formKey}`).set('Authorization', 'Bearer wrong-key')).status}`,
    ].join(' ');
    if (closed !== '404:STOREFRONT_FORM_NOT_FOUND 404 400 401 401') wrong.push(`a form that is off, unknown, misnamed, and a read without the key or with a wrong one: ${closed}`);
    const form = (read.body.data ?? {}) as Body & { fields?: Body[] };
    if (read.status !== 200 || keys(form) !== 'fields,intro,key,stamp,submitLabel,successMessage,title') wrong.push(`the form's fields: ${read.status} ${keys(form)}`);
    const [formRow] = await orm.select().from(storefrontForms).where(eq(storefrontForms.id, formId));
    if (form.key !== formKey || form.title !== `فرم صفحه ${tag}` || form.intro !== 'بند یک\n\nبند دو' || form.submitLabel !== 'بفرست' || form.successMessage !== 'رسید' || form.stamp !== formStampOf(formRow)) {
      wrong.push(`the form's values: ${JSON.stringify({ ...form, fields: undefined })} (stamp ${formStampOf(formRow)})`);
    }
    if (form.fields?.length !== 3 || form.fields.some(field => keys(field) !== 'help,id,kind,label,options,required') || form.fields[0].label !== MARKUP || form.fields[0].help !== 'راهنما'
      || JSON.stringify(form.fields[1].options) !== '["فروش","پشتیبانی"]' || form.fields[2].required !== true) {
      wrong.push(`the form's own fields: ${JSON.stringify(form.fields)}`);
    }
    // «پروندهٔ فروش هم بساز» changes nothing the site reads, the stamp among it: a visitor who is writing is not refused
    const lead = await erp.put(`/api/storefront/forms/${formId}/makes-lead`, { enabled: true, version: formVersion });
    formVersion = Number(lead.body.data?.version);
    const withLead = await site(`/forms/${formKey}`);
    const sent = JSON.stringify(withLead.body);
    // what the site read is what a send is taken under: the answers go in with the stamp that came with the form
    const taken = await request(app).post(`/api/storefront/v1/forms/${formKey}/submit`).set('Authorization', `Bearer ${apiKey}`).set('X-Storefront-Client-IP', '10.88.0.1')
      .send({ requestKey: `req-${tag}-on-site-0001`, formStamp: withLead.body.data?.stamp, answers: { f1: 'بازدیدکننده', f3: true } });
    const [message] = await orm.select().from(storefrontMessages).where(eq(storefrontMessages.formId, formId));
    if (taken.status !== 201 || !message) wrong.push(`a send under the stamp the site read: ${taken.status} ${JSON.stringify(taken.body).slice(0, 200)}`);
    if (message?.leadId) leadIds.push(message.leadId);
    if (lead.status !== 200 || withLead.body.data?.stamp !== form.stamp || /makesLead|"id":\s*\d|enabled|updatedBy|isDeleted|version|createdAt/.test(sent)) wrong.push(`a form that also opens a sales lead: ${lead.status} ${sent.slice(0, 300)}`);

    // 2) a page's «فرم» part: checked, and named by a form that is one of «فرم‌های سایت»
    const slug = keyOf('talk');
    const createdPage = await erp.post('/api/storefront/pages', { title: `صفحهٔ فرم ${tag}`, slug, template: null });
    const pageId = Number(createdPage.body.data?.id);
    if (createdPage.status !== 201 || !pageId) throw new Error(`making the page: ${createdPage.status} ${JSON.stringify(createdPage.body)}`);
    pageIds.push(pageId);
    const text = { kind: 'text', background: 'white', doc: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'با ما در تماس باشید' }] }] } };
    const part = (value: unknown, over: Body = {}) => ({ kind: 'form', background: 'cream', formId: value, ...over });
    let pageVersion = Number(createdPage.body.data?.version);
    const pageBody = (sections: unknown[]): Body => ({ title: `صفحهٔ فرم ${tag}`, slug, seoTitle: '', seoDescription: '', noindex: false, shareImageAssetId: null, sections, version: pageVersion });
    const savePage = async (sections: unknown[]) => {
      const res = await erp.put(`/api/storefront/pages/${pageId}`, pageBody(sections));
      if (res.status === 200) pageVersion = Number(res.body.data?.version);
      return res;
    };
    const publish = async () => {
      const res = await erp.post(`/api/storefront/pages/${pageId}/publish`, { version: pageVersion });
      if (res.status === 200) pageVersion = Number(res.body.data?.version);
      return res;
    };
    const refusals: Array<[string, unknown, string]> = [
      ['a form that is not a number', part('7'), 'STOREFRONT_PAGE_SECTION_INVALID'],
      ['a form that is a fraction', part(1.5), 'STOREFRONT_PAGE_SECTION_INVALID'],
      ['a form nobody made', part(2_000_000_000), 'STOREFRONT_PAGE_FORM_UNKNOWN'],
      ['a part with a field of its own', part(formId, { fields: [] }), 'STOREFRONT_PAGE_FIELD_UNKNOWN'],
      ['a part with markup of its own', part(formId, { html: '<form action="https://evil.example">' }), 'STOREFRONT_PAGE_FIELD_UNKNOWN'],
      ['a part of a shape nobody made', part(formId, { layout: 'wide' }), 'STOREFRONT_PAGE_FIELD_INVALID'],
    ];
    for (const [what, section, code] of refusals) {
      const res = await savePage([text, section]);
      if (res.status !== 422 || res.body.code !== code) wrong.push(`${what}: ${res.status} ${String(res.body.code)}`);
    }
    // a part that has no form yet is a draft: saved, and it keeps the page off the site
    const empty = await savePage([text, part(null)]);
    const publishEmpty = await publish();
    if (empty.status !== 200 || publishEmpty.status !== 422 || publishEmpty.body.code !== 'STOREFRONT_PAGE_UNFINISHED') wrong.push(`a part without a form: save ${empty.status}, publish ${publishEmpty.status} ${String(publishEmpty.body.code)}`);

    // 3) on the site the part carries the form as the site reads it; the form's screen names the page
    const withForm = await savePage([text, part(formId)]);
    // a form only a draft names is not removed either: publishing that draft would put a part with no form on the site
    const removeDraftOnly = await erp.del(`/api/storefront/forms/${formId}?version=${formVersion}`);
    if (removeDraftOnly.status !== 422 || removeDraftOnly.body.code !== 'STOREFRONT_FORM_IN_USE') wrong.push(`removing a form only a draft names: ${removeDraftOnly.status} ${String(removeDraftOnly.body.code)}`);
    const published = await publish();
    if (withForm.status !== 200 || published.status !== 200) throw new Error(`the page with its form: save ${withForm.status} ${JSON.stringify(withForm.body).slice(0, 200)}, publish ${published.status} ${JSON.stringify(published.body).slice(0, 200)}`);
    const sectionsOnSite = async () => ((await site(`/pages/${slug}`)).body.data?.sections ?? []) as Body[];
    const shown = await sectionsOnSite();
    if (shown.map(s => s.kind).join(',') !== 'text,form' || keys(shown[1]) !== 'background,form,kind,layout' || shown[1].layout !== 'full' || shown[1].background !== 'cream'
      || JSON.stringify(shown[1].form) !== JSON.stringify(withLead.body.data)) {
      wrong.push(`the page on the site: ${JSON.stringify(shown).slice(0, 500)}`);
    }
    // site design piece 14: «فشرده» goes out only for a form of at most two fields besides the consent tick, none of them a
    // long text or a choice; for any other form the site is told the full shape, so it never draws a crowded row
    await savePage([text, part(formId, { layout: 'compact' })]);
    await publish();
    const tooBig = (await sectionsOnSite())[1];
    const [fullRow] = await orm.select().from(storefrontForms).where(eq(storefrontForms.id, formId));
    await orm.update(storefrontForms).set({ fields: [fields[0], fields[2]] as never }).where(eq(storefrontForms.id, formId));
    const short = (await sectionsOnSite())[1];
    await orm.update(storefrontForms).set({ fields: fullRow.fields }).where(eq(storefrontForms.id, formId));
    if (tooBig?.layout !== 'full' || short?.layout !== 'compact' || keys(short) !== 'background,form,kind,layout') {
      wrong.push(`a compact form part: with a choice ${String(tooBig?.layout)}, with one short field ${String(short?.layout)} ${keys(short)}`);
    }
    await savePage([text, part(formId)]);
    await publish();
    const detail = (await erp.get(`/api/storefront/forms/${formId}`)).body.data;
    if (JSON.stringify(detail?.usedInPages) !== JSON.stringify([`صفحهٔ فرم ${tag}`])) wrong.push(`the pages a form is in: ${JSON.stringify(detail?.usedInPages)}`);

    // 4) a form turned off leaves the page without the part, and says so in the audit log; turned on, it is back
    await formIs(false);
    const [offAudit] = await orm.select().from(activityLogs).where(and(eq(activityLogs.entity, 'فرم سایت'), eq(activityLogs.entityId, `form-${formId}`))).orderBy(desc(activityLogs.id)).limit(1);
    const whenOff = await sectionsOnSite();
    const gone = await site(`/forms/${formKey}`);
    if (whenOff.map(s => s.kind).join(',') !== 'text' || gone.status !== 404 || !JSON.stringify(offAudit?.details ?? '').includes(`صفحهٔ فرم ${tag}`)) {
      wrong.push(`a form turned off: page ${whenOff.map(s => s.kind).join(',')}, form ${gone.status}, audit ${JSON.stringify(offAudit?.details ?? null).slice(0, 200)}`);
    }
    await formIs(true);
    if ((await sectionsOnSite()).map(s => s.kind).join(',') !== 'text,form') wrong.push('a form turned on again did not come back to its page');

    // 5) a form a page shows is not removed: neither while the draft names it nor while the copy on the site does
    const removeUsed = await erp.del(`/api/storefront/forms/${formId}?version=${formVersion}`);
    const draftWithout = await savePage([text]);
    const removeWhileOnSite = await erp.del(`/api/storefront/forms/${formId}?version=${formVersion}`);
    if (removeUsed.status !== 422 || removeUsed.body.code !== 'STOREFRONT_FORM_IN_USE' || !String(removeUsed.body.error ?? removeUsed.body.message ?? '').includes(`صفحهٔ فرم ${tag}`)
      || draftWithout.status !== 200 || removeWhileOnSite.status !== 422 || removeWhileOnSite.body.code !== 'STOREFRONT_FORM_IN_USE') {
      wrong.push(`removing a form a page shows: ${removeUsed.status} ${String(removeUsed.body.code)} ${JSON.stringify(removeUsed.body).slice(0, 200)}; with the part only on the site: ${removeWhileOnSite.status} ${String(removeWhileOnSite.body.code)}`);
    }
    if ((await site(`/forms/${formKey}`)).status !== 200) wrong.push('a refused removal took the form off the site');

    // 6) a row changed by hand into another shape is not sent, alone or in a page
    await savePage([text, part(formId)]);
    await publish();
    const [row] = await orm.select().from(storefrontForms).where(eq(storefrontForms.id, formId));
    await orm.update(storefrontForms).set({ fields: [{ id: 'f1', kind: 'file', label: 'فایل', required: false, help: '', options: [] }] as never }).where(eq(storefrontForms.id, formId));
    const bent = await site(`/forms/${formKey}`);
    const bentPage = await sectionsOnSite();
    await orm.update(storefrontForms).set({ fields: row.fields }).where(eq(storefrontForms.id, formId));
    if (bent.status !== 404 || bentPage.map(s => s.kind).join(',') !== 'text') wrong.push(`a form of another shape: ${bent.status}, page ${bentPage.map(s => s.kind).join(',')}`);

    // 7) once no page shows it, the form is removed, and a page can no longer name it
    await savePage([text]);
    await publish();
    const free = (await erp.get(`/api/storefront/forms/${formId}`)).body.data;
    const removed = await erp.del(`/api/storefront/forms/${formId}?version=${formVersion}`);
    const nameRemoved = await savePage([text, part(formId)]);
    if (JSON.stringify(free?.usedInPages) !== '[]' || removed.status !== 200 || (await site(`/forms/${formKey}`)).status !== 404
      || nameRemoved.status !== 422 || nameRemoved.body.code !== 'STOREFRONT_PAGE_FORM_UNKNOWN') {
      wrong.push(`a form no page shows: used in ${JSON.stringify(free?.usedInPages)}, removal ${removed.status} ${JSON.stringify(removed.body).slice(0, 200)}, naming it after ${nameRemoved.status} ${String(nameRemoved.body.code)}`);
    }

    // 7b) a page naming a form and that form's removal, arriving together, never both pass (review of #514, L3): whichever
    //     comes second sees the first, so no page is left naming a form that is gone
    const raceOutcomes: string[] = [];
    for (let round = 0; round < 6; round++) {
      const racedKey = keyOf(`race${round}`);
      const raced = await erp.post('/api/storefront/forms', { title: `فرم هم‌زمان ${tag} ${round}`, key: racedKey, template: 'contact' });
      const racedId = Number(raced.body.data?.id);
      const [pageSave, formRemoval] = await Promise.all([
        erp.put(`/api/storefront/pages/${pageId}`, pageBody([text, part(racedId)])),
        erp.del(`/api/storefront/forms/${racedId}?version=${Number(raced.body.data?.version)}`),
      ]);
      if (pageSave.status === 200) pageVersion = Number(pageSave.body.data?.version);
      raceOutcomes.push(`${pageSave.status}/${formRemoval.status}`);
      const [formRow] = await orm.select({ isDeleted: storefrontForms.isDeleted }).from(storefrontForms).where(eq(storefrontForms.id, racedId));
      const names = JSON.stringify((await erp.get(`/api/storefront/pages/${pageId}`)).body.data?.draft?.sections ?? []).includes(`"formId":${racedId}`);
      if (names && formRow?.isDeleted === 1) wrong.push(`round ${round}: the page names a form that was removed (${pageSave.status}/${formRemoval.status})`);
      if (pageSave.status === 200 && formRemoval.status === 200) wrong.push(`round ${round}: the page and the removal both passed`);
      // the next round starts from a page that names no form
      const cleared = await savePage([text]);
      if (cleared.status !== 200) throw new Error(`clearing the page after round ${round}: ${cleared.status} ${JSON.stringify(cleared.body).slice(0, 200)}`);
    }
    if (!raceOutcomes.every(outcome => outcome === '200/422' || outcome === '422/200')) wrong.push(`a page and a removal arriving together: ${raceOutcomes.join(' ')}`);

    // 7c) a request with very many answers is refused by their count, before any of them is read (review of #514)
    const many = await request(app).post(`/api/storefront/v1/forms/${keyOf('second-probe')}/submit`).set('Authorization', `Bearer ${apiKey}`).set('X-Storefront-Client-IP', '10.88.0.2')
      .send({ requestKey: `req-${tag}-many-keys-0001`, formStamp: '0'.repeat(32), answers: Object.fromEntries(Array.from({ length: 25 }, (_, i) => [`f${i + 1}`, 'x'])) });
    const few = await request(app).post(`/api/storefront/v1/forms/${keyOf('second-probe')}/submit`).set('Authorization', `Bearer ${apiKey}`).set('X-Storefront-Client-IP', '10.88.0.2')
      .send({ requestKey: `req-${tag}-many-keys-0002`, formStamp: '0'.repeat(32), answers: Object.fromEntries(Array.from({ length: 24 }, (_, i) => [`f${i + 1}`, 'x'])) });
    if (many.status !== 400 || few.status !== 404) wrong.push(`a request of 25 answers and one of 24 to a form that is not there: ${many.status} / ${few.status}`);

    // 8) with the site off nothing is read
    const other = await erp.post('/api/storefront/forms', { title: `فرم دوم ${tag}`, key: keyOf('second'), template: 'contact' });
    const otherOn = await erp.put(`/api/storefront/forms/${Number(other.body.data?.id)}/enabled`, { enabled: true, version: Number(other.body.data?.version) });
    const beforeOff = await site(`/forms/${keyOf('second')}`);
    const off = await erp.put('/api/storefront/settings', shop(false, (await erp.get('/api/storefront/settings')).body.data.version));
    const afterOff = await site(`/forms/${keyOf('second')}`);
    if (otherOn.status !== 200 || beforeOff.status !== 200 || off.status !== 200 || afterOff.status === 200) wrong.push(`the site off: form on ${otherOn.status}, read ${beforeOff.status}, site off ${off.status}, read after ${afterOff.status}`);

    if (wrong.length > 0) throw new Error(wrong.join('; '));
    results.push(makeTestCase({ id, name, layer: 'regression', executionType: 'real_database', passed: true, durationMs: Date.now() - tStart }));
  } catch (err) {
    results.push(makeTestCase({
      id, name, layer: 'regression', executionType: 'real_database', passed: false, durationMs: Date.now() - tStart,
      error: ((told: string) => (wrong.length > 0 && told !== wrong.join('; ') ? `${wrong.join('; ')}; ${told}` : told))(err instanceof Error ? err.message : String(err)),
    }));
  } finally {
    if (pageIds.length > 0) await orm.delete(storefrontPages).where(inArray(storefrontPages.id, pageIds)).catch(() => undefined);
    const mine = await orm.select({ id: storefrontForms.id }).from(storefrontForms).where(like(storefrontForms.key, `%-${tag}`)).catch(() => []);
    if (mine.length > 0) await orm.delete(storefrontMessages).where(inArray(storefrontMessages.formId, mine.map(f => f.id))).catch(() => undefined);
    if (leadIds.length > 0) {
      await orm.delete(notifications).where(inArray(notifications.link, leadIds.map(leadId => `/crm?leadId=${leadId}`))).catch(() => undefined);
      await orm.delete(crmActivities).where(inArray(crmActivities.leadId, leadIds)).catch(() => undefined);
      await orm.delete(crmLeadStageHistory).where(inArray(crmLeadStageHistory.leadId, leadIds)).catch(() => undefined);
      await orm.delete(crmLeads).where(inArray(crmLeads.id, leadIds)).catch(() => undefined);
    }
    await orm.delete(storefrontForms).where(like(storefrontForms.key, `%-${tag}`)).catch(() => undefined);
    await orm.delete(appSettings).where(like(appSettings.key, 'sf\\_%')).catch(() => undefined);
    if (savedSettings.length > 0) await orm.insert(appSettings).values(savedSettings).catch(() => undefined);
    if (savedStrategies.length > 0) {
      await orm.update(appSettings).set({ value: savedStrategies[0].value }).where(eq(appSettings.key, 'pricing_strategies')).catch(() => undefined);
    } else {
      await orm.delete(appSettings).where(eq(appSettings.key, 'pricing_strategies')).catch(() => undefined);
    }
    invalidateSettingsCache();
  }
  return results;
}
