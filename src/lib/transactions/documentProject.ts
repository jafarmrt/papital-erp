import { formatPersianCode } from '../../utils/persianNumber.js';

/**
 * v12 (full review fixes, package 11): the production project of a sales document (`documents.project_id`). An invoice or
 * proforma names it on its form, and a recorded one is put on a project or taken off it later. The link says only whose
 * sale it is: no amount, stock, reservation or voucher reads it. The project of a remittance, waste or production receipt
 * moves that project's stock and cost, so it is chosen when the document is recorded and never changed by this link.
 */
export const PROJECT_LINK_DOCUMENT_TYPES = ['invoice', 'proforma'] as const;

export function takesProjectLink(docType: string | null | undefined): boolean {
  return (PROJECT_LINK_DOCUMENT_TYPES as readonly string[]).includes(docType ?? '');
}

/** `projectId` of `GET /documents` for the documents that name no project */
export const NO_PROJECT_FILTER = 'none';

/** «عنوان (کد)», the name of a project on a form, a card and a pick list */
export function projectLabelOf(project: { title?: string | null; projectCode?: string | null }): string {
  const title = project.title?.trim() ?? '';
  const code = project.projectCode?.trim() ? formatPersianCode(project.projectCode.trim()) : '';
  return title && code ? `${title} (${code})` : title || code;
}
