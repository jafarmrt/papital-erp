import { and, asc, eq, inArray } from 'drizzle-orm';
import type { DbExecutor } from '../../../db/drizzle.js';
import { fixedAssetDepreciations, fixedAssetGroups, fixedAssets } from '../../../db/schema.js';
import { ConflictError, NotFoundError, ValidationError } from '../../../errors/customErrors.js';
import {
  FIXED_ASSET_BOOKS_START, addMonths, fixedAssetLifeProblem, fixedAssetMinCostProblem, lastDepreciationMonth, monthFirstDay, monthOfDay, monthsBeforeBooks,
  bookValueOf, usefulLifeText, type FixedAssetVoucherPart,
} from '../../../lib/accounting/fixedAssets.js';
import { logActivity } from '../../../lib/auditLogger.js';
import { businessTodayIsoDate } from '../../../lib/businessClock.js';
import { fin, type FinancialDecimal } from '../../../lib/financialDecimal.js';
import { LockHierarchyLevel, validateLockOrder } from '../../../lib/lockOrder.js';
import { money } from '../../../lib/money.js';
import { requireStorageDate } from '../../../lib/storageDate.js';
import { idempotentTransaction } from '../../../middleware/idempotency.js';
import { isoToJalaliDate, jalaliMonthLabel } from '../../../utils/calendarDate.js';
import { formatPersianNumber, toPersianDigits } from '../../../utils/persianNumber.js';
import { assertRecordVersion } from '../../recordVersion.js';
import { AccountMappingService } from '../accountMapping.service.js';
import { FiscalPeriodService } from '../fiscalPeriod.service.js';
import { assertPostingAccounts } from '../postingAccounts.js';
import { VoucherService } from '../voucher.service.js';
import type { AssetActor } from './assetGroups.js';
import { FIXED_ASSET_MODULE, checkAssetVouchers, releaseAssetVouchers, takeAssetVouchers } from './assetVouchers.js';
import { openingMonthOfBooks } from './bookMonths.js';

/**
 * v12 evaluation: registering a fixed asset. A new one names the vouchers that already hold its cost (`assetVouchers.ts`), so
 * nothing is posted again. One older than the books has no such voucher: its opening voucher, a draft like every automatic
 * one, debits the asset account with the cost, credits the accumulated depreciation with the figure of the years before, and
 * the opening capital with the rest.
 */
export type AssetRow = typeof fixedAssets.$inferSelect;
export type GroupRow = typeof fixedAssetGroups.$inferSelect;
const CURRENCY = 'IRR';
const rial = (value: FinancialDecimal) => `${formatPersianNumber(value.toNumber(), 4)} ریال`;
export const faDay = (iso: string): string => toPersianDigits(isoToJalaliDate(iso) || iso);

/** The asset under its row lock (level 60, beside the documents), and its group */
export async function lockAsset(tx: DbExecutor, id: number): Promise<{ asset: AssetRow; group: GroupRow }> {
  const [asset] = await tx.select().from(fixedAssets).where(and(eq(fixedAssets.id, id), eq(fixedAssets.isDeleted, 0))).for('update');
  if (!asset) throw new NotFoundError('دارایی ثابت پیدا نشد یا ثبتش لغو شده است.');
  const [group] = await tx.select().from(fixedAssetGroups).where(eq(fixedAssetGroups.id, asset.groupId));
  return { asset, group };
}

/** The live posted months of these assets */
export async function postedMonths(db: DbExecutor, assetIds: readonly number[]): Promise<Map<number, Map<string, FinancialDecimal>>> {
  const result = new Map<number, Map<string, FinancialDecimal>>(assetIds.map(id => [id, new Map()]));
  if (assetIds.length === 0) return result;
  const rows = await db.select({ assetId: fixedAssetDepreciations.assetId, month: fixedAssetDepreciations.month, amount: fixedAssetDepreciations.amount })
    .from(fixedAssetDepreciations)
    .where(and(inArray(fixedAssetDepreciations.assetId, [...assetIds]), eq(fixedAssetDepreciations.isDeleted, 0)))
    .orderBy(asc(fixedAssetDepreciations.month));
  for (const row of rows) result.get(row.assetId)?.set(row.month, fin(row.amount));
  return result;
}

export async function businessDay(value: string | undefined, label: string): Promise<string> {
  const today = await businessTodayIsoDate();
  const day = requireStorageDate(value, label) || today;
  if (day > today) throw new ValidationError(`${label} نمی‌تواند پس از امروز باشد.`, { value: day }, 'FIXED_ASSET_DATE_IN_FUTURE');
  return day;
}

