import React, { useState, useId } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { FolderTree, ShoppingBag, Copy, Check, RefreshCw, Key, ShieldCheck, Database, FileText } from 'lucide-react';
import { toast } from 'react-hot-toast';
import { errorMessageOf, formatPersianDateTime, formatPersianDate, formatPersianNumber, formatPersianCode } from '../../utils';
import { WcOrderLogStatusBadge } from './WcOrderLogStatusBadge';
import { ShopWarehouseSelect } from './ShopWarehouseSelect';
import { WcListEmptyRow } from './WcListEmptyRow';
import { WcCatalogPanel } from './WcCatalogPanel';
import { BULK_PUSH_OPEN_ORDERS_NOTE } from '../../lib/woocommerce/wcAutoPush';
import type { WarehouseItem } from '../../hooks/queries/useSettingsQueries';
import { copyToClipboard } from '../../utils/clipboard';
import { DecimalInput } from '../common/DecimalInput';
import { WC_ORDERS_KEY, useWcOrderLogsQuery, useWcSyncedOrdersQuery } from '../../hooks/queries/useWooCatalogQueries';
import { useOpeningRead } from '../../hooks/queries/readOnEveryOpening';

interface WooCommerceTabProps {
  wcStoreUrl: string;
  setWcStoreUrl: (v: string) => void;
  wcConsumerKey: string;
  setWcConsumerKey: (v: string) => void;
  wcConsumerSecret: string;
  setWcConsumerSecret: (v: string) => void;
  wcWebhookSecret: string;
  setWcWebhookSecret: (v: string) => void;
  wcShopWarehouse: string;
  setWcShopWarehouse: (v: string) => void;
  warehouses: WarehouseItem[];
  handleSaveSettings: () => void;
  isSaving: boolean;
  handleTestWcConnection: () => void;
  isTestingWc: boolean;
  manualOrderId: string;
  setManualOrderId: (v: string) => void;
  isSyncingManualOrder: boolean;
  handleSyncManualOrder: (e: React.FormEvent) => void;
  handleSyncAllStocks: () => void;
  isSyncingAllStocks: boolean;
  /** v9.0.131 (TD-668): هر بخش فقط برای کسی که API آن را می‌پذیرد فعال است (پیش‌فرض: همه، برای مدیر سیستم) */
  access?: WooCommerceTabAccess;
}

export interface WooCommerceTabAccess {
  /** آدرس سایت و کلیدها: فقط مدیر سیستم (کلیدهای مدیر سیستم در `src/lib/settings/settingKeyAccess.ts`) */
  connection: boolean;
  /** انبار فروشگاه اینترنتی: `settings.manage` */
  shopWarehouse: boolean;
  /** آزمون اتصال و همگام‌سازی: `woocommerce.manage` */
  sync: boolean;
}

const FULL_ACCESS: WooCommerceTabAccess = { connection: true, shopWarehouse: true, sync: true };
const NO_ROWS: unknown[] = [];
const listError = (error: unknown) => (error ? errorMessageOf(error) || 'خواندن فهرست از سرور ممکن نشد.' : '');

