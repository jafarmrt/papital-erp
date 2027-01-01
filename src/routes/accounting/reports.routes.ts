/**
 * مسیرهای گزارش‌های مالی: آمار کلی، تراز آزمایشی، کارت حساب و دفتر طرف‌حساب، دفتر روزنامه، صورت‌های مالی،
 * جریان نقدی، آشتی‌سنجی چک، بازرس سلامت مالی، گزارش پروژه و امضای چاپ سند (AccountingReportService، AGENTS.md §11).
 * authenticateToken در src/routes/accounting.routes.ts پیش از این روتر اعمال می‌شود.
 */
import { Router } from 'express';
import { authorizePermission } from '../../middleware/authorize.js';
import { AccountingService } from '../../services/accounting.service.js';
import { validate } from '../../middleware/validate.js';
import { asyncHandler } from '../../middleware/asyncHandler.js';
import { businessTodayIsoDate } from '../../lib/businessClock.js';
import { openBalance } from '../../services/reports/agingReport.service.js';
import { projectRowSql } from '../../services/accounting/voucherItemAmount.js';
import type { FinancialSummaryStats } from '../../types.js';
import { orm } from '../../db/drizzle.js';
import { eq, and, asc, desc } from 'drizzle-orm';
import { workflowInstances, workflowHistoryLogs, workflowStates } from '../../db/schema.js';
import { snapshotStateTitles } from '../../services/workflow/workflowSnapshot.js';
import {
  type ValidatedQuery,
  dateRangeQuerySchema,
  draftPreviewQuerySchema,
  trialBalanceQuerySchema,
  accountCardQuerySchema,
  partyLedgerQuerySchema,
  partiesQuerySchema,
  journalBookQuerySchema,
  financialRatiosQuerySchema,
  incomeStatementQuerySchema,
  balanceSheetQuerySchema,
  projectDetailQuerySchema,
  docSignaturesQuerySchema,
} from './accounting.schemas.js';

const router = Router();

// ==========================================
// 1. STATS & OVERVIEW
// ==========================================
const getStatsHandler = asyncHandler(async (req, res) => {
  const includeDrafts = (req.query as ValidatedQuery<typeof draftPreviewQuerySchema>)?.includeDrafts === 'true';
  const today = await businessTodayIsoDate();
  // v12: the receivables and payables are the numbers of the aging report, as on the main dashboard
  const [overview, drafts, receivables, payables] = await Promise.all([
    AccountingService.getFinancialOverviewStats({ includeDrafts }), AccountingService.readUncountedDrafts({ includeDrafts }), openBalance('receivable', today), openBalance('payable', today),
  ]);
  const stats: FinancialSummaryStats = { ...overview, receivables, payables, drafts };
  res.json({ stats, ...stats });
});
router.get('/accounting/stats', authorizePermission('accounting.view'), validate(draftPreviewQuerySchema), getStatsHandler);
router.get('/accounting/summary', authorizePermission('accounting.view'), validate(draftPreviewQuerySchema), getStatsHandler);

// V1.6.0: گزارش جریان نقدی خزانه

router.get('/accounting/reports/cash-flow', authorizePermission('accounting.reports', 'accounting.treasury', 'accounting.view'), validate(dateRangeQuerySchema), asyncHandler(async (req, res) => {
  const { startDate, endDate } = (req.query as ValidatedQuery<typeof dateRangeQuerySchema>) || {};
  const report = await AccountingService.getCashFlowReport({
    startDate: startDate as string,
    endDate: endDate as string,
  });
  res.json(report);
}));

// V1.6.0: آشتی‌سنجی دفتر چک صیادی با دفاتر دوبل
router.get('/accounting/reports/cheque-reconciliation', authorizePermission('accounting.reports', 'accounting.treasury', 'accounting.cheques', 'accounting.view'), asyncHandler(async (req, res) => {
  const rows = await AccountingService.getChequeReconciliationReport();
  res.json(rows);
}));

