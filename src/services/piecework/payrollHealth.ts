import type { HealthCheckTestResult } from '../../types.js';
import { buildSharedDaysHealthTest, buildStatutoryMonthHealthTest, findSharedPayslipDays, findStatutoryMonthGaps } from './payrollMonthHealth.js';
import { buildPayrollVoucherHealthTest, findPayrollVoucherMismatches } from './payrollVoucherHealth.js';

/** The payslip tests of the financial health check: read-only lists, nothing is rewritten */
export async function payrollHealthTests(): Promise<HealthCheckTestResult[]> {
  return [
    buildPayrollVoucherHealthTest(await findPayrollVoucherMismatches()),
    buildSharedDaysHealthTest(await findSharedPayslipDays()),
    buildStatutoryMonthHealthTest(await findStatutoryMonthGaps()),
  ];
}
