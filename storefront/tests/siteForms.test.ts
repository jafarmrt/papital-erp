// v12 phase 10f: a form of the ERP's «فرم‌های سایت» on the site, as a browser without JavaScript gets and sends it,
// against the mock Storefront API (MOCK_FORMS, MOCK_PAGES). Run `npm run build` first. Before 10f the site had no
// `/forms/<key>` and a page could carry no form.
import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createRequestHandler, type ServerBuild } from 'react-router';
import { answersOf, formParagraphs, keepPageAfterFormSend, siteForm } from '../app/lib/forms';
import { FORM_REFRESHES_PER_MINUTE, FORM_SENDS_PER_MINUTE, allowFormRefresh, allowFormSend, countedAddress, resetVisitorLimits } from '../app/lib/visitorLimit.server';

const PORT = 3945;
const KEY = 'test-key-not-a-secret';
let mock: ChildProcess;
let handle: (request: Request) => Promise<Response>;
/** the form route's own action, as a send from inside a page reaches it (its answer goes back into that page) */
let sendInPlace: (key: string, fields: Array<[string, string]>) => Promise<unknown>;

const MARKUP = '<img src=x onerror=alert(1)>';
// the stamp the ERP gives with a form, and the one it gives once the form's fields have changed
const STAMP = '7'.repeat(32);
const NEXT_STAMP = '8'.repeat(32);
const THIRD_STAMP = '9'.repeat(32);
const FOURTH_STAMP = 'a'.repeat(32);
const CONTACT = {
  key: 'contact', title: 'تماس با ما', intro: `پرسش‌تان را بنویسید.\n\n${MARKUP}`, submitLabel: 'فرستادن پیام', successMessage: 'پیام شما رسید. پاسخ می‌دهیم.', stamp: STAMP,
  // a field the ERP never sends: the site must not keep it
  makesLead: true, id: 31,
  fields: [
    { id: 'f1', kind: 'shortText', label: 'نام', required: true, help: '', options: [] },
    { id: 'f2', kind: 'mobile', label: 'شمارهٔ همراه', required: false, help: 'برای پاسخ تلفنی.', options: [] },
    { id: 'f3', kind: 'email', label: 'ایمیل', required: false, help: '', options: [] },
    { id: 'f4', kind: 'choice', label: 'موضوع', required: false, help: '', options: ['فروش', 'پشتیبانی'] },
    { id: 'f5', kind: 'choices', label: 'علاقه', required: false, help: '', options: ['گردنبند', 'گوشواره'] },
    { id: 'f6', kind: 'date', label: 'روز تماس', required: false, help: '', options: [] },
    { id: 'f7', kind: 'number', label: 'تعداد', required: false, help: '', options: [] },
    { id: 'f8', kind: 'longText', label: `پیام ${MARKUP}`, required: true, help: '', options: [] },
    { id: 'f9', kind: 'consent', label: 'قوانین را می‌پذیرم', required: true, help: '', options: [] },
    // what the site refuses to draw: a name of another shape, a kind nobody knows, a choice with nothing to choose
    { id: 'constructor', kind: 'shortText', label: 'نام بد', required: false, help: '', options: [] },
    { id: 'f10', kind: 'file', label: 'فایل', required: false, help: '', options: [] },
    { id: 'f11', kind: 'choice', label: 'بی‌گزینه', required: false, help: '', options: ['تنها'] },
  ],
};
const PAGE = {
  slug: 'talk-to-us', kind: 'custom', title: 'با ما در تماس باشید', noindex: false, updatedAt: '2026-11-24T08:00:00.000Z', seoTitle: '', seoDescription: '', shareImage: null,
  sections: [
    { kind: 'hero', background: 'brand', title: 'با ما در تماس باشید', text: '', image: null, buttonLabel: '', buttonHref: '' },
    { kind: 'form', background: 'cream', form: CONTACT },
    // a part whose form is no form to fill in is not drawn
    { kind: 'form', background: 'white', form: { ...CONTACT, key: 'empty', fields: [CONTACT.fields[8]] } },
  ],
};

