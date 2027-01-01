import { useState } from 'react';
import { Users } from 'lucide-react';
import { codeInText } from '../../../utils';
import { Customer, Personnel } from '../../../types';
import { SearchableSelect } from '../../SearchableSelect';
import { personnelById, personnelDisplayName } from '../../../lib/documents/stockDocumentParties';
import type { StockDocumentForm } from '../../../hooks/documents/useStockDocumentForm';
import { documentPartyPickListUrl, partyFitsDocument } from '../../../lib/documents/documentPartyKind';
import { pickListServerSearchUrl } from '../../../lib/permissions/pickListCap';
import type { ReadState } from '../../../lib/readState';
import { ReadNotice } from '../../common/ListState';
import { stockInLabels } from '../../../lib/documents/stockInLabels';

interface StockCounterpartyFieldProps {
  form: StockDocumentForm;
  personnelList: Personnel[];
  personnelRead: ReadState;
  suppliersList: Customer[];
}

/**
 * TD-080 (بخش ۳): طرف حساب سند انبار — تامین‌کننده (رسید، با اطلاعات بانکی) یا پرسنل گیرنده (حواله) —
 * استخراج‌شده از DocumentsPage.
 */
/** A party's option (its name is the value), one label for the list and the server's matches */
function stockPartyOption(s: Customer): { value: string; label: string } {
  return { value: s.name, label: `${s.name}${s.supplierCategory ? ` (${s.supplierCategory})` : ''}${s.phone ? ` - ${s.phone}` : ''}` };
}

