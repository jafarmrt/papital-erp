import { eq } from 'drizzle-orm';
import { fixedAssets } from '../../../db/schema.js';
import { ConflictError, ValidationError } from '../../../errors/customErrors.js';
import { addMonths, disposalResult, monthFirstDay, monthOfDay, type FixedAssetVoucherPart } from '../../../lib/accounting/fixedAssets.js';
import { logActivity } from '../../../lib/auditLogger.js';
import { fin, type FinancialDecimal } from '../../../lib/financialDecimal.js';
import { money } from '../../../lib/money.js';
import { idempotentTransaction } from '../../../middleware/idempotency.js';
import { jalaliMonthLabel } from '../../../utils/calendarDate.js';
import { formatPersianNumber } from '../../../utils/persianNumber.js';
import { assertRecordVersion } from '../../recordVersion.js';
import { AccountMappingService } from '../accountMapping.service.js';
import { assertPostingAccounts } from '../postingAccounts.js';
import { VoucherService } from '../voucher.service.js';
import type { AssetActor } from './assetGroups.js';
import { assetAudit, businessDay, faDay, lockAsset, postedMonths, voidAssetVoucher } from './assetRegister.js';
import { FIXED_ASSET_MODULE, checkAssetVouchers, releaseAssetVouchers, takeAssetVouchers } from './assetVouchers.js';
import { unpostedMonthsBefore } from './depreciation.js';

/**
 * v12 evaluation: «فروش یا کنار گذاشتن». The money of a sale is a receipt of the treasury on the asset account, as its payment
 * was; the voucher here takes the rest of the cost and the accumulated depreciation off their accounts, and what does not
 * cancel out is the profit or loss. The asset is depreciated up to the month before; that of the month itself counts when it
 * is already posted, and the profit or loss is that much less or more.
 */
export interface DisposalInput {
  kind: 'sale' | 'retired';
  date?: string;
  reason: string;
  vouchers?: FixedAssetVoucherPart[];
  version: number;
}

const rial = (value: FinancialDecimal) => `${formatPersianNumber(value.toNumber(), 4)} ریال`;

