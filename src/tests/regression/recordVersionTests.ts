import { inArray } from 'drizzle-orm';
import { TestCaseResult, makeTestCase } from '../types.js';
import { orm } from '../../db/drizzle.js';
import { bankAccounts, crmLeads, pendingMaterials, pieceworkTasks, projectStages, warehouses, webhookSubscriptions } from '../../db/schema.js';
import { createTestDocument } from '../fixtures/factories.js';
import { createHarness, type Harness } from '../security/workflowTestHarness.js';

/**
 * AGENTS.md §2.7: a form saves only over the version it was opened with. For every record two people can have open: the list the
 * form opens from carries its version, a save without one is 400, the first of two editors is stored (and the version moves on),
 * and the second is 409 `OCC_CONFLICT` with the first one's text kept.
 */

type Row = Record<string, unknown>;

interface EditedRecord {
  label: string;
  list: string;
  url: string;
  /** what tells the record in its list */
  is: (row: Row) => boolean;
  /** the form's body with this text in `field` */
  body: (text: string) => Row;
  /** the key of the text in the list and in the body */
  field: string;
  /** the page saves with POST (transfers) */
  save?: 'post';
}

/** The record in an answer of any shape: `{ data: [...] }`, `{ rows }`, a bare array, or a stage inside its project */
function findRow(value: unknown, is: (row: Row) => boolean): Row | null {
  if (Array.isArray(value)) {
    for (const entry of value) {
      const found = findRow(entry, is);
      if (found) return found;
    }
    return null;
  }
  if (typeof value !== 'object' || value === null) return null;
  const row = value as Row;
  if (is(row)) return row;
  return findRow(Object.values(row).filter(v => typeof v === 'object'), is);
}