beforeAll(async () => {
  mock = spawn(process.execPath, [path.join(import.meta.dirname, '../mock/mockApi.mjs')], {
    env: { ...process.env, MOCK_PORT: String(PORT), MOCK_API_KEY: KEY, MOCK_FORMS: JSON.stringify({ contact: CONTACT, second: { ...CONTACT, key: 'second' } }), MOCK_PAGES: JSON.stringify([PAGE]), MOCK_CAMPAIGNS: '0' },
    stdio: 'pipe',
  });
  await new Promise<void>((resolve, reject) => {
    mock.stdout?.on('data', () => resolve());
    mock.on('error', reject);
  });
  process.env.STOREFRONT_API_URL = `http://127.0.0.1:${PORT}/api/storefront/v1`;
  process.env.STOREFRONT_API_KEY = KEY;
  process.env.STOREFRONT_SITE_URL = 'https://shop.example';
  process.env.STOREFRONT_TRUST_PROXY = '1';
  process.env.STOREFRONT_FORM_MIN_SECONDS = '0';
  const build = await import(path.join(import.meta.dirname, '../build/server/index.js')) as ServerBuild;
  handle = createRequestHandler({ ...build, allowedActionOrigins: ['shop.example'] }, 'production');
  const formRoute = Object.values(build.routes).find(route => route?.path === 'forms/:key');
  sendInPlace = (key, fields) => (formRoute?.module.action as (args: unknown) => Promise<unknown>)({
    request: new Request(`http://localhost/forms/${key}`, { method: 'POST', body: new URLSearchParams(fields), headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: 'http://localhost', 'X-Real-IP': `10.8.0.${(++visitor % 250) + 1}` } }),
    params: { key }, context: {},
  });
});

afterAll(() => {
  mock?.kill();
});

let visitor = 0;
const get = async (pathname: string) => {
  const res = await handle(new Request(`http://localhost${pathname}`));
  return { status: res.status, html: await res.text(), robots: res.headers.get('x-robots-tag') };
};
/** a form posted as a browser without the script posts it, each time as another visitor unless one is named */
const post = async (pathname: string, fields: Array<[string, string]>, headers: Record<string, string> = {}) => {
  const res = await handle(new Request(`http://localhost${pathname}`, {
    method: 'POST', body: new URLSearchParams(fields),
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: 'http://localhost', 'X-Real-IP': `10.9.0.${(++visitor % 250) + 1}`, ...headers },
  }));
  return { status: res.status, html: await res.text() };
};
const lastPost = async () => (await (await fetch(`http://127.0.0.1:${PORT}/__mock/last`)).json() as { post: { route: string; body: { requestKey?: string; formStamp?: string; answers?: Record<string, unknown> } } | null }).post;
const mockForm = (query: string) => fetch(`http://127.0.0.1:${PORT}/__mock/form?key=contact&${query}`);
const stampOf = (html: string) => /name="formAt" value="([^"]+)"/.exec(html)?.[1] ?? '';
const drawn = (html: string) => html.slice(0, html.indexOf('window.__reactRouterContext'));
/** the inputs a field has in the drawn page, whatever the order of their attributes */
const inputs = (html: string, name: string) => [...html.matchAll(/<(?:input|textarea)[^>]*>/g)].map(m => m[0]).filter(tag => tag.includes(`name="${name}"`));
const GOOD: Array<[string, string]> = [['f1', 'علی رضایی'], ['f2', '۰۹۱۲۳۴۵۶۷۸۹'], ['f4', 'پشتیبانی'], ['f5', 'گردنبند'], ['f5', 'گوشواره'], ['f8', 'سلام\nیک پرسش دارم'], ['f9', 'on']];

