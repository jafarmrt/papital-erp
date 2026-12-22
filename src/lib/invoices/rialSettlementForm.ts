import { fin } from '../financialDecimal';
import { foreignSettlementAmount, isSettlementRate, rialForSettlement } from '../treasury/foreignSettlement';

/**
 * v12: what the invoice settlement form works out when rials are paid for a foreign document. The rials are what the bank
 * moved, so a new rate never changes rials the user typed; the units come from them and the agreed rate.
 */

/** What the form shows and sends: the units of the rials typed, what of them sits on the document, and the rest on account */
export function rialSettlementUnits(rial: number, rate: string, remaining: number): { units: number; onDocument: number; onAccount: number } {
  const units = foreignSettlementAmount(rial, rate);
  const onDocument = units.greaterThan(remaining) ? fin(remaining).round(4) : units;
  return { units: units.toNumber(), onDocument: onDocument.toNumber(), onAccount: units.subtract(onDocument).toNumber() };
}

/** The rials field after a new rate: it follows the rate while it holds «all of what is left» or nothing, and stays once typed */
export function rialAfterRate(rial: string, oldRate: string, newRate: string, remaining: number): string {
  const followed = rial === '' || fin(rial).equals(rialForSettlement(remaining, oldRate));
  if (!followed) return rial;
  const next = rialForSettlement(remaining, newRate);
  return next.isPositive() ? next.toString() : '';
}

/** «تسویه کل مانده»: the rials from the rate when there is one, else the rate from the rials; null when neither is known */
export function settleAllWithRial(rial: number, rate: string, remaining: number): { rial: string; rate: string } | null {
  if (isSettlementRate(rate)) return { rial: rialForSettlement(remaining, rate).toString(), rate };
  if (rial > 0 && remaining > 0) return { rial: String(rial), rate: fin(rial).divide(remaining, 4).toString() };
  return null;
}
