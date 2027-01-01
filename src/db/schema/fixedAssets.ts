import { sql } from 'drizzle-orm';
import { check, index, integer, pgTable, serial, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core';
import { users } from './auth';
import { accounts, journalVouchers } from './accounting';
import { moneyNumeric } from './moneyColumn';
import { recordVersion } from './recordVersion';

/**
 * v12 evaluation: fixed assets and their monthly depreciation (`src/services/accounting/fixedAssets`, rules in
 * `docs/rules/accounting.md`). A month is `YYYY/MM` of the Jalali calendar; every amount is in rials.
 */
export const fixedAssetGroups = pgTable('fixed_asset_groups', {
  id: serial('id').primaryKey(),
  name: text('name').notNull(),
  assetAccountId: integer('asset_account_id').notNull().references(() => accounts.id),
  accumulatedAccountId: integer('accumulated_account_id').notNull().references(() => accounts.id),
  /** proposed for a new asset of the group; each asset keeps its own */
  usefulLifeMonths: integer('useful_life_months').notNull(),
  /** something cheaper stays an expense of its month */
  minCost: moneyNumeric('min_cost').notNull().default(sql`0`),
  isActive: integer('is_active').notNull().default(1),
  version: recordVersion(),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).notNull().defaultNow(),
}, (table) => ({
  chk_name: check('chk_fixed_asset_groups_name', sql`btrim(${table.name}) <> ''`),
  chk_accounts: check('chk_fixed_asset_groups_accounts', sql`${table.assetAccountId} <> ${table.accumulatedAccountId}`),
  chk_useful_life: check('chk_fixed_asset_groups_useful_life', sql`${table.usefulLifeMonths} BETWEEN 1 AND 600`),
  chk_min_cost: check('chk_fixed_asset_groups_min_cost', sql`${table.minCost} >= 0`),
  chk_is_active_flag: check('chk_fixed_asset_groups_is_active_flag', sql`${table.isActive} = ANY (ARRAY[0, 1])`),
  uq_name: uniqueIndex('uq_fixed_asset_groups_name').on(table.name),
  idx_asset_account: index('idx_fixed_asset_groups_asset_account_id').on(table.assetAccountId),
  idx_accumulated_account: index('idx_fixed_asset_groups_accumulated_account_id').on(table.accumulatedAccountId),
}));