describe('a form of the site inside a page', () => {
  it('is drawn from its fields, each by its kind, with every word as text', async () => {
    const { status, html } = await get('/pages/talk-to-us');
    expect(status).toBe(200);
    const page = drawn(html);
    expect([...page.matchAll(/data-page-section="([a-zA-Z]+)"/g)].map(m => m[1])).toEqual(['hero', 'form']);
    const form = page.slice(page.indexOf('data-site-form="contact"'));
    expect(form).toMatch(/<h2[^>]*>تماس با ما<\/h2>/);
    expect(form).toContain('پرسش‌تان را بنویسید.');
    // markup the shop wrote is the text it is, in the words above and in a field's name
    expect(form).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(form).not.toContain('<img src=x');
    expect(form).toMatch(/<form[^>]*action="\/forms\/contact" method="post"/);
    // each kind has its own input, named by the field
    expect(inputs(form, 'f1')).toEqual([expect.stringMatching(/^<input(?=[^>]*type="text")(?=[^>]*required="")/)]);
    expect(inputs(form, 'f2')).toEqual([expect.stringMatching(/^<input(?=[^>]*type="tel")(?![^>]*required)/)]);
    expect(inputs(form, 'f3')).toEqual([expect.stringContaining('type="email"')]);
    expect(inputs(form, 'f4').map(tag => /type="([a-z]+)"/.exec(tag)?.[1])).toEqual(['radio', 'radio']);
    expect(inputs(form, 'f5').map(tag => /type="([a-z]+)"/.exec(tag)?.[1])).toEqual(['checkbox', 'checkbox']);
    expect(inputs(form, 'f6').length).toBe(1);
    expect(inputs(form, 'f7').length).toBe(1);
    expect(inputs(form, 'f8')).toEqual([expect.stringMatching(/^<textarea(?=[^>]*required="")/)]);
    expect(inputs(form, 'f9')).toEqual([expect.stringMatching(/^<input(?=[^>]*type="checkbox")(?=[^>]*required="")/)]);
    expect(form).toContain('برای پاسخ تلفنی.');
    expect(form).toContain('(اختیاری)');
    expect(form).toMatch(/<button type="submit"[^>]*>فرستادن پیام<\/button>/);
    // the stamp of the form it was drawn from, the robot trap, and a key of the request's own (filled by the script)
    expect(form).toContain(`<input type="hidden" name="formStamp" value="${STAMP}"/>`);
    expect(form).toContain('<input type="hidden" name="requestKey" value=""/>');
    expect(stampOf(form)).not.toBe('');
    expect(form).toContain('name="contact_website"');
    // nothing of what the site does not draw, in the page or in the data the browser gets
    for (const never of ['نام بد', 'name="constructor"', 'فایل', 'بی‌گزینه', 'makesLead', 'data-site-form="empty"']) expect(html, never).not.toContain(never);
  });

  it('keeps only the fields the site draws and the words it shows', () => {
    const first = siteForm(CONTACT);
    expect(first?.fields.map(field => field.id)).toEqual(['f1', 'f2', 'f3', 'f4', 'f5', 'f6', 'f7', 'f8', 'f9']);
    expect(Object.keys(first ?? {}).sort()).toEqual(['fields', 'intro', 'key', 'stamp', 'submitLabel', 'successMessage', 'title']);
    expect(formParagraphs(first?.intro ?? '')).toEqual(['پرسش‌تان را بنویسید.', MARKUP]);
  });
});

