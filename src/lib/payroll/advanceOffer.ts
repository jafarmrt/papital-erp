import { fin, type FinancialDecimal } from '../financialDecimal.js';

/**
 * v12, requests 13 and 22: the advance deduction a payslip starts with, `min(what the colleague owes, the payslip's net
 * before the advance)`, never below zero. The issue form and the month's list both read this one rule.
 */
export function advanceWithinNet(
  outstanding: number | string | FinancialDecimal,
  netBeforeAdvance: number | string | FinancialDecimal,
): FinancialDecimal {
  const owed = fin(outstanding).round(4);
  const net = fin(netBeforeAdvance).round(4);
  if (!owed.isPositive() || !net.isPositive()) return fin(0);
  return net.lessThan(owed) ? net : owed;
}
