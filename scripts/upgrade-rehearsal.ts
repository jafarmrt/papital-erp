import '../src/lib/processTimezone.js';
import 'dotenv/config';
import fs from 'fs';
import { pool } from '../src/db/drizzle.js';
import { runMigrations } from '../src/db/migrator.js';
import {
  compareRehearsal, healthStatuses, isMissingFromSchema, isRehearsalDatabase, REHEARSAL_DATABASE_PREFIX, rehearsalErrorCause, rehearsalPassLine, snapshotBusinessData,
  type HealthStatus,
} from '../src/db/upgradeRehearsal.js';
import { NIGHTLY_VERIFY_STALE_HOURS, parseNightlyReport } from '../src/lib/system/nightlyVerify.js';
import { terminalLine } from '../src/lib/terminalText.js';
import { FinancialHealthService } from '../src/services/accounting/financialHealth.service.js';

/**
 * v8.0.88 (TD-367): مهاجرت‌های همین کد را روی رونوشت بازیابی‌شده داده اجرا و پیش و پس را مقایسه می‌کند.
 * فقط از `scripts/upgrade-rehearsal.sh` اجرا می‌شود (DATABASE_URL = پایگاه‌داده تمرین)؛ روی هر پایگاه‌داده دیگری رد می‌شود.
 * کد خروج: ۰ = ارتقا روی این داده امن است، ۱ = مهاجرت شکست خورد یا جمع‌ها عوض شدند، ۲ = پایگاه‌داده تمرین نیست.
 */

const SHOW = 40;

async function health(label: 'before the migrations' | 'after the migrations'): Promise<Map<string, HealthStatus> | null> {
  try {
    return healthStatuses(await FinancialHealthService.runHealthCheck());
  } catch (err: unknown) {
    if (label === 'before the migrations' && isMissingFromSchema(err)) {
      console.log('  - the financial health check runs only after the migrations: they add something it reads (normal, nothing is wrong)');
      return null;
    }
    console.log(`  ! financial health check ${label} not available: ${rehearsalErrorCause(err)}`);
    return null;
  }
}

/** The health check of last night's report (NIGHTLY_VERIFY_REPORT); null when there is none, it did not run or it is an old one */
function lastNightHealth(): Map<string, HealthStatus> | null {
  try {
    const report = parseNightlyReport(fs.readFileSync(process.env.NIGHTLY_VERIFY_REPORT ?? '', 'utf8'));
    const fresh = report !== null && Date.now() - Date.parse(report.finishedAt) < NIGHTLY_VERIFY_STALE_HOURS * 3_600_000;
    return fresh && report.health ? new Map(report.health.map(h => [h.id, { status: h.status, count: h.count }])) : null;
  } catch {
    return null;
  }
}

async function appliedMigrations(): Promise<number> {
  const r = await pool.query<{ n: string | null }>(
    `SELECT CASE WHEN to_regclass('drizzle.__drizzle_migrations') IS NULL THEN '0' ELSE (SELECT count(*)::text FROM drizzle.__drizzle_migrations) END AS n`,
  );
  return Number(r.rows[0]?.n ?? 0);
}

function list(title: string, lines: string[]): void {
  if (lines.length === 0) return;
  console.log(title);
  for (const line of lines.slice(0, SHOW)) console.log(terminalLine(`    ${line}`));
  if (lines.length > SHOW) console.log(`    … and ${lines.length - SHOW} more`);
}

async function main(): Promise<number> {
  const database = (await pool.query<{ db: string }>('SELECT current_database() AS db')).rows[0]?.db ?? '';
  if (!isRehearsalDatabase(database)) {
    console.error(`REFUSED: ${database} is not a restore-drill copy (${REHEARSAL_DATABASE_PREFIX}*); the rehearsal never migrates any other database`);
    return 2;
  }
  console.log(`Rehearsing the upgrade on ${database}`);
  const appliedBefore = await appliedMigrations();
  const before = await snapshotBusinessData(pool);
  const healthBefore = await health('before the migrations');

  const result = await runMigrations();
  for (const warning of result.warnings ?? []) console.log(terminalLine(`  ! ${warning}`));
  if (!result.success) {
    list('✗ migrations FAILED on this data: the service would stop at startup after this update', result.errors);
    return 1;
  }
  console.log(`  ✓ migrations: ${result.appliedCount - appliedBefore} applied (${appliedBefore} → ${result.appliedCount})`);

  const after = await snapshotBusinessData(pool);
  const healthAfter = await health('after the migrations');
  const findings = compareRehearsal(before, after, healthBefore, healthAfter, lastNightHealth());
  list('  Notes (none of them stops the update; health checks are explained in the ERP, in the financial health check of the accounting reports):', findings.notices);
  if (findings.problems.length > 0) {
    list(`✗ the migrations changed ${findings.problems.length} business total(s) or health check(s) (before → after):`, findings.problems);
    return 1;
  }
  console.log(rehearsalPassLine(findings));
  return 0;
}

main()
  .then(async code => {
    await pool.end();
    process.exit(code);
  })
  .catch(async (err: unknown) => {
    console.error(`REHEARSAL ERROR: ${rehearsalErrorCause(err)}`);
    await pool.end().catch(() => undefined);
    process.exit(1);
  });
