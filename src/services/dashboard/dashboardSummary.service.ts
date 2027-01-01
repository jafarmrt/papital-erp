import { logger } from '../../middleware/logger.js';
import { DASHBOARD_SUMMARY_PARTS, type DashboardSummary, type DashboardSummaryPart } from '../../lib/reports/reportCharts.js';

/** reads one part of the summary; null means the user holds no key for it */
export type DashboardSummaryReaders = { [Part in DashboardSummaryPart]: () => Promise<DashboardSummary[Part]> };

/**
 * v12: the parts of «عددهای مهم» have nothing to do with each other, so one that cannot be read is named in `unread` and
 * never hides the others. When none could be read the first failure is the answer, as a page whose only read failed.
 */
export async function readDashboardSummary(readers: DashboardSummaryReaders): Promise<DashboardSummary> {
  const summary: DashboardSummary = { sales: null, money: null, receivables: null, unread: [] };
  const failures: unknown[] = [];
  const read = async <Part extends DashboardSummaryPart>(part: Part) => {
    try {
      summary[part] = await readers[part]();
    } catch (err) {
      logger.error(`[dashboard-summary] ${part} could not be read: ${err instanceof Error ? err.message : String(err)}`);
      failures.push(err);
      summary.unread.push(part);
    }
  };
  await Promise.all(DASHBOARD_SUMMARY_PARTS.map(part => read(part)));
  if (failures.length > 0 && DASHBOARD_SUMMARY_PARTS.every(part => summary[part] === null)) throw failures[0];
  return summary;
}
