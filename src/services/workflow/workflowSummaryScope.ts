import { showsCost, WORKFLOW_DOCUMENT_AMOUNTS } from '../../lib/transactions/documentAmounts.js';
import { READ_PERMISSIONS } from '../../lib/recordReadPermissions.js';
import { can } from '../../middleware/authorize.js';

/**
 * v12: the summary of a document on its workflow and its inbox card, with the amounts its reader may see (the rule of
 * `documentsForReader`); `docType` is set for a document only, so the other records pass as they are.
 */
export async function workflowSummariesForReader<T extends object>(user: { role?: string } | undefined, rows: readonly T[]): Promise<T[]> {
  const costs = (row: T) => 'docType' in row && typeof row.docType === 'string' && showsCost(row.docType);
  if (!rows.some(costs) || await can(user, ...READ_PERMISSIONS.documentCosts)) return [...rows];
  return rows.map(row => (costs(row)
    ? { ...row, ...Object.fromEntries(WORKFLOW_DOCUMENT_AMOUNTS.filter(key => key in row).map(key => [key, null])), amountsHidden: true }
    : row));
}
