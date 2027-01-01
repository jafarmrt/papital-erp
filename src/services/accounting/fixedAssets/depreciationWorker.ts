import { ADVISORY_LOCK_KEYS, withAdvisoryLock } from '../../../lib/advisoryLock.js';
import { logger } from '../../../middleware/logger.js';
import { makeAutomaticDepreciation } from './depreciation.js';

const DEPRECIATION_INTERVAL_MS = 30 * 60_000;

/** v12 evaluation: the timer `server.ts` starts and stops; it makes the draft depreciation voucher of the month just ended */
export class DepreciationWorker {
  private static timer: ReturnType<typeof setInterval> | null = null;

  static async runExclusive(): Promise<{ month: string; voucherNumber: number } | null> {
    const outcome = await withAdvisoryLock(ADVISORY_LOCK_KEYS.DEPRECIATION, () => makeAutomaticDepreciation());
    return outcome.acquired ? outcome.result : null;
  }

  static start(intervalMs: number = DEPRECIATION_INTERVAL_MS): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.runExclusive()
        .then(made => { if (made) logger.info(`[Depreciation] draft voucher ${made.voucherNumber} made for ${made.month}`); })
        .catch((err: unknown) => logger.error(`[Depreciation] run failed: ${err instanceof Error ? err.message : String(err)}`));
    }, intervalMs);
    this.timer.unref?.();
  }

  static stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}