export const fixedAssets = pgTable('fixed_assets', {
  id: serial('id').primaryKey(),
  name: text('name').notNull(),
  note: text('note').notNull().default(''),
  groupId: integer('group_id').notNull().references(() => fixedAssetGroups.id),
  purchaseDate: text('purchase_date').notNull(),
  cost: moneyNumeric('cost').notNull(),
  /** depreciation of the months before `first_month`, one figure of the opening voucher */
  openingAccumulated: moneyNumeric('opening_accumulated').notNull().default(sql`0`),
  usefulLifeMonths: integer('useful_life_months').notNull(),
  /** the first month depreciated in these books: the one after the purchase, or the opening month of an older asset */
  firstMonth: text('first_month').notNull(),
  /** of an asset older than the books; the cost of every other one is in `fixed_asset_vouchers` */
  openingVoucherId: integer('opening_voucher_id').references(() => journalVouchers.id),
  status: text('status').notNull().default('active'),
  disposalDate: text('disposal_date'),
  disposalKind: text('disposal_kind'),
  disposalProceeds: moneyNumeric('disposal_proceeds'),
  disposalAccumulated: moneyNumeric('disposal_accumulated'),
  disposalReason: text('disposal_reason').notNull().default(''),
  /** empty when there was nothing to post (sold at its full cost before any depreciation) */
  disposalVoucherId: integer('disposal_voucher_id').references(() => journalVouchers.id),
  createdById: integer('created_by_id').references(() => users.id),
  createdByName: text('created_by_name').notNull().default(''),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).notNull().defaultNow(),
  /** the business day of the registration: the automatic voucher of a month leaves out what was registered after that month */
  registeredOn: text('registered_on').notNull(),
  isDeleted: integer('is_deleted').notNull().default(0),
  version: recordVersion(),
}, (table) => ({
  chk_name: check('chk_fixed_assets_name', sql`btrim(${table.name}) <> ''`),
  chk_purchase_date: check('chk_fixed_assets_purchase_date_datefmt', sql`erp_date_text_ok(${table.purchaseDate}, 'iso'::text)`),
  chk_registered_on: check('chk_fixed_assets_registered_on_datefmt', sql`erp_date_text_ok(${table.registeredOn}, 'iso'::text)`),
  chk_disposal_date: check('chk_fixed_assets_disposal_date_datefmt', sql`erp_date_text_ok(${table.disposalDate}, 'iso'::text)`),
  chk_cost: check('chk_fixed_assets_cost', sql`${table.cost} > 0`),
  chk_opening_accumulated: check('chk_fixed_assets_opening_accumulated', sql`${table.openingAccumulated} >= 0 AND ${table.openingAccumulated} <= ${table.cost}`),
  chk_useful_life: check('chk_fixed_assets_useful_life', sql`${table.usefulLifeMonths} BETWEEN 1 AND 600`),
  chk_first_month: check('chk_fixed_assets_first_month', sql`${table.firstMonth} ~ '^[0-9]{4}/(0[1-9]|1[0-2])$'`),
  chk_status: check('chk_fixed_assets_status', sql`${table.status} IN ('active', 'disposed')`),
  chk_disposal: check('chk_fixed_assets_disposal', sql`(${table.status} = 'active' AND num_nonnulls(${table.disposalDate}, ${table.disposalKind}, ${table.disposalProceeds}, ${table.disposalAccumulated}, ${table.disposalVoucherId}) = 0)
    OR (${table.status} = 'disposed' AND num_nonnulls(${table.disposalDate}, ${table.disposalKind}, ${table.disposalProceeds}, ${table.disposalAccumulated}) = 4
        AND ${table.disposalKind} IN ('sale', 'retired') AND ${table.disposalProceeds} >= 0)`),
  chk_is_deleted_flag: check('chk_fixed_assets_is_deleted_flag', sql`${table.isDeleted} = ANY (ARRAY[0, 1])`),
  idx_group: index('idx_fixed_assets_group_id').on(table.groupId),
  idx_purchase_date: index('idx_fixed_assets_purchase_date').on(table.purchaseDate, table.id),
  uq_opening_voucher: uniqueIndex('uq_fixed_assets_opening_voucher').on(table.openingVoucherId).where(sql`${table.openingVoucherId} IS NOT NULL`),
  uq_disposal_voucher: uniqueIndex('uq_fixed_assets_disposal_voucher').on(table.disposalVoucherId).where(sql`${table.disposalVoucherId} IS NOT NULL`),
  idx_created_by: index('idx_fixed_assets_created_by_id').on(table.createdById).where(sql`${table.createdById} IS NOT NULL`),
}));

/** The vouchers that hold the cost of an asset, and the money of its sale: what each gives to this asset on the asset account */
export const fixedAssetVouchers = pgTable('fixed_asset_vouchers', {
  id: serial('id').primaryKey(),
  assetId: integer('asset_id').notNull().references(() => fixedAssets.id),
  kind: text('kind').notNull(),
  voucherId: integer('voucher_id').notNull().references(() => journalVouchers.id),
  accountId: integer('account_id').notNull().references(() => accounts.id),
  amount: moneyNumeric('amount').notNull(),
  isDeleted: integer('is_deleted').notNull().default(0),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).notNull().defaultNow(),
}, (table) => ({
  chk_kind: check('chk_fixed_asset_vouchers_kind', sql`${table.kind} IN ('purchase', 'sale')`),
  chk_amount: check('chk_fixed_asset_vouchers_amount', sql`${table.amount} > 0`),
  chk_is_deleted_flag: check('chk_fixed_asset_vouchers_is_deleted_flag', sql`${table.isDeleted} = ANY (ARRAY[0, 1])`),
  idx_voucher: index('idx_fixed_asset_vouchers_voucher').on(table.voucherId, table.accountId),
  idx_asset: index('idx_fixed_asset_vouchers_asset_id').on(table.assetId),
  idx_account: index('idx_fixed_asset_vouchers_account_id').on(table.accountId),
  uq_asset_voucher: uniqueIndex('uq_fixed_asset_vouchers_asset_voucher').on(table.assetId, table.kind, table.voucherId).where(sql`${table.isDeleted} = 0`),
}));