describe('sending a form without the script', () => {
  it('sends the answers by the form\'s own fields under its stamp, and shows the shop\'s message', async () => {
    const page = await get('/forms/contact');
    expect(page.status).toBe(200);
    expect(page.robots).toBe('noindex');
    expect(page.html).toMatch(/<meta name="robots" content="noindex"\/>/);
    expect(drawn(page.html)).toMatch(/<h1[^>]*>تماس با ما<\/h1>/);
    const sent = await post('/forms/contact', [...GOOD, ['f99', 'نباید برود'], ['formStamp', STAMP], ['requestKey', 'req-from-the-browser-0001'], ['formAt', stampOf(page.html)]]);
    expect(sent.status).toBe(200);
    expect(drawn(sent.html)).toContain('پیام شما رسید. پاسخ می‌دهیم.');
    expect(drawn(sent.html)).toContain('شمارهٔ پیام: ۵۰۱');
    expect(drawn(sent.html)).not.toContain('action="/forms/contact"');
    const body = (await lastPost())?.body;
    expect(body?.formStamp).toBe(STAMP);
    expect(body?.requestKey).toBe('req-from-the-browser-0001');
    expect(body?.answers).toEqual({ f1: 'علی رضایی', f2: '۰۹۱۲۳۴۵۶۷۸۹', f3: '', f4: 'پشتیبانی', f5: ['گردنبند', 'گوشواره'], f6: '', f7: '', f8: 'سلام\nیک پرسش دارم', f9: true });
  });

  it('gives a request without a key one of its own', async () => {
    const page = await get('/forms/contact');
    await post('/forms/contact', [...GOOD, ['formStamp', STAMP], ['requestKey', ''], ['formAt', stampOf(page.html)]]);
    expect((await lastPost())?.body.requestKey).toMatch(/^[A-Za-z0-9_-]{16,80}$/);
  });

  it('shows the form again with what was written and the reason, marking the field', async () => {
    const page = await get('/forms/contact');
    const refused = await post('/forms/contact', [['f1', 'علی'], ['f2', '12345'], ['f4', 'فروش'], ['f5', 'گوشواره'], ['f8', 'متن پیام'], ['f9', 'on'], ['formStamp', STAMP], ['formAt', stampOf(page.html)]]);
    expect(refused.status).toBe(200);
    const html = drawn(refused.html);
    expect(html).toMatch(/role="alert"[^>]*>«شمارهٔ همراه» را مانند ۰۹۱۲۳۴۵۶۷۸۹ بنویسید\./);
    expect(inputs(html, 'f2')).toEqual([expect.stringMatching(/^<input(?=[^>]*aria-invalid="true")(?=[^>]*value="12345")/)]);
    expect(inputs(html, 'f1')).toEqual([expect.stringMatching(/^<input(?=[^>]*value="علی")(?![^>]*aria-invalid="true")/)]);
    // the reason stands beside the refused field too, tied to it for a screen reader, and beside no other
    const beside = /<p id="([^"]+)"[^>]*>«شمارهٔ همراه» را مانند ۰۹۱۲۳۴۵۶۷۸۹ بنویسید\.<\/p>/.exec(html)?.[1] ?? 'none';
    expect(inputs(html, 'f2')[0]).toContain(beside);
    expect(html.split('«شمارهٔ همراه» را مانند').length - 1).toBe(2);
    expect(inputs(html, 'f4').filter(tag => tag.includes('checked=""'))).toEqual([expect.stringContaining('value="فروش"')]);
    expect(inputs(html, 'f5').filter(tag => tag.includes('checked=""'))).toEqual([expect.stringContaining('value="گوشواره"')]);
    expect(inputs(html, 'f9')).toEqual([expect.stringContaining('checked=""')]);
    expect(html).toMatch(/<textarea[^>]*name="f8"[^>]*>متن پیام<\/textarea>/);
    // the same stamp goes back, so fixing one field and sending again is not «too fast»
    expect(stampOf(html)).toBe(stampOf(page.html));
  });

  it('never reaches the ERP from another site, with the robot trap sprung, or past a few sends a minute', async () => {
    const page = await get('/forms/contact');
    const before = JSON.stringify(await lastPost());
    const fromAway = await post('/forms/contact', [...GOOD, ['formStamp', STAMP], ['formAt', stampOf(page.html)]], { Origin: 'https://evil.example' });
    expect([400, 403]).toContain(fromAway.status); // React Router's own guard answers 400 first
    const fetchSite = await post('/forms/contact', [...GOOD, ['formStamp', STAMP], ['formAt', stampOf(page.html)]], { 'Sec-Fetch-Site': 'cross-site' });
    expect(fetchSite.status).toBe(403);
    const trapped = await post('/forms/contact', [...GOOD, ['contact_website', 'http://spam.example'], ['formStamp', STAMP], ['formAt', stampOf(page.html)]]);
    expect(drawn(trapped.html)).toContain('فرستادن این فرم پذیرفته نشد');
    const noStamp = await post('/forms/contact', [...GOOD, ['formStamp', STAMP]]);
    expect(drawn(noStamp.html)).toContain('این صفحه کهنه شده است');
    expect(JSON.stringify(await lastPost())).toBe(before);
    // one visitor: a few sends a minute, then the site's own «wait» without asking the ERP
    resetVisitorLimits();
    const one = { 'X-Real-IP': '10.9.9.9' };
    for (let i = 0; i < FORM_SENDS_PER_MINUTE; i++) expect(drawn((await post('/forms/contact', [...GOOD, ['formStamp', STAMP], ['formAt', stampOf(page.html)]], one)).html)).toContain('پیام شما رسید');
    const sixth = JSON.stringify(await lastPost());
    expect(drawn((await post('/forms/contact', [...GOOD, ['formStamp', STAMP], ['formAt', stampOf(page.html)]], one)).html)).toContain('در این دقیقه چند بار فرم فرستاده‌اید');
    expect(JSON.stringify(await lastPost())).toBe(sixth);
    expect(allowFormSend('')).toBe(true);
  });

  it('shows the form as it is now when the shop changed it meanwhile, with what was written kept', async () => {
    const page = await get('/forms/contact');
    await mockForm(`stamp=${NEXT_STAMP}&title=${encodeURIComponent('تماس با ما (تازه)')}`);
    const changed = await post('/forms/contact', [...GOOD, ['formStamp', STAMP], ['formAt', stampOf(page.html)]]);
    const html = drawn(changed.html);
    expect(html).toContain('این فرم در همین فاصله عوض شده است');
    expect(html).toMatch(/<h1[^>]*>تماس با ما \(تازه\)<\/h1>/);
    expect(html).toContain(`<input type="hidden" name="formStamp" value="${NEXT_STAMP}"/>`);
    expect(inputs(html, 'f1')).toEqual([expect.stringContaining('value="علی رضایی"')]);
    // a tick of acceptance is never carried onto the form as it is now: it is given again
    expect(inputs(html, 'f9')).toEqual([expect.not.stringContaining('checked')]);
    // sent again as it is drawn now, it goes
    const again = await post('/forms/contact', [...GOOD, ['formStamp', NEXT_STAMP], ['formAt', stampOf(html)]]);
    expect(drawn(again.html)).toContain('پیام شما رسید');
  });

  it('reads the answers by the form the visitor filled in, when their page is newer than the copy the site keeps', async () => {
    // the site's copy is the form of the test above; the shop adds a field, and a page drawn after that carries it
    const withCompany = [...CONTACT.fields.slice(0, 9), { id: 'f12', kind: 'shortText', label: 'نام شرکت', required: true, help: '', options: [] }];
    await mockForm(`stamp=${THIRD_STAMP}&fields=${encodeURIComponent(JSON.stringify(withCompany))}`);
    const page = await get('/pages/talk-to-us');
    const sent = await post('/forms/contact', [...GOOD, ['f12', 'شرکت نمونه'], ['formStamp', THIRD_STAMP], ['formAt', stampOf(page.html)]]);
    expect(drawn(sent.html)).toContain('پیام شما رسید');
    // (before the fix the older copy's fields read the answers: the new field's was dropped and the message still taken)
    const body = (await lastPost())?.body;
    expect(body?.formStamp).toBe(THIRD_STAMP);
    expect(body?.answers?.f12).toBe('شرکت نمونه');
  });

  it('answers a send whose form is neither the site\'s copy nor the form now without asking the ERP, keeping nothing it cannot place', async () => {
    const page = await get('/pages/talk-to-us');
    const before = await (await mockForm('')).json() as { sends: number };
    const stale = await post('/forms/contact', [...GOOD, ['formStamp', STAMP], ['formAt', stampOf(page.html)]]);
    const html = drawn(stale.html);
    expect(html).toContain('این فرم در همین فاصله عوض شده است');
    expect(html).toContain(`<input type="hidden" name="formStamp" value="${THIRD_STAMP}"/>`);
    expect(inputs(html, 'f12')).toHaveLength(1);
    // the site does not know which form those words were written for: no field is filled in by itself
    expect(inputs(html, 'f1')).toEqual([expect.not.stringContaining('علی رضایی')]);
    expect(inputs(html, 'f9')).toEqual([expect.not.stringContaining('checked')]);
    expect((await (await mockForm('')).json() as { sends: number }).sends).toBe(before.sends);
    // the same when the site itself refuses the send (here: no stamp of the robot trap): words written in another form
    // than the site's copy are not put back by field name alone (second review of #514, F1)
    const refusedStale = drawn((await post('/forms/contact', [...GOOD, ['formStamp', STAMP]])).html);
    expect(refusedStale).toContain('این صفحه کهنه شده است');
    expect(inputs(refusedStale, 'f1')).toEqual([expect.not.stringContaining('علی رضایی')]);
    expect(inputs(refusedStale, 'f9')).toEqual([expect.not.stringContaining('checked')]);
    // written in the form the site has, they are kept
    const refusedSame = drawn((await post('/forms/contact', [...GOOD, ['formStamp', THIRD_STAMP]])).html);
    expect(inputs(refusedSame, 'f1')).toEqual([expect.stringContaining('علی رضایی')]);
    expect(inputs(refusedSame, 'f9')).toEqual([expect.stringContaining('checked')]);
  });

  it('keeps an answer only where the field is the very one that was answered, and never a tick', async () => {
    const page = await get('/pages/talk-to-us');
    // the site's copy is now the third form; the shop rewrites the sentence beside the tick and the first field's name
    const rewritten = [
      { ...CONTACT.fields[0], label: 'کد تخفیف' }, ...CONTACT.fields.slice(1, 8), { ...CONTACT.fields[8], label: 'با دریافت پیامک تبلیغاتی موافقم' },
      { id: 'f12', kind: 'shortText', label: 'نام شرکت', required: true, help: '', options: [] },
    ];
    await mockForm(`stamp=${FOURTH_STAMP}&fields=${encodeURIComponent(JSON.stringify(rewritten))}`);
    const changed = await post('/forms/contact', [...GOOD, ['f12', 'شرکت نمونه'], ['formStamp', THIRD_STAMP], ['formAt', stampOf(page.html)]]);
    const html = drawn(changed.html);
    expect(html).toContain('این فرم در همین فاصله عوض شده است');
    expect(html).toContain('با دریافت پیامک تبلیغاتی موافقم');
    expect(inputs(html, 'f9')).toEqual([expect.not.stringContaining('checked')]);
    // a name written under «نام» is not put under «کد تخفیف»; what was written under an unchanged field stays
    expect(inputs(html, 'f1')).toEqual([expect.not.stringContaining('علی رضایی')]);
    expect(inputs(html, 'f12')).toEqual([expect.stringContaining('value="شرکت نمونه"')]);
    expect(html).toMatch(/<textarea[^>]*name="f8"[^>]*>سلام\nیک پرسش دارم<\/textarea>/);
    expect(inputs(html, 'f4').filter(tag => tag.includes('checked=""'))).toEqual([expect.stringContaining('value="پشتیبانی"')]);
  });

  it('tells a visitor whose earlier send had arrived, and lets the next one be a request of its own', async () => {
    const page = await get('/pages/talk-to-us');
    await mockForm('reused=1');
    const fields: Array<[string, string]> = [...GOOD, ['f12', 'شرکت'], ['formStamp', FOURTH_STAMP], ['requestKey', 'req-from-the-browser-0002'], ['formAt', stampOf(page.html)]];
    const reused = await post('/forms/contact', fields);
    expect(drawn(reused.html)).toContain('پیام پیشین شما رسیده بود');
    expect(inputs(drawn(reused.html), 'f12')).toEqual([expect.stringContaining('value="شرکت"')]);
    // in place, the answer asks the page for a new key
    await mockForm('reused=1');
    expect(await sendInPlace('contact', fields)).toMatchObject({ renew: true, values: { f12: 'شرکت' } });
    // a key of another shape never reaches the ERP as it came
    await post('/forms/contact', [...GOOD, ['f12', 'شرکت'], ['formStamp', FOURTH_STAMP], ['requestKey', 'short'], ['formAt', stampOf(page.html)]]);
    expect((await lastPost())?.body.requestKey).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('says in place that the store cannot be reached, and leaves the page and what was written as they are', async () => {
    const page = await get('/pages/talk-to-us');
    await mockForm('down=1');
    try {
      // a form the site has no copy of (the usual case of a form inside a page): the read itself fails
      expect(await sendInPlace('second', [...GOOD, ['formStamp', STAMP], ['formAt', stampOf(page.html)]])).toEqual({ error: expect.stringContaining('ارتباط با فروشگاه برقرار نشد') });
      // a form the site has a copy of: the send fails, and the words go back with the answer
      expect(await sendInPlace('contact', [...GOOD, ['f12', 'شرکت'], ['formStamp', FOURTH_STAMP], ['formAt', stampOf(page.html)]]))
        .toMatchObject({ error: expect.stringContaining('ارتباط با فروشگاه برقرار نشد'), values: { f12: 'شرکت', f8: 'سلام\nیک پرسش دارم' } });
      // and its page too asked for again just then: a newer stamp than the copy's cannot be checked, which is said the same way
      expect(await sendInPlace('contact', [...GOOD, ['formStamp', STAMP], ['formAt', stampOf(page.html)]])).toMatchObject({ error: expect.stringContaining('ارتباط با فروشگاه برقرار نشد') });
    } finally {
      await mockForm('down=0');
    }
    // the reads of a page are not made again after a form is sent from it, whatever the answer
    const args = { defaultShouldRevalidate: true };
    expect(keepPageAfterFormSend({ ...args, formMethod: 'POST', formAction: '/forms/contact' })).toBe(false);
    expect(keepPageAfterFormSend({ ...args, formMethod: 'post', formAction: '/forms/contact?index' })).toBe(false);
    for (const other of [{ formMethod: 'POST', formAction: '/cart' }, { formMethod: 'POST', formAction: '/forms/contact/x' }, { formMethod: 'GET', formAction: '/forms/contact' }, { formMethod: 'POST', formAction: '/forms/Bad Key' }, {}]) {
      expect(keepPageAfterFormSend({ ...args, ...other }), JSON.stringify(other)).toBe(true);
    }
    expect(keepPageAfterFormSend({ defaultShouldRevalidate: false })).toBe(false);
  });

  it('asks the ERP again for a form a bounded number of times a minute, whoever sends (second review of #514, F2)', async () => {
    // sends from many visitors, each naming a stamp of its own, start no more reads of the ERP than the bound
    const page = await get('/forms/contact');
    const before = await (await mockForm('')).json() as { reads: number; sends: number };
    const tries = FORM_REFRESHES_PER_MINUTE + 6;
    for (let i = 0; i < tries; i++) {
      const res = await post('/forms/contact', [['f1', 'نام'], ['formStamp', i.toString(16).padStart(2, '0').repeat(16)], ['formAt', stampOf(page.html)]]);
      expect(drawn(res.html)).toContain('این فرم در همین فاصله عوض شده است');
    }
    const after = await (await mockForm('')).json() as { reads: number; sends: number };
    expect(after.reads - before.reads).toBeLessThanOrEqual(FORM_REFRESHES_PER_MINUTE);
    expect(after.reads - before.reads).toBeLessThan(tries);
    expect(after.sends).toBe(before.sends);
  });

  it('answers a form that is not on the site as a page that is not there, and in place when it is sent', async () => {
    expect((await get('/forms/no-such-form')).status).toBe(404);
    expect((await get('/forms/Bad%20Key')).status).toBe(404);
    const page = await get('/forms/contact');
    await mockForm('remove=1');
    // the site still has the form for a minute; the ERP says it is gone, and the visitor is told where the form is
    const gone = await post('/forms/contact', [...GOOD, ['f12', 'شرکت'], ['formStamp', FOURTH_STAMP], ['formAt', stampOf(page.html)]]);
    expect(gone.html).toContain('این فرم دیگر روی سایت نیست.');
    // told so by the ERP, the site drops its copy: the form's own address stops showing it at once
    expect((await get('/forms/contact')).status).toBe(404);
  });
});