async function editedRecords(h: Harness, tag: string): Promise<EditedRecord[]> {
  const made = async (label: string, url: string, body: Row): Promise<Row> => {
    const res = await h.post(url, body);
    if (res.status >= 300) throw new Error(`setup: ${label} answered ${res.status} ${JSON.stringify(res.body).slice(0, 200)}`);
    return res.body as Row;
  };
  const idOf = (body: Row): number => {
    const row = findRow(body, r => typeof r.id === 'number');
    if (!row) throw new Error(`setup: no id in ${JSON.stringify(body).slice(0, 200)}`);
    return Number(row.id);
  };
  const byId = (id: number, key: string) => (row: Row) => row.id === id && key in row;

  const role = idOf(await made('role', '/api/roles', { name: `${tag} role`, code: `rv_${h.tag}`, permissions: ['customers.view'] }));
  const { userId } = await h.sessionWith(['customers.view']);
  const [userRow] = await h.q('SELECT role FROM users WHERE id = $1', [userId]);
  const account = idOf(await made('account', '/api/accounting/accounts', { code: `98${h.tag}`, name: `${tag} account`, level: 'group', accountType: 'expense', nature: 'debit' }));
  const [bank] = await orm.insert(bankAccounts).values({ code: `RV-${h.tag}`, title: `${tag} bank`, type: 'bank', currency: 'IRR' }).returning({ id: bankAccounts.id });
  const category = idOf(await made('category', '/api/categories', { name: `${tag} category`, prefix: `V${h.tag}`, type: 'raw_material', defaultUnit: 'kg' }));
  const [warehouse] = await orm.insert(warehouses).values({ name: `${tag} warehouse`, code: `rv${h.tag}` }).returning({ id: warehouses.id });
  const rule = idOf(await made('action rule', '/api/events/action-rules', {
    name: `${tag} rule`, eventType: 'StockIssued', conditionsJson: [], actionType: 'audit_log', actionConfigJson: { descriptionTemplate: tag }, isActive: 0,
  }));
  const [webhook] = await orm.insert(webhookSubscriptions).values({ name: `${tag} webhook`, targetUrl: 'https://versions.example.com/hook', secretKey: 'record-versions-test-key', eventPatterns: ['StockIssued'], isActive: 0 }).returning({ id: webhookSubscriptions.id });
  const [material] = await orm.insert(pendingMaterials).values({ name: `${tag} material`, code: `RV${h.tag}`, unit: 'kg', status: 'pending' }).returning({ id: pendingMaterials.id });
  const [task] = await orm.insert(pieceworkTasks).values({ code: `RV-${h.tag}`, title: `${tag} task`, category: `${tag} titles` }).returning({ id: pieceworkTasks.id });
  const titles = idOf(await made('task category', '/api/piecework/categories', { name: `${tag} titles` }));
  const [lead] = await orm.insert(crmLeads).values({ title: `${tag} lead`, customerName: tag, stage: 'lead', status: 'active' }).returning({ id: crmLeads.id });
  const requisition = idOf(await made('requisition', '/api/procurement/requisitions', { title: `${tag} requisition`, items: [{ itemName: `${tag} row`, requestedQty: 1, unit: 'kg' }] }));
  const project = idOf(await made('project', '/api/projects', { title: `${tag} project`, quantity: 1, initial_stages: [{ title: `${tag} stage` }] }));
  const [stage] = await orm.select({ id: projectStages.id }).from(projectStages).where(inArray(projectStages.projectId, [project]));
  const { document: invoice } = await createTestDocument({ status: 'draft', buyerName: tag });
  await made('transfer', '/api/transfers', { code: `RV${h.tag}`, title: `${tag} transfer`, notes: '', version: null });

  return [
    { label: 'role', list: '/api/roles', url: `/api/roles/${role}`, is: byId(role, 'permissions'), field: 'name', body: name => ({ name, permissions: ['customers.view'] }) },
    { label: 'user', list: '/api/users', url: `/api/users/${userId}`, is: byId(userId, 'username'), field: 'full_name', body: full_name => ({ full_name, role: userRow.role }) },
    { label: 'account', list: '/api/accounting/accounts', url: `/api/accounting/accounts/${account}`, is: byId(account, 'nature'), field: 'name', body: name => ({ name }) },
    { label: 'bank account', list: '/api/accounting/bank-accounts', url: `/api/accounting/bank-accounts/${bank.id}`, is: byId(bank.id, 'title'), field: 'title', body: title => ({ title }) },
    { label: 'item category', list: '/api/categories', url: `/api/categories/${category}`, is: byId(category, 'prefix'), field: 'defaultUnit', body: defaultUnit => ({ name: `${tag} category`, prefix: `V${h.tag}`, type: 'raw_material', defaultUnit }) },
    { label: 'warehouse', list: '/api/warehouses', url: `/api/warehouses/${warehouse.id}`, is: byId(warehouse.id, 'code'), field: 'name', body: name => ({ name }) },
    { label: 'action rule', list: '/api/events/action-rules', url: `/api/events/action-rules/${rule}`, is: byId(rule, 'actionType'), field: 'name', body: name => ({ name }) },
    { label: 'webhook', list: '/api/events/webhooks', url: `/api/events/webhooks/${webhook.id}`, is: byId(webhook.id, 'targetUrl'), field: 'name', body: name => ({ name }) },
    { label: 'pending material', list: `/api/pending-materials?search=${encodeURIComponent(tag)}`, url: `/api/pending-materials/${material.id}`, is: byId(material.id, 'unit'), field: 'name', body: name => ({ name: `${tag} ${name}` }) },
    { label: 'piecework title', list: '/api/piecework/tasks', url: `/api/piecework/tasks/${task.id}`, is: byId(task.id, 'title'), field: 'title', body: title => ({ title }) },
    { label: 'title category', list: '/api/piecework/categories', url: `/api/piecework/categories/${titles}`, is: byId(titles, 'name'), field: 'description', body: description => ({ name: `${tag} titles`, description }) },
    { label: 'sales file', list: `/api/crm/leads?search=${encodeURIComponent(tag)}`, url: `/api/crm/leads/${lead.id}`, is: byId(lead.id, 'stage'), field: 'notes', body: notes => ({ notes }) },
    { label: 'purchase requisition', list: `/api/procurement/requisitions/${requisition}`, url: `/api/procurement/requisitions/${requisition}`, is: byId(requisition, 'priority'), field: 'notes', body: notes => ({ notes }) },
    { label: 'project stage', list: `/api/projects/${project}`, url: `/api/projects/${project}/stages/${stage.id}`, is: byId(stage.id, 'stage_order'), field: 'notes', body: notes => ({ notes }) },
    { label: 'document notes', list: `/api/documents?search=${encodeURIComponent(String(invoice.refNumber ?? tag))}`, url: `/api/documents/${invoice.id}/notes`, is: byId(invoice.id, 'type'), field: 'notes', body: notes => ({ notes }) },
    { label: 'transfer', list: `/api/transfers?search=RV${h.tag}`, url: '/api/transfers', is: row => row.code === `RV${h.tag}` && 'productCount' in row, field: 'notes', save: 'post', body: notes => ({ code: `RV${h.tag}`, title: `${tag} transfer`, notes }) },
  ];
}

