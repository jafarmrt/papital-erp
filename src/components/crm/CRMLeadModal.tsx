import React, { useId, useState } from 'react';
import { Briefcase, Trash2, Users, Plus } from 'lucide-react';
import { CRMLead } from '../../types';
import { SearchableSelect } from '../SearchableSelect';
import { STAGES, SOURCES } from '../../hooks/useCRMData';
import { formatPersianPrice, formatCurrencyLabel, getFutureJalaliDate, isoToJalaliDate } from '../../utils';
import { JalaliDateInput } from '../common/JalaliDateInput';
import { IranianPhoneInput } from '../common';
import { DecimalInput } from '../common/DecimalInput';
import { LostReasonFields } from './LostReasonFields';
import { useLostLeadProforma } from '../../hooks/crm/useLostLeadProforma';
import { LostLeadProformaChoice } from './LostLeadProformaChoice';
import { DialogLayer } from '../common/DialogLayer';
import { useAskBeforeClose } from '../../hooks/useAskBeforeClose';
import { usePersonnelPickName } from '../../hooks/usePersonnelPickName';
import { personnelSellerOption, personnelServerSearchUrl } from '../../lib/personnel/personnelList';
import { RialEquivalent } from '../common/RialEquivalent';
import { isRialCurrency } from '../../lib/rialDisplay';
import { PICK_LIST_URLS } from '../../lib/permissions/pickLists';
import { pickListServerSearchUrl } from '../../lib/permissions/pickListCap';
import { amountDecimalsOf } from '../../lib/currencyScale';

interface LeadCustomer { id: number; name: string; contactName?: string | null; phone?: string | null }

function leadCustomerOption(c: LeadCustomer): { value: string; label: string } {
  return { value: String(c.id), label: `${c.name}${c.contactName ? ` (${c.contactName})` : ''} - ${c.phone || 'بدون تلفن'}` };
}

interface CRMLeadModalProps {
  isLeadModalOpen: boolean;
  onCloseLeadModal: () => void;
  editingLead: CRMLead | null;
  leadForm: any;
  setLeadForm: React.Dispatch<React.SetStateAction<any>>;
  isSavingLead: boolean;
  onSaveLead: (e: React.FormEvent) => void;
  /** v9.0.148 (TD-893): فقط برای دارنده `crm.delete`؛ بی آن دکمه حذف نیست */
  /** true once the file is deleted; until then the window stays with what is typed in it */
  onDeleteLead?: (leadId: number) => Promise<boolean>;
  /** the file has a proforma that is still open: closing it as lost asks what becomes of it */
  hasOpenProforma?: boolean;
  customersList: any[];
  // V10-4.1: منبع فروشنده مسئول = پرسنل فعال
  personnelList: any[];
  currentPersonnelId: number | null;
  currentLoggedInUser: string;
}

