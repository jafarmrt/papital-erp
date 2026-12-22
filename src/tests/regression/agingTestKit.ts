import type { AgingBucketKey, AgingReport, AgingRow } from '../../lib/reports/agingReport.js';
import type { Harness } from '../security/workflowTestHarness.js';
import { brief } from './documentEntryTests.js';

/** The shared setup and checks of the aging report cases (`agingReportTests.ts`, `agingVoidTests.ts`). */

export async function report(h: Harness, query: string, session = h.admin): Promise<AgingReport> {
  const res = await h.get(`/api/reports/aging?${query}`, session);
  if (res.status !== 200) throw new Error(`GET /api/reports/aging?${query} answered ${brief(res)}`);
  return res.body as AgingReport;
}

export function expectEqual(wrong: string[], label: string, got: unknown, expected: unknown): void {
  if (String(got) !== String(expected)) wrong.push(`${label}: got ${String(got)}, expected ${String(expected)}`);
}

type Expected = Partial<Record<AgingBucketKey | 'balance' | 'advance' | 'draft' | 'pendingCheques' | 'bouncedCheques', number | null>>;

/** compares one row (or the totals) with the expected amounts; a bucket left out is expected to be zero */
export function expectAmounts(wrong: string[], label: string, row: Pick<AgingRow, 'balance' | 'buckets' | 'advance' | 'draft' | 'pendingCheques' | 'bouncedCheques'> | undefined, expected: Expected): void {
  if (!row) { wrong.push(`${label}: no row`); return; }
  for (const key of ['upTo30', 'upTo60', 'upTo90', 'upTo180', 'over180'] as const) {
    expectEqual(wrong, `${label} ${key}`, row.buckets[key], expected[key] ?? 0);
  }
  expectEqual(wrong, `${label} balance`, row.balance, expected.balance ?? 0);
  expectEqual(wrong, `${label} advance`, row.advance, expected.advance ?? 0);
  if ('draft' in expected) expectEqual(wrong, `${label} draft`, row.draft, expected.draft);
  if ('pendingCheques' in expected) expectEqual(wrong, `${label} pending cheques`, row.pendingCheques, expected.pendingCheques);
  if ('bouncedCheques' in expected) expectEqual(wrong, `${label} bounced cheques`, row.bouncedCheques, expected.bouncedCheques);
}

export const daysBefore = (iso: string, days: number) => new Date(Date.parse(`${iso}T00:00:00Z`) - days * 86_400_000).toISOString().slice(0, 10);

export interface Line {
  account: number;
  debit?: number;
  credit?: number;
  detail?: { type: string; id: number | null; name: string };
  currency?: string;
  rate?: number;
}

/** a balanced voucher written straight to the ledger tables, as an accountant's manual voucher or a closing run stores it */
export async function voucher(h: Harness, date: string, status: string, lines: Line[], extra: { sourceFiscalYear?: number; deleted?: boolean } = {}): Promise<number> {
  const total = lines.reduce((sum, l) => sum + (l.debit ?? 0), 0);
  const [v] = await h.q(
    `INSERT INTO journal_vouchers (voucher_number, date, voucher_type, status, total_debit, total_credit, description, source_fiscal_year, is_deleted)
     VALUES (nextval('journal_voucher_number_seq'), $1, 'general', $2, $3, $3, $4, $5, $6) RETURNING id`,
    [date, status, total, `ERP-TEST-MARKER D03 aging ${h.tag}`, extra.sourceFiscalYear ?? null, extra.deleted ? 1 : 0],
  );
  for (const [i, l] of lines.entries()) {
    await h.q(
      `INSERT INTO journal_voucher_items (voucher_id, account_id, row_order, debit, credit, detailed_type, detailed_id, detailed_name, currency, exchange_rate, description)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'ERP-TEST-MARKER D03 aging')`,
      [v.id, l.account, i + 1, l.debit ?? 0, l.credit ?? 0, l.detail?.type ?? 'none', l.detail?.id ?? null, l.detail?.name ?? '', l.currency ?? 'IRR', l.rate ?? 1],
    );
  }
  return Number(v.id);
}

interface Accounts { receivable: number; payable: number; counter: number }

/** the mapped trade receivables and payables accounts and a fresh counter account no other report reads */
export async function ledgerAccounts(h: Harness): Promise<Accounts> {
  const { AccountMappingService } = await import('../../services/accounting/accountMapping.service.js');
  const receivable = await AccountMappingService.getTradeReceivablesAccount();
  const payable = await AccountMappingService.getTradePayablesAccount();
  const revenue = await AccountMappingService.getSalesRevenueAccount();
  if (!receivable || !payable || !revenue) throw new Error('setup: the trade receivables, payables or sales revenue account is not mapped');
  const parentId = revenue.parentId ?? revenue.parent_id ?? null;
  const [counter] = await h.q(
    `INSERT INTO accounts (code, name, level, parent_id, account_type, nature, is_system, is_active, is_deleted)
     VALUES ($1, $2, 'subsidiary', $3, 'revenue', 'credit', 0, 1, 0) RETURNING id`,
    [`88${h.tag}${Math.floor(Math.random() * 1e4)}`, `ERP-TEST-MARKER D03 aging counter ${h.tag}`, parentId],
  );
  return { receivable: receivable.id, payable: payable.id, counter: Number(counter.id) };
}

/** a fresh cash and bank ledger account */
export async function cashLedger(h: Harness): Promise<number> {
  const [cash] = await h.q(`SELECT id FROM accounts WHERE code = '10' AND is_deleted = 0 LIMIT 1`);
  const [ledger] = await h.q(
    `INSERT INTO accounts (code, name, level, parent_id, account_type, nature, is_system, is_active, is_deleted)
     VALUES ($1, $2, 'subsidiary', $3, 'asset', 'debit', 0, 1, 0) RETURNING id`,
    [`10${h.tag}${Math.floor(Math.random() * 1e6)}`, `ERP-TEST-MARKER D03 aging cash ${h.tag}`, cash?.id ?? null],
  );
  return Number(ledger.id);
}