export function StockCounterpartyField({ form, personnelList, personnelRead, suppliersList }: StockCounterpartyFieldProps) {
  const { actionType, docType, buyerName, setBuyerName, selectedSupplierObj, setSelectedSupplierObj, selectedPersonnelObj, setReceiverPersonnelId } = form;
  // v10.0.44 (TD-939): رسید و خرید فقط تأمین‌کننده، برگشت از فروش فقط مشتری (یا «هر دو»)؛ همان قاعده سرور
  const partyOptions = (Array.isArray(suppliersList) ? suppliersList : []).filter(s => partyFitsDocument(docType, s.partyType));
  // a name typed while the list was not read stays in sight when the list comes, until the user picks from it
  const [nameTyped, setNameTyped] = useState(false);
  const keepsTypedName = nameTyped && !selectedPersonnelObj && Boolean(buyerName);
  // v10.1.6 (N-06): رسید تولید بی پروژه طرف حساب ندارد
  if (docType === 'production_receipt') return null;

  return (
    <div>
      <label className="block text-xs font-bold mb-1.5 text-slate-700 flex items-center justify-between">
        <span className="flex items-center gap-1">
          <Users size={13} className="text-slate-500" />
          <span>{actionType === 'in' ? stockInLabels(docType).party : 'گیرنده حواله (پرسنل کارگاه)'}</span>
        </span>
        {actionType === 'in' && selectedSupplierObj && (
          <span className="text-[10px] font-normal text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-md border border-emerald-200">
            طرف حساب ثبت‌شده {selectedSupplierObj.supplierCategory ? `(${selectedSupplierObj.supplierCategory})` : ''}
          </span>
        )}
        {actionType === 'out' && selectedPersonnelObj && (
          <span className="text-[10px] font-normal text-indigo-700 bg-indigo-50 px-2 py-0.5 rounded-md border border-indigo-200">
            پرسنل کارگاه: {selectedPersonnelObj.jobTitle || 'عضو تیم'} {selectedPersonnelObj.personnelCode ? `| کد: ${codeInText(selectedPersonnelObj.personnelCode)}` : ''}
          </span>
        )}
      </label>
      {actionType === 'out' ? (
        personnelList.length > 0 && !keepsTypedName ? (
          <SearchableSelect ariaLabel="تحویل‌گیرنده"
            value={selectedPersonnelObj ? String(selectedPersonnelObj.id) : ''}
            onChange={(val) => {
              // v10.0.215 (OBS-R1-99): انتخاب با شناسه پرسنل؛ نام او در سند ثبت می‌شود
              const picked = personnelById(personnelList, val ? Number(val) : null);
              setReceiverPersonnelId(picked ? Number(picked.id) : null);
              setBuyerName(picked ? personnelDisplayName(picked) : '');
            }}
            placeholder="جست‌وجو و انتخاب پرسنل کارگاه..."
            maxResults={100}
            options={personnelList.map((p) => {
              const name = personnelDisplayName(p);
              const code = p.personnelCode ? `[کد: ${codeInText(p.personnelCode)}]` : '';
              const title = p.jobTitle ? `- ${p.jobTitle}` : '';
              const status = p.employmentStatus && p.employmentStatus !== 'فعال' ? `(${p.employmentStatus})` : '';
              return {
                value: String(p.id),
                label: `👤 ${name} ${code} ${title} ${status}`.trim().replace(/\s+/g, ' ')
              };
            })}
          />
        ) : (
          <>
            {/* a name can still be typed, but it is then not linked to the person's file */}
            <ReadNotice read={personnelRead} title="فهرست پرسنل از سرور خوانده نشد" className="mb-1.5" />
            <input
              required
              type="text"
              value={buyerName}
              onChange={e => { setBuyerName(e.target.value); setNameTyped(true); }}
              placeholder="نام پرسنل گیرنده حواله..."
              className="w-full border border-slate-200 bg-slate-50/50 rounded-xl text-sm px-3 py-2 font-bold focus:outline-none focus:ring-2 focus:ring-blue-500 transition-all"
            />
            {personnelList.length > 0 && (
              <button type="button" onClick={() => setBuyerName('')} className="mt-1 text-[11px] font-bold text-blue-600 hover:underline cursor-pointer">
                انتخاب از فهرست پرسنل
              </button>
            )}
          </>
        )
      ) : actionType === 'in' ? (
        <div className="space-y-1.5">
          <SearchableSelect ariaLabel="تأمین‌کننده یا طرف حساب"
            value={buyerName}
            onChange={(val, raw?: Customer) => {
              setBuyerName(val);
              const sameName = (s: Customer) => s.name.trim().toLowerCase() === val.trim().toLowerCase();
              // v11 phase 6.1ch (C13): a party chosen from the server's matches (the cut list lacks it) comes as `raw`
              const found = partyOptions.find(sameName) ?? (raw && sameName(raw) && partyFitsDocument(docType, raw.partyType) ? raw : undefined);
              setSelectedSupplierObj(found || null);
            }}
            placeholder="انتخاب طرف‌حساب..."
            options={partyOptions.map(stockPartyOption)}
            serverSearchUrl={pickListServerSearchUrl(Array.isArray(suppliersList) ? suppliersList : [], documentPartyPickListUrl(docType))}
            mapResultToOption={stockPartyOption}
            valueLabel={buyerName || undefined}
          />
          {selectedSupplierObj?.bankInfo && (selectedSupplierObj.bankInfo.cardNumber || selectedSupplierObj.bankInfo.shaba) && (
            <div className="text-[11px] text-slate-600 bg-slate-100/80 px-2.5 py-1.5 rounded-lg border border-slate-200 flex flex-wrap items-center gap-x-3 gap-y-1">
              {selectedSupplierObj.bankInfo.bankName && (
                <span>بانک: <strong>{selectedSupplierObj.bankInfo.bankName}</strong></span>
              )}
              {selectedSupplierObj.bankInfo.cardNumber && (
                <span>کارت: <strong className="font-mono" dir="ltr">{selectedSupplierObj.bankInfo.cardNumber}</strong></span>
              )}
              {selectedSupplierObj.bankInfo.shaba && (
                <span>شبا: <strong className="font-mono" dir="ltr">{selectedSupplierObj.bankInfo.shaba}</strong></span>
              )}
            </div>
          )}
        </div>
      ) : (
        <input 
          type="text" 
          value={buyerName} 
          onChange={e => setBuyerName(e.target.value)} 
          placeholder="نام طرف حساب..." 
          className="w-full border border-slate-200 bg-slate-50/50 rounded-xl text-sm px-3 py-2 font-bold focus:outline-none focus:ring-2 focus:ring-blue-500 transition-all" 
        />
      )}
    </div>
  );
}