export interface NewFixedAsset {
  name: string;
  note?: string;
  groupId: number;
  purchaseDate: string;
  usefulLifeMonths: number;
  /** the vouchers that hold the cost, of an asset bought in these books */
  vouchers?: FixedAssetVoucherPart[];
  /** of an asset older than the books */
  opening?: { cost: number | string; accumulated: number | string };
}

export async function registerFixedAsset(input: NewFixedAsset, actor: AssetActor): Promise<{ id: number; voucherNumber: number | null }> {
  const name = input.name.trim();
  if (!name) throw new ValidationError('نام دارایی را بنویسید.', undefined, 'FIXED_ASSET_INVALID');
  const lifeProblem = fixedAssetLifeProblem(input.usefulLifeMonths);
  if (lifeProblem) throw new ValidationError(lifeProblem, undefined, 'FIXED_ASSET_INVALID');
  const purchaseDate = await businessDay(input.purchaseDate, 'تاریخ خرید');
  const today = await businessTodayIsoDate();

  return idempotentTransaction(async tx => {
    validateLockOrder([
      { name: 'fixedAssetGroup', hierarchyLevel: LockHierarchyLevel.DOCUMENTS },
      { name: 'journalVoucher', hierarchyLevel: LockHierarchyLevel.JOURNAL_VOUCHERS },
    ]);
    const [group] = await tx.select().from(fixedAssetGroups).where(eq(fixedAssetGroups.id, input.groupId)).for('share');
    if (!group || group.isActive !== 1) throw new ValidationError('گروه دارایی پیدا نشد یا دیگر به کار نمی‌رود.', undefined, 'FIXED_ASSET_GROUP_INVALID');
    const shared = { name, note: (input.note ?? '').trim(), groupId: group.id, purchaseDate, usefulLifeMonths: input.usefulLifeMonths, registeredOn: today, createdById: actor.userId ?? null, createdByName: actor.userFullName || actor.username || '' };
    const assertDearEnough = (cost: FinancialDecimal) => {
      const problem = fixedAssetMinCostProblem(cost, group, rials => `${formatPersianNumber(rials, 4)} ریال`);
      if (problem) throw new ValidationError(problem, { minCost: fin(group.minCost).toNumber() }, 'FIXED_ASSET_BELOW_MIN_COST');
    };
    const insert = async (values: { cost: FinancialDecimal; openingAccumulated: FinancialDecimal; firstMonth: string }) => {
      const [row] = await tx.insert(fixedAssets).values({ ...shared, cost: money(values.cost), openingAccumulated: money(values.openingAccumulated), firstMonth: values.firstMonth }).returning();
      return row;
    };
    const audit = (row: AssetRow, how: string) => logActivity({
      tx, ...actor, action: 'CREATE', entity: 'fixed_asset', entityId: String(row.id),
      description: `ثبت دارایی ثابت «${name}» در گروه «${group.name}» به بهای ${rial(fin(row.cost))} (${how})`,
      details: { before: null, after: assetAudit(row), vouchers: input.vouchers ?? [] },
    });

    if (!input.opening) {
      if (purchaseDate < monthFirstDay(FIXED_ASSET_BOOKS_START)) {
        throw new ValidationError(`دارایی‌ای که پیش از ${faDay(monthFirstDay(FIXED_ASSET_BOOKS_START))} خریده شده «دارایی قدیمی» است؛ آن را با بها و استهلاک سال‌های قبل ثبت کنید.`, undefined, 'FIXED_ASSET_IS_OLD');
      }
      if (!input.vouchers?.length) throw new ValidationError('پرداختی را که این دارایی با آن خریده شده انتخاب کنید.', undefined, 'FIXED_ASSET_VOUCHER_REQUIRED');
      const checked = await checkAssetVouchers(tx, group.assetAccountId, 'purchase', input.vouchers);
      assertDearEnough(checked.total);
      const row = await insert({ cost: checked.total, openingAccumulated: fin(0), firstMonth: addMonths(monthOfDay(purchaseDate), 1) });
      await takeAssetVouchers(tx, { id: row.id, accountId: group.assetAccountId }, 'purchase', checked);
      await audit(row, 'وصل به سند خرید');
      return { id: row.id, voucherNumber: null };
    }

    const openingMonth = await openingMonthOfBooks(tx, today);
    const openingDay = monthFirstDay(openingMonth);
    if (purchaseDate >= openingDay) {
      throw new ValidationError(`«دارایی قدیمی» پیش از ${faDay(openingDay)} خریده شده است؛ خرید پس از آن را به پرداختش وصل کنید.`, { openingDay }, 'FIXED_ASSET_NOT_OLD');
    }
    const cost = fin(input.opening.cost).round(4);
    const accumulated = fin(input.opening.accumulated).round(4);
    if (!cost.isPositive()) throw new ValidationError('بهای خرید را بنویسید.', undefined, 'FIXED_ASSET_INVALID');
    assertDearEnough(cost);
    if (accumulated.isNegative() || accumulated.greaterThan(cost)) {
      throw new ValidationError('استهلاک سال‌های قبل از صفر تا خود بهای خرید است.', undefined, 'FIXED_ASSET_OPENING_INVALID');
    }
    if (monthsBeforeBooks(purchaseDate, input.usefulLifeMonths, openingMonth) >= input.usefulLifeMonths && !accumulated.equals(cost)) {
      throw new ValidationError(
        `عمر مفید این دارایی (${usefulLifeText(input.usefulLifeMonths)}) پیش از ${faDay(openingDay)} تمام شده است؛ استهلاک سال‌های قبل باید برابر بهای خرید باشد، یا عمر مفید بیشتری بنویسید.`,
        undefined, 'FIXED_ASSET_OPENING_INVALID',
      );
    }
    const capital = await AccountMappingService.getOpeningCapitalAccount(tx);
    if (!capital) throw new ValidationError('سرفصل «سرمایه اولیه» پیدا نشد؛ آن را در نگاشت حساب‌ها تعیین کنید.', undefined, 'FIXED_ASSET_ACCOUNT_MISSING');
    await assertPostingAccounts(tx, [group.assetAccountId, group.accumulatedAccountId, capital.id]);
    const row = await insert({ cost, openingAccumulated: accumulated, firstMonth: openingMonth });
    const bookValue = cost.subtract(accumulated);
    const title = `دارایی ثابت اول دوره: ${name}`;
    const line = { currency: CURRENCY, exchangeRate: 1, detailedType: 'none' };
    const voucher = await VoucherService.createJournalVoucher({
      date: openingDay, voucherType: 'opening', status: 'draft', description: title,
      referenceModule: FIXED_ASSET_MODULE, referenceId: row.id, referenceNumber: `FA-${row.id}`,
      currency: CURRENCY, userId: actor.userId, username: actor.username,
      items: [
        { ...line, accountId: group.assetAccountId, debit: cost, credit: 0, description: `${title}، بهای خرید ${faDay(purchaseDate)}` },
        ...(accumulated.isZero() ? [] : [{ ...line, accountId: group.accumulatedAccountId, debit: 0, credit: accumulated, description: `${title}، استهلاک تا پیش از ${faDay(openingDay)}` }]),
        ...(bookValue.isZero() ? [] : [{ ...line, accountId: capital.id, debit: 0, credit: bookValue, description: `${title}، ارزش باقی‌مانده` }]),
      ],
    }, tx);
    await tx.update(fixedAssets).set({ openingVoucherId: voucher.id }).where(eq(fixedAssets.id, row.id));
    await audit({ ...row, openingVoucherId: voucher.id }, `دارایی قدیمی، استهلاک سال‌های قبل ${rial(accumulated)}`);
    return { id: row.id, voucherNumber: Number(voucher.voucherNumber) };
  });
}