/**
 * A deleted record: a title category that live titles still use comes back under the name the list shows (no version), and a
 * transfer form opened before the delete does not bring the transfer back.
 */
async function deletedRecords(h: Harness, tag: string): Promise<string[]> {
  const wrong: string[] = [];
  const name = `${tag} dropped`;
  await orm.insert(pieceworkTasks).values({ code: `RVD-${h.tag}`, title: `${tag} dropped title`, category: name });
  const made = await h.post('/api/piecework/categories', { name });
  const gone = await h.del(`/api/piecework/categories/${encodeURIComponent(name)}`);
  const listed = findRow((await h.get('/api/piecework/categories')).body, row => row.name === name && 'version' in row);
  if (made.status >= 300 || gone.status !== 200 || listed?.version !== null) {
    wrong.push(`title category: created ${made.status}, deleted ${gone.status}, listed with the version ${JSON.stringify(listed?.version)}`);
  }
  const revived = await h.put(`/api/piecework/categories/${encodeURIComponent(name)}`, { name: `${name} again`, version: null });
  if (revived.status !== 200) wrong.push(`title category: a save of the deleted name answered ${revived.status} ${JSON.stringify(revived.body).slice(0, 160)}`);

  // a name that only titles hold: the second of two who opened it is told that it was renamed
  const bare = `${tag} bare`;
  await orm.insert(pieceworkTasks).values({ code: `RVB-${h.tag}`, title: `${tag} bare title`, category: bare });
  const rename = (to: string) => h.put(`/api/piecework/categories/${encodeURIComponent(bare)}`, { name: `${bare} ${to}`, version: null });
  const renames = await Promise.all([rename('one'), rename('two')]);
  const left = await h.q('SELECT name FROM task_categories WHERE name LIKE $1', [`${bare} %`]);
  if (renames.map(r => r.status).sort().join() !== '200,409' || left.length !== 1) {
    wrong.push(`title category without a record: two renames answered ${renames.map(r => r.status).join()} and left ${left.length} categories`);
  }

  const code = `RVD${h.tag}`;
  await h.post('/api/transfers', { code, title: tag, notes: '', version: null });
  const opened = findRow((await h.get(`/api/transfers?search=${code}`)).body, row => row.code === code && 'productCount' in row);
  const dropped = await h.del(`/api/transfers/${code}`);
  const late = await h.post('/api/transfers', { code, title: tag, notes: 'late', version: opened?.version });
  if (dropped.status !== 200 || late.status !== 409 || late.body?.code !== 'OCC_CONFLICT') {
    wrong.push(`transfer: deleted ${dropped.status}, a save from before the delete answered ${late.status} ${JSON.stringify(late.body).slice(0, 160)}`);
  }
  return wrong;
}