describe('the answers of a posted form', () => {
  it('reads only the form\'s own fields, each in its kind\'s shape', () => {
    const form = siteForm(CONTACT);
    if (!form) throw new Error('the sample form was refused');
    const posted = new FormData();
    for (const [name, value] of [['f1', 'نام'], ['f1', 'دوم'], ['f5', 'گردنبند'], ['f9', 'on'], ['constructor', 'x'], ['f99', 'y']]) posted.append(name, value);
    const { answers, values } = answersOf(form, posted);
    expect(answers).toEqual({ f1: 'نام', f2: '', f3: '', f4: '', f5: ['گردنبند'], f6: '', f7: '', f8: '', f9: true });
    expect(values.f9).toBe('on');
    expect(Object.keys(answers)).not.toContain('constructor');
  });

  it('keeps an option letter for letter, as the ERP will compare the answer', () => {
    const wide = `الف${String.fromCharCode(0x2003)}ب`;
    const narrow = `ج${String.fromCharCode(0x202f)}د`;
    const form = siteForm({ ...CONTACT, fields: [{ id: 'f4', kind: 'choice', label: 'موضوع', required: false, help: '', options: [wide, narrow, '  ', 7, `x${String.fromCharCode(10)}y`, 'ا'.repeat(61), wide] }] });
    expect(form?.fields[0].options).toEqual([wide, narrow]);
  });

  it('counts the sends of one IPv6 line as one visitor\'s', () => {
    expect(countedAddress('2001:db8:1:2:aaaa:bbbb:cccc:1')).toBe('2001:db8:1:2::/64');
    expect(countedAddress('2001:0DB8:0001:0002::ffff')).toBe('2001:db8:1:2::/64');
    expect(countedAddress('2001:db8:1:3::1')).toBe('2001:db8:1:3::/64');
    expect(countedAddress('::1')).toBe('0:0:0:0::/64');
    expect(countedAddress('fe80::1%eth0')).toBe('fe80:0:0:0::/64');
    expect(countedAddress('::ffff:10.1.2.3')).toBe('10.1.2.3');
    for (const plain of ['10.1.2.3', 'not an address', '']) expect(countedAddress(plain)).toBe(plain);
    resetVisitorLimits();
    const passed = Array.from({ length: 12 }, (_, i) => allowFormSend(`2001:db8:9:9::${(i + 1).toString(16)}`)).filter(Boolean).length;
    expect(passed).toBe(FORM_SENDS_PER_MINUTE);
    expect(allowFormSend('2001:db8:9:a::1')).toBe(true);
  });

  it('is no form in another shape', () => {
    for (const value of [null, 'form', [], {}, { ...CONTACT, key: 'Bad Key' }, { ...CONTACT, stamp: 'not-a-stamp' }, { ...CONTACT, stamp: 7 }, { ...CONTACT, stamp: undefined }, { ...CONTACT, title: '' }, { ...CONTACT, fields: [] }, { ...CONTACT, fields: [CONTACT.fields[8]] }]) {
      expect(siteForm(value), JSON.stringify(value)?.slice(0, 60)).toBeNull();
    }
  });
});

describe('asking the ERP again for a form (second review of #514, F2)', () => {
  it('is bounded a minute for each form, whoever sends', () => {
    const start = 1_800_000_000_000;
    const asked = Array.from({ length: FORM_REFRESHES_PER_MINUTE + 3 }, () => allowFormRefresh('some-form', start));
    expect(asked.filter(Boolean)).toHaveLength(FORM_REFRESHES_PER_MINUTE);
    expect(allowFormRefresh('another-form', start)).toBe(true);
    expect(allowFormRefresh('some-form', start + 60_000)).toBe(true);
  });
});
