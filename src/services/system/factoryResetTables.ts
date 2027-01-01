import type { PgTable } from 'drizzle-orm/pg-core';
import {
  transactions, documentItems, documents, invoiceApprovals, historyImportRefs, historyImportPurchaseRefs, items,
  warehouses, itemPrices, customers, customerGroups, activityLogs, productionProjects, categories,
  projectStages, projectProductStageProgress, dailyWorkLogs, transfers, notifications, crmLeads, crmActivities, crmLeadStageHistory, customerTagLinks, customerTags,
  stockReceiptConfirmations, workshopTaskReports, projectManagers,
  users, budgets, budgetAmounts, personnel, personnelSalaryTerms, salesCommissionTerms, birthdayGreetings, taskCategories, pieceworkTasks, pieceworkPersonnelRates, pieceworkTaskRateHistory,
  pieceworkLogs, pieceworkPayrolls, pendingMaterials, accounts, journalVouchers,
  journalVoucherItems, itemOpeningVoucherItems, bankAccounts, cheques, treasuryTransactions, pettyCashExpenseLines, colleagueExpenses, colleagueExpenseLines, creditPurchases, purchaseCorrections, purchaseCorrectionLines, purchaseCorrectionShares, salesCorrections, salesCorrectionLines, fixedAssetGroups, fixedAssets, fixedAssetVouchers, fixedAssetDepreciationRuns, fixedAssetDepreciations, accountingSettings,
  outboxEvents, deadLetterEvents, workflowInstances, workflowTasks,
  workflowHistoryLogs, workflowPendingApprovals, workflowDelegations,
  workflowDefinitionVersions, workflowTransitions, workflowStates, workflowDefinitions,
  eventActionLogs, eventActionRules, webhookDeliveries, webhookSubscriptions,
  projectBomAllocations, productionReceiptCosts, formDrafts, idempotencyKeys, woocommerceOrderLogs, wcProductLinks, wcSyncRuns,
  documentRefCounters, itemCodeCounters, purchaseRequisitions, appSettings,
  fiscalPeriods, accountingLock, fileAttachments, legacyDateRepairs, refFiscalYearCorrections, workflowTaskReopenLog,
  projectReservationReleases, inventoryReconciliationAnomalies, itemWarehouseStocks,
  integrationDeliveryJobs, eventActionRuleRetirements, webhookEventPatternRepairs, itemPriceTitleCleanup,
  dailyLogVisibilityRepairs, statutoryRemittanceLines, settlementAllocations, purchaseAdvanceRefs, payrollStatutoryRates, payrollEidiRates, itemCodeHistory,
  mediaAssets, mediaSections, storefrontProducts, storefrontShippingMethods, storefrontShippingRates, storefrontOrders, storefrontPaymentReceipts, storefrontOrderRefunds, storefrontRedirects, storefrontSmsCodes, storefrontEmailCodes, storefrontSmsMessages,
  storefrontBuyerGroups, storefrontBuyerAccounts, storefrontBuyerAddresses, storefrontWishlistItems, storefrontStockAlerts, storefrontReviews, storefrontBuyerSessions, storefrontPasswordTokens, storefrontDiscountCodes, storefrontDiscountRedemptions, storefrontCampaigns, storefrontMenuItems, storefrontPages, storefrontNews, storefrontCollections, storefrontForms, storefrontNotices, storefrontSales, storefrontMessages, storefrontContentAssets, messengerLinkCodes, userMessengerLinks, userNotificationPreferences, messengerBots, userSessions, userSecondSteps,
} from '../../db/schema.js';

/**
 * v10.1.45 (OBS-R1-12): what the factory reset wipes, in foreign-key order (a row is deleted before the rows it
 * references), and what it keeps. Every table of the Drizzle schema is in exactly one of the two lists, and Vitest
 * `factoryResetTables.test.ts` checks both the coverage and the order, so a new table is classified in the same change.
 * Before, sixteen tables added after TD-245 were never wiped, and a row in one that references an item, a user, a
 * treasury row or a personnel (item code history, messenger links, statutory remittance lines) refused the whole reset.
 */
export interface FactoryResetWipe {
  name: string;
  table: PgTable;
}

