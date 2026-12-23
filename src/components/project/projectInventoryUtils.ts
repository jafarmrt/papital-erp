import type { ProjectInventoryControlSectionData, ProjectProductItem } from '../../types';
import { MATERIAL_UNITS } from '../../lib/pendingMaterials/materialRequestRules';
import type { MaterialAvailabilityView, MaterialRowInput } from '../../lib/projects/materialAvailability';

/** v10.0.143 (TD-1202): the same unit list as the keeper's approval window (`MATERIAL_UNITS`) */
export const COMMON_UNITS = MATERIAL_UNITS;

/**
 * درصد ردیف‌های موجود. v10.2.3 (TD-1290): با `availability` «موجود» وضعیت خودکار ثبت نهایی است، نه وضعیت ذخیره‌شده، و تا
 * ارقام کارساز نرسیده (در حال خواندن یا خطا) درصدی نیست (null). بی `availability` قاعدهٔ پیشین.
 */
export function calculateMaterialProgress(sections: ProjectInventoryControlSectionData[], products: ProjectProductItem[]): number;
export function calculateMaterialProgress(sections: ProjectInventoryControlSectionData[], products: ProjectProductItem[], availability: MaterialAvailabilityView): number | null;
export function calculateMaterialProgress(
  sections: ProjectInventoryControlSectionData[],
  products: ProjectProductItem[],
  availability?: MaterialAvailabilityView
): number | null {
  if (availability && availability.status !== 'ready') return null;
  const isAvailable = (row: (MaterialRowInput & { status?: string }) | undefined): boolean => {
    if (!row) return false;
    return availability ? availability.rowState(row).kind === 'available' : row.status === 'available';
  };
  let totalItems = 0;
  let fulfilledItems = 0;

  sections.forEach(sec => {
    if (sec.checkType === 'per_item' && sec.perItemResults) {
      products.forEach(prod => {
        const prodRes = sec.perItemResults?.[prod.id];
        let itemsToProcess: Array<MaterialRowInput & { status?: string }> = [];

        if (prodRes && Object.keys(prodRes).length > 0) {
          itemsToProcess = Object.values(prodRes);
        } else if (sec.itemsSchema && sec.itemsSchema.length > 0) {
          itemsToProcess = sec.itemsSchema.map(s => ({ itemCode: s.itemCode, name: s.name, unit: s.unit, status: 'available' }));
        }

        itemsToProcess.forEach(itemRes => {
          totalItems++;
          if (isAvailable(itemRes)) {
            fulfilledItems++;
          }
        });
      });
    } else if (sec.checkType === 'global' && sec.globalItems) {
      sec.globalItems.forEach(gItem => {
        totalItems++;
        if (isAvailable(gItem)) {
          fulfilledItems++;
        }
      });
    }
  });

  if (totalItems === 0) return 100;
  return Math.round((fulfilledItems / totalItems) * 100);
}
