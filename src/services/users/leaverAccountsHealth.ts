import { and, asc, eq, isNotNull, sql } from 'drizzle-orm';
import type { DbExecutor } from '../../db/drizzle.js';
import { personnel, users } from '../../db/schema.js';
import { businessTodayIsoDate } from '../../lib/businessClock.js';
import { TERMINATED_EMPLOYMENT_STATUS, employmentIsOver } from '../../lib/personnel/employmentEnd.js';
import type { HealthCheckTestResult } from '../../types/accounting.types.js';
import { isoToJalaliDate } from '../../utils/calendarDate.js';
import { toPersianDigits } from '../../utils/persianNumber.js';

export interface LeaverAccountRow { id: number; username: string; fullName: string | null; personnelName: string | null; endDate: string | null }

const MAX_LISTED = 200;

/**
 * Live accounts of people whose employment is over (full review, package 1; `employmentIsOver`), deleted files included; an
 * account that also belongs to a person still working is left out. Read only: closing one is the user's decision.
 */
export async function findOpenLeaverAccounts(db: DbExecutor): Promise<LeaverAccountRow[]> {
  const today = await businessTodayIsoDate();
  const rows = await db.select({
    id: users.id, username: users.username, fullName: users.fullName, personnelName: personnel.fullName,
    employmentStatus: personnel.employmentStatus, endDate: personnel.endDate, fileDeleted: personnel.isDeleted,
  })
    .from(personnel)
    .innerJoin(users, eq(users.id, personnel.userId))
    .where(and(isNotNull(personnel.userId), eq(users.isDeleted, 0),
      sql`(${personnel.isDeleted} = 0 OR btrim(coalesce(${personnel.employmentStatus}, '')) = ${TERMINATED_EMPLOYMENT_STATUS})`))
    .orderBy(asc(users.id), asc(personnel.id));
  const working = new Set(rows.filter(r => r.fileDeleted === 0 && !employmentIsOver(r, today)).map(r => r.id));
  const left = rows.filter(r => !working.has(r.id) && employmentIsOver(r, today));
  // one line for each account: its last file
  return [...new Map(left.map(({ id, username, fullName, personnelName, endDate }) => [id, { id, username, fullName, personnelName, endDate }])).values()];
}

export function buildLeaverAccountsHealthTest(rows: LeaverAccountRow[]): HealthCheckTestResult {
  const count = rows.length;
  return {
    id: 'leaver_open_accounts',
    category: 'system',
    title: 'حساب ورود باز پس از پایان همکاری',
    description: 'پرسنلی که وضعیتش «قطع همکاری» است و تاریخ پایان کارش رسیده، ولی حساب کاربری وصل به او هنوز باز است و می‌تواند وارد شود',
    status: count > 0 ? 'warning' : 'healthy',
    scoreImpact: -Math.min(5, count),
    count,
    message: count > 0
      ? `همکاری ${toPersianDigits(count)} نفر پایان یافته و حساب ورودشان باز است. اگر دیگر نباید وارد شوند، در فرم همان پرسنل «حساب ورود … هم بسته شود» را تیک بزنید و ذخیره کنید، یا حساب را از بخش کاربران حذف کنید.`
      : 'هیچ کسی پس از پایان همکاری حساب ورود باز ندارد.',
    items: rows.slice(0, MAX_LISTED).map(r => ({
      id: r.id,
      code: r.username,
      title: r.personnelName || r.fullName || r.username,
      subtitle: `نام کاربری: ${r.username}`,
      details: r.endDate ? `پایان همکاری: ${toPersianDigits(isoToJalaliDate(r.endDate))}` : 'پایان همکاری: بی تاریخ',
    })),
    metrics: { openLeaverAccounts: count },
  };
}
