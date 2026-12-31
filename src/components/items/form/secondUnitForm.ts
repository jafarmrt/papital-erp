import { ratioFrom, ratioReading, secondUnitOf } from '../../../lib/units/secondUnit';
import { sameUnit, standardUnitRate } from '../../../lib/units/standardUnits';
import type { ItemFormData } from './types';

type SecondUnitForm = Pick<ItemFormData, 'second_unit' | 'second_unit_count' | 'main_unit_larger'>;

export const NO_SECOND_UNIT: SecondUnitForm = { second_unit: '', second_unit_count: '', main_unit_larger: true };

/** The fields of the form for the second unit an item has: a carton of twelve is read «هر کارتن ۱۲ عدد», not a ratio of one twelfth */
export function secondUnitFormOf(item: { secondUnit?: string | null; secondUnitRatio?: number | null }): SecondUnitForm {
  const second = secondUnitOf(item);
  if (!second) return NO_SECOND_UNIT;
  const { mainIsLarger, count } = ratioReading(second.ratio);
  return { second_unit: second.unit, second_unit_count: count, main_unit_larger: mainIsLarger };
}

/** The fixed ratio of two standard units (gram and kilogram), which the form does not ask for */
export function knownRatio(form: Pick<ItemFormData, 'unit' | 'second_unit'>): number | null {
  return form.second_unit.trim() && !sameUnit(form.unit, form.second_unit) ? standardUnitRate(form.second_unit, form.unit) : null;
}

/** The ratio the save sends: how many second units one main unit holds; empty when it is not said yet */
export function secondUnitFormRatio(form: Pick<ItemFormData, 'unit' | 'second_unit' | 'second_unit_count' | 'main_unit_larger'>): string {
  const known = knownRatio(form);
  if (known !== null) return String(known);
  return form.second_unit.trim() && form.second_unit_count ? ratioFrom(form.second_unit_count, form.main_unit_larger) : '';
}
