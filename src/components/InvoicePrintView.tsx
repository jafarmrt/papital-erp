import { Fragment } from 'react';
import { formatPersianPrice, formatPersianNumber, formatPersianCode, formatCurrencyLabel, formatPersianDate, financialAmountToPersianWords } from '../utils';
import { CodeText } from './common/CodeText';
import { EnteredQuantity } from './common/UnitChoice';
import { usePublicSettingsQuery, useSettingsQuery } from '../hooks/queries/useSettingsQueries';
import { useDocSignaturesQuery, type DocSignature } from '../hooks/queries/useDocumentQueries';
import { useOpeningRead } from '../hooks/queries/readOnEveryOpening';
import { correctedAmountLabel, correctedInvoice, salesCorrectionNote } from '../lib/invoices/correctedInvoice';
import { printLineAmounts, printTotalsOf } from '../lib/invoices/invoicePrintTotals';
import { recordedLinePercent } from '../lib/transactions/discountPercent';
import { DiscountPercent } from './documents/DiscountPercent';
import { isSalesFormDocType } from '../lib/invoices/invoiceForm';
import { CONVERSION_TYPE, documentParts } from '../lib/documents/itemConversion';
import { PURCHASE_RETURN_TYPE } from '../lib/transactions/correctedRowTypes';
import { PAPER_NUMBER_LABEL } from '../lib/transactions/paperNumber';
import { DUE_DATE_LABEL } from '../lib/transactions/documentDueDate';
import { takesValidUntil, VALID_UNTIL_LABEL } from '../lib/documents/proformaValidity';
import { hidesNotesLine, printedNotes } from '../lib/crm/leadProformaState';

const NO_SIGNATURES: DocSignature[] = [];
const DEFAULT_COMPANY_NAME = 'سامانه جامع مدیریت کارگاه پاپیتال';

