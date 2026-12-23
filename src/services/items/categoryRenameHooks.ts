import type { Request } from 'express';
import type { DbExecutor } from '../../db/drizzle.js';
import type { CategoryRenameResult, CategoryRenameSitePlan } from '../../lib/items/categoryRename.js';

/**
 * v12 (full review fixes, package 6): what a category's rename does on the site. The items package does not import the
 * storefront (package boundary, decision ت۳ الف of phase 2); the composition root (`registerWorkflowDomainActions`)
 * registers the storefront's side, as it does for a document's CRM lead (`linkedLeadHooks.ts`).
 */
export interface CategoryRename { from: string; to: string }

/** What the caller holds of the shop's own keys (read by the route) */
export interface CategoryRenameCaller { seesShop: boolean; managesShop: boolean }

export interface CategoryRenameHooks {
  plan(executor: DbExecutor, rename: CategoryRename, caller: CategoryRenameCaller): Promise<CategoryRenameSitePlan | null>;
  /**
   * In the rename's own transaction: the site's rows are locked, then `moveItems` locks and moves the items (the order of
   * the other writers), then the site's rows take the new name
   */
  follow(req: Request, tx: DbExecutor, rename: CategoryRename, caller: CategoryRenameCaller, moveItems: () => Promise<void>): Promise<CategoryRenameResult['site']>;
  /** after the commit */
  committed(): void;
}

let hooks: CategoryRenameHooks | null = null;

export function registerCategoryRenameHooks(next: CategoryRenameHooks): void {
  hooks = next;
}

export const categoryRenameHooks = (): CategoryRenameHooks | null => hooks;