export function CRMLeadModal({
  isLeadModalOpen,
  onCloseLeadModal,
  editingLead,
  leadForm,
  setLeadForm,
  isSavingLead,
  onSaveLead,
  onDeleteLead,
  hasOpenProforma = false,
  customersList,
  personnelList,
  currentPersonnelId,
  currentLoggedInUser
}: CRMLeadModalProps) {
  const fieldId = useId();
  const asksProforma = hasOpenProforma && leadForm.stage === 'lost' && editingLead?.stage !== 'lost';
  const proforma = useLostLeadProforma(asksProforma && editingLead ? editingLead.id : null, leadForm.proformaDecision || null);
  // TD-1321: a saved seller the list does not hold (left, or beyond its cap) keeps their name on the picker, never the
  // placeholder; the name stored on the file, else the personnel's name read by id
  const assignedId = leadForm.assignedPersonnelId ? Number(leadForm.assignedPersonnelId) : null;
  const storedSeller = String(leadForm.assignedTo ?? '').trim();
  const assignedMissing = isLeadModalOpen && assignedId !== null && !personnelList.some((p: { id: number }) => p.id === assignedId);
  const fetchedSeller = usePersonnelPickName(assignedId, assignedMissing && !storedSeller);
  const assignedFallbackLabel = assignedMissing ? (storedSeller || fetchedSeller || undefined) : undefined;
  const close = useAskBeforeClose(onCloseLeadModal, leadForm, { open: isLeadModalOpen });
  const [deleting, setDeleting] = useState(false);
  const busy = isSavingLead || deleting;
  const deleteLead = async (leadId: number) => {
    if (!onDeleteLead || busy) return;
    setDeleting(true);
    const deleted = await onDeleteLead(leadId);
    setDeleting(false);
    if (deleted) onCloseLeadModal();
  };
  if (!isLeadModalOpen) return null;

  return (
    <div role="dialog" aria-modal="true" className="fixed inset-0 z-[80] bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
      <DialogLayer onClose={close} disabled={busy} />
      <div className="bg-white rounded-2xl max-w-2xl w-full shadow-xl border border-slate-200 max-h-[90vh] flex flex-col overflow-hidden animate-in fade-in zoom-in-95">
        <div className="p-5 border-b border-slate-100 flex items-center justify-between shrink-0 bg-white">
          <h3 className="font-black text-base text-slate-900 flex items-center gap-2">
            <Briefcase className="text-blue-600" size={20} />
            {editingLead ? 'ویرایش پرونده فروش' : 'ایجاد پرونده فروش جدید'}
          </h3>
          <button
            onClick={close}
            disabled={busy}
            className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 flex items-center justify-center text-slate-500 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
          >
            ✕
          </button>
        </div>

        <form onSubmit={onSaveLead} className="flex-1 flex flex-col overflow-hidden">
          <div className="flex-1 overflow-y-auto p-6 space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="md:col-span-2">
              <label htmlFor={`${fieldId}-title`} className="block text-xs font-bold text-slate-700 mb-1">
                عنوان فرصت فروش <span className="text-rose-500">*</span>
              </label>
              <input
                id={`${fieldId}-title`}
                type="text"
                required
                placeholder="مثلاً: فروش کاشی‌های ۵۰×۵۰ پروژه برج آسمان"
                value={leadForm.title}
                onChange={(e) => setLeadForm({ ...leadForm, title: e.target.value })}
                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs outline-none focus:border-blue-500 focus:bg-white transition-all"
              />
            </div>

            <div>
              <label htmlFor={`${fieldId}-customer-id`} className="block text-xs font-bold text-slate-700 mb-1">انتخاب از لیست مشتریان / طرفین حساب (اختیاری)</label>
              <SearchableSelect
                id={`${fieldId}-customer-id`}
                options={customersList.map(leadCustomerOption)}
                // v11 phase 6.1ch (C13): a party list cut at the cap also searches on the server; the chosen row comes as `raw`
                serverSearchUrl={pickListServerSearchUrl(customersList, PICK_LIST_URLS.customers)}
                mapResultToOption={leadCustomerOption}
                valueLabel={leadForm.company || leadForm.customerName || undefined}
                value={leadForm.customerId}
                onChange={(val, raw?: LeadCustomer) => {
                  const sel = customersList.find((c) => String(c.id) === val) ?? (raw && String(raw.id) === val ? raw : undefined);
                  if (sel) {
                    setLeadForm({
                      ...leadForm,
                      customerId: val,
                      customerName: sel.contactName || sel.name,
                      phone: sel.phone || leadForm.phone,
                      company: (sel.contactName && sel.name !== sel.contactName) ? sel.name : (leadForm.company || '')
                    });
                  } else {
                    setLeadForm({ ...leadForm, customerId: val });
                  }
                }}
                placeholder="جست‌وجو و انتخاب مشتری..."
                maxResults={4}
              />
            </div>

            <div>
              <label htmlFor={`${fieldId}-customer-name`} className="block text-xs font-bold text-slate-700 mb-1">نام مشتری / مخاطب</label>
              <input
                id={`${fieldId}-customer-name`}
                type="text"
                placeholder="نام کامل خریدار"
                value={leadForm.customerName}
                onChange={(e) => setLeadForm({ ...leadForm, customerName: e.target.value })}
                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs outline-none focus:border-blue-500 focus:bg-white transition-all"
              />
            </div>

            <IranianPhoneInput
              label="شماره تلفن تماس"
              placeholder="۰۹۱۲۳۴۵۶۷۸۹"
              value={leadForm.phone}
              onChange={(val) => setLeadForm({ ...leadForm, phone: val })}
            />

            <div>
              <label htmlFor={`${fieldId}-company`} className="block text-xs font-bold text-slate-700 mb-1">نام شرکت / مجموعه</label>
              <input
                id={`${fieldId}-company`}
                type="text"
                placeholder="مثلاً: شرکت ساختمانی پارس"
                value={leadForm.company}
                onChange={(e) => setLeadForm({ ...leadForm, company: e.target.value })}
                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs outline-none focus:border-blue-500 focus:bg-white transition-all"
              />
            </div>

            {/* Multiple Contact Persons Section */}
            <div className="md:col-span-2 bg-slate-50/80 p-3.5 rounded-xl border border-slate-200/80 space-y-2.5">
              <div className="flex items-center justify-between border-b border-slate-200/60 pb-2">
                <span className="text-xs font-black text-slate-800 flex items-center gap-1.5">
                  <Users size={15} className="text-blue-600" />
                  افراد مرتبط و مخاطبین این فرصت (نام، سمت و شماره تلفن)
                </span>
                <button
                  type="button"
                  onClick={() => {
                    const currentContacts = Array.isArray(leadForm.contacts) ? leadForm.contacts : [];
                    setLeadForm({
                      ...leadForm,
                      contacts: [
                        ...currentContacts,
                        { id: Date.now().toString(), name: '', role: 'رابط اصلی', phone: '' }
                      ]
                    });
                  }}
                  className="px-2.5 py-1 bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 rounded-lg text-[11px] font-bold transition-all flex items-center gap-1 cursor-pointer"
                >
                  <Plus size={13} />
                  افزودن فرد جدید
                </button>
              </div>

              {(!Array.isArray(leadForm.contacts) || leadForm.contacts.length === 0) ? (
                <p className="text-[11px] text-slate-500 italic text-center py-1">
                  هنوز فرد رابط اضافه نشده است. با کلیک بر روی دکمه بالا می‌توانید چندین شخص را ثبت کنید.
                </p>
              ) : (
                <div className="space-y-2 max-h-48 overflow-y-auto custom-scrollbar pl-1">
                  {leadForm.contacts.map((contact: any, idx: number) => (
                    <div key={contact.id || idx} className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center bg-white p-2 rounded-lg border border-slate-200">
                      <div className="sm:col-span-4">
                        <input
                          type="text"
                          placeholder="نام و نام خانوادگی فرد"
                          value={contact.name || ''}
                          onChange={(e) => {
                            const updated = leadForm.contacts.map((c: any) => c.id === contact.id ? { ...c, name: e.target.value } : c);
                            setLeadForm({ ...leadForm, contacts: updated });
                          }}
                          className="w-full px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs outline-none focus:border-blue-500 font-medium"
                        />
                      </div>
                      <div className="sm:col-span-3">
                        <input
                          type="text"
                          placeholder="سمت (مثلا: مدیر خرید)"
                          value={contact.role || ''}
                          onChange={(e) => {
                            const updated = leadForm.contacts.map((c: any) => c.id === contact.id ? { ...c, role: e.target.value } : c);
                            setLeadForm({ ...leadForm, contacts: updated });
                          }}
                          className="w-full px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs outline-none focus:border-blue-500 font-medium"
                        />
                      </div>
                      <div className="sm:col-span-4">
                        <IranianPhoneInput
                          placeholder="۰۹۱۲۳۴۵۶۷۸۹"
                          label=""
                          showFeedback={false}
                          inputClassName="rounded-lg px-2.5 py-1.5 text-xs"
                          value={contact.phone || ''}
                          onChange={(val) => {
                            const updated = leadForm.contacts.map((c: any) => c.id === contact.id ? { ...c, phone: val } : c);
                            setLeadForm({ ...leadForm, contacts: updated });
                          }}
                        />
                      </div>
                      <div className="sm:col-span-1 flex justify-end">
                        <button
                          type="button"
                          onClick={() => {
                            const updated = leadForm.contacts.filter((c: any) => c.id !== contact.id);
                            setLeadForm({ ...leadForm, contacts: updated });
                          }}
                          className="p-1.5 text-rose-500 hover:bg-rose-50 rounded-lg transition-colors cursor-pointer"
                          title="حذف این مخاطب"
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div>
              <label htmlFor={`${fieldId}-source`} className="block text-xs font-bold text-slate-700 mb-1">منبع آشنایی / جذب</label>
              <select
                id={`${fieldId}-source`}
                value={leadForm.source}
                onChange={(e) => setLeadForm({ ...leadForm, source: e.target.value })}
                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs outline-none focus:border-blue-500 font-medium"
              >
                {SOURCES.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor={`${fieldId}-stage`} className="block text-xs font-bold text-slate-700 mb-1">مرحله قیف فروش</label>
              <select
                id={`${fieldId}-stage`}
                value={leadForm.stage}
                onChange={(e) => setLeadForm({ ...leadForm, stage: e.target.value })}
                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs outline-none focus:border-blue-500 font-medium"
              >
                {STAGES.map((s) => (
                  <option key={s.key} value={s.key}>
                    {s.title}
                  </option>
                ))}
              </select>
            </div>

            {/* v10.1.18 (N-02 بخش ۲، ت۶): دلیل از دست رفتن */}
            {leadForm.stage === 'lost' && (
              <div className="md:col-span-2">
                <LostReasonFields
                  reason={leadForm.lostReason || ''}
                  note={leadForm.lostReasonNote || ''}
                  onChange={({ reason, note }) => setLeadForm({ ...leadForm, lostReason: reason, lostReasonNote: note })}
                />
                {proforma.asks && (
                  <div className="mt-2">
                    <LostLeadProformaChoice value={proforma.answer} mayCancel={proforma.mayCancel} holdsGoods={proforma.holdsGoods} onChange={proformaDecision => setLeadForm({ ...leadForm, proformaDecision })} />
                  </div>
                )}
              </div>
            )}

            <div>
              <label htmlFor={`${fieldId}-us`} className="block text-xs font-bold text-slate-700 mb-1">
                ارزش تخمینی معامله ({formatCurrencyLabel(leadForm.currency)})
              </label>
              <DecimalInput
                id={`${fieldId}-us`}
                placeholder="۰"
                min="0"
                step="any"
                value={leadForm.estimatedValue || ''}
                onValueChange={(v) => setLeadForm({ ...leadForm, estimatedValue: v ? Number(v) : 0 })}
                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs outline-none focus:border-blue-500 focus:bg-white transition-all font-mono text-left"
                dir="ltr"
              />
              {leadForm.estimatedValue > 0 && (
                <p className="text-[11px] font-bold text-blue-600 mt-1">
                  {formatPersianPrice(leadForm.estimatedValue, undefined, amountDecimalsOf(leadForm.currency))} {formatCurrencyLabel(leadForm.currency)}
                </p>
              )}
              {isRialCurrency(leadForm.currency) && <RialEquivalent value={leadForm.estimatedValue} />}
            </div>

            <div>
              <label htmlFor={`${fieldId}-probability`} className="block text-xs font-bold text-slate-700 mb-1">احتمال موفقیت (٪)</label>
              <DecimalInput
                id={`${fieldId}-probability`}
                min="0"
                max="100"
                value={leadForm.probability}
                onValueChange={(v) => setLeadForm({ ...leadForm, probability: v === '' ? 0 : Number(v) })}
                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs outline-none focus:border-blue-500 focus:bg-white transition-all"
              />
            </div>

            <div>
              <label htmlFor={`${fieldId}-assigned-personnel-id`} className="block text-xs font-bold text-slate-700 mb-1">فروشنده مسئول (پرسنل)</label>
              <SearchableSelect
                id={`${fieldId}-assigned-personnel-id`}
                value={leadForm.assignedPersonnelId ? String(leadForm.assignedPersonnelId) : ''}
                onChange={(value, raw?: { id: number; fullName?: string }) => {
                  const id = value ? Number(value) : null;
                  const selected = personnelList.find((p: any) => p.id === id) ?? (raw && raw.id === id ? raw : undefined);
                  setLeadForm({ ...leadForm, assignedPersonnelId: id, assignedTo: selected?.fullName || leadForm.assignedTo });
                }}
                placeholder={`${leadForm.assignedTo || currentLoggedInUser} (بدون اتصال پرسنلی)`}
                valueLabel={assignedFallbackLabel}
                options={personnelList.map(personnelSellerOption)}
                // 10.3 package 6 (TD-1362): a seller list cut at the cap also searches the active personnel on the server
                serverSearchUrl={personnelServerSearchUrl(personnelList, { activeOnly: true })}
                mapResultToOption={personnelSellerOption}
              />
              {currentPersonnelId && String(leadForm.assignedPersonnelId || '') !== '' && !editingLead && (
                <p className="text-[10px] text-emerald-600 mt-1">پیش‌فرض: پرسنل متصل به حساب کاربری شما</p>
              )}
            </div>

            <div>
              <label htmlFor={`${fieldId}-field`} className="block text-xs font-bold text-slate-700 mb-1">تاریخ پیش‌بینی بسته‌شدن</label>
              <JalaliDateInput
                id={`${fieldId}-field`}
                value={leadForm.expectedCloseDate || getFutureJalaliDate(30)}
                onChange={iso => setLeadForm({ ...leadForm, expectedCloseDate: isoToJalaliDate(iso) })}
                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs outline-none focus:border-blue-500 focus:bg-white transition-all text-right font-semibold text-slate-800"
              />
            </div>

            <div className="md:col-span-2">
              <label htmlFor={`${fieldId}-notes`} className="block text-xs font-bold text-slate-700 mb-1">توضیحات و یادداشت اولیه</label>
              <textarea
                id={`${fieldId}-notes`}
                rows={3}
                placeholder="جزئیات درخواست مشتری و نیازمندی‌ها..."
                value={leadForm.notes}
                onChange={(e) => setLeadForm({ ...leadForm, notes: e.target.value })}
                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs outline-none focus:border-blue-500 focus:bg-white transition-all"
              />
            </div>
          </div>
        </div>

        <div className="p-4 bg-slate-50 border-t border-slate-100 flex items-center justify-between gap-3 shrink-0">
            {editingLead && onDeleteLead ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => void deleteLead(editingLead.id)}
                className="px-3.5 py-2 bg-rose-50 border border-rose-200 hover:bg-rose-100 text-rose-700 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer"
              >
                <Trash2 size={15} />
                حذف پرونده
              </button>
            ) : <div />}

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={close}
                disabled={busy}
                className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              >
                انصراف
              </button>
              <button
                type="submit"
                disabled={busy}
                className="px-5 py-2 bg-blue-600 hover:bg-blue-500 text-white rounded-xl text-xs font-bold transition-all shadow-md shadow-blue-600/30 disabled:opacity-50 cursor-pointer"
              >
                {isSavingLead ? 'در حال ذخیره...' : editingLead ? 'به‌روزرسانی پرونده' : 'ذخیره فرصت فروش'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}

export default CRMLeadModal;