// ==========================================
// 6. REPORTS & FINANCIAL STATEMENTS
// ==========================================

router.get('/accounting/reports/trial-balance', authorizePermission('accounting.reports', 'accounting.view'), validate(trialBalanceQuerySchema), asyncHandler(async (req, res) => {
  const { level, startDate, endDate, currency, includeClosing, includeDrafts } = (req.query as ValidatedQuery<typeof trialBalanceQuerySchema>) || {};
  const [data, drafts] = await Promise.all([
    AccountingService.getTrialBalance({
      level,
      startDate: startDate as string,
      endDate: endDate as string,
      currency: currency as string,
      includeClosing: includeClosing === 'true',
      includeDrafts: includeDrafts === 'true',
    }),
    // the opening columns hold every voucher before the start date, so a draft of any day up to the end is missing
    AccountingService.readUncountedDrafts({ endDate: endDate as string, currency: currency as string, includeDrafts: includeDrafts === 'true' }),
  ]);
  res.json({ report: data, ...data, drafts });
}));

const accountCardReportHandler = asyncHandler(async (req, res) => {
  const { accountId, detailedType, detailedId, detailedName, startDate, endDate, currency, includeDrafts, page, limit, export: exportAll } = (req.query as ValidatedQuery<typeof accountCardQuerySchema>) || {};
  const data = await AccountingService.getDetailedAccountCard({
    accountId: accountId ? Number(accountId) : undefined,
    detailedType,
    detailedId: detailedId ? Number(detailedId) : undefined,
    detailedName: detailedName as string,
    startDate: startDate as string,
    endDate: endDate as string,
    currency: currency as string,
    includeDrafts: includeDrafts === 'true',
    page,
    limit,
    exportAll: exportAll === 'true',
  });
  // v11 phase 6.1ch (M13): one page, sent once; before, the whole period went twice (`{ report: data, ...data }`)
  res.json(data);
});
// v9.0.225 (TD-547، B03-05، تصمیم ت۵ الف): کارت حساب، گردش، صورت‌حساب و فهرست طرف‌های حساب فقط با کلیدهای منو و صفحه
// حسابداری؛ پیش‌تر «مشاهده اسناد» و «مشاهده طرف حساب» کل دفتر، حقوق و تلفن پرسنل را می‌خواندند. صفحه مشتری کارت خودش
// را از `GET /customers/:id/account-card` (TD-416) می‌خواند.
const LEDGER_REPORT_KEYS = ['accounting.reports', 'accounting.view'] as const;
router.get('/accounting/reports/account-card', authorizePermission(...LEDGER_REPORT_KEYS), validate(accountCardQuerySchema), accountCardReportHandler);
router.get('/accounting/reports/ledger', authorizePermission(...LEDGER_REPORT_KEYS), validate(accountCardQuerySchema), accountCardReportHandler);

router.get('/accounting/reports/party-ledger', authorizePermission(...LEDGER_REPORT_KEYS), validate(partyLedgerQuerySchema), asyncHandler(async (req, res) => {
  const { partyId, partyType, partyName, startDate, endDate, currency, includeDrafts } = (req.query as ValidatedQuery<typeof partyLedgerQuerySchema>) || {};
  const data = await AccountingService.getDetailedPartyLedger({
    partyId: partyId ? Number(partyId) : undefined,
    partyType: partyType as string,
    partyName: partyName as string,
    startDate: startDate as string,
    endDate: endDate as string,
    currency: currency as string,
    includeDrafts: includeDrafts === 'true',
  });
  res.json({ report: data, ...data });
}));

router.get('/accounting/reports/parties', authorizePermission(...LEDGER_REPORT_KEYS), validate(partiesQuerySchema), asyncHandler(async (req, res) => {
  const { search, type } = (req.query as ValidatedQuery<typeof partiesQuerySchema>) || {};
  const data = await AccountingService.getPartiesList({ search, type });
  res.json({ data });
}));