export const WooCommerceTab: React.FC<WooCommerceTabProps> = ({
  wcStoreUrl,
  setWcStoreUrl,
  wcConsumerKey,
  setWcConsumerKey,
  wcConsumerSecret,
  setWcConsumerSecret,
  wcWebhookSecret,
  setWcWebhookSecret,
  wcShopWarehouse,
  setWcShopWarehouse,
  warehouses,
  handleSaveSettings,
  isSaving,
  handleTestWcConnection,
  isTestingWc,
  manualOrderId,
  setManualOrderId,
  isSyncingManualOrder,
  handleSyncManualOrder,
  handleSyncAllStocks,
  isSyncingAllStocks,
  access = FULL_ACCESS,
}) => {
  const fieldId = useId();
  const showTechnical = access.connection || access.shopWarehouse || access.sync;
  const [copiedWebhook, setCopiedWebhook] = useState(false);
  // v10.0.227 (OBS-PR-17): فهرست سفارش‌ها و گزارش ووکامرس فقط وقتی این زبانه باز می‌شود خوانده می‌شوند
  // 10.3 (ARCH review finding 3, part 13): through the shared cache, again on each opening; a failed read stays in its
  // table (v9.0.334, TD-730) instead of «no orders yet»
  const queryClient = useQueryClient();
  const ordersRead = useOpeningRead(useWcSyncedOrdersQuery(), true);
  const logsRead = useOpeningRead(useWcOrderLogsQuery(), true);
  const syncedWcOrders: any[] = ordersRead.data ?? NO_ROWS;
  const wcOrderLogs: any[] = logsRead.data ?? NO_ROWS;
  const syncedWcOrdersError = listError(ordersRead.error);
  const wcOrderLogsError = listError(logsRead.error);
  const [activeLogSubTab, setActiveLogSubTab] = useState<'audit_logs' | 'invoices'>('audit_logs');

  // Generate public webhook URL
  const origin = window.location.origin.replace('ais-dev-', 'ais-pre-');
  const webhookUrl = `${origin}/api/woocommerce/webhook/order`;

  const handleCopyWebhook = () => {
    void copyToClipboard(webhookUrl).then(ok => {
      if (!ok) { toast.error('کپی نشد. نشانی را دستی انتخاب و کپی کنید.'); return; }
      setCopiedWebhook(true);
      toast.success('نشانی وب‌هوک کپی شد');
      setTimeout(() => setCopiedWebhook(false), 2500);
    });
  };

  return (
    <div className="bg-white border border-slate-200 rounded-xl shadow-xs p-6 max-w-4xl mx-auto space-y-8 font-farsi">
      {/* v11 6.3p (U18): the store address, keys and webhook are shown only to whoever may change or test them; a
          holder of woocommerce.view alone sees the catalog and the order logs */}
      {showTechnical ? (
        <>
        {/* SECTION 1: Store Credentials */}
        <div>
          <h3 className="font-bold border-b border-slate-200 pb-3 mb-6 text-slate-800 text-base flex items-center gap-2">
            <FolderTree size={18} className="text-blue-600" />
            تنظیمات اتصال به فروشگاه ووکامرس (<bdi>WooCommerce REST API</bdi>)
          </h3>
          <p className="text-sm text-slate-500 mb-6 leading-relaxed">
            برای اتصال سامانه به فروشگاه وردپرسی، نشانی سایت و کلیدهای دسترسی (<bdi>Consumer Key</bdi> و <bdi>Consumer Secret</bdi>) را که از مسیر{' '}
            <strong>ووکامرس &gt; پیکربندی &gt; پیشرفته &gt; واسط برنامه‌نویسی (REST API)</strong> دریافت کرده‌اید وارد کنید.
          </p>

          {!access.connection && (
            <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 mb-4">نشانی سایت و کلیدهای دسترسی را فقط مدیر سامانه تغییر می‌دهد.</p>
          )}
          <fieldset disabled={!access.connection} className="grid md:grid-cols-2 gap-6 mb-6">
            <div className="md:col-span-2">
              <label htmlFor={`${fieldId}-wc-store-url`} className="block text-sm font-medium mb-1 text-slate-700">نشانی سایت</label>
              <input
                id={`${fieldId}-wc-store-url`}
                type="url"
                value={wcStoreUrl}
                onChange={(e) => setWcStoreUrl(e.target.value)}
                className="w-full border rounded-lg px-3 py-2 bg-slate-50 border-slate-300 text-sm focus:ring-2 focus:ring-blue-500/50 outline-none text-left"
                placeholder="https://yoursite.com"
                dir="ltr"
              />
              <p className="text-xs text-slate-500 mt-1">نشانی اصلی سایت، بدون / در انتها.</p>
            </div>

            <div>
              <label htmlFor={`${fieldId}-wc-consumer-key`} className="block text-sm font-medium mb-1 text-slate-700">کلید مشتری (<bdi>Consumer Key</bdi>)</label>
              <input
                id={`${fieldId}-wc-consumer-key`}
                type="password"
                value={wcConsumerKey}
                onChange={(e) => setWcConsumerKey(e.target.value)}
                className="w-full border rounded-lg px-3 py-2 bg-slate-50 border-slate-300 text-sm focus:ring-2 focus:ring-blue-500/50 outline-none font-mono text-left"
                placeholder="ck_..."
                dir="ltr"
              />
            </div>

            <div>
              <label htmlFor={`${fieldId}-wc-consumer-secret`} className="block text-sm font-medium mb-1 text-slate-700">رمز مشتری (<bdi>Consumer Secret</bdi>)</label>
              <input
                id={`${fieldId}-wc-consumer-secret`}
                type="password"
                value={wcConsumerSecret}
                onChange={(e) => setWcConsumerSecret(e.target.value)}
                className="w-full border rounded-lg px-3 py-2 bg-slate-50 border-slate-300 text-sm focus:ring-2 focus:ring-blue-500/50 outline-none font-mono text-left"
                placeholder="cs_..."
                dir="ltr"
              />
            </div>
          </fieldset>

          <div className="flex justify-end gap-3 pt-4 border-t border-slate-100 mb-8">
            {access.sync && (
            <button
              onClick={handleTestWcConnection}
              disabled={isTestingWc || isSaving}
              className="bg-slate-100 hover:bg-slate-200 text-slate-700 px-6 py-2.5 rounded-lg text-sm font-medium transition-colors shadow-sm border border-slate-200 disabled:opacity-50 flex items-center gap-2"
            >
              {isTestingWc ? (
                <div className="w-4 h-4 border-2 border-slate-400 border-t-transparent rounded-full animate-spin"></div>
              ) : (
                <div className="w-4 h-4 flex items-center justify-center">🌐</div>
              )}
              آزمایش اتصال به سایت
            </button>
            )}
            {(access.connection || access.shopWarehouse) && (
            <button
              onClick={handleSaveSettings}
              disabled={isSaving || isTestingWc}
              className="bg-blue-600 hover:bg-blue-700 text-white px-6 py-2.5 rounded-lg text-sm font-medium transition-colors shadow-sm disabled:opacity-50"
            >
              {isSaving ? 'در حال ذخیره…' : 'ذخیره تنظیمات ووکامرس'}
            </button>
            )}
          </div>
        </div>

        {/* SECTION 2: Webhook & Security HMAC */}
        <div className="bg-blue-50/60 border border-blue-200 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between border-b border-blue-200/80 pb-3">
            <div className="font-bold text-blue-950 text-sm flex items-center gap-2">
              <ShoppingBag size={18} className="text-blue-600" />
              همگام‌سازی دوطرفه خودکار و امنیت وب‌هوک (<bdi>HMAC SHA-256</bdi>)
            </div>
            <span className="bg-blue-100 text-blue-800 text-[11px] font-semibold px-2.5 py-0.5 rounded-full flex items-center gap-1">
              <ShieldCheck size={12} />
              امضا و جلوگیری از ثبت دوباره
            </span>
          </div>

          <p className="text-xs text-blue-900 leading-relaxed">
            جهت ثبت خودکار فاکتور فروش و کسر از موجودی انبار به محض خرید مشتری در سایت، نشانی وب‌هوک زیر را در ووکامرس وارد کنید:
          </p>

          <div className="flex items-center gap-2 bg-white border border-blue-200 rounded-lg p-2">
            <input aria-label="نشانی وب‌هوک"
              type="text"
              readOnly
              value={webhookUrl}
              className="w-full text-xs font-mono text-slate-700 bg-transparent outline-none dir-ltr"
            />
            <button
              onClick={handleCopyWebhook}
              className="bg-blue-600 hover:bg-blue-700 text-white text-xs px-3 py-1.5 rounded flex items-center gap-1.5 transition-colors shrink-0 font-medium"
            >
              {copiedWebhook ? <Check size={14} /> : <Copy size={14} />}
              {copiedWebhook ? 'کپی شد' : 'کپی نشانی وب‌هوک'}
            </button>
          </div>

          {/* HMAC Secret Config */}
          <fieldset disabled={!access.connection} className="bg-white/90 border border-blue-200 rounded-lg p-3 space-y-2">
            <label htmlFor={`${fieldId}-wc-webhook-secret`} className="block text-xs font-bold text-blue-950 flex items-center gap-1.5">
              <Key size={14} className="text-amber-600" />
              کلید محرمانه امضای وب‌هوک (<bdi>Secret</bdi>)
            </label>
            <input
              id={`${fieldId}-wc-webhook-secret`}
              type="password"
              autoComplete="new-password"
              value={wcWebhookSecret}
              onChange={(e) => setWcWebhookSecret(e.target.value)}
              className="w-full border border-slate-300 rounded px-3 py-1.5 text-xs font-mono bg-slate-50 text-left outline-none focus:ring-1 focus:ring-blue-500"
              placeholder="کد محرمانه‌ای که در ووکامرس برای این وب‌هوک ساخته‌اید"
              dir="ltr"
            />
            <p className="text-[11px] text-slate-500 leading-normal">
              سفارش‌ها فقط با این کلید پردازش می‌شوند: امضای هر وب‌هوک دریافتی (<bdi>HMAC SHA-256</bdi>) با آن بررسی می‌شود.
            </p>
          </fieldset>

          <fieldset disabled={!access.shopWarehouse}>
            <ShopWarehouseSelect value={wcShopWarehouse} onChange={setWcShopWarehouse} warehouses={warehouses} />
          </fieldset>

          <div className="bg-white/80 rounded-lg p-3 text-xs text-blue-900 space-y-1.5 border border-blue-100">
            <div className="font-semibold text-blue-950 mb-1">📋 مراحل ثبت وب‌هوک در ووکامرس:</div>
            <ol className="list-decimal list-inside space-y-1 leading-relaxed text-blue-800">
              <li>در پیشخوان وردپرس به مسیر <strong>ووکامرس &gt; پیکربندی &gt; پیشرفته &gt; وب‌هوک‌ها (Webhooks)</strong> بروید.</li>
              <li>روی دکمه <strong>«افزودن وب‌هوک»</strong> کلیک کنید.</li>
              <li><strong>نام:</strong> دلخواه (مثلاً: <code>همگام‌سازی فاکتور انبار</code>)، <strong>وضعیت:</strong> <code>فعال (Active)</code>.</li>
              <li><strong>موضوع (Topic):</strong> حتماً <code>سفارش به‌روزرسانی شد (Order Updated)</code> را انتخاب کنید؛ فاکتور فقط پس از پرداخت (وضعیت «در حال انجام» یا «تکمیل‌شده») صادر و با لغو سفارش ابطال می‌شود و این تغییر وضعیت‌ها فقط با این موضوع ارسال می‌شوند. افزودن وب‌هوک جداگانه برای <code>سفارش ایجاد شد</code> اختیاری است.</li>
              <li><strong>نشانی تحویل (Delivery URL):</strong> نشانی وب‌هوک را که در بالا کپی کردید بچسبانید.</li>
              <li><strong>کد محرمانه (Secret):</strong> همان کدی را که در کادر بالا وارد کردید بگذارید؛ بدون این کد سفارش‌ها پردازش نمی‌شوند.</li>
            </ol>
          </div>
        </div>

        </>
      ) : (
        <p className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
          تنظیمات فنی اتصال فروشگاه (نشانی سایت، کلیدها و وب‌هوک) فقط برای مدیر سامانه و دارنده «تنظیمات اتصال و همگام‌سازی دستی» است. همگام‌سازی کالاها و سوابق سفارش‌ها در ادامه آمده است.
        </p>
      )}

      <WcCatalogPanel canManage={access.sync} stockPushRunning={isSyncingAllStocks} />

      {/* SECTION 3: Bulk Stock Sync & Manual Order Sync */}
      {access.sync && (
      <div className="grid md:grid-cols-2 gap-6">
        {/* Bulk Sync */}
        <div className="bg-emerald-50/70 border border-emerald-200 rounded-xl p-5 space-y-3">
          <div className="font-bold text-emerald-950 text-sm flex items-center gap-2">
            <Database size={17} className="text-emerald-600" />
            همگام‌سازی دسته‌ای موجودی کل کالاها
          </div>
          <p className="text-xs text-emerald-900 leading-relaxed">
            موجودی همه کالاهای وصل به محصولات سایت، گروهی و صدتایی، به فروشگاه برخط ووکامرس فرستاده می‌شود:
          </p>
          <p className="text-xs text-emerald-900 leading-relaxed">
            {BULK_PUSH_OPEN_ORDERS_NOTE}
          </p>
          <button
            onClick={handleSyncAllStocks}
            disabled={isSyncingAllStocks || isSaving}
            className="w-full bg-emerald-700 hover:bg-emerald-800 text-white font-medium py-2.5 px-4 rounded-lg text-xs shadow-xs transition-colors flex items-center justify-center gap-2 disabled:opacity-50"
          >
            {isSyncingAllStocks ? (
              <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin"></div>
            ) : (
              <RefreshCw size={14} />
            )}
            {isSyncingAllStocks ? 'در حال ارسال موجودی همه کالاها…' : 'همگام‌سازی موجودی کل کالاها با سایت'}
          </button>
        </div>

        {/* Manual Order Sync */}
        <div className="bg-slate-50 border border-slate-200 rounded-xl p-5 space-y-3">
          <div className="font-bold text-slate-800 text-sm flex items-center gap-2">
            <RefreshCw size={16} className="text-blue-600" />
            دریافت دستی سفارش با شماره سفارش
          </div>
          <p className="text-xs text-slate-600 leading-relaxed">
            جهت دریافت دستی یک سفارش و صدور فاکتور فروش، شماره سفارش ووکامرس را وارد کنید:
          </p>
          <form onSubmit={handleSyncManualOrder} className="flex gap-2">
            <DecimalInput
              value={manualOrderId}
              grouped={false}
              onValueChange={(v) => setManualOrderId(v)}
              placeholder="شماره سفارش (مثلاً ۱۰۴۲)"
              className="flex-1 border border-slate-300 rounded-lg px-3 py-2 text-xs bg-white focus:ring-2 focus:ring-blue-500 outline-none"
            />
            <button
              type="submit"
              disabled={isSyncingManualOrder || !manualOrderId.trim()}
              className="bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 rounded-lg text-xs font-medium transition-colors disabled:opacity-50 flex items-center gap-1.5 shrink-0"
            >
              {isSyncingManualOrder ? (
                <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin"></div>
              ) : null}
              صدور فاکتور
            </button>
          </form>
        </div>
      </div>
      )}

      {/* SECTION 4: Audit Logs & Synced Orders Table */}
      <div className="border border-slate-200 rounded-xl overflow-hidden">
        {/* Sub-tabs header */}
        <div className="bg-slate-100/90 px-4 py-3 border-b border-slate-200 flex flex-wrap justify-between items-center gap-3">
          <div className="flex items-center gap-2">
            <button
              onClick={() => setActiveLogSubTab('audit_logs')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors flex items-center gap-1.5 ${
                activeLogSubTab === 'audit_logs'
                  ? 'bg-blue-600 text-white shadow-xs'
                  : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-50'
              }`}
            >
              <FileText size={14} />
              سوابق ممیزی سفارشات ({formatPersianNumber(wcOrderLogs.length)})
            </button>
            <button
              onClick={() => setActiveLogSubTab('invoices')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors flex items-center gap-1.5 ${
                activeLogSubTab === 'invoices'
                  ? 'bg-blue-600 text-white shadow-xs'
                  : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-50'
              }`}
            >
              <ShoppingBag size={14} />
              فاکتورهای صادرشده ({formatPersianNumber(syncedWcOrders.length)})
            </button>
          </div>

          <button
            onClick={() => void queryClient.invalidateQueries({ queryKey: WC_ORDERS_KEY })}
            className="text-xs text-blue-600 hover:text-blue-800 font-medium flex items-center gap-1 bg-white px-2.5 py-1 rounded border border-slate-200 shadow-2xs"
          >
            <RefreshCw size={12} />
            به‌روزرسانی جدول
          </button>
        </div>

        <div className="overflow-x-auto">
          {activeLogSubTab === 'audit_logs' ? (
            <table className="w-full text-right text-xs">
              <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="p-3 font-semibold">کد سفارش ووکامرس</th>
                  <th className="p-3 font-semibold">وضعیت پردازش</th>
                  <th className="p-3 font-semibold">نام خریدار</th>
                  <th className="p-3 font-semibold">فاکتور صادرشده در سامانه</th>
                  <th className="p-3 font-semibold">زمان به‌روزرسانی</th>
                  <th className="p-3 font-semibold">جزئیات / خطا</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-slate-700">
                {wcOrderLogs.length === 0 ? (
                  <WcListEmptyRow colSpan={6} error={wcOrderLogsError} emptyText="هنوز هیچ سفارشی از ووکامرس پردازش نشده است." />
                ) : (
                  wcOrderLogs.map((log: any, idx: number) => (
                    <tr key={`wc-log-${log.id || idx}-${idx}`} className="hover:bg-slate-50/80">
                      <td className="p-3 font-mono font-bold text-slate-800 dir-ltr text-right">#{formatPersianCode(log.wcOrderId)}</td>
                      <td className="p-3">
                        <WcOrderLogStatusBadge status={String(log.status || '')} />
                      </td>
                      <td className="p-3 font-medium">
                        {log.buyerName || 'خریدار برخط'}
                      </td>
                      <td className="p-3 font-mono font-bold text-blue-600 dir-ltr text-right">
                        {log.erpDocumentId ? `#${formatPersianCode(log.erpDocumentId)}` : '—'}
                      </td>
                      <td className="p-3 text-slate-500 font-mono text-[11px]">
                        {(log.updatedAt || log.createdAt) ? formatPersianDateTime(log.updatedAt || log.createdAt) : '—'}
                      </td>
                      <td className="p-3 text-slate-600 max-w-xs truncate" title={log.errorMessage || ''}>
                        {log.errorMessage ? (
                          <span className={`${log.status === 'failed' ? 'text-rose-600' : 'text-slate-600'} text-[11px]`}>{log.errorMessage}</span>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          ) : (
            <table className="w-full text-right text-xs">
              <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="p-3 font-semibold">شماره فاکتور در سامانه</th>
                  <th className="p-3 font-semibold">توضیحات و شماره سفارش</th>
                  <th className="p-3 font-semibold">نام خریدار</th>
                  <th className="p-3 font-semibold">تاریخ ثبت</th>
                  <th className="p-3 font-semibold text-center">وضعیت</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-slate-700">
                {syncedWcOrders.length === 0 ? (
                  <WcListEmptyRow colSpan={5} error={syncedWcOrdersError} emptyText="هنوز هیچ سفارشی از ووکامرس ثبت نشده است." />
                ) : (
                  syncedWcOrders.map((doc: any, idx: number) => (
                    <tr key={`wc-doc-${doc.id || idx}-${idx}`} className="hover:bg-slate-50/80">
                      <td className="p-3 font-bold text-blue-600 dir-ltr text-right">#{formatPersianCode(doc.refNumber)}</td>
                      <td className="p-3 font-medium">{doc.notes || 'سفارش ووکامرس'}</td>
                      <td className="p-3">{doc.buyerName || 'خریدار برخط'}</td>
                      <td className="p-3 text-slate-500">{formatPersianDate(doc.date)}</td>
                      <td className="p-3 text-center">
                        <span className="bg-emerald-100 text-emerald-800 text-[11px] px-2 py-0.5 rounded-full font-medium">
                          فاکتور و کسر انبار ثبت شد
                        </span>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* Troubleshooting Checklist */}
      <div className="bg-amber-50/70 border border-amber-200/80 rounded-xl p-5 text-xs text-amber-900 space-y-3">
        <div className="font-bold text-sm flex items-center gap-2 text-amber-950">
          <span>🛠️</span>
          راهنمای رفع خطاهای احتمالی و پیش‌نیازهای اتصال به ووکامرس:
        </div>
        <ul className="list-disc list-inside space-y-1.5 leading-relaxed text-amber-800">
          <li>
            <strong>دسترسی کلید (API):</strong> هنگام ساخت کلید در مسیر <em>ووکامرس &gt; پیکربندی &gt; پیشرفته &gt; واسط برنامه‌نویسی (REST API)</em>، حتماً دسترسی را روی <strong>«خواندن/نوشتن» (Read/Write)</strong> قرار دهید.
          </li>
          <li>
            <strong>پیوندهای یکتا (Permalinks):</strong> در پیشخوان وردپرس به مسیر <em>تنظیمات &gt; پیوندهای یکتا</em> بروید و آن را روی حالت <strong>«نام نوشته» (Post Name)</strong> ذخیره کنید. (در حالت «ساده»، اتصال برقرار نمی‌شود.)
          </li>
          <li>
            <strong>تطابق شناسه محصول (SKU):</strong> برای کسر خودکار انبار، کد کالا در سامانه باید با شناسه محصول (SKU) در سایت وردپرسی یکسان باشد.
          </li>
        </ul>
      </div>
    </div>
  );
};
