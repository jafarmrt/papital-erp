import { and, asc, eq, inArray } from 'drizzle-orm';
import { orm, type DbExecutor } from '../../db/drizzle.js';
import { storefrontForms, storefrontPages } from '../../db/schema.js';
import { NotFoundError } from '../../errors/customErrors.js';
import { checkedForm, type FormField } from '../../lib/storefront/storefrontFormRules.js';
import type { StorefrontPublicForm } from '../../lib/storefront/storefrontFormContracts.js';
import { pageFormIds } from '../../lib/storefront/storefrontPageRules.js';
import { formStampOf } from './storefrontFormStamp.js';
import { storefrontSettingValues } from './storefrontSettings.service.js';

/**
 * v12 phase 10f (start plan §7.2 «۱۰و», `AGENTS.md` §1.9): a form of «فرم‌های سایت» as the site reads it. Only a form
 * that is on the site goes out, and only what a visitor sees and sends: its key, title, words, fields and the stamp
 * the answers are sent under. No row id, no editor's name, no «پروندهٔ فروش هم بساز». The form is checked again on its
 * way out (`checkedForm`), so a row changed by hand in the database cannot send a field of another shape.
 */
const onSite = () => and(eq(storefrontForms.isDeleted, 0), eq(storefrontForms.enabled, 1));

type FormRecord = typeof storefrontForms.$inferSelect;

/** A row as it goes out, or null when it is not a form the rules would let onto the site */
function forSite(row: FormRecord): StorefrontPublicForm | null {
  const checked = checkedForm({ key: row.key, title: row.title, intro: row.intro, fields: row.fields, submitLabel: row.submitLabel, successMessage: row.successMessage }, { forSite: true });
  if (checked.problem) return null;
  const { form } = checked;
  return {
    key: form.key, title: form.title, intro: form.intro, submitLabel: form.submitLabel, successMessage: form.successMessage, stamp: formStampOf(row),
    fields: form.fields.map((field: FormField) => ({ id: field.id, kind: field.kind, label: field.label, required: field.required, help: field.help, options: field.options })),
  };
}

/** `GET /api/storefront/v1/forms/:key` */
export async function publicForm(key: string): Promise<StorefrontPublicForm> {
  if (!(await storefrontSettingValues(orm)).enabled) throw new NotFoundError('پیدا نشد');
  const [row] = await orm.select().from(storefrontForms).where(and(eq(storefrontForms.key, key), onSite()));
  const form = row ? forSite(row) : null;
  if (!form) throw new NotFoundError('این فرم پیدا نشد.', undefined, 'STOREFRONT_FORM_NOT_FOUND');
  return form;
}

/** The form a «فرم» part of a page names, only while that form is on the site */
export async function formOnSite(formId: number): Promise<StorefrontPublicForm | null> {
  const [row] = await orm.select().from(storefrontForms).where(and(eq(storefrontForms.id, formId), onSite()));
  return row ? forSite(row) : null;
}

/**
 * The forms among `ids` that are still there (removed ones left out), with whether each is on the site. Read inside
 * the page's own transaction and held (`FOR SHARE`) until it ends: a removal of one of these forms waits for the page,
 * then finds the page naming it and is refused; a removal that came first is seen here (review of #514, L3: read
 * without the hold, a page and a removal passing each other left the page naming a form that was gone).
 */
export async function liveForms(executor: DbExecutor, ids: readonly number[]): Promise<Array<{ id: number; title: string; enabled: boolean }>> {
  if (ids.length === 0) return [];
  const rows = await executor.select({ id: storefrontForms.id, title: storefrontForms.title, enabled: storefrontForms.enabled }).from(storefrontForms)
    .where(and(inArray(storefrontForms.id, [...new Set(ids)]), eq(storefrontForms.isDeleted, 0))).orderBy(asc(storefrontForms.id)).for('share');
  return rows.map(row => ({ id: row.id, title: row.title, enabled: row.enabled === 1 }));
}

/**
 * The pages (their titles) with a «فرم» part that names this form, in their draft or in their copy on the site: what
 * turning the form off or removing it touches.
 */
export async function pagesUsingForm(executor: DbExecutor, formId: number): Promise<string[]> {
  const rows = await executor.select({ title: storefrontPages.title, sections: storefrontPages.sections, published: storefrontPages.published }).from(storefrontPages)
    .where(eq(storefrontPages.isDeleted, 0));
  return rows.filter(row => [row.sections, row.published?.sections].some(sections => Array.isArray(sections) && pageFormIds({ sections }).includes(formId))).map(row => row.title);
}