router.get('/accounting/reports/journal-book', authorizePermission('accounting.reports', 'accounting.view'), validate(journalBookQuerySchema), asyncHandler(async (req, res) => {
  const { startDate, endDate, search, currency, page, limit } = (req.query as ValidatedQuery<typeof journalBookQuerySchema>) || {};
  const data = await AccountingService.getJournalBook({
    startDate: startDate as string,
    endDate: endDate as string,
    search: search as string,
    currency: currency as string,
    page,
    limit,
  });
  // v9.0.227 (TD-561): یک صفحه و یک بار؛ پیش‌تر کل بازه با `{ report: data, ...data }` دو بار فرستاده می‌شد
  res.json(data);
}));

router.get('/accounting/reports/financial-ratios', authorizePermission('accounting.reports', 'accounting.view'), validate(financialRatiosQuerySchema), asyncHandler(async (req, res) => {
  const { asOfDate, currency, includeClosing, includeDrafts } = (req.query as ValidatedQuery<typeof financialRatiosQuerySchema>) || {};
  const [data, drafts] = await Promise.all([
    AccountingService.getFinancialRatios({
      asOfDate: asOfDate as string,
      currency: currency as string,
      includeClosing: includeClosing === 'true',
      includeDrafts: includeDrafts === 'true',
    }),
    AccountingService.readUncountedDrafts({ endDate: asOfDate as string, currency: currency as string, includeDrafts: includeDrafts === 'true' }),
  ]);
  res.json({ report: data, ...data, drafts });
}));

router.get('/accounting/reports/income-statement', authorizePermission('accounting.reports', 'accounting.view'), validate(incomeStatementQuerySchema), asyncHandler(async (req, res) => {
  const { startDate, endDate, currency, includeClosing, includeDrafts } = (req.query as ValidatedQuery<typeof incomeStatementQuerySchema>) || {};
  const [data, drafts] = await Promise.all([
    AccountingService.getIncomeStatement({
      startDate: startDate as string,
      endDate: endDate as string,
      currency: currency as string,
      includeClosing: includeClosing === 'true',
      includeDrafts: includeDrafts === 'true',
    }),
    AccountingService.readUncountedDrafts({ startDate: startDate as string, endDate: endDate as string, currency: currency as string, includeDrafts: includeDrafts === 'true' }),
  ]);
  res.json({ report: data, ...data, drafts });
}));

router.get('/accounting/reports/balance-sheet', authorizePermission('accounting.reports', 'accounting.view'), validate(balanceSheetQuerySchema), asyncHandler(async (req, res) => {
  const { date, asOfDate, currency, includeClosing, includeDrafts } = (req.query as ValidatedQuery<typeof balanceSheetQuerySchema>) || {};
  const [data, drafts] = await Promise.all([
    AccountingService.getBalanceSheet({
      date: (date || asOfDate) as string,
      currency: currency as string,
      includeClosing: includeClosing === 'true',
      includeDrafts: includeDrafts === 'true',
    }),
    AccountingService.readUncountedDrafts({ endDate: (date || asOfDate) as string, currency: currency as string, includeDrafts: includeDrafts === 'true' }),
  ]);
  res.json({ report: data, ...data, drafts });
}));

// V3 PHASE 5: بازرس هوشمند سلامت مالی و ممیزی دفاتر (Financial Health Inspector)
router.get('/accounting/reports/health-check', authorizePermission('accounting.reports', 'accounting.view'), asyncHandler(async (req, res) => {
  const report = await AccountingService.runFinancialHealthCheck();
  res.json(report);
}));

// ==========================================
// PROJECT REPORT & DOC SIGNATURES (V10-PHASE6)
// ==========================================

