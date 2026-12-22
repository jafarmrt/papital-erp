/**
 * v12 (full review fixes, package 6): what renaming a product category changes, for the server and «دسته‌بندی کالاها» in
 * the settings. The site part comes from the storefront through a hook (`categoryRenameHooks.ts`); null when nothing on
 * the site knows the category.
 */
export interface CategoryRenameSitePlan {
  /** the category's products on the site now */
  products: number;
  /** the sales of the category; a title only for a holder of the shop's keys */
  sales: Array<{ id: number; title: string }>;
  /** the menu places with a link to the category */
  menus: string[];
  /** the old address of the category's page will lead to the new one */
  address: boolean;
  /** a sale would come to cover more products than it does now, so the rename also needs `storefront.manage` */
  shopKeyNeeded: boolean;
  shopKeyMissing: boolean;
}

/** `GET /api/categories/:id/rename-plan?name=` */
export interface CategoryRenamePlan {
  from: string;
  to: string;
  /** live items that take the new name */
  items: number;
  site: CategoryRenameSitePlan | null;
}

/** What a rename did (`PUT /api/categories/:id`); null when the name stayed */
export interface CategoryRenameResult {
  movedItems: number;
  site: { sales: number; menus: string[]; redirected: boolean } | null;
}
