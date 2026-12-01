import type { FormField, FormTemplate, FormValues } from './storefrontFormRules.js';

/** v12 phase 10f: «فرم‌های سایت» between the ERP's server and its screen */
export interface FormListRow {
  id: number;
  key: string;
  title: string;
  /** «این فرم روی سایت باشد» */
  enabled: boolean;
  fieldCount: number;
  /** site design piece 14: whether the form is short enough to be drawn «فشرده» (`formFitsCompact`) */
  compactFits?: boolean;
  updatedAt: string;
  updatedBy: string;
  version: number;
}

export interface FormDetail extends FormListRow {
  form: FormValues;
  /** «پروندهٔ فروش هم بساز»: each answer to this form also opens a sales lead of the CRM */
  makesLead: boolean;
  /** the pages (their titles) with a «فرم» part that shows this form, in their draft or on the site */
  usedInPages: string[];
}

/** `GET /api/storefront/v1/forms/:key`: a form that is on the site, as a visitor sees and sends it */
export interface StorefrontPublicForm {
  key: string;
  title: string;
  intro: string;
  fields: FormField[];
  submitLabel: string;
  successMessage: string;
  /** sent back with the answers (`formStampOf`), so answers written for a form whose fields have changed since, or for another form under this key, are not read by other fields */
  stamp: string;
}

export interface FormList {
  data: FormListRow[];
  /** how many forms the shop may have */
  max: number;
}

export interface FormCreateInput { title: string; key: string; template: FormTemplate | null }
export type FormSaveInput = FormValues & { version: number };
export interface FormSwitchInput { enabled: boolean; version: number }