export const FACTORY_RESET_WIPE_ORDER: readonly FactoryResetWipe[] = [
  // 1. Logs, webhooks, integration deliveries, outbox, DLQ, drafts and idempotency
  { name: 'event_action_logs', table: eventActionLogs },
  { name: 'webhook_deliveries', table: webhookDeliveries },
  { name: 'integration_delivery_jobs', table: integrationDeliveryJobs },
  { name: 'webhook_subscriptions', table: webhookSubscriptions },
  { name: 'event_action_rules', table: eventActionRules },
  { name: 'event_action_rule_retirements', table: eventActionRuleRetirements },
  { name: 'webhook_event_pattern_repairs', table: webhookEventPatternRepairs },
  { name: 'dead_letter_events', table: deadLetterEvents },
  { name: 'outbox_events', table: outboxEvents },
  { name: 'woocommerce_order_logs', table: woocommerceOrderLogs },
  { name: 'wc_product_links', table: wcProductLinks },
  { name: 'wc_sync_runs', table: wcSyncRuns },
  { name: 'idempotency_keys', table: idempotencyKeys },
  { name: 'form_drafts', table: formDrafts },
  { name: 'activity_logs', table: activityLogs },
  { name: 'notifications', table: notifications },

  // 1.2. Attachment registry (files on disk are removed only after commit) and data-repair reports (no foreign keys)
  { name: 'file_attachments', table: fileAttachments },
  { name: 'legacy_date_repairs', table: legacyDateRepairs },
  { name: 'workflow_task_reopen_log', table: workflowTaskReopenLog },
  { name: 'item_price_title_cleanup', table: itemPriceTitleCleanup },
  { name: 'daily_log_visibility_repairs', table: dailyLogVisibilityRepairs },

  // 3. Fiscal periods, treasury and accounting (fiscal_periods.closing_voucher_id references journal_vouchers;
  //    statutory remittance lines reference treasury rows and personnel; settlement allocations reference treasury rows,
  //    cheques and documents)
  // v11 phase 8.4a: login codes reference site texts, site texts reference site orders
  { name: 'storefront_sms_codes', table: storefrontSmsCodes },
  // v12 phase 8e: email codes reference nothing
  { name: 'storefront_email_codes', table: storefrontEmailCodes },
  // v12 phase 12e: the buyers' reviews reference buyer accounts, items and site orders
  { name: 'storefront_reviews', table: storefrontReviews },
  // v12 phase 12d: «موجود شد خبرم کن» references site texts, buyer accounts and items
  { name: 'storefront_stock_alerts', table: storefrontStockAlerts },
  { name: 'storefront_sms_messages', table: storefrontSmsMessages },
  // v11 phase 8.2a: site receipts reference treasury rows, site orders reference documents and customers
  { name: 'storefront_discount_redemptions', table: storefrontDiscountRedemptions },
  { name: 'storefront_payment_receipts', table: storefrontPaymentReceipts },
  { name: 'storefront_order_refunds', table: storefrontOrderRefunds },
  { name: 'storefront_orders', table: storefrontOrders },
  { name: 'storefront_discount_codes', table: storefrontDiscountCodes },
  // v11 phase 8.2b: buyer sessions and set-password links before their accounts; accounts reference customers and groups
  { name: 'storefront_buyer_sessions', table: storefrontBuyerSessions },
  { name: 'storefront_password_tokens', table: storefrontPasswordTokens },
  // v12 phase 8c: the address book before its accounts
  { name: 'storefront_buyer_addresses', table: storefrontBuyerAddresses },
  // v12 phase 12c: «علاقه‌مندی‌ها» before its accounts (and the items it names)
  { name: 'storefront_wishlist_items', table: storefrontWishlistItems },
  { name: 'storefront_buyer_accounts', table: storefrontBuyerAccounts },
  { name: 'storefront_buyer_groups', table: storefrontBuyerGroups },
  { name: 'fiscal_periods', table: fiscalPeriods },
  // v12: without its row nothing is locked; the next lock makes it again
  { name: 'accounting_lock', table: accountingLock },
  { name: 'settlement_allocations', table: settlementAllocations },
  { name: 'purchase_advance_refs', table: purchaseAdvanceRefs },
  { name: 'petty_cash_expense_lines', table: pettyCashExpenseLines },
  { name: 'colleague_expense_lines', table: colleagueExpenseLines },
  { name: 'colleague_expenses', table: colleagueExpenses },
  { name: 'credit_purchases', table: creditPurchases },
  { name: 'statutory_remittance_lines', table: statutoryRemittanceLines },
  // v12 evaluation: fixed assets, their depreciation and their groups before the vouchers and the accounts
  { name: 'fixed_asset_vouchers', table: fixedAssetVouchers },
  { name: 'fixed_asset_depreciations', table: fixedAssetDepreciations },
  { name: 'fixed_asset_depreciation_runs', table: fixedAssetDepreciationRuns },
  { name: 'fixed_assets', table: fixedAssets },
  { name: 'fixed_asset_groups', table: fixedAssetGroups },
  // v12: a corrected purchase price before its voucher, its Kardex rows and the lines of its document
  { name: 'sales_correction_lines', table: salesCorrectionLines },
  { name: 'sales_corrections', table: salesCorrections },
  { name: 'purchase_correction_shares', table: purchaseCorrectionShares },
  { name: 'purchase_correction_lines', table: purchaseCorrectionLines },
  { name: 'purchase_corrections', table: purchaseCorrections },
  { name: 'treasury_transactions', table: treasuryTransactions },
  { name: 'cheques', table: cheques },
  { name: 'item_opening_voucher_items', table: itemOpeningVoucherItems },
  { name: 'journal_voucher_items', table: journalVoucherItems },
  { name: 'journal_vouchers', table: journalVouchers },
  { name: 'accounting_settings', table: accountingSettings },
  { name: 'bank_accounts', table: bankAccounts },
  // v12: the budget amounts reference accounts
  { name: 'budget_amounts', table: budgetAmounts },
  { name: 'budgets', table: budgets },
  { name: 'accounts', table: accounts },

  // 4. Inventory transactions and documents (before projects, items, customers and leads)
  { name: 'stock_receipt_confirmations', table: stockReceiptConfirmations },
  { name: 'workshop_task_reports', table: workshopTaskReports },
  { name: 'project_managers', table: projectManagers },
  { name: 'project_reservation_releases', table: projectReservationReleases },
  { name: 'ref_fiscal_year_corrections', table: refFiscalYearCorrections },
  { name: 'production_receipt_costs', table: productionReceiptCosts },
  { name: 'document_items', table: documentItems },
  { name: 'invoice_approvals', table: invoiceApprovals },
  { name: 'history_import_refs', table: historyImportRefs },
  { name: 'history_import_purchase_refs', table: historyImportPurchaseRefs },
  { name: 'project_bom_allocations', table: projectBomAllocations },
  { name: 'transactions', table: transactions },
  { name: 'documents', table: documents },
  { name: 'document_ref_counters', table: documentRefCounters },
  { name: 'item_code_counters', table: itemCodeCounters },

  // 4.5. Purchase requisitions (after documents, before workflow instances, projects and users)
  { name: 'purchase_requisitions', table: purchaseRequisitions },

  // 4.6. Workflow tasks, delegations, instances, history and definitions
  { name: 'workflow_history_logs', table: workflowHistoryLogs },
  { name: 'workflow_tasks', table: workflowTasks },
  { name: 'workflow_pending_approvals', table: workflowPendingApprovals },
  { name: 'workflow_instances', table: workflowInstances },
  { name: 'workflow_delegations', table: workflowDelegations },
  { name: 'workflow_definition_versions', table: workflowDefinitionVersions },
  { name: 'workflow_transitions', table: workflowTransitions },
  { name: 'workflow_states', table: workflowStates },
  { name: 'workflow_definitions', table: workflowDefinitions },

  // 5. Project dependencies (before items)
  { name: 'piecework_logs', table: pieceworkLogs },
  { name: 'daily_work_logs', table: dailyWorkLogs },
  { name: 'project_product_stage_progress', table: projectProductStageProgress },
  { name: 'project_stages', table: projectStages },
  { name: 'production_projects', table: productionProjects },

  // 6. CRM and customer relations (before personnel and customers)
  { name: 'crm_activities', table: crmActivities },
  { name: 'crm_lead_stage_history', table: crmLeadStageHistory },
  // v12 phase 10f: a message of the site points to the sales lead it opened and to its form, so it goes before both
  { name: 'storefront_messages', table: storefrontMessages },
  { name: 'crm_leads', table: crmLeads },
  { name: 'customer_tag_links', table: customerTagLinks },
  { name: 'customer_tags', table: customerTags },

  // 7. HR, piecework and payroll records, with the yearly insurance, tax and eidi rates
  { name: 'birthday_greetings', table: birthdayGreetings },
  { name: 'piecework_payrolls', table: pieceworkPayrolls },
  { name: 'piecework_personnel_rates', table: pieceworkPersonnelRates },
  { name: 'piecework_task_rate_history', table: pieceworkTaskRateHistory },
  { name: 'piecework_tasks', table: pieceworkTasks },
  { name: 'task_categories', table: taskCategories },
  { name: 'payroll_statutory_rates', table: payrollStatutoryRates },
  { name: 'payroll_eidi_rates', table: payrollEidiRates },

  // 8. Materials, transfers, stock, media library, items and customers (items_stocks_archive goes with items by
  //    ON DELETE CASCADE; the media files on disk are removed only after commit; media_sections keeps its system
  //    section «محصولات», which only migration 0096 creates)
  { name: 'pending_materials', table: pendingMaterials },
  { name: 'transfers', table: transfers },
  { name: 'inventory_reconciliation_anomalies', table: inventoryReconciliationAnomalies },
  { name: 'item_warehouse_stocks', table: itemWarehouseStocks },
  // v11 phase 8.1: the site's published items before the items; the rates before their methods (the four methods
  // migration 0013 seeded are not made again: the owner adds the ones the site offers)
  { name: 'storefront_products', table: storefrontProducts },
  // v11 phase 8.5: the old-address redirects point to items too
  { name: 'storefront_redirects', table: storefrontRedirects },
  // v12 phase 9b: a menu item points to an item or a campaign page, and (10c) to a page of the page builder, so the items go before all three
  { name: 'storefront_menu_items', table: storefrontMenuItems },
  // v11 phase 8.5b: the campaign pages point to media images (their hero), so they go before media_assets
  { name: 'storefront_campaigns', table: storefrontCampaigns },
  // v12 phase 10b: the images published content names and the pages (their sharing image) point to media images too;
  // the five base pages, which only migration 0029 makes, are made again empty right after the wipe
  { name: 'storefront_content_assets', table: storefrontContentAssets },
  // v12 phase 10f: the forms of the site (their messages, which point to a form and a sales lead, go before the leads)
  { name: 'storefront_forms', table: storefrontForms },
  { name: 'storefront_notices', table: storefrontNotices },
  // v12 phase 11a: the timed sales of the site (their item and group ids are plain numbers, not keys)
  { name: 'storefront_sales', table: storefrontSales },
  // v12 phase 10e: the words of a collection point to a media image and to a page («آشنایی بیشتر»), so they go before both
  { name: 'storefront_collections', table: storefrontCollections },
  { name: 'storefront_pages', table: storefrontPages },
  // v12 phase 10d: the news of the site point to media images (their cover) too
  { name: 'storefront_news', table: storefrontNews },
  { name: 'storefront_shipping_rates', table: storefrontShippingRates },
  { name: 'storefront_shipping_methods', table: storefrontShippingMethods },
  { name: 'item_prices', table: itemPrices },
  { name: 'item_code_history', table: itemCodeHistory },
  { name: 'media_assets', table: mediaAssets },
  { name: 'media_sections', table: mediaSections },
  { name: 'items', table: items },
  { name: 'customers', table: customers },
  { name: 'customer_groups', table: customerGroups },
  // v12 colleague sales: a party may point to its colleague's personnel row (customers.personnel_id), so personnel goes after the customers
  { name: 'personnel_salary_terms', table: personnelSalaryTerms },
  { name: 'sales_commission_terms', table: salesCommissionTerms },
  { name: 'personnel', table: personnel },

  // 9. Categories, warehouses and settings
  { name: 'categories', table: categories },
  { name: 'warehouses', table: warehouses },
  { name: 'app_settings', table: appSettings },

  // 10. Messenger links and bots, then the users (back to the initial setup)
  { name: 'messenger_link_codes', table: messengerLinkCodes },
  { name: 'user_messenger_links', table: userMessengerLinks },
  { name: 'user_notification_preferences', table: userNotificationPreferences },
  { name: 'messenger_bots', table: messengerBots },
  { name: 'user_sessions', table: userSessions },
  { name: 'user_second_steps', table: userSecondSteps },
  { name: 'users', table: users },
];

/** tables the factory reset never wipes, with the reason */
export const FACTORY_RESET_KEPT_TABLES: Readonly<Record<string, string>> = {
  roles: 'the roles are kept (TD-245); a fresh install has only the system admin role',
  cost_centers: 'only names, as the roles; its migration gives a fresh install the first five',
  migrations_log: 'the record of applied migrations belongs to the database schema, not to its business data',
  // v12 phase 9b: only migration 0028 makes the four places; the reset wipes their items and turns each place off
  storefront_menus: 'the four places of the site\'s menu (header, drawer, footer, bottom bar), made by migration 0028 only; the reset wipes their items and turns each place off',
};

/** the system media section «محصولات» stays; only the sections users made are wiped */
export const MEDIA_SYSTEM_SECTION_KIND = 'products';