/** One depreciation voucher, dated the last day of its month. It may also carry older months that could no longer be dated in their own */
export const fixedAssetDepreciationRuns = pgTable('fixed_asset_depreciation_runs', {
  id: serial('id').primaryKey(),
  month: text('month').notNull(),
  amount: moneyNumeric('amount').notNull(),
  isAutomatic: integer('is_automatic').notNull().default(0),
  voucherId: integer('voucher_id').references(() => journalVouchers.id),
  status: text('status').notNull().default('active'),
  voidReason: text('void_reason').notNull().default(''),
  voidedAt: timestamp('voided_at', { withTimezone: true, mode: 'string' }),
  voidedById: integer('voided_by_id').references(() => users.id),
  createdById: integer('created_by_id').references(() => users.id),
  createdByName: text('created_by_name').notNull().default(''),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).notNull().defaultNow(),
}, (table) => ({
  chk_month: check('chk_fixed_asset_depreciation_runs_month', sql`${table.month} ~ '^[0-9]{4}/(0[1-9]|1[0-2])$'`),
  chk_amount: check('chk_fixed_asset_depreciation_runs_amount', sql`${table.amount} > 0`),
  chk_status: check('chk_fixed_asset_depreciation_runs_status', sql`${table.status} IN ('active', 'voided')`),
  chk_is_automatic_flag: check('chk_fixed_asset_depreciation_runs_is_automatic_flag', sql`${table.isAutomatic} = ANY (ARRAY[0, 1])`),
  idx_month: index('idx_fixed_asset_depreciation_runs_month').on(table.month, table.id),
  uq_voucher: uniqueIndex('uq_fixed_asset_depreciation_runs_voucher').on(table.voucherId).where(sql`${table.voucherId} IS NOT NULL`),
  idx_voided_by: index('idx_fixed_asset_depreciation_runs_voided_by_id').on(table.voidedById).where(sql`${table.voidedById} IS NOT NULL`),
  idx_created_by: index('idx_fixed_asset_depreciation_runs_created_by_id').on(table.createdById).where(sql`${table.createdById} IS NOT NULL`),
}));

export const fixedAssetDepreciations = pgTable('fixed_asset_depreciations', {
  id: serial('id').primaryKey(),
  runId: integer('run_id').notNull().references(() => fixedAssetDepreciationRuns.id),
  assetId: integer('asset_id').notNull().references(() => fixedAssets.id),
  /** the month the amount belongs to, which is the month of its voucher unless that one was closed or locked */
  month: text('month').notNull(),
  amount: moneyNumeric('amount').notNull(),
  isDeleted: integer('is_deleted').notNull().default(0),
}, (table) => ({
  chk_month: check('chk_fixed_asset_depreciations_month', sql`${table.month} ~ '^[0-9]{4}/(0[1-9]|1[0-2])$'`),
  chk_amount: check('chk_fixed_asset_depreciations_amount', sql`${table.amount} > 0`),
  chk_is_deleted_flag: check('chk_fixed_asset_depreciations_is_deleted_flag', sql`${table.isDeleted} = ANY (ARRAY[0, 1])`),
  uq_asset_month: uniqueIndex('uq_fixed_asset_depreciations_asset_month').on(table.assetId, table.month).where(sql`${table.isDeleted} = 0`),
  idx_asset: index('idx_fixed_asset_depreciations_asset_id').on(table.assetId),
  idx_run: index('idx_fixed_asset_depreciations_run_id').on(table.runId),
}));