export default function InvoicePrintView({ printedDoc: issuedDoc }: { printedDoc: any }) {
  // v12 request 9: an invoice whose price was corrected is printed at its prices now
  const printedDoc = issuedDoc && correctedInvoice(issuedDoc);
  // v10.0.128 (TD-1200): نام و نشان از `/public-settings`، ولی تلفن و نشانی فروشنده فقط در فهرست تنظیمات (`/settings`، با ورود)
  // هستند؛ پیش‌تر هر دو از مسیر عمومی خوانده می‌شدند که آن‌ها را ندارد و چاپ «-» نشان می‌داد.
  // 10.3 (ARCH review finding 3, part 15): both through the shared settings cache, read again on every opening of the print
  // (never what an earlier one read: until the answer, the default name, as before) and refreshed by a settings save; a
  // failed settings list leaves only the public name and logo, as before. Another document shown in the same print keeps
  // what this opening read.
  const printing = !!printedDoc;
  const publicSettings = useOpeningRead(usePublicSettingsQuery({ readOnEveryOpening: true, enabled: printing }), printing).data ?? null;
  const settingsRows = useOpeningRead(useSettingsQuery({ readOnEveryOpening: true, enabled: printing }), printing).data ?? [];
  const rawSettings = [...settingsRows, ...(Array.isArray(publicSettings?.settings) ? publicSettings.settings : [])];
  const settingOf = (key: string) => rawSettings.find(s => s.key === key)?.value || '';
  const companyInfo = {
    name: publicSettings?.companyName || settingOf('company_name') || DEFAULT_COMPANY_NAME,
    phone: settingOf('company_phone'),
    address: settingOf('company_address'),
    logo: publicSettings?.companyLogo || settingOf('company_logo'),
  };

  // V10-6.2: تأییدکنندگان سند از تاریخچه ورکفلو (برای بخش امضای چاپ)؛ فقط آنچه همین بار باز شدن چاپ خوانده شد، و هیچ اگر
  // خواندن نشد
  const docId = Number(printedDoc?.id || printedDoc?.docId) || null;
  const workflowSignatures = useOpeningRead(useDocSignaturesQuery(docId), docId).data ?? NO_SIGNATURES;

  if (!printedDoc) return null;

  // v9.0.302 (TD-793): پیش‌فاکتور فروش هم سند فروش است، چه با نوع `invoice` (وضعیت پیش‌فاکتور) ذخیره شده باشد چه با نوع
  // `proforma` (ثبت کاربر بی مجوز قطعی)؛ پیش‌تر دومی با عنوان «سند انبار» و بی کادر فروشنده و خریدار چاپ می‌شد
  const isInvoice = isSalesFormDocType(printedDoc.type);
  const isReceipt = printedDoc.type === 'receipt';
  const isSupplierReturn = printedDoc.type === PURCHASE_RETURN_TYPE;
  const isConversion = printedDoc.type === CONVERSION_TYPE;
  const isProforma = printedDoc.status === 'proforma' || printedDoc.type === 'proforma';
  const hasMonetaryValues = !printedDoc.amountsHidden && (isInvoice || isReceipt || isProforma || (printedDoc.items && printedDoc.items.some((i: any) => Number(i.unit_price) > 0)));
  const currencyLabel = formatCurrencyLabel(printedDoc.currency);
  
  let title = 'سند انبار';
  if (isInvoice) title = 'صورتحساب فروش کالا و خدمات';
  else if (isReceipt) title = 'رسید ورود و خرید کالا و مواد اولیه';
  else if (printedDoc.type === 'remittance') title = 'حواله خروج کالا و مصرف';
  else if (printedDoc.type === 'return') title = 'رسید برگشت از فروش';
  else if (isSupplierReturn) title = 'سند برگشت از خرید';
  else if (isConversion) title = 'سند تبدیل کالا';
  else if (printedDoc.type === 'waste') title = 'حواله ضایعات و افت کیفی';

  // v7.0.32 (TD-197) / v7.0.103 (TD-191): مالیات و هزینه ارسال ساختاریافته سند. v8.0.106 (TD-383): جمع‌ها با Decimal،
  // مبلغ قابل پرداخت همان مقدار سرور و مبالغ ارزی با دو رقم اعشار (پیش‌تر ۲۰۰٫۵ دلار «۲۰۱» چاپ می‌شد)
  const totals = printTotalsOf(printedDoc);
  const { decimals, vatAmount, vatPercent, serviceChargeAmount, correctedAmount } = totals;
  const totalGrossAmount = totals.gross;
  const totalDiscountAmount = totals.discount;
  const totalNetAmount = totals.payable;
  const totalQuantityCount = totals.quantity;
  const price = (n: number) => formatPersianPrice(n, undefined, decimals);

  return (
    <div className="bg-white p-6 mx-auto w-full max-w-[210mm] shadow print:shadow-none print:w-full print:p-4 font-sans text-sm border print:border-none">
      {/* Header Banner */}
      <div 
        className={`text-white flex items-center justify-between px-6 py-3 mb-4 font-bold text-lg rounded-t-xl print:rounded-none ${
          isReceipt ? 'bg-[#0f766e]' : isInvoice ? 'bg-[#4338ca]' : 'bg-[#475569]'
        }`} 
        style={{ 
          backgroundColor: isReceipt ? '#0f766e' : isInvoice ? '#4338ca' : '#475569', 
          printColorAdjust: 'exact' 
        }}
      >
        <div className="flex items-center gap-3">
          {companyInfo.logo && (
            <img src={companyInfo.logo} alt="نشان شرکت" className="w-8 h-8 object-contain bg-white rounded p-0.5" />
          )}
          <span>{title}</span>
          {isProforma && <span className="text-xs bg-amber-400 text-amber-950 px-2 py-0.5 rounded font-bold mr-2">پیش‌فاکتور</span>}
        </div>
        <div className="text-xs font-normal opacity-90">{companyInfo.name}</div>
      </div>

      {/* Doc Ref and Date */}
      <div className="flex flex-wrap justify-between items-center gap-x-4 gap-y-2 mb-3 text-xs border-b pb-2">
        <div className="font-bold flex items-center gap-2">
          <span>شماره سند:</span>
          <span className="font-mono text-sm bg-slate-100 px-2 py-0.5 rounded border border-slate-200">{formatPersianCode(printedDoc.ref_number)}</span>
        </div>
        <div className="font-bold flex items-center gap-2">
          <span>تاریخ ثبت:</span>
          <span className="font-mono bg-slate-100 px-2 py-0.5 rounded border border-slate-200">{formatPersianDate(printedDoc.date)}</span>
        </div>
        {printedDoc.paperNumber && (
          <div className="font-bold flex items-center gap-2">
            <span>{PAPER_NUMBER_LABEL}:</span>
            <span className="font-mono bg-slate-100 px-2 py-0.5 rounded border border-slate-200" dir="ltr">{formatPersianCode(printedDoc.paperNumber)}</span>
          </div>
        )}
        {printedDoc.dueDate && (
          <div className="font-bold flex items-center gap-2">
            <span>{DUE_DATE_LABEL}:</span>
            <span className="font-mono bg-slate-100 px-2 py-0.5 rounded border border-slate-200">{formatPersianDate(printedDoc.dueDate)}</span>
          </div>
        )}
        {printedDoc.validUntil && takesValidUntil(printedDoc.type, printedDoc.status) && (
          <div className="font-bold flex items-center gap-2">
            <span>{VALID_UNTIL_LABEL}:</span>
            <span className="font-mono bg-slate-100 px-2 py-0.5 rounded border border-slate-200">{formatPersianDate(printedDoc.validUntil)}</span>
          </div>
        )}
      </div>
      
      {printedDoc.salesCorrection && <p className="mb-3 text-xs font-bold">{salesCorrectionNote(printedDoc.salesCorrection.date)}</p>}

      {/* Parties Info Boxes */}
      {isInvoice ? (
        <table className="w-full mb-4 border-collapse print:text-[13px]">
          <tbody>
            <tr>
              <td colSpan={4} className="bg-gray-100 text-center font-bold py-1 border" style={{ backgroundColor: '#f3f4f6', printColorAdjust: 'exact' }}>مشخصات فروشنده</td>
            </tr>
            <tr>
              <td className="py-1 px-2 border w-1/3"><strong>نام فروشنده:</strong> {companyInfo.name}</td>
              <td colSpan={3} className="py-1 px-2 border"><strong>تلفن:</strong> {companyInfo.phone ? formatPersianCode(companyInfo.phone) : '-'}</td>
            </tr>
            <tr>
              <td colSpan={4} className="py-1 px-2 border"><strong>نشانی:</strong> {companyInfo.address || '-'}</td>
            </tr>

            <tr>
              <td colSpan={4} className="bg-gray-100 text-center font-bold py-1 border mt-2" style={{ backgroundColor: '#f3f4f6', printColorAdjust: 'exact' }}>مشخصات خریدار / مشتری</td>
            </tr>
            <tr>
              <td className="py-1 px-2 border w-1/4"><strong>نام خریدار:</strong> {printedDoc.buyer_name || '-'}</td>
              <td className="py-1 px-2 border w-1/4"><strong>استان / شهر:</strong> {printedDoc.buyer_city || '-'}</td>
              <td colSpan={2} className="py-1 px-2 border"><strong>تلفن:</strong> {formatPersianCode(printedDoc.buyer_phone || '-')}</td>
            </tr>
            <tr>
              <td colSpan={4} className="py-1 px-2 border"><strong>نشانی:</strong> {printedDoc.buyer_address || '-'}</td>
            </tr>
          </tbody>
        </table>
      ) : isReceipt ? (
        <table className="w-full mb-4 border-collapse print:text-[13px]">
          <tbody>
            <tr>
              <td colSpan={4} className="bg-emerald-50 text-emerald-900 text-center font-bold py-1 border border-emerald-200" style={{ backgroundColor: '#ecfdf5', printColorAdjust: 'exact' }}>
                مشخصات تامین‌کننده / فروشنده کالا
              </td>
            </tr>
            <tr>
              <td className="py-1 px-2 border w-1/3"><strong>نام تامین‌کننده:</strong> {printedDoc.buyer_name || 'تامین‌کننده ناشناس / عمومی'}</td>
              <td className="py-1 px-2 border w-1/3"><strong>استان / شهر:</strong> {printedDoc.buyer_city || '-'}</td>
              <td className="py-1 px-2 border w-1/3"><strong>تلفن تماس:</strong> {formatPersianCode(printedDoc.buyer_phone || '-')}</td>
            </tr>
            <tr>
              <td colSpan={4} className="py-1 px-2 border"><strong>نشانی / محل تامین:</strong> {printedDoc.buyer_address || '-'}</td>
            </tr>

            <tr>
              <td colSpan={4} className="bg-gray-100 text-center font-bold py-1 border" style={{ backgroundColor: '#f3f4f6', printColorAdjust: 'exact' }}>
                مشخصات تحویل‌گیرنده و انبار مقصد
              </td>
            </tr>
            <tr>
              <td className="py-1 px-2 border w-1/2"><strong>کارگاه / انبار:</strong> {companyInfo.name}</td>
              <td className="py-1 px-2 border w-1/2"><strong>مسئول ثبت / انباردار:</strong> {printedDoc.user || '-'}</td>
            </tr>
          </tbody>
        </table>
      ) : (
        <div className="flex justify-between items-center mb-4 text-sm font-medium border p-3 rounded bg-slate-50">
          {!isConversion && <div>{printedDoc.type === 'return' ? 'تحویل دهنده:' : isSupplierReturn ? 'تأمین‌کننده (تحویل‌گیرنده):' : 'گیرنده حواله / مصرف‌کننده:'} <strong>{printedDoc.buyer_name || '-'}</strong></div>}
          {isSupplierReturn && printedDoc.returnOfRefNumber && <div>از سند خرید: <strong>{formatPersianCode(printedDoc.returnOfRefNumber)}</strong></div>}
          <div>مسئول صدور سند: <strong>{printedDoc.user || '-'}</strong></div>
        </div>
      )}

      {/* Items Table Header */}
      <div className="bg-gray-100 text-center font-bold py-1 border border-b-0 print:text-[13px]" style={{ backgroundColor: '#f3f4f6', printColorAdjust: 'exact' }}>
        ریز اقلام، تعداد و ارقام سند ({formatPersianNumber((printedDoc.items || []).length)} ردیف - مجموع {formatPersianNumber(totalQuantityCount)} واحد)
      </div>

      <table className="w-full text-center border-collapse border print:text-[12px] break-inside-auto">
        <thead>
          <tr 
            className="text-white text-xs font-bold" 
            style={{ 
              backgroundColor: isReceipt ? '#0f766e' : isInvoice ? '#4338ca' : '#475569', 
              printColorAdjust: 'exact' 
            }}
          >
            <th className="border p-1.5 font-medium w-12">ردیف</th>
            <th className="border p-1.5 font-medium w-24">کد کالا</th>
            <th className="border p-1.5 font-medium text-right pr-3">شرح کالا و مشخصات</th>
            <th className="border p-1.5 font-medium w-16">تعداد</th>
            <th className="border p-1.5 font-medium w-14">واحد</th>
            {hasMonetaryValues && <th className="border p-1.5 font-medium w-28">مبلغ واحد ({currencyLabel})</th>}
            {hasMonetaryValues && <th className="border p-1.5 font-medium w-28">مبلغ کل ({currencyLabel})</th>}
            {hasMonetaryValues && <th className="border p-1.5 font-medium w-20">تخفیف ({currencyLabel})</th>}
            {hasMonetaryValues && <th className="border p-1.5 font-medium w-28">مبلغ نهایی ({currencyLabel})</th>}
          </tr>
        </thead>
        <tbody>
          {documentParts<any>(printedDoc.items || []).map(({ title: part, lines }) => (
            <Fragment key={part ?? 'all'}>
              {part && (
                <tr><th colSpan={hasMonetaryValues ? 9 : 5} className="border p-1 text-right pr-3 font-bold bg-slate-100">{part}</th></tr>
              )}
              {lines.map((item, idx) => {
                const { quantity: itemQty, unitPrice: itemUnitPrice, discount: itemDisc, total, net: final } = printLineAmounts(item);
                return (
                  <tr key={item.id || idx} className="h-7 hover:bg-slate-50 break-inside-avoid">
                    <td className="border p-1 font-medium bg-slate-50">{formatPersianNumber(idx + 1)}</td>
                    <td className="border p-1 font-mono text-[11px]" dir="ltr"><CodeText value={item.code} fallback="-" /></td>
                    <td className="border p-1 font-bold text-right pr-3 text-slate-800">{item.name}</td>
                    <td className="border p-1 font-bold font-mono">{formatPersianNumber(itemQty)}<EnteredQuantity line={item} /></td>
                    <td className="border p-1 text-slate-600">{item.unit || 'عدد'}</td>
                    {hasMonetaryValues && <td className="border p-1 font-mono">{price(itemUnitPrice)}</td>}
                    {hasMonetaryValues && <td className="border p-1 font-mono">{price(total)}</td>}
                    {hasMonetaryValues && <td className="border p-1 font-mono text-rose-700">{itemDisc > 0 ? price(itemDisc) : '-'}<DiscountPercent percent={recordedLinePercent(item, printedDoc.currency)} /></td>}
                    {hasMonetaryValues && <td className="border p-1 font-bold font-mono bg-slate-50 text-slate-900">{price(final)}</td>}
                  </tr>
                );
              })}
            </Fragment>
          ))}
        </tbody>
      </table>

      {hidesNotesLine(printedDoc.notes) && (
        <p className="mt-2 p-2 rounded-lg border border-amber-200 bg-amber-50 text-xs text-amber-900 print:hidden">
          «صادره از پرونده فروش …» و هرچه پس از آن در همان خط یادداشت است چاپ نمی‌شود. اگر چیزی برای خریدار در همان خط نوشته‌اید، آن را به خط بعد ببرید.
        </p>
      )}

      {/* Summary Footer */}
      <table className="w-full mt-2 border-collapse print:text-[13px] break-inside-avoid">
        <tbody>
          <tr>
            <td className="border p-2 align-top h-20" colSpan={hasMonetaryValues ? 4 : 1} rowSpan={hasMonetaryValues ? 3 + (vatAmount > 0 ? 1 : 0) + (serviceChargeAmount > 0 ? 1 : 0) + (correctedAmount !== 0 ? 1 : 0) : 1}>
              <div className="font-bold text-slate-700 mb-1">یادداشت‌ها و توضیحات سند:</div>
              <p className="text-xs text-slate-600 leading-relaxed">{printedNotes(printedDoc.notes) || 'توضیحات خاصی ثبت نشده است.'}</p>
            </td>
            {hasMonetaryValues && (
              <>
                <td className="border p-2 bg-gray-50 w-36 font-bold text-slate-700 text-xs" style={{ backgroundColor: '#f9fafb', printColorAdjust: 'exact' }}>
                  جمع کل ناخالص ({currencyLabel}):
                </td>
                <td className="border p-2 w-40 text-left font-bold font-mono text-slate-800">
                  {price(totalGrossAmount)}
                </td>
              </>
            )}
          </tr>
          {hasMonetaryValues && (
            <tr>
              <td className="border p-2 bg-gray-50 font-bold text-rose-700 text-xs" style={{ backgroundColor: '#f9fafb', printColorAdjust: 'exact' }}>
                مجموع تخفیف ({currencyLabel}):
              </td>
              <td className="border p-2 text-left font-bold font-mono text-rose-700">
                {price(totalDiscountAmount)}
              </td>
            </tr>
          )}
          {hasMonetaryValues && correctedAmount !== 0 && (
            <tr>
              <td className="border p-2 bg-gray-50 font-bold text-slate-700 text-xs" style={{ backgroundColor: '#f9fafb', printColorAdjust: 'exact' }}>
                {correctedAmountLabel(printedDoc)} ({currencyLabel}):
              </td>
              <td className="border p-2 text-left font-bold font-mono text-slate-700" dir="ltr">
                {price(correctedAmount)}
              </td>
            </tr>
          )}
          {hasMonetaryValues && serviceChargeAmount > 0 && (
            <tr>
              <td className="border p-2 bg-gray-50 font-bold text-sky-700 text-xs" style={{ backgroundColor: '#f9fafb', printColorAdjust: 'exact' }}>
                هزینه ارسال و خدمات ({currencyLabel}):
              </td>
              <td className="border p-2 text-left font-bold font-mono text-sky-700">
                {price(serviceChargeAmount)}
              </td>
            </tr>
          )}
          {hasMonetaryValues && vatAmount > 0 && (
            <tr>
              <td className="border p-2 bg-gray-50 font-bold text-amber-700 text-xs" style={{ backgroundColor: '#f9fafb', printColorAdjust: 'exact' }}>
                مالیات بر ارزش افزوده{vatPercent > 0 ? ` (${formatPersianNumber(vatPercent)}٪)` : ''} ({currencyLabel}):
              </td>
              <td className="border p-2 text-left font-bold font-mono text-amber-700">
                {price(vatAmount)}
              </td>
            </tr>
          )}
          {hasMonetaryValues && (
            <tr>
              <td 
                className={`border p-2 font-black text-xs ${isReceipt ? 'bg-emerald-100 text-emerald-950' : 'bg-indigo-100 text-indigo-950'}`} 
                style={{ 
                  backgroundColor: isReceipt ? '#d1fae5' : '#e0e7ff', 
                  printColorAdjust: 'exact' 
                }}
              >
                {isReceipt ? 'ارزش کل فاکتور خرید:' : isSupplierReturn ? 'مبلغی که از بدهی کم شد:' : isConversion ? 'ارزش کالاهای ساخته‌شده:' : 'مبلغ نهایی قابل پرداخت:'}
              </td>
              <td 
                className={`border p-2 text-left font-black text-base font-mono ${isReceipt ? 'bg-emerald-50 text-emerald-950' : 'bg-indigo-50 text-indigo-950'}`} 
                style={{ 
                  backgroundColor: isReceipt ? '#ecfdf5' : '#eef2ff', 
                  printColorAdjust: 'exact' 
                }}
              >
                {price(totalNetAmount)} {currencyLabel}
              </td>
            </tr>
          )}
          {hasMonetaryValues && totalNetAmount > 0 && (
            <tr>
              <td 
                className="border p-2 text-xs font-bold text-slate-700 bg-slate-50"
                style={{ backgroundColor: '#f9fafb', printColorAdjust: 'exact' }}
              >
                مبلغ کل به حروف:
              </td>
              <td 
                className="border p-2 text-right text-xs font-bold text-slate-900"
                style={{ backgroundColor: '#ffffff', printColorAdjust: 'exact' }}
              >
                {financialAmountToPersianWords(totalNetAmount, printedDoc?.currency || 'IRR').fullDescription}
              </td>
            </tr>
          )}
        </tbody>
      </table>

      {/* Signature Section — V10-6.2: با وجود امضاهای ورکفلو، گرید سه‌ستونه تأییدکنندگان رندر می‌شود */}
      {workflowSignatures.length > 0 ? (
        <div className="mt-8 border border-slate-300 rounded-lg overflow-hidden break-inside-avoid print:text-[12px]">
          <div className="bg-gray-100 text-center font-bold py-1 text-xs border-b border-slate-300" style={{ backgroundColor: '#f3f4f6', printColorAdjust: 'exact' }}>
            تأییدکنندگان سند (گردش کار)
          </div>
          <div className="grid grid-cols-3 divide-x divide-x-reverse divide-slate-300">
            {workflowSignatures.map((sig, idx) => (
              <div key={idx} className="p-3 text-center">
                <div className="font-bold text-slate-800 text-xs">{sig.name}</div>
                <div className="text-[10px] text-slate-500 mt-0.5">{sig.roleTitle}</div>
                <div className="text-[10px] text-slate-500 mt-0.5">{formatPersianDate(sig.date)}</div>
                <div className="mt-6 mx-4 border-b border-dashed border-slate-400"></div>
              </div>
            ))}
            {workflowSignatures.length < 3 && Array.from({ length: 3 - workflowSignatures.length }).map((_, idx) => (
              <div key={`empty-${idx}`} className="p-3 text-center">
                <div className="font-bold text-slate-400 text-xs">—</div>
                <div className="text-[10px] text-slate-500 mt-0.5">در انتظار تأیید</div>
                <div className="mt-6 mx-4 border-b border-dashed border-slate-400"></div>
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div className="mt-8 flex justify-between items-center text-center font-bold px-8 text-xs text-slate-700 break-inside-avoid">
          <div>
            <p className="mb-8">{isReceipt ? 'امضاء و تأیید تامین‌کننده / تحویل‌دهنده' : isSupplierReturn ? 'امضاء تأمین‌کننده / تحویل‌گیرنده' : isConversion ? 'امضاء مسئول تبدیل کالا' : 'مهر و امضاء خریدار'}</p>
            <div className="w-36 border-b border-dashed border-slate-400 mx-auto"></div>
          </div>
          <div>
            <p className="mb-8">{isReceipt || isSupplierReturn ? 'امضاء انباردار / مسئول خرید کارگاه' : isConversion ? 'امضاء انباردار' : 'مهر و امضاء فروشنده (کارگاه)'}</p>
            <div className="w-36 border-b border-dashed border-slate-400 mx-auto"></div>
          </div>
        </div>
      )}
    </div>
  );
}