// V10-6.1: گزارش حسابداری per-project — خلاصه گردش بدهکار/بستانکار به تفکیک پروژه
// v12: `drafts` beside the rows: the drafts with a project row, which the numbers leave out (or hold, in a preview)
router.get('/accounting/reports/project-summary', authorizePermission('accounting.reports', 'accounting.view'), validate(draftPreviewQuerySchema), asyncHandler(async (req, res) => {
  const includeDrafts = (req.query as ValidatedQuery<typeof draftPreviewQuerySchema>)?.includeDrafts === 'true';
  const [data, drafts] = await Promise.all([
    AccountingService.getProjectSummaryReport({ includeDrafts }),
    AccountingService.readUncountedDrafts({ includeDrafts, rows: { of: 'project', condition: projectRowSql } }),
  ]);
  res.json({ data, drafts });
}));

// V10-6.1: ریز گردش یک پروژه با تراز جاری (read-model ساده، بدون سطح ۵)
router.get('/accounting/reports/project-detail', authorizePermission('accounting.reports', 'accounting.view'), validate(projectDetailQuerySchema), asyncHandler(async (req, res) => {
  const projectId = Number(req.query.projectId);
  const detail = await AccountingService.getProjectDetailReport(projectId, { includeDrafts: req.query.includeDrafts === 'true' });
  res.json({ projectId, detail });
}));

// V10-6.2: تاییدکنندگان سند از تاریخچه ورکفلو — برای بخش امضای چاپ
router.get('/accounting/doc-signatures', authorizePermission('accounting.reports', 'accounting.view', 'documents.view'), validate(docSignaturesQuerySchema), asyncHandler(async (req, res) => {
  const entityId = String(req.query.entityId || '').trim();

  // v7.0.127 (TD-247): همان نمونه‌ای که GET /workflow/instance/:entityType/:entityId نشان می‌دهد — جدیدترین بر اساس
  // created_at و در زمان برابر بزرگ‌ترین شناسه (پیش‌تر اولین ردیف بدون ORDER BY، که ترتیبش در PostgreSQL ثابت نیست)
  const [instance] = await orm
    .select({ id: workflowInstances.id, snapshotDsl: workflowInstances.snapshotDsl })
    .from(workflowInstances)
    .where(and(eq(workflowInstances.entityType, 'document'), eq(workflowInstances.entityId, entityId)))
    .orderBy(desc(workflowInstances.createdAt), desc(workflowInstances.id))
    .limit(1);

  if (!instance) {
    return res.json({ signatures: [] });
  }

  const logs = await orm
    .select({
      name: workflowHistoryLogs.performedByName,
      actionKey: workflowHistoryLogs.actionKey,
      actionTitle: workflowHistoryLogs.actionTitle,
      createdAt: workflowHistoryLogs.createdAt,
      toStateId: workflowHistoryLogs.toStateId,
      stateTitle: workflowStates.title
    })
    .from(workflowHistoryLogs)
    .leftJoin(workflowStates, eq(workflowHistoryLogs.toStateId, workflowStates.id))
    .where(and(
      eq(workflowHistoryLogs.instanceId, instance.id),
      eq(workflowHistoryLogs.actionKey, 'approve')
    ))
    .orderBy(asc(workflowHistoryLogs.createdAt), asc(workflowHistoryLogs.id)); // OBS-R2-69: id breaks a tie

  // v9.0.444 (TD-612, B01-32): the step title comes from the instance's own snapshot. Saving the design replaces the
  // step rows and their ids, so the live table (kept only as a fallback for old snapshots) lost the title of an old step.
  const snapshotTitles = snapshotStateTitles(instance.snapshotDsl);
  const signatures = logs
    .filter(l => (l.name || '').trim() !== '')
    .map(l => ({
      name: l.name,
      roleTitle: (l.toStateId ? snapshotTitles.get(l.toStateId) : undefined) || l.stateTitle || l.actionTitle || 'تایید کننده',
      date: l.createdAt
    }))
    .slice(0, 3);

  res.json({ signatures });
}));

export default router;
