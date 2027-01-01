# جدول «مسیر ← مجوز» (Route → Permission)

> ساخته‌شده با `npm run routes:permissions` از روترهای Express. `public` = بدون ورود؛ `login-only` = فقط ورود
> (مجوز درون هندلر یا داده خود کاربر)؛ «a \| b» یعنی یکی کافی است و «&» یعنی هر دو گارد لازم است. `admin` همیشه می‌گذرد.

تعداد مسیرها: 803

| متد | مسیر | مجوز |
|---|---|---|
| GET | `/api/accounting/accounts` | accounting.coa \| accounting.vouchers \| accounting.treasury \| accounting.reports \| accounting.view |
| POST | `/api/accounting/accounts` | accounting.coa |
| DELETE | `/api/accounting/accounts/:id` | accounting.coa |
| PUT | `/api/accounting/accounts/:id` | accounting.coa |
| POST | `/api/accounting/accounts/:id/restore` | accounting.coa |
| POST | `/api/accounting/accounts/seed-default` | admin |
| POST | `/api/accounting/accounts/seed-standard` | admin |
| GET | `/api/accounting/accounts/tree` | accounting.coa \| accounting.reports \| accounting.view |
| GET | `/api/accounting/automation-status` | accounting.reports \| accounting.view |
| GET | `/api/accounting/bank-accounts` | accounting.treasury \| accounting.reports \| accounting.view |
| POST | `/api/accounting/bank-accounts` | accounting.treasury |
| DELETE | `/api/accounting/bank-accounts/:id` | accounting.treasury |
| PUT | `/api/accounting/bank-accounts/:id` | accounting.treasury |
| GET | `/api/accounting/bank-accounts/next-code` | accounting.treasury |
| GET | `/api/accounting/bank-accounts/options` | accounting.treasury \| accounting.cheques \| accounting.vouchers \| accounting.reports \| accounting.view \| warehouse.in \| warehouse.out \| documents.view \| documents.create \| piecework.pay |
| GET | `/api/accounting/bank-accounts/reconciliation-report` | accounting.treasury |
| POST | `/api/accounting/bank-accounts/sync-reconcile` | accounting.treasury |
| GET | `/api/accounting/banks` | accounting.treasury \| accounting.reports \| accounting.view |
| POST | `/api/accounting/banks` | accounting.treasury |
| DELETE | `/api/accounting/banks/:id` | accounting.treasury |
| PUT | `/api/accounting/banks/:id` | accounting.treasury |
| GET | `/api/accounting/banks/next-code` | accounting.treasury |
| GET | `/api/accounting/banks/reconciliation-report` | accounting.treasury |
| POST | `/api/accounting/banks/sync-reconcile` | accounting.treasury |
| GET | `/api/accounting/budget/:year` | reports.budget |
| PUT | `/api/accounting/budget/:year` | reports.budget_write |
| GET | `/api/accounting/budget/past` | reports.budget_write |
| GET | `/api/accounting/cheques` | accounting.cheques \| accounting.treasury \| accounting.reports \| accounting.view |
| POST | `/api/accounting/cheques` | accounting.cheques |
| DELETE | `/api/accounting/cheques/:id` | accounting.cheques |
| GET | `/api/accounting/cheques/:id/allocations` | accounting.cheques |
| PUT | `/api/accounting/cheques/:id/allocations` | accounting.cheques |
| PATCH | `/api/accounting/cheques/:id/status` | accounting.cheques |
| PUT | `/api/accounting/cheques/:id/status` | accounting.cheques |
| POST | `/api/accounting/cheques/:id/undo-clearing` | accounting.cheque_undo_clearing |
| GET | `/api/accounting/cheques/funds` | accounting.treasury \| accounting.reports \| accounting.view |
| GET | `/api/accounting/control-accounts` | accounting.vouchers |
| GET | `/api/accounting/cost-centers` | accounting.coa \| accounting.vouchers \| accounting.treasury \| accounting.reports \| accounting.view \| reports.budget |
| POST | `/api/accounting/cost-centers` | accounting.coa |
| PUT | `/api/accounting/cost-centers/:id` | accounting.coa |
| GET | `/api/accounting/cost-centers/imported` | accounting.vouchers |
| POST | `/api/accounting/cost-centers/imported` | accounting.vouchers |
| GET | `/api/accounting/cost-centers/report/:year` | reports.budget |
| GET | `/api/accounting/cost-centers/rows` | accounting.reports \| accounting.view |
| POST | `/api/accounting/cost-centers/rows` | accounting.vouchers |
| GET | `/api/accounting/doc-signatures` | accounting.reports \| accounting.view \| documents.view |
| POST | `/api/accounting/fiscal-closing/execute` | accounting.fiscal_close |
| GET | `/api/accounting/fiscal-closing/preview` | accounting.vouchers |
| POST | `/api/accounting/fiscal-closing/reopen` | accounting.fiscal_reopen |
| GET | `/api/accounting/fiscal-closing/years` | accounting.vouchers |
| POST | `/api/accounting/fixed-asset-groups` | accounting.fixed_assets |
| PUT | `/api/accounting/fixed-asset-groups/:id` | accounting.fixed_assets |
| GET | `/api/accounting/fixed-assets` | accounting.fixed_assets |
| POST | `/api/accounting/fixed-assets` | accounting.fixed_assets |
| GET | `/api/accounting/fixed-assets/:id` | accounting.fixed_assets |
| PUT | `/api/accounting/fixed-assets/:id` | accounting.fixed_assets |
| POST | `/api/accounting/fixed-assets/:id/dispose` | accounting.fixed_assets |
| POST | `/api/accounting/fixed-assets/:id/undo-disposal` | accounting.fixed_assets |
| POST | `/api/accounting/fixed-assets/:id/unregister` | accounting.fixed_assets |
| GET | `/api/accounting/fixed-assets/depreciation` | accounting.fixed_assets |
| POST | `/api/accounting/fixed-assets/depreciation` | accounting.fixed_assets |
| POST | `/api/accounting/fixed-assets/depreciation/:id/void` | accounting.fixed_assets |
| GET | `/api/accounting/fixed-assets/setup` | accounting.fixed_assets |
| GET | `/api/accounting/fixed-assets/vouchers` | accounting.fixed_assets |
| GET | `/api/accounting/lock` | accounting.view \| accounting.vouchers |
| PUT | `/api/accounting/lock` | accounting.fiscal_close \| accounting.fiscal_reopen |
| GET | `/api/accounting/mappings` | accounting.coa \| accounting.view |
| POST | `/api/accounting/mappings` | accounting.coa |
| POST | `/api/accounting/quick-fix/sync-all-vouchers` | accounting.vouchers |
| GET | `/api/accounting/reports/account-card` | accounting.reports \| accounting.view |
| GET | `/api/accounting/reports/balance-sheet` | accounting.reports \| accounting.view |
| GET | `/api/accounting/reports/cash-flow` | accounting.reports \| accounting.treasury \| accounting.view |
| GET | `/api/accounting/reports/cheque-reconciliation` | accounting.reports \| accounting.treasury \| accounting.cheques \| accounting.view |
| GET | `/api/accounting/reports/financial-ratios` | accounting.reports \| accounting.view |
| GET | `/api/accounting/reports/health-check` | accounting.reports \| accounting.view |
| GET | `/api/accounting/reports/income-statement` | accounting.reports \| accounting.view |
| GET | `/api/accounting/reports/journal-book` | accounting.reports \| accounting.view |
| GET | `/api/accounting/reports/ledger` | accounting.reports \| accounting.view |
| GET | `/api/accounting/reports/parties` | accounting.reports \| accounting.view |
| GET | `/api/accounting/reports/party-ledger` | accounting.reports \| accounting.view |
| GET | `/api/accounting/reports/project-detail` | accounting.reports \| accounting.view |
| GET | `/api/accounting/reports/project-summary` | accounting.reports \| accounting.view |
| GET | `/api/accounting/reports/trial-balance` | accounting.reports \| accounting.view |
| GET | `/api/accounting/stats` | accounting.view |
| GET | `/api/accounting/summary` | accounting.view |
| GET | `/api/accounting/treasury` | accounting.treasury \| accounting.reports \| accounting.view |
| POST | `/api/accounting/treasury` | accounting.treasury |
| GET | `/api/accounting/treasury/:id/allocations` | accounting.treasury |
| PUT | `/api/accounting/treasury/:id/allocations` | accounting.treasury |
| PUT | `/api/accounting/treasury/:id/document` | accounting.treasury |
| GET | `/api/accounting/treasury/:id/document-options` | accounting.treasury |
| GET | `/api/accounting/treasury/:id/petty-cash-lines` | accounting.treasury \| accounting.reports \| accounting.view |
| POST | `/api/accounting/treasury/:id/void` | accounting.treasury |
| GET | `/api/accounting/treasury/colleague-expenses` | accounting.treasury |
| POST | `/api/accounting/treasury/colleague-expenses` | accounting.treasury |
| POST | `/api/accounting/treasury/colleague-expenses/:id/void` | accounting.treasury |
| POST | `/api/accounting/treasury/colleague-purchases` | accounting.treasury |
| GET | `/api/accounting/treasury/contra-accounts` | accounting.treasury \| accounting.cheques |
| GET | `/api/accounting/treasury/credit-purchases` | accounting.treasury |
| POST | `/api/accounting/treasury/credit-purchases` | accounting.treasury |
| POST | `/api/accounting/treasury/credit-purchases/:id/void` | accounting.treasury |
| POST | `/api/accounting/treasury/history-import` | accounting.history_import |
| POST | `/api/accounting/treasury/petty-cash/:id/expenses` | accounting.treasury |
| GET | `/api/accounting/treasury/petty-cash/expense-accounts` | accounting.treasury |
| POST | `/api/accounting/treasury/preview-voucher` | accounting.treasury |
| GET | `/api/accounting/treasury/purchase-accounts` | accounting.treasury |
| GET | `/api/accounting/treasury/purchase-advances` | accounting.treasury \| accounting.reports \| accounting.view |
| POST | `/api/accounting/treasury/reconcile` | accounting.treasury |
| GET | `/api/accounting/treasury/reconcile-balance` | accounting.treasury |
| GET | `/api/accounting/treasury/reconcile-cheques` | accounting.treasury |
| POST | `/api/accounting/treasury/statutory-remittance` | accounting.treasury |
| GET | `/api/accounting/treasury/statutory-remittance/options` | accounting.treasury |
| POST | `/api/accounting/treasury/transfer` | accounting.treasury |
| GET | `/api/accounting/vouchers` | accounting.vouchers \| accounting.reports \| accounting.view |
| POST | `/api/accounting/vouchers` | accounting.vouchers |
| DELETE | `/api/accounting/vouchers/:id` | accounting.vouchers |
| GET | `/api/accounting/vouchers/:id` | accounting.vouchers \| accounting.reports \| accounting.view |
| PUT | `/api/accounting/vouchers/:id` | accounting.vouchers |
| POST | `/api/accounting/vouchers/:id/correct` | accounting.vouchers |
| POST | `/api/accounting/vouchers/:id/finalize` | accounting.vouchers_approve |
| POST | `/api/accounting/vouchers/:id/reverse` | accounting.vouchers |
| PUT | `/api/accounting/vouchers/:id/status` | accounting.vouchers_approve |
| GET | `/api/accounting/vouchers/approval-preview` | accounting.vouchers_approve |
| POST | `/api/accounting/vouchers/batch-approve` | accounting.vouchers_approve |
| POST | `/api/accounting/vouchers/batch-finalize` | accounting.vouchers_approve |
| GET | `/api/accounting/vouchers/draft-numbering` | accounting.vouchers_approve |
| POST | `/api/accounting/vouchers/draft-numbering` | accounting.vouchers_approve |
| GET | `/api/activity-logs` | audit_logs.view |
| GET | `/api/activity-logs/filters` | audit_logs.view |
| GET | `/api/activity-logs/integrity` | audit_logs.view |
| POST | `/api/activity-logs/purge` | admin |
| POST | `/api/admin/clear-data` | admin |
| GET | `/api/attachments/:id` | login-only |
| POST | `/api/attachments/cleanup-orphans` | admin |
| POST | `/api/attachments/migrate-inline` | admin |
| GET | `/api/auth/csrf` | login-only |
| POST | `/api/auth/login` | public |
| POST | `/api/auth/login` | public |
| POST | `/api/auth/logout` | public |
| GET | `/api/auth/me` | login-only |
| GET | `/api/auth/second-step` | login-only |
| POST | `/api/auth/second-step/confirm` | login-only |
| POST | `/api/auth/second-step/start` | login-only |
| POST | `/api/auth/second-step/turn-off` | login-only |
| GET | `/api/auth/sessions` | login-only |
| DELETE | `/api/auth/sessions/:id` | login-only |
| POST | `/api/auth/sessions/close-others` | login-only |
| GET | `/api/categories` | login-only |
| POST | `/api/categories` | products.create \| products.edit |
| DELETE | `/api/categories/:id` | products.delete |
| PUT | `/api/categories/:id` | products.edit |
| GET | `/api/categories/:id/rename-plan` | products.edit |
| POST | `/api/categories/reset-defaults` | admin |
| GET | `/api/check-setup` | public |
| GET | `/api/crm/activities` | crm.view \| customers.view \| customers.manage |
| POST | `/api/crm/activities` | crm.manage |
| DELETE | `/api/crm/activities/:id` | crm.manage |
| GET | `/api/crm/activities/:id` | crm.view \| customers.view \| customers.manage |
| PUT | `/api/crm/activities/:id` | crm.manage |
| GET | `/api/crm/activities/:id/attachments` | crm.view |
| POST | `/api/crm/activities/:id/attachments` | crm.manage |
| DELETE | `/api/crm/activities/:id/attachments/:attachmentId` | crm.manage |
| PUT | `/api/crm/activities/:id/complete-followup` | crm.manage |
| PUT | `/api/crm/activities/:id/reopen-followup` | crm.manage |
| GET | `/api/crm/followups` | crm.view \| customers.view \| customers.manage |
| GET | `/api/crm/leads` | crm.view \| customers.view \| customers.manage |
| POST | `/api/crm/leads` | crm.manage |
| DELETE | `/api/crm/leads/:id` | crm.delete |
| GET | `/api/crm/leads/:id` | crm.view \| customers.view \| customers.manage |
| PUT | `/api/crm/leads/:id` | crm.manage |
| GET | `/api/crm/leads/:id/attachments` | crm.view |
| POST | `/api/crm/leads/:id/attachments` | crm.manage |
| DELETE | `/api/crm/leads/:id/attachments/:attachmentId` | crm.manage |
| POST | `/api/crm/leads/:id/convert-to-customer` | crm.manage |
| POST | `/api/crm/leads/:id/link-invoice` | crm.manage |
| GET | `/api/crm/leads/:id/linkable-invoices` | crm.manage |
| GET | `/api/crm/reports/funnel` | crm.view |
| GET | `/api/crm/stats` | crm.view \| customers.view \| customers.manage |
| GET | `/api/csrf` | login-only |
| GET | `/api/customers` | customers.view |
| POST | `/api/customers` | customers.manage |
| DELETE | `/api/customers/:id` | customers.delete |
| GET | `/api/customers/:id` | customers.view |
| PUT | `/api/customers/:id` | customers.manage |
| GET | `/api/customers/:id/account-card` | accounting.reports \| accounting.view \| customers.view \| customers.manage |
| GET | `/api/customers/:id/documents` | documents.view \| customers.view \| crm.view |
| POST | `/api/customers/bulk-import` | customers.manage |
| GET | `/api/customers/export-excel` | customers.view |
| GET | `/api/customers/options` | customers.view \| documents.view \| documents.create \| documents.finalize \| warehouse.in \| warehouse.out \| warehouse.view \| products.view \| crm.view \| projects.view \| procurement.view \| accounting.view \| accounting.reports \| accounting.vouchers \| accounting.treasury \| accounting.cheques \| reports.sales \| reports.purchases |
| GET | `/api/customers/tags` | customers.view \| customers.manage \| crm.view |
| POST | `/api/customers/tags` | customers.manage |
| DELETE | `/api/customers/tags/:id` | customers.manage |
| PUT | `/api/customers/tags/:id` | customers.manage |
| GET | `/api/daily-logs` | daily_logs.view |
| POST | `/api/daily-logs` | daily_logs.create |
| DELETE | `/api/daily-logs/:id` | daily_logs.create |
| GET | `/api/daily-logs/:id` | daily_logs.view |
| PUT | `/api/daily-logs/:id` | daily_logs.create |
| PUT | `/api/daily-logs/:id/review` | daily_logs.manage_all |
| GET | `/api/daily-logs/stats` | daily_logs.view |
| GET | `/api/daily-logs/summary-report` | daily_logs.manage_all |
| GET | `/api/dashboard-bi-stats` | reports.view \| warehouse.view |
| GET | `/api/dashboard/my-work` | login-only |
| GET | `/api/documents` | documents.view \| documents.create \| documents.edit \| audit.view |
| POST | `/api/documents` | documents.create \| documents.finalize \| warehouse.in \| warehouse.out \| audit.apply \| warehouse.production_receipt |
| DELETE | `/api/documents/:id` | documents.delete \| documents.void_stock |
| GET | `/api/documents/:id` | documents.view \| documents.create \| documents.edit \| workflow.view \| audit.view |
| PUT | `/api/documents/:id` | documents.edit |
| PUT | `/api/documents/:id/approval` | documents.finalize |
| POST | `/api/documents/:id/cancel-proforma` | documents.create \| documents.delete |
| PUT | `/api/documents/:id/due-date` | documents.edit |
| PUT | `/api/documents/:id/finalize` | documents.finalize \| warehouse.in \| warehouse.out |
| GET | `/api/documents/:id/line-stock` | documents.view \| documents.create \| documents.edit \| workflow.view \| audit.view |
| PUT | `/api/documents/:id/notes` | documents.edit |
| PUT | `/api/documents/:id/paper-number` | documents.edit |
| GET | `/api/documents/:id/price-corrections` | accounting.purchase_correction |
| POST | `/api/documents/:id/price-corrections` | accounting.purchase_correction |
| POST | `/api/documents/:id/price-corrections/preview` | accounting.purchase_correction |
| PUT | `/api/documents/:id/project` | documents.edit |
| GET | `/api/documents/:id/purchase-costs` | accounting.purchase_correction |
| POST | `/api/documents/:id/purchase-costs` | accounting.purchase_correction |
| POST | `/api/documents/:id/purchase-costs/:costId/cancel` | accounting.purchase_correction |
| POST | `/api/documents/:id/purchase-costs/preview` | accounting.purchase_correction |
| GET | `/api/documents/:id/purchase-return` | documents.view \| documents.create \| documents.edit \| workflow.view |
| GET | `/api/documents/:id/sales-corrections` | accounting.sales_correction |
| POST | `/api/documents/:id/sales-corrections` | accounting.sales_correction |
| POST | `/api/documents/:id/sales-corrections/preview` | accounting.sales_correction |
| PUT | `/api/documents/:id/seller` | documents.edit |
| GET | `/api/documents/:id/under-list-price` | products.view \| products.edit_price \| documents.create \| documents.edit \| documents.finalize \| workflow.approve |
| PUT | `/api/documents/:id/valid-until` | documents.edit |
| GET | `/api/documents/audit-items` | audit.view |
| GET | `/api/documents/by-ref/:ref` | documents.view \| documents.create \| documents.edit \| workflow.view \| audit.view |
| POST | `/api/documents/conversions` | warehouse.out & warehouse.in |
| GET | `/api/documents/next-ref` | documents.view \| documents.create \| documents.edit \| documents.finalize \| warehouse.in \| warehouse.out \| warehouse.transfer \| audit.view |
| GET | `/api/documents/sellers` | documents.view \| documents.create \| documents.edit \| reports.sales |
| GET | `/api/documents/settlement-options` | accounting.treasury \| accounting.cheques |
| GET | `/api/documents/summary` | documents.view \| documents.create \| documents.edit \| audit.view |
| GET | `/api/drafts` | login-only |
| POST | `/api/drafts` | login-only |
| DELETE | `/api/drafts/:entityType` | login-only |
| GET | `/api/drafts/:entityType` | login-only |
| DELETE | `/api/drafts/id/:id` | login-only |
| GET | `/api/events/action-logs` | events.view |
| GET | `/api/events/action-rules` | events.view |
| POST | `/api/events/action-rules` | events.manage |
| DELETE | `/api/events/action-rules/:id` | events.manage |
| GET | `/api/events/action-rules/:id` | events.view |
| PUT | `/api/events/action-rules/:id` | events.manage |
| POST | `/api/events/action-rules/:id/test` | events.manage |
| POST | `/api/events/action-rules/:id/toggle` | events.manage |
| GET | `/api/events/action-rules/stats` | events.view |
| POST | `/api/events/action-rules/test-draft` | events.manage |
| GET | `/api/events/dlq` | events.view |
| POST | `/api/events/dlq/:id/dismiss` | events.manage |
| PUT | `/api/events/dlq/:id/payload` | events.manage |
| POST | `/api/events/dlq/:id/replay` | events.manage |
| POST | `/api/events/dlq/purge` | events.manage |
| POST | `/api/events/dlq/replay-batch` | events.manage |
| GET | `/api/events/dlq/stats` | events.view |
| GET | `/api/events/domain-events` | events.view |
| POST | `/api/events/domain-events/simulate` | events.manage |
| GET | `/api/events/event-sourcing/aggregates` | events.view |
| POST | `/api/events/event-sourcing/simulate-replay` | events.manage |
| GET | `/api/events/event-sourcing/timeline` | events.view |
| GET | `/api/events/event-sourcing/types` | events.view |
| GET | `/api/events/outbox` | events.view |
| POST | `/api/events/outbox/:eventId/retry` | events.manage |
| POST | `/api/events/outbox/process` | events.manage |
| POST | `/api/events/outbox/process-now` | events.manage |
| POST | `/api/events/outbox/retry-failed` | events.manage |
| GET | `/api/events/outbox/stats` | events.view |
| GET | `/api/events/rules` | events.view |
| POST | `/api/events/rules` | events.manage |
| DELETE | `/api/events/rules/:id` | events.manage |
| GET | `/api/events/rules/:id` | events.view |
| PUT | `/api/events/rules/:id` | events.manage |
| POST | `/api/events/rules/:id/test` | events.manage |
| POST | `/api/events/rules/:id/toggle` | events.manage |
| GET | `/api/events/rules/stats` | events.view |
| GET | `/api/events/timeline` | events.view |
| GET | `/api/events/timeline/aggregates` | events.view |
| POST | `/api/events/timeline/simulate-replay` | events.manage |
| GET | `/api/events/timeline/types` | events.view |
| ALL | `/api/events/webhook-echo` | public |
| GET | `/api/events/webhooks` | events.view |
| POST | `/api/events/webhooks` | events.manage |
| DELETE | `/api/events/webhooks/:id` | events.manage |
| GET | `/api/events/webhooks/:id` | events.view |
| PUT | `/api/events/webhooks/:id` | events.manage |
| POST | `/api/events/webhooks/:id/rotate-secret` | events.manage |
| POST | `/api/events/webhooks/:id/toggle` | events.manage |
| GET | `/api/events/webhooks/deliveries/list` | events.view |
| POST | `/api/events/webhooks/ping` | events.manage |
| GET | `/api/events/webhooks/stats` | events.view |
| GET | `/api/export-backup` | admin |
| GET | `/api/global-search` | login-only |
| GET | `/api/health` | public |
| GET | `/api/health/live` | public |
| GET | `/api/health/ready` | public |
| GET | `/api/health/startup` | public |
| POST | `/api/history-import/close` | admin |
| GET | `/api/history-import/status` | login-only |
| GET | `/api/inventory/3way-integrity` | warehouse.view \| inventory.reconcile \| audit.view |
| GET | `/api/inventory/allocations` | warehouse.view \| projects.view |
| POST | `/api/inventory/allocations/:id/consume` | inventory.reconcile \| projects.edit |
| POST | `/api/inventory/allocations/:id/release` | inventory.reconcile \| projects.edit \| warehouse.out & warehouse.in |
| POST | `/api/inventory/allocations/allocate` | warehouse.out |
| POST | `/api/inventory/correct-wac` | inventory.wac_correct |
| POST | `/api/inventory/history-import` | warehouse.history_import |
| GET | `/api/inventory/history-import/old-openings` | warehouse.history_import |
| POST | `/api/inventory/history-import/old-openings/withdraw` | warehouse.history_import & warehouse.in |
| GET | `/api/inventory/integrity-audit` | warehouse.view \| inventory.reconcile \| audit.view |
| GET | `/api/inventory/item-kardex/:itemId` | warehouse.view \| accounting.view |
| POST | `/api/inventory/kardex-initial-backfill` | inventory.reconcile |
| POST | `/api/inventory/rebuild-from-ledger` | inventory.reconcile |
| GET | `/api/inventory/report` | warehouse.view \| inventory.reconcile \| audit.view |
| GET | `/api/inventory/reserved-items` | products.view \| reports.view \| warehouse.view \| warehouse.in \| documents.view \| documents.create |
| POST | `/api/inventory/transfer` | warehouse.transfer |
| GET | `/api/inventory/transfer/goods` | warehouse.transfer |
| GET | `/api/inventory/warehouse-stock-reconciliation` | warehouse.view \| inventory.reconcile \| audit.view |
| POST | `/api/inventory/warehouse-stock-reconciliation/repair` | inventory.reconcile |
| GET | `/api/items` | products.view \| products.edit_price |
| POST | `/api/items` | products.create |
| DELETE | `/api/items/:id` | products.delete |
| PUT | `/api/items/:id` | products.edit |
| POST | `/api/items/:id/change-code` | products.change_code |
| GET | `/api/items/:id/code-history` | products.view \| products.edit_price |
| GET | `/api/items/:id/opening-corrections` | accounting.purchase_correction |
| POST | `/api/items/:id/opening-corrections` | accounting.purchase_correction |
| POST | `/api/items/:id/opening-corrections/preview` | accounting.purchase_correction |
| GET | `/api/items/:id/prices` | products.view \| products.edit_price \| documents.create \| documents.edit |
| POST | `/api/items/:id/prices` | products.edit_price |
| POST | `/api/items/:id/prices/:priceId/start-day` | products.edit_price |
| POST | `/api/items/:id/prices/:priceId/withdraw` | products.edit_price |
| GET | `/api/items/:id/prices/history` | products.view \| products.edit_price |
| GET | `/api/items/excel-template` | products.view \| products.edit_price |
| GET | `/api/items/next-code` | products.view \| products.edit_price |
| POST | `/api/items/next-code` | products.create \| products.edit |
| GET | `/api/items/options` | products.view \| documents.view \| documents.create \| documents.finalize \| warehouse.view \| warehouse.in \| warehouse.out \| audit.view \| projects.view \| crm.view \| procurement.view \| reports.sales \| reports.purchases |
| GET | `/api/items/prices/all` | products.view \| products.edit_price |
| POST | `/api/items/prices/batch-update` | products.edit_price |
| GET | `/api/items/prices/for-items` | products.view \| products.edit_price \| documents.create \| documents.edit |
| GET | `/api/items/prices/lowest` | products.view \| products.edit_price \| documents.create \| documents.edit |
| GET | `/api/items/pricing-page` | products.view \| products.edit_price |
| GET | `/api/items/reorder-alerts` | products.view \| warehouse.view |
| GET | `/api/items/unified-export` | products.view |
| POST | `/api/items/unified-import` | products.create \| products.edit |
| POST | `/api/items/unified-import/preview` | products.create \| products.edit |
| POST | `/api/login` | public |
| POST | `/api/login` | public |
| POST | `/api/logout` | public |
| GET | `/api/me` | login-only |
| GET | `/api/media/assets` | media.view |
| POST | `/api/media/assets` | media.upload |
| DELETE | `/api/media/assets/:id` | media.upload \| media.manage |
| GET | `/api/media/assets/:id` | media.view |
| PUT | `/api/media/assets/:id` | media.upload \| media.manage |
| PUT | `/api/media/assets/:id/content` | media.upload \| media.manage |
| GET | `/api/media/assets/:id/file` | media.view |
| POST | `/api/media/assets/:id/item-image` | products.edit |
| PUT | `/api/media/assets/:id/poster` | media.upload \| media.manage |
| POST | `/api/media/assets/:id/rebuild-light` | media.manage |
| GET | `/api/media/assets/:id/uses` | media.upload \| media.manage |
| PUT | `/api/media/assets/order` | media.manage |
| POST | `/api/media/collections/members` | media.manage \| products.edit |
| GET | `/api/media/collections/names` | media.view \| products.view \| products.edit \| site_content.view |
| GET | `/api/media/products` | media.view |
| GET | `/api/media/products/:itemId` | media.view |
| PUT | `/api/media/products/:itemId/info` | media.manage \| products.edit |
| GET | `/api/media/products/filters` | media.view |
| GET | `/api/media/sections` | media.view |
| POST | `/api/media/sections` | media.manage |
| DELETE | `/api/media/sections/:id` | media.manage |
| PUT | `/api/media/sections/:id` | media.manage |
| PUT | `/api/media/sections/order` | media.manage |
| GET | `/api/media/tags` | media.view |
| GET | `/api/media/zip` | media.view |
| GET | `/api/messenger/bots` | admin |
| PUT | `/api/messenger/bots/:messenger` | admin |
| GET | `/api/messenger/links` | admin |
| DELETE | `/api/messenger/links/:messenger` | login-only |
| POST | `/api/messenger/links/:messenger/code` | login-only |
| POST | `/api/messenger/links/:messenger/test` | login-only |
| GET | `/api/messenger/links/mine` | login-only |
| GET | `/api/messenger/preferences/mine` | login-only |
| PUT | `/api/messenger/preferences/mine` | login-only |
| GET | `/api/metrics` | public |
| GET | `/api/notifications` | login-only |
| DELETE | `/api/notifications/:id` | login-only |
| PUT | `/api/notifications/:id/read` | login-only |
| PUT | `/api/notifications/read-all` | login-only |
| GET | `/api/notifications/unread-count` | login-only |
| GET | `/api/pending-materials` | pending_materials.view \| products.view |
| POST | `/api/pending-materials` | pending_materials.create |
| DELETE | `/api/pending-materials/:id` | pending_materials.delete |
| PUT | `/api/pending-materials/:id` | pending_materials.approve |
| PUT | `/api/pending-materials/:id/approve` | pending_materials.approve |
| PUT | `/api/pending-materials/:id/reject` | pending_materials.approve |
| GET | `/api/permissions` | roles.manage \| users.manage |
| GET | `/api/personnel` | personnel.view \| personnel.manage \| piecework.view \| projects.view \| accounting.view \| crm.view \| documents.view \| documents.create \| warehouse.in \| warehouse.out |
| POST | `/api/personnel` | personnel.manage |
| DELETE | `/api/personnel/:id` | personnel.manage |
| GET | `/api/personnel/:id` | personnel.view \| personnel.manage \| piecework.view \| projects.view \| accounting.view \| crm.view \| documents.view \| documents.create \| warehouse.in \| warehouse.out |
| PUT | `/api/personnel/:id` | personnel.manage |
| POST | `/api/personnel/bulk-import` | personnel.manage |
| GET | `/api/personnel/export` | personnel.manage |
| GET | `/api/piecework/categories` | piecework.view \| piecework.log \| piecework.manage_tasks \| projects.view \| settings.manage \| personnel.manage |
| POST | `/api/piecework/categories` | piecework.manage_tasks |
| DELETE | `/api/piecework/categories/:id` | piecework.manage_tasks |
| PUT | `/api/piecework/categories/:id` | piecework.manage_tasks |
| GET | `/api/piecework/commission-preview` | piecework.payroll \| piecework.pay \| personnel.manage \| accounting.treasury |
| POST | `/api/piecework/eidi-payslips` | piecework.payroll |
| GET | `/api/piecework/eidi-preview` | piecework.payroll \| piecework.pay \| personnel.manage \| accounting.treasury |
| GET | `/api/piecework/eidi-rates` | payroll.rates_manage \| piecework.payroll \| piecework.pay \| personnel.manage \| accounting.treasury |
| PUT | `/api/piecework/eidi-rates/:year` | payroll.rates_manage |
| GET | `/api/piecework/logs` | piecework.view \| piecework.log \| personnel.manage \| projects.view |
| POST | `/api/piecework/logs` | piecework.log |
| DELETE | `/api/piecework/logs/:id` | piecework.log |
| PUT | `/api/piecework/logs/:id` | piecework.log |
| POST | `/api/piecework/logs/history-import` | piecework.log_import & piecework.log |
| GET | `/api/piecework/logs/summary` | piecework.view \| piecework.log \| personnel.manage |
| GET | `/api/piecework/payrolls` | piecework.payroll \| piecework.pay \| personnel.manage \| accounting.treasury |
| POST | `/api/piecework/payrolls` | piecework.payroll |
| DELETE | `/api/piecework/payrolls/:id` | piecework.payroll |
| GET | `/api/piecework/payrolls/:id` | piecework.payroll \| piecework.pay \| personnel.manage \| accounting.treasury |
| PUT | `/api/piecework/payrolls/:id` | piecework.payroll |
| GET | `/api/piecework/payrolls/:id/payments` | piecework.payroll \| piecework.pay \| personnel.manage \| accounting.treasury |
| POST | `/api/piecework/payrolls/:id/payments/:transactionId/void` | piecework.pay |
| POST | `/api/piecework/payrolls/:id/register-payment` | piecework.pay |
| PUT | `/api/piecework/payrolls/:id/status` | piecework.payroll \| piecework.payroll_approve |
| POST | `/api/piecework/payrolls/:id/sync-voucher` | piecework.payroll |
| POST | `/api/piecework/payrolls/approve-selected` | piecework.payroll_approve |
| POST | `/api/piecework/payrolls/generate` | piecework.payroll |
| GET | `/api/piecework/payrolls/mine` | login-only |
| POST | `/api/piecework/payrolls/month` | piecework.payroll |
| POST | `/api/piecework/payrolls/month/preview` | piecework.payroll |
| POST | `/api/piecework/personnel-rates` | piecework.manage_tasks |
| GET | `/api/piecework/personnel-rates/:personnelId` | piecework.view \| piecework.log \| piecework.manage_tasks \| piecework.payroll \| piecework.pay \| personnel.manage \| accounting.treasury |
| GET | `/api/piecework/personnel/:id/advance-balance` | piecework.payroll \| piecework.pay \| personnel.manage \| accounting.treasury |
| POST | `/api/piecework/rates` | piecework.manage_tasks |
| GET | `/api/piecework/rates/:personnelId` | piecework.view \| piecework.log \| piecework.manage_tasks \| piecework.payroll \| piecework.pay \| personnel.manage \| accounting.treasury |
| GET | `/api/piecework/reports/eidi` | piecework.payroll \| piecework.pay \| personnel.manage \| accounting.treasury |
| GET | `/api/piecework/reports/statutory` | piecework.payroll \| piecework.pay \| personnel.manage \| accounting.treasury |
| GET | `/api/piecework/statutory-preview` | piecework.payroll \| piecework.pay \| personnel.manage \| accounting.treasury |
| GET | `/api/piecework/statutory-rates` | payroll.rates_manage \| piecework.payroll \| piecework.pay \| personnel.manage \| accounting.treasury |
| PUT | `/api/piecework/statutory-rates/:year` | payroll.rates_manage |
| GET | `/api/piecework/tasks` | piecework.view \| piecework.log \| piecework.manage_tasks \| projects.view \| settings.manage \| personnel.manage |
| POST | `/api/piecework/tasks` | piecework.manage_tasks |
| GET | `/api/piecework/tasks-history` | piecework.view \| piecework.log \| piecework.manage_tasks \| projects.view \| settings.manage \| personnel.manage |
| DELETE | `/api/piecework/tasks/:id` | piecework.manage_tasks |
| PUT | `/api/piecework/tasks/:id` | piecework.manage_tasks |
| GET | `/api/piecework/tasks/:id/history` | piecework.view \| piecework.log \| piecework.manage_tasks \| projects.view \| settings.manage \| personnel.manage |
| POST | `/api/piecework/tasks/:id/restore` | piecework.manage_tasks |
| POST | `/api/piecework/tasks/clear-all` | piecework.manage_tasks |
| POST | `/api/piecework/tasks/clear-defaults` | piecework.manage_tasks |
| POST | `/api/piecework/tasks/import-excel` | piecework.manage_tasks |
| POST | `/api/piecework/tasks/import-excel/preview` | piecework.manage_tasks |
| POST | `/api/procurement/consolidate` | procurement.manage |
| GET | `/api/procurement/inbox/summary` | procurement.view \| projects.view |
| GET | `/api/procurement/orders` | procurement.view \| projects.view |
| POST | `/api/procurement/orders/:id/approve-price` | procurement.approve |
| POST | `/api/procurement/orders/:id/deliver` | procurement.order \| procurement.manage |
| GET | `/api/procurement/requisitions` | procurement.view \| projects.view |
| POST | `/api/procurement/requisitions` | procurement.create \| projects.edit |
| DELETE | `/api/procurement/requisitions/:id` | procurement.manage |
| GET | `/api/procurement/requisitions/:id` | procurement.view \| projects.view |
| PUT | `/api/procurement/requisitions/:id` | procurement.manage |
| POST | `/api/procurement/requisitions/:id/convert-to-orders` | procurement.order |
| POST | `/api/procurement/requisitions/:id/workflow-action` | procurement.approve \| procurement.manage |
| GET | `/api/procurement/requisitions/:id/workflow-actions` | procurement.view \| projects.view |
| GET | `/api/projects` | projects.view |
| POST | `/api/projects` | projects.create |
| DELETE | `/api/projects/:id` | projects.delete |
| GET | `/api/projects/:id` | projects.view \| warehouse.view |
| PUT | `/api/projects/:id` | projects.edit |
| POST | `/api/projects/:id/add-to-inventory` | projects.edit & warehouse.in |
| GET | `/api/projects/:id/delivery-cost` | projects.view \| warehouse.view |
| GET | `/api/projects/:id/issued-materials` | projects.view \| warehouse.view |
| GET | `/api/projects/:id/material-availability` | projects.view \| warehouse.view |
| GET | `/api/projects/:id/product-progress` | projects.view \| projects.edit \| projects.create \| warehouse.view \| documents.view |
| PUT | `/api/projects/:id/product-progress` | projects.edit |
| GET | `/api/projects/:id/reservation-reconcile` | projects.edit |
| POST | `/api/projects/:id/reservation-reconcile` | projects.edit |
| POST | `/api/projects/:id/stages` | projects.edit |
| DELETE | `/api/projects/:id/stages/:stageId` | projects.edit |
| PUT | `/api/projects/:id/stages/:stageId` | projects.edit |
| GET | `/api/projects/:id/steps` | projects.view \| warehouse.view |
| GET | `/api/projects/options` | projects.view \| documents.view \| documents.create \| documents.finalize \| warehouse.view \| warehouse.in \| warehouse.out \| piecework.view \| piecework.log \| daily_logs.view \| daily_logs.create \| accounting.vouchers \| reports.sales \| accounting.treasury \| documents.edit |
| GET | `/api/public-settings` | public |
| GET | `/api/record-attachments/:entityType/:id` | documents.view \| documents.create \| documents.edit \| workflow.view \| accounting.treasury \| accounting.reports \| accounting.view \| accounting.cheques \| accounting.vouchers |
| POST | `/api/record-attachments/:entityType/:id` | documents.edit \| documents.create \| documents.finalize \| warehouse.in \| warehouse.out \| warehouse.transfer \| warehouse.production_receipt \| accounting.treasury \| accounting.cheques \| accounting.vouchers |
| DELETE | `/api/record-attachments/:entityType/:id/:attachmentId` | documents.edit \| documents.create \| documents.finalize \| warehouse.in \| warehouse.out \| warehouse.transfer \| warehouse.production_receipt \| accounting.treasury \| accounting.cheques \| accounting.vouchers |
| GET | `/api/reports/aging` | accounting.reports |
| GET | `/api/reports/dashboard-summary` | reports.sales \| accounting.reports \| accounting.treasury \| accounting.view |
| GET | `/api/reports/inventory-value` | reports.inventory_value |
| GET | `/api/reports/production-cost` | accounting.reports |
| GET | `/api/reports/project-profit` | reports.project_profit |
| GET | `/api/reports/project-profit/:id` | reports.project_profit |
| GET | `/api/reports/purchases` | reports.purchases |
| GET | `/api/reports/sales` | reports.sales |
| GET | `/api/reports/sales/charts` | reports.sales |
| GET | `/api/reports/vat` | accounting.reports |
| GET | `/api/roles` | users.manage \| roles.manage \| personnel.manage \| workflow.manage \| settings.manage |
| POST | `/api/roles` | roles.manage |
| DELETE | `/api/roles/:id` | roles.manage |
| PUT | `/api/roles/:id` | roles.manage |
| GET | `/api/sales-commission` | sales_commission.view |
| GET | `/api/sales-commission/mine` | login-only |
| GET | `/api/sales-commission/sellers/:personnelId` | sales_commission.view |
| GET | `/api/sales-commission/sellers/:personnelId/terms` | sales_commission.manage |
| PUT | `/api/sales-commission/sellers/:personnelId/terms` | sales_commission.manage |
| GET | `/api/settings` | login-only |
| POST | `/api/settings` | settings.manage |
| POST | `/api/setup` | public |
| GET | `/api/social/birthdays` | login-only |
| DELETE | `/api/social/birthdays/:personnelId/greeting` | login-only |
| PUT | `/api/social/birthdays/:personnelId/greeting` | login-only |
| GET | `/api/social/preferences` | login-only |
| PUT | `/api/social/preferences` | login-only |
| GET | `/api/social/presence` | login-only |
| GET | `/api/social/whats-new` | login-only |
| POST | `/api/social/whats-new/dismiss` | login-only |
| GET | `/api/stats` | reports.view \| warehouse.view |
| POST | `/api/storefront/api-key` | storefront.key |
| PUT | `/api/storefront/brand/:kind` | storefront.manage |
| GET | `/api/storefront/buyer-groups` | storefront.view |
| POST | `/api/storefront/buyer-groups` | storefront.manage |
| DELETE | `/api/storefront/buyer-groups/:id` | storefront.manage |
| PUT | `/api/storefront/buyer-groups/:id` | storefront.manage |
| GET | `/api/storefront/buyers` | site_buyers.view |
| GET | `/api/storefront/buyers/:id` | site_buyers.view |
| POST | `/api/storefront/buyers/:id/approve` | site_buyers.manage |
| POST | `/api/storefront/buyers/:id/decline` | site_buyers.manage |
| POST | `/api/storefront/buyers/:id/group` | site_buyers.manage |
| POST | `/api/storefront/buyers/:id/password-link` | site_buyers.manage |
| POST | `/api/storefront/buyers/:id/reactivate` | site_buyers.manage |
| POST | `/api/storefront/buyers/:id/suspend` | site_buyers.manage |
| GET | `/api/storefront/campaigns/` | storefront.view |
| POST | `/api/storefront/campaigns/` | storefront.manage |
| DELETE | `/api/storefront/campaigns/:id` | storefront.manage |
| PUT | `/api/storefront/campaigns/:id` | storefront.manage |
| GET | `/api/storefront/campaigns/hero-images` | storefront.view & media.view |
| GET | `/api/storefront/collections/` | site_content.view |
| PUT | `/api/storefront/collections/` | site_content.manage |
| GET | `/api/storefront/collections/product-search` | site_content.view |
| GET | `/api/storefront/collections/products` | site_content.view |
| POST | `/api/storefront/collections/rename` | site_content.manage & products.edit \| media.manage |
| GET | `/api/storefront/collections/rename-plan` | site_content.manage & products.edit \| media.manage |
| GET | `/api/storefront/discounts` | storefront.view |
| POST | `/api/storefront/discounts` | storefront.manage |
| DELETE | `/api/storefront/discounts/:id` | storefront.manage |
| PUT | `/api/storefront/discounts/:id` | storefront.manage |
| GET | `/api/storefront/email/settings` | storefront.view |
| PUT | `/api/storefront/email/settings` | storefront.manage |
| POST | `/api/storefront/email/test` | storefront.manage |
| GET | `/api/storefront/forms/` | site_content.view |
| POST | `/api/storefront/forms/` | site_content.manage |
| DELETE | `/api/storefront/forms/:id` | site_content.manage |
| GET | `/api/storefront/forms/:id` | site_content.view |
| PUT | `/api/storefront/forms/:id` | site_content.manage |
| PUT | `/api/storefront/forms/:id/enabled` | site_content.manage |
| PUT | `/api/storefront/forms/:id/makes-lead` | site_content.manage |
| GET | `/api/storefront/menus/` | site_content.view |
| PUT | `/api/storefront/menus/:location` | site_content.manage |
| GET | `/api/storefront/menus/link-options` | site_content.view |
| GET | `/api/storefront/messages/` | site_messages.view |
| DELETE | `/api/storefront/messages/:id` | site_messages.manage |
| GET | `/api/storefront/messages/:id` | site_messages.view |
| PUT | `/api/storefront/messages/:id/status` | site_messages.manage |
| GET | `/api/storefront/news/` | site_content.view |
| POST | `/api/storefront/news/` | site_content.manage |
| DELETE | `/api/storefront/news/:id` | site_content.manage |
| GET | `/api/storefront/news/:id` | site_content.view |
| PUT | `/api/storefront/news/:id` | site_content.manage |
| POST | `/api/storefront/news/:id/publish` | site_content.manage |
| POST | `/api/storefront/news/:id/revert` | site_content.manage |
| POST | `/api/storefront/news/:id/unpublish` | site_content.manage |
| PUT | `/api/storefront/news/site` | site_content.manage |
| GET | `/api/storefront/notices/` | site_content.view |
| POST | `/api/storefront/notices/` | site_content.manage |
| DELETE | `/api/storefront/notices/:id` | site_content.manage |
| GET | `/api/storefront/notices/:id` | site_content.view |
| PUT | `/api/storefront/notices/:id` | site_content.manage |
| PUT | `/api/storefront/notices/:id/enabled` | site_content.manage |
| GET | `/api/storefront/orders` | site_orders.view |
| GET | `/api/storefront/orders/:id` | site_orders.view |
| POST | `/api/storefront/orders/:id/approve-on-account` | site_orders.manage |
| POST | `/api/storefront/orders/:id/cancel` | site_orders.manage |
| POST | `/api/storefront/orders/:id/confirm` | site_orders.manage |
| POST | `/api/storefront/orders/:id/fulfil` | site_orders.manage |
| GET | `/api/storefront/orders/:id/receipts/:receiptId/image` | site_orders.view |
| POST | `/api/storefront/orders/:id/refund-close` | site_orders.manage |
| POST | `/api/storefront/orders/:id/refund-paid` | site_orders.manage |
| POST | `/api/storefront/orders/:id/reject-receipt` | site_orders.manage |
| POST | `/api/storefront/orders/:id/revive` | site_orders.manage |
| POST | `/api/storefront/orders/:id/take-late-money` | site_orders.manage |
| GET | `/api/storefront/pages/` | site_content.view |
| POST | `/api/storefront/pages/` | site_content.manage |
| DELETE | `/api/storefront/pages/:id` | site_content.manage |
| GET | `/api/storefront/pages/:id` | site_content.view |
| PUT | `/api/storefront/pages/:id` | site_content.manage |
| POST | `/api/storefront/pages/:id/move` | site_content.manage |
| POST | `/api/storefront/pages/:id/preview` | site_content.manage |
| POST | `/api/storefront/pages/:id/publish` | site_content.manage |
| POST | `/api/storefront/pages/:id/revert` | site_content.manage |
| POST | `/api/storefront/pages/:id/unpublish` | site_content.manage |
| GET | `/api/storefront/pages/image-options` | site_content.view & media.view |
| GET | `/api/storefront/pages/video-options` | site_content.view & media.view |
| GET | `/api/storefront/products` | storefront.view |
| PUT | `/api/storefront/products/:itemId` | storefront.manage |
| GET | `/api/storefront/redirects` | storefront.view |
| POST | `/api/storefront/redirects` | storefront.manage |
| DELETE | `/api/storefront/redirects/:id` | storefront.manage |
| PUT | `/api/storefront/redirects/:id` | storefront.manage |
| PUT | `/api/storefront/redirects/:id/active` | storefront.manage |
| POST | `/api/storefront/redirects/import` | storefront.manage |
| GET | `/api/storefront/reviews/` | site_reviews.view |
| PUT | `/api/storefront/reviews/:id/reply` | site_reviews.manage |
| PUT | `/api/storefront/reviews/:id/status` | site_reviews.manage |
| PUT | `/api/storefront/reviews/site` | site_reviews.manage |
| GET | `/api/storefront/sales/` | storefront.view |
| POST | `/api/storefront/sales/` | storefront.manage |
| DELETE | `/api/storefront/sales/:id` | storefront.manage |
| PUT | `/api/storefront/sales/:id` | storefront.manage |
| GET | `/api/storefront/seo` | storefront.view |
| PUT | `/api/storefront/seo` | storefront.manage |
| GET | `/api/storefront/settings` | storefront.view |
| PUT | `/api/storefront/settings` | storefront.manage |
| GET | `/api/storefront/shipping-methods` | storefront.view |
| POST | `/api/storefront/shipping-methods` | storefront.manage |
| DELETE | `/api/storefront/shipping-methods/:id` | storefront.manage |
| PUT | `/api/storefront/shipping-methods/:id` | storefront.manage |
| GET | `/api/storefront/shop-info` | storefront.view |
| PUT | `/api/storefront/shop-info` | storefront.manage |
| GET | `/api/storefront/sms/messages` | storefront.view |
| GET | `/api/storefront/sms/settings` | storefront.view |
| PUT | `/api/storefront/sms/settings` | storefront.manage |
| POST | `/api/storefront/sms/test` | storefront.manage |
| GET | `/api/storefront/stock-alerts/` | storefront.view |
| PUT | `/api/storefront/stock-alerts/site` | storefront.manage |
| GET | `/api/storefront/v1/account` | public |
| GET | `/api/storefront/v1/account/addresses` | public |
| DELETE | `/api/storefront/v1/account/addresses/:id` | public |
| POST | `/api/storefront/v1/account/addresses/:id/default` | public |
| POST | `/api/storefront/v1/account/email` | public |
| GET | `/api/storefront/v1/account/orders` | public |
| GET | `/api/storefront/v1/account/orders/:number` | public |
| POST | `/api/storefront/v1/account/orders/:number/receipts` | public |
| POST | `/api/storefront/v1/account/orders/claim` | public |
| POST | `/api/storefront/v1/account/phone` | public |
| GET | `/api/storefront/v1/account/prices` | public |
| GET | `/api/storefront/v1/account/reviews` | public |
| DELETE | `/api/storefront/v1/account/reviews/:id` | public |
| PUT | `/api/storefront/v1/account/reviews/:slug` | public |
| GET | `/api/storefront/v1/account/reviews/product/:slug` | public |
| GET | `/api/storefront/v1/account/stock-alerts` | public |
| DELETE | `/api/storefront/v1/account/stock-alerts/:slug` | public |
| POST | `/api/storefront/v1/account/stock-alerts/:slug` | public |
| GET | `/api/storefront/v1/account/stock-alerts/waiting` | public |
| GET | `/api/storefront/v1/account/wishlist` | public |
| DELETE | `/api/storefront/v1/account/wishlist/:slug` | public |
| POST | `/api/storefront/v1/account/wishlist/:slug` | public |
| GET | `/api/storefront/v1/account/wishlist/saved` | public |
| POST | `/api/storefront/v1/auth/email-code/request` | public |
| POST | `/api/storefront/v1/auth/email-code/verify` | public |
| POST | `/api/storefront/v1/auth/email-login` | public |
| POST | `/api/storefront/v1/auth/login` | public |
| POST | `/api/storefront/v1/auth/logout` | public |
| POST | `/api/storefront/v1/auth/otp/request` | public |
| POST | `/api/storefront/v1/auth/otp/verify` | public |
| POST | `/api/storefront/v1/auth/register` | public |
| POST | `/api/storefront/v1/auth/reset-password` | public |
| POST | `/api/storefront/v1/auth/set-password` | public |
| POST | `/api/storefront/v1/auth/sms-login` | public |
| GET | `/api/storefront/v1/brand` | public |
| GET | `/api/storefront/v1/campaigns` | public |
| GET | `/api/storefront/v1/campaigns/:slug` | public |
| GET | `/api/storefront/v1/campaigns/:slug/ended` | public |
| GET | `/api/storefront/v1/collections` | public |
| GET | `/api/storefront/v1/collections/:name` | public |
| GET | `/api/storefront/v1/facets` | public |
| GET | `/api/storefront/v1/feed` | public |
| GET | `/api/storefront/v1/forms/:key` | public |
| POST | `/api/storefront/v1/forms/:key/submit` | public |
| GET | `/api/storefront/v1/home` | public |
| POST | `/api/storefront/v1/inquiries/corporate-gift` | public |
| GET | `/api/storefront/v1/media/:file` | public |
| GET | `/api/storefront/v1/menus` | public |
| GET | `/api/storefront/v1/news` | public |
| GET | `/api/storefront/v1/news-index` | public |
| GET | `/api/storefront/v1/news/:slug` | public |
| GET | `/api/storefront/v1/notices` | public |
| POST | `/api/storefront/v1/orders` | public |
| GET | `/api/storefront/v1/orders/:number` | public |
| POST | `/api/storefront/v1/orders/:number/access` | public |
| POST | `/api/storefront/v1/orders/:number/receipts` | public |
| GET | `/api/storefront/v1/page-preview` | public |
| GET | `/api/storefront/v1/page-preview/media/:file` | public |
| GET | `/api/storefront/v1/page-preview/videos/:file` | public |
| GET | `/api/storefront/v1/pages` | public |
| GET | `/api/storefront/v1/pages/:slug` | public |
| GET | `/api/storefront/v1/products` | public |
| GET | `/api/storefront/v1/products/:slug` | public |
| GET | `/api/storefront/v1/products/:slug/reviews` | public |
| GET | `/api/storefront/v1/redirects` | public |
| GET | `/api/storefront/v1/seo` | public |
| GET | `/api/storefront/v1/settings` | public |
| POST | `/api/storefront/v1/shipping/quote` | public |
| GET | `/api/storefront/v1/shop-info` | public |
| GET | `/api/storefront/v1/videos/:file` | public |
| POST | `/api/storefront/v1/wholesale/apply` | public |
| PUT | `/api/storefront/wishlist/site` | storefront.manage |
| GET | `/api/system/business-date` | login-only |
| GET | `/api/system/conditional-constraints` | admin |
| POST | `/api/system/conditional-constraints/build` | admin |
| GET | `/api/system/date-calendar-report` | admin |
| GET | `/api/system/env` | admin |
| GET | `/api/system/health` | admin |
| POST | `/api/system/orphan-uploads` | admin |
| GET | `/api/system/reconciliation-check` | admin |
| POST | `/api/system/reconciliation-fix` | admin |
| GET | `/api/transactions` | warehouse.view \| accounting.view |
| GET | `/api/transfers` | products.view |
| POST | `/api/transfers` | products.create \| products.edit |
| PUT | `/api/transfers` | products.create \| products.edit |
| DELETE | `/api/transfers/:code` | products.delete |
| GET | `/api/transfers/:code` | products.view |
| POST | `/api/transfers/:code` | products.create \| products.edit |
| PUT | `/api/transfers/:code` | products.create \| products.edit |
| GET | `/api/users` | users.manage \| roles.manage \| personnel.manage \| workflow.manage \| settings.manage |
| POST | `/api/users` | users.manage |
| DELETE | `/api/users/:id` | users.manage |
| PUT | `/api/users/:id` | users.manage |
| POST | `/api/users/:id/restore` | users.manage |
| GET | `/api/users/:id/second-step` | users.manage |
| POST | `/api/users/:id/second-step/turn-off` | users.manage |
| GET | `/api/users/:id/sessions` | users.manage |
| DELETE | `/api/users/:id/sessions/:sessionId` | users.manage |
| POST | `/api/users/:id/sessions/close-all` | users.manage |
| GET | `/api/users/list-simple` | login-only |
| GET | `/api/users/my-permissions` | login-only |
| GET | `/api/users/profile` | login-only |
| PUT | `/api/users/profile` | login-only |
| GET | `/api/warehouses` | login-only |
| POST | `/api/warehouses` | warehouse.manage |
| DELETE | `/api/warehouses/:id` | warehouse.manage |
| PUT | `/api/warehouses/:id` | warehouse.manage |
| POST | `/api/warehouses/:id/reactivate` | admin |
| POST | `/api/woocommerce/auto-push` | woocommerce.manage |
| GET | `/api/woocommerce/catalog` | woocommerce.view |
| POST | `/api/woocommerce/collection-push` | woocommerce.manage |
| POST | `/api/woocommerce/image-push` | woocommerce.manage |
| GET | `/api/woocommerce/order-logs` | woocommerce.view |
| POST | `/api/woocommerce/price-list` | woocommerce.manage |
| POST | `/api/woocommerce/refresh-products` | woocommerce.manage |
| GET | `/api/woocommerce/shop-image/:file` | public |
| POST | `/api/woocommerce/sku-rename` | woocommerce.manage |
| POST | `/api/woocommerce/sync-all-stocks` | woocommerce.manage |
| POST | `/api/woocommerce/sync-item` | woocommerce.manage |
| POST | `/api/woocommerce/sync-order-by-id` | woocommerce.manage |
| GET | `/api/woocommerce/synced-orders` | woocommerce.view |
| POST | `/api/woocommerce/test-connection` | woocommerce.manage |
| ALL | `/api/woocommerce/webhook/order` | public |
| GET | `/api/workflow/analytics/sla` | workflow.manage \| workflow.admin |
| GET | `/api/workflow/definitions` | workflow.manage \| workflow.admin |
| POST | `/api/workflow/definitions` | workflow.manage \| workflow.admin |
| GET | `/api/workflow/definitions/:id` | workflow.manage \| workflow.admin |
| POST | `/api/workflow/definitions/:id/activate` | workflow.admin |
| POST | `/api/workflow/definitions/:id/archive` | workflow.admin |
| POST | `/api/workflow/definitions/:id/deactivate` | workflow.admin |
| GET | `/api/workflow/definitions/:id/draft` | workflow.manage \| workflow.admin |
| POST | `/api/workflow/definitions/:id/publish` | workflow.admin |
| POST | `/api/workflow/definitions/:id/restore` | workflow.admin |
| POST | `/api/workflow/definitions/:id/revert` | workflow.admin |
| GET | `/api/workflow/definitions/:id/versions` | workflow.manage \| workflow.admin |
| GET | `/api/workflow/definitions/:id/versions/:version` | workflow.manage \| workflow.admin |
| POST | `/api/workflow/definitions/from-template` | workflow.manage \| workflow.admin |
| GET | `/api/workflow/delegation-scopes` | workflow.approve \| workflow.manage \| workflow.admin |
| GET | `/api/workflow/delegations` | workflow.view \| workflow.approve \| workflow.manage \| workflow.admin |
| POST | `/api/workflow/delegations` | workflow.approve \| workflow.manage \| workflow.admin |
| POST | `/api/workflow/delegations/:id/revoke` | workflow.approve \| workflow.manage \| workflow.admin |
| GET | `/api/workflow/instance/:entityType/:entityId` | workflow.view \| workflow.approve \| workflow.execute \| workflow.manage \| workflow.admin |
| POST | `/api/workflow/instances/:id/terminate` | workflow.admin |
| POST | `/api/workflow/positions` | workflow.manage \| workflow.admin |
| POST | `/api/workflow/tasks/:taskId/execute` | workflow.approve \| workflow.execute \| workflow.manage \| workflow.admin |
| GET | `/api/workflow/tasks/my-tasks` | workflow.view \| workflow.approve \| workflow.execute \| workflow.manage \| workflow.admin |
| GET | `/api/workflow/tasks/stats` | workflow.view \| workflow.approve \| workflow.execute \| workflow.manage \| workflow.admin |
| POST | `/api/workflow/transition` | workflow.approve \| workflow.execute \| workflow.manage \| workflow.admin |
| POST | `/api/workshop/deliveries/confirm` | workshop.self |
| GET | `/api/workshop/my-deliveries` | workshop.self |
| GET | `/api/workshop/my-tasks` | workshop.self |
| GET | `/api/workshop/projects/:projectId/reports` | projects.view \| workshop.review |
| POST | `/api/workshop/reports` | workshop.self |
| PUT | `/api/workshop/reports/:id` | workshop.self |
| POST | `/api/workshop/reports/:id/approve` | workshop.review |
| POST | `/api/workshop/reports/:id/reject` | workshop.review |
| POST | `/api/workshop/reports/:id/withdraw` | workshop.self |
| GET | `/api/workshop/review/reports` | workshop.review |
| GET | `/health` | public |
| GET | `/health/live` | public |
| GET | `/health/ready` | public |
| GET | `/health/startup` | public |
| GET | `/metrics` | public |