export const assetAudit = (row: AssetRow) => ({
  name: row.name, note: row.note, groupId: row.groupId, purchaseDate: row.purchaseDate, cost: fin(row.cost).toNumber(),
  openingAccumulated: fin(row.openingAccumulated).toNumber(), usefulLifeMonths: row.usefulLifeMonths, firstMonth: row.firstMonth,
  openingVoucherId: row.openingVoucherId, status: row.status,
});

/** The name, the note and the useful life. Another life changes the months still to come: what is posted stays as it is */
export async function updateFixedAsset(
  id: number, input: { name: string; note?: string; usefulLifeMonths: number; version: number }, actor: AssetActor,
): Promise<{ id: number }> {
  const name = input.name.trim();
  if (!name) throw new ValidationError('نام دارایی را بنویسید.', undefined, 'FIXED_ASSET_INVALID');
  const lifeProblem = fixedAssetLifeProblem(input.usefulLifeMonths);
  if (lifeProblem) throw new ValidationError(lifeProblem, undefined, 'FIXED_ASSET_INVALID');
  return idempotentTransaction(async tx => {
    const { asset } = await lockAsset(tx, id);
    assertRecordVersion(asset, input.version, `دارایی «${asset.name}»`);
    if (input.usefulLifeMonths !== asset.usefulLifeMonths) {
      if (asset.status !== 'active') throw new ConflictError('این دارایی از دفتر بیرون رفته است و عمر مفیدش عوض نمی‌شود.', undefined, 'FIXED_ASSET_DISPOSED');
      const posted = (await postedMonths(tx, [id])).get(id) ?? new Map<string, FinancialDecimal>();
      const lastPosted = [...posted.keys()].pop() ?? addMonths(asset.firstMonth, -1);
      // at least one month is left to take what is still in the books
      if (bookValueOf(asset, posted).isPositive() && lastDepreciationMonth(asset.purchaseDate, input.usefulLifeMonths) <= lastPosted) {
        throw new ValidationError(
          `استهلاک این دارایی تا پایان ${jalaliMonthLabel(lastPosted)} ثبت شده و هنوز ارزش دارد؛ عمر مفید باید از آن ماه بگذرد. برای عمر کوتاه‌تر اول سندهای استهلاک ماه‌های آخر را لغو کنید.`,
          { lastPosted }, 'FIXED_ASSET_LIFE_TOO_SHORT',
        );
      }
    }
    const values = { name, note: (input.note ?? '').trim(), usefulLifeMonths: input.usefulLifeMonths };
    await tx.update(fixedAssets).set(values).where(eq(fixedAssets.id, id));
    await logActivity({
      tx, ...actor, action: 'UPDATE', entity: 'fixed_asset', entityId: String(id),
      description: `ویرایش دارایی ثابت «${name}»${input.usefulLifeMonths === asset.usefulLifeMonths ? '' : `؛ عمر مفید از ${usefulLifeText(asset.usefulLifeMonths)} به ${usefulLifeText(input.usefulLifeMonths)}`}`,
      details: { before: assetAudit(asset), after: { ...assetAudit(asset), ...values } },
    });
    return { id };
  });
}

