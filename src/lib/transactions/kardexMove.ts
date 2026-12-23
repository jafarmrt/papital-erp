/**
 * What a Kardex row does, for every screen and file that lists the rows. v12: beside goods in and out, a row of type `value`
 * moves no goods: it carries the stock's share of a purchase price that was corrected after the receipt.
 */
export type KardexMoveKind = 'in' | 'out' | 'value';

export const KARDEX_MOVE_TITLES: Record<KardexMoveKind, string> = { in: 'ورود به انبار', out: 'خروج از انبار', value: 'اصلاح بها' };

export const kardexMoveKind = (type: string | null | undefined): KardexMoveKind =>
  (type === 'value' ? 'value' : type === 'in' || type === 'transfer_in' ? 'in' : 'out');

export const kardexMoveTitle = (type: string | null | undefined): string => KARDEX_MOVE_TITLES[kardexMoveKind(type)];
