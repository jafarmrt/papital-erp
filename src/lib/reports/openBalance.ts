import { fin } from '../financialDecimal.js';
import { AGING_BUCKETS, AGING_OVERDUE_BUCKETS, type AgingBucketKey, type AgingKind, type AgingTotals } from './agingReport.js';
import { managementReportPath } from './managementReportTabs.js';

/**
 * v12: the one definition of «مطالبات از مشتریان» and «بدهی به تأمین‌کنندگان» (owner's decision, 2026-12-22), made from the
 * totals of the aging report, so the main dashboard, the accounting dashboard and that report show one number:
 *
 *   total = what is open on the parties' accounts + the cheques that have not cleared + the received cheques that bounced
 *
 * A debt counts once: a cheque whose own voucher took the debt back to the party's account, when it bounced or when the
 * voucher was reversed, is `chequesInDocuments`, and the account alone counts. Only a cheque saved without a voucher can stand
 * beside its own open invoice, until its receipt is posted by hand.
 *
 * A party on the other side of its account (a customer who paid ahead) does not lower the debt of the others: it is
 * `advance`, beside the total. Draft vouchers count, because the cheques and the documents behind them are already there;
 * `draftAdded` and `draftDeducted` say how much of the total still waits for approval, up and down.
 */
export interface OpenBalance {
  kind: AgingKind;
  total: string;
  /** the open documents: the sum of the ages */
  openDocuments: string;
  /** the part of them older than 90 days */
  over90: string;
  /** the part of them whose payment due day has passed; zero while no document has a due day */
  pastDue: string;
  /** received (or paid) cheques that have not cleared */
  pendingCheques: string;
  /** received cheques that bounced and were not given back; a paid one goes back to the supplier's account by itself */
  bouncedCheques: string;
  /** the part of these cheques whose debt is back on the party's account; the total has it once */
  chequesInDocuments: string;
  /** what customers paid ahead, or what we paid suppliers ahead; not in the total */
  advance: string;
  /** what the vouchers that wait for approval add to the total … */
  draftAdded: string;
  /** … and what they take from it, party by party */
  draftDeducted: string;
}

export function openBalanceOf(kind: AgingKind, totals: AgingTotals): OpenBalance {
  const sumOf = (keys: readonly AgingBucketKey[]) => keys.reduce((sum, key) => sum.add(totals.buckets[key] ?? 0), fin(0));
  const openDocuments = sumOf(AGING_BUCKETS.map(b => b.key));
  const pending = fin(totals.pendingCheques ?? 0);
  const bounced = fin(totals.bouncedCheques ?? 0);
  const inDocuments = fin(totals.chequesInDocuments ?? 0);
  return {
    kind,
    total: openDocuments.add(pending).add(bounced).subtract(inDocuments).round(4).toString(),
    openDocuments: openDocuments.round(4).toString(),
    over90: sumOf(AGING_OVERDUE_BUCKETS).round(4).toString(),
    pastDue: totals.pastDue,
    pendingCheques: pending.toString(),
    bouncedCheques: bounced.toString(),
    chequesInDocuments: inDocuments.toString(),
    advance: totals.advance,
    draftAdded: totals.draftAdded ?? '0',
    draftDeducted: totals.draftDeducted ?? '0',
  };
}

/** the aging report of this side, where the number is told by party and age */
export function openBalancePath(kind: AgingKind): string {
  return `${managementReportPath('aging')}?kind=${kind}`;
}