/** Takes back a registration made by mistake: nothing may stand on it. The payment stays and can be taken by another asset */
export async function unregisterFixedAsset(id: number, params: { reason: string; version: number }, actor: AssetActor): Promise<{ id: number }> {
  const reason = params.reason.trim();
  if (!reason) throw new ValidationError('دلیل لغو را بنویسید.', undefined, 'FIXED_ASSET_REASON_REQUIRED');
  return idempotentTransaction(async tx => {
    const { asset } = await lockAsset(tx, id);
    assertRecordVersion(asset, params.version, `دارایی «${asset.name}»`);
    if (asset.status !== 'active') {
      throw new ConflictError(`دارایی «${asset.name}» فروخته یا کنار گذاشته شده است؛ اول آن را برگردانید، بعد ثبتش را لغو کنید.`, undefined, 'FIXED_ASSET_DISPOSED');
    }
    const months = [...((await postedMonths(tx, [id])).get(id) ?? new Map<string, FinancialDecimal>()).keys()];
    if (months.length > 0) {
      throw new ConflictError(
        `استهلاک دارایی «${asset.name}» از ${jalaliMonthLabel(months[0])} تا ${jalaliMonthLabel(months[months.length - 1])} ثبت شده است. اول در زبانهٔ «استهلاک ماهانه» سندهای استهلاک را از ${jalaliMonthLabel(months[0])} به بعد لغو کنید، بعد ثبت دارایی را لغو کنید و استهلاک بقیه را دوباره بسازید.`,
        { months }, 'FIXED_ASSET_HAS_DEPRECIATION',
      );
    }
    const voucherAction = asset.openingVoucherId ? (await voidAssetVoucher(tx, asset.openingVoucherId, monthFirstDay(asset.firstMonth), `لغو ثبت دارایی ثابت «${asset.name}»: ${reason}`, actor)).action : null;
    await releaseAssetVouchers(tx, id, 'purchase');
    await tx.update(fixedAssets).set({ isDeleted: 1 }).where(eq(fixedAssets.id, id));
    await logActivity({
      tx, ...actor, action: 'DELETE', entity: 'fixed_asset', entityId: String(id),
      description: `لغو ثبت دارایی ثابت «${asset.name}»: ${reason}`,
      details: { before: assetAudit(asset), after: null, reason, voucherAction },
    });
    return { id };
  });
}

/** Takes a voucher of the assets out of the books: a draft is deleted, an approved one reversed on its own day while that day is open */
export async function voidAssetVoucher(tx: DbExecutor, voucherId: number, day: string, reason: string, actor: AssetActor) {
  const open = !(await FiscalPeriodService.isLocked(day, tx, { hold: true })) && !(await FiscalPeriodService.isClosed(day, tx));
  return VoucherService.voidSourceVoucher({ voucherId, date: open ? day : undefined, reason, userId: actor.userId, username: actor.username, externalTx: tx });
}