/** A user's own profile: only a changed name moves the version an admin's user form is saved over */
async function ownProfile(h: Harness, tag: string): Promise<string[]> {
  const wrong: string[] = [];
  const own = await h.sessionWith(['customers.view']);
  const stored = async () => (await h.q('SELECT full_name, version FROM users WHERE id = $1', [own.userId]))[0];
  const before = await stored();
  const same = await h.put('/api/users/profile', { full_name: before.full_name }, own);
  const kept = await stored();
  const renamed = await h.put('/api/users/profile', { full_name: `${tag} own name` }, own);
  const after = await stored();
  if (same.status !== 200 || kept.version !== before.version) wrong.push(`profile: the same name answered ${same.status} and moved the version from ${before.version} to ${kept.version}`);
  if (renamed.status !== 200 || after.version !== Number(before.version) + 1 || after.full_name !== `${tag} own name`) {
    wrong.push(`profile: a new name answered ${renamed.status} and left ${JSON.stringify(after)}`);
  }
  return wrong;
}

export async function runRecordVersionTests(shouldRun: (id: string, ...extra: string[]) => boolean): Promise<TestCaseResult[]> {
  const results: TestCaseResult[] = [];
  const id = 'reg_record_versions';
  if (!shouldRun(id, 'record-version', 'package8')) return results;

  const name = 'a form saves only over the version it was opened with: the second of two editors is 409 and the first one\'s change stays (AGENTS.md §2.7)';
  const tStart = Date.now();
  const h = await createHarness();
  const tag = `ERP-TEST-MARKER rv${h.tag}`;
  try {
    const wrong: string[] = [];
    const records = await editedRecords(h, tag);
    for (const record of records) {
      const read = async () => findRow((await h.get(record.list)).body, record.is);
      const save = (body: Row) => (record.save === 'post' ? h.post(record.url, body) : h.put(record.url, body));
      const opened = await read();
      if (typeof opened?.version !== 'number') {
        wrong.push(`${record.label}: the list carries the version ${JSON.stringify(opened?.version)}`);
        continue;
      }
      const unversioned = await save({ ...record.body('no version'), version: undefined });
      if (unversioned.status !== 400) wrong.push(`${record.label}: a save without a version answered ${unversioned.status}`);
      const first = await save({ ...record.body('first editor'), version: opened.version });
      if (first.status !== 200) wrong.push(`${record.label}: the first save answered ${first.status} ${JSON.stringify(first.body).slice(0, 160)}`);
      const second = await save({ ...record.body('second editor'), version: opened.version });
      if (second.status !== 409 || second.body?.code !== 'OCC_CONFLICT') {
        wrong.push(`${record.label}: the second save answered ${second.status} ${JSON.stringify(second.body).slice(0, 160)}`);
      }
      const stored = await read();
      if (!String(stored?.[record.field]).includes('first editor')) wrong.push(`${record.label}: ${record.field} is ${JSON.stringify(stored?.[record.field])}, not the first editor's`);
      const again = await save({ ...record.body('second editor, opened again'), version: stored?.version });
      if (again.status !== 200) wrong.push(`${record.label}: a save from the fresh version ${stored?.version} answered ${again.status} ${JSON.stringify(again.body).slice(0, 160)}`);
    }
    wrong.push(...await deletedRecords(h, tag), ...await ownProfile(h, tag));
    if (wrong.length > 0) throw new Error(wrong.join('; '));
    results.push(makeTestCase({
      id, name, layer: 'regression', executionType: 'real_database', passed: true, durationMs: Date.now() - tStart,
      details: `${records.length} forms: ${records.map(r => r.label).join(', ')}`,
    }));
  } catch (err) {
    results.push(makeTestCase({
      id, name, layer: 'regression', executionType: 'real_database', passed: false, durationMs: Date.now() - tStart,
      error: err instanceof Error ? err.message : String(err),
    }));
  } finally {
    await h.cleanup().catch(() => undefined);
  }
  return results;
}
