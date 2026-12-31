import { asc, eq, inArray } from 'drizzle-orm';
import type { DbExecutor } from '../../db/drizzle.js';
import { personnel, productionProjects } from '../../db/schema.js';
import type { TreasuryImportRow } from '../../lib/historyImport/treasuryHistoryImport.js';
import { isExpenseAccount } from '../accounting/treasury/expenseProject.js';

/**
 * v12, request 22: the rows of a treasury file are posted in the file's order in one transaction, and an issue or approval
 * of many payslips holds many colleagues at once. So the file takes its projects and then its colleagues up front, after the
 * bank accounts, each lowest id first: the order of a workshop report (project, then colleague) and of the payslip batches.
 */

type ColleagueLock = 'key share' | 'update';

/** The colleague a row touches and the lock its service needs: null when it touches none */
function colleagueOf(row: TreasuryImportRow): { id: number; lock: ColleagueLock } | null {
  const id = Number(row.kind === 'payslip' || row.kind === 'colleague_expense' || row.kind === 'colleague_purchase' ? row.personnelId
    : row.partyType === 'personnel' ? row.partyId : null) || null;
  if (id === null) return null;
  // a colleague's expense or purchase and a partner's move lock the row in full later (`lockAdvancePersonnel`), so it is taken so at once;
  // wages and advances only have to keep out the issue and approval of payslips, and leave the entry of work logs free
  return { id, lock: row.kind === 'colleague_expense' || row.kind === 'colleague_purchase' || row.purpose === 'partner_account' ? 'update' : 'key share' };
}

export async function lockImportProjectsAndColleagues(tx: DbExecutor, rows: readonly TreasuryImportRow[]): Promise<void> {
  // only the projects a voucher line will carry: a project beside a counter account that is not an expense is dropped later
  const expense = new Map<number, boolean>();
  for (const id of new Set(rows.filter(row => row.projectId).map(row => Number(row.contraAccountId ?? 0)))) expense.set(id, id > 0 && await isExpenseAccount(tx, id));
  const projectIds = [...new Set(rows.filter(row => row.projectId && expense.get(Number(row.contraAccountId ?? 0))).map(row => Number(row.projectId)))];
  if (projectIds.length > 0) {
    await tx.select({ id: productionProjects.id }).from(productionProjects).where(inArray(productionProjects.id, projectIds))
      .orderBy(asc(productionProjects.id)).for('share');
  }
  const locks = new Map<number, ColleagueLock>();
  for (const row of rows) {
    const colleague = colleagueOf(row);
    if (colleague && locks.get(colleague.id) !== 'update') locks.set(colleague.id, colleague.lock);
  }
  for (const [id, lock] of [...locks].sort(([a], [b]) => a - b)) {
    await tx.select({ id: personnel.id }).from(personnel).where(eq(personnel.id, id)).for(lock);
  }
}