export async function disposeFixedAsset(id: number, input: DisposalInput, actor: AssetActor): Promise<{ id: number; result: number; voucherNumber: number | null }> {
  const reason = input.reason.trim();
  if (!reason) throw new ValidationError(input.kind === 'sale' ? 'بنویسید به چه کسی یا چرا فروخته شد.' : 'دلیل کنار گذاشتن را بنویسید.', undefined, 'FIXED_ASSET_REASON_REQUIRED');
  if (input.kind === 'sale' && !input.vouchers?.length) throw new ValidationError('دریافتی را که پول فروش در آن ثبت شده انتخاب کنید.', undefined, 'FIXED_ASSET_VOUCHER_REQUIRED');
  if (input.kind === 'retired' && input.vouchers?.length) throw new ValidationError('دارایی کنار گذاشته‌شده پول فروش ندارد؛ اگر فروخته شده، «فروش» را انتخاب کنید.', undefined, 'FIXED_ASSET_INVALID');
  const date = await businessDay(input.date, 'تاریخ');

  return idempotentTransaction(async tx => {
    const { asset, group } = await lockAsset(tx, id);
    assertRecordVersion(asset, input.version, `دارایی «${asset.name}»`);
    if (asset.status !== 'active') throw new ConflictError(`دارایی «${asset.name}» پیش‌تر از دفتر بیرون رفته است.`, undefined, 'FIXED_ASSET_DISPOSED');
    const earliest = asset.openingVoucherId ? monthFirstDay(asset.firstMonth) : asset.purchaseDate;
    if (date < earliest) throw new ValidationError(`تاریخ نمی‌تواند پیش از ${faDay(earliest)} باشد، که این دارایی وارد دفتر شد.`, { earliest }, 'FIXED_ASSET_DATE_TOO_EARLY');

    const month = monthOfDay(date);
    const posted = (await postedMonths(tx, [id])).get(id) ?? new Map<string, FinancialDecimal>();
    const later = [...posted.keys()].filter(m => m > month);
    if (later.length > 0) {
      throw new ConflictError(
        `استهلاک این دارایی برای ${later.map(jalaliMonthLabel).join('، ')} هم ثبت شده است، که پس از این تاریخ است. اول در «استهلاک ماهانه» سندها را از ${jalaliMonthLabel(later[0])} به بعد لغو کنید؛ پس از آن، استهلاک بقیهٔ دارایی‌ها با یک دکمه دوباره ساخته می‌شود.`,
        { months: later }, 'FIXED_ASSET_DEPRECIATED_LATER',
      );
    }
    const missing = await unpostedMonthsBefore(tx, asset, month);
    if (missing.length > 0) {
      throw new ConflictError(
        `استهلاک این دارایی تا پایان ${jalaliMonthLabel(addMonths(month, -1))} کامل نیست (${missing.map(jalaliMonthLabel).join('، ')}). اول در «استهلاک ماهانه» سندهای جامانده را بسازید.`,
        { months: missing }, 'FIXED_ASSET_DEPRECIATION_MISSING',
      );
    }

    const sale = await checkAssetVouchers(tx, group.assetAccountId, 'sale', input.vouchers ?? []);
    const cost = fin(asset.cost);
    const accumulated = [...posted.values()].reduce((sum, amount) => sum.add(amount), fin(asset.openingAccumulated));
    const result = disposalResult(cost, accumulated, sale.total);
    const title = `${input.kind === 'sale' ? 'فروش' : 'کنار گذاشتن'} دارایی ثابت «${asset.name}»`;
    const line = { currency: 'IRR', exchangeRate: 1, detailedType: 'none' };
    /** a positive amount is a debit, a negative one a credit */
    const row = (accountId: number, amount: FinancialDecimal, description: string) => ({
      ...line, accountId, debit: amount.isPositive() ? amount : 0, credit: amount.isNegative() ? amount.negate() : 0, description: `${title}، ${description}`,
    });
    const items: ReturnType<typeof row>[] = [];
    if (!accumulated.isZero()) items.push(row(group.accumulatedAccountId, accumulated, 'استهلاک انباشته'));
    const onAsset = sale.total.subtract(cost);
    if (!onAsset.isZero()) items.push(row(group.assetAccountId, onAsset, sale.total.isZero() ? 'بهای خرید' : 'بهای خرید پس از کم شدن پول فروش'));
    if (!result.isZero()) {
      const account = await AccountMappingService.resolveAccount(result.isPositive() ? 'assetDisposalGainAccountCode' : 'assetDisposalLossAccountCode', tx);
      if (!account) throw new ValidationError('سرفصل سود یا زیان فروش دارایی ثابت پیدا نشد؛ آن را در نگاشت حساب‌ها تعیین کنید.', undefined, 'FIXED_ASSET_ACCOUNT_MISSING');
      items.push(row(account.id, result.negate(), result.isPositive() ? 'سود' : 'زیان'));
    }
    let voucher: { id: number; voucherNumber: number | string } | null = null;
    if (items.length > 0) {
      await assertPostingAccounts(tx, items.map(i => i.accountId));
      voucher = await VoucherService.createJournalVoucher({
        date, voucherType: 'adjustment', status: 'draft', description: `${title}: ${reason}`,
        referenceModule: FIXED_ASSET_MODULE, referenceId: id, referenceNumber: `FA-${id}`,
        currency: 'IRR', userId: actor.userId, username: actor.username, items,
      }, tx);
    }
    await takeAssetVouchers(tx, { id, accountId: group.assetAccountId }, 'sale', sale);
    const disposal = {
      status: 'disposed', disposalDate: date, disposalKind: input.kind, disposalProceeds: money(sale.total), disposalAccumulated: money(accumulated),
      disposalReason: reason, disposalVoucherId: voucher?.id ?? null,
    };
    await tx.update(fixedAssets).set(disposal).where(eq(fixedAssets.id, id));
    await logActivity({
      tx, ...actor, action: 'UPDATE', entity: 'fixed_asset', entityId: String(id),
      description: `${title} در ${faDay(date)}${result.isZero() ? '' : result.isPositive() ? `، سود ${rial(result)}` : `، زیان ${rial(result.negate())}`}: ${reason}`,
      details: {
        before: assetAudit(asset),
        after: { ...assetAudit(asset), ...disposal, disposalProceeds: sale.total.toNumber(), disposalAccumulated: accumulated.toNumber() },
        vouchers: input.vouchers ?? [], result: result.toNumber(),
      },
    });
    return { id, result: result.toNumber(), voucherNumber: voucher ? Number(voucher.voucherNumber) : null };
  });
}

/** Puts a disposed asset back: its voucher goes, the receipt of the sale is free again, and its missing months are due again */
export async function undoFixedAssetDisposal(id: number, params: { reason: string; version: number }, actor: AssetActor): Promise<{ id: number }> {
  const reason = params.reason.trim();
  if (!reason) throw new ValidationError('دلیل برگرداندن را بنویسید.', undefined, 'FIXED_ASSET_REASON_REQUIRED');
  return idempotentTransaction(async tx => {
    const { asset } = await lockAsset(tx, id);
    assertRecordVersion(asset, params.version, `دارایی «${asset.name}»`);
    if (asset.status !== 'disposed' || !asset.disposalDate) throw new ConflictError(`دارایی «${asset.name}» در دفتر است و برگرداندن ندارد.`, undefined, 'FIXED_ASSET_NOT_DISPOSED');
    const voucherAction = asset.disposalVoucherId
      ? (await voidAssetVoucher(tx, asset.disposalVoucherId, asset.disposalDate, `برگرداندن دارایی ثابت «${asset.name}»: ${reason}`, actor)).action : null;
    await releaseAssetVouchers(tx, id, 'sale');
    await tx.update(fixedAssets).set({
      status: 'active', disposalDate: null, disposalKind: null, disposalProceeds: null, disposalAccumulated: null, disposalReason: '', disposalVoucherId: null,
    }).where(eq(fixedAssets.id, id));
    await logActivity({
      tx, ...actor, action: 'UPDATE', entity: 'fixed_asset', entityId: String(id),
      description: `برگرداندن دارایی ثابت «${asset.name}» که ${asset.disposalKind === 'sale' ? 'فروخته' : 'کنار گذاشته'} شده بود: ${reason}`,
      details: { before: { ...assetAudit(asset), disposalDate: asset.disposalDate, disposalVoucherId: asset.disposalVoucherId }, after: { ...assetAudit(asset), status: 'active' }, reason, voucherAction },
    });
    return { id };
  });
}
