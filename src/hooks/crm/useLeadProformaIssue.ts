import { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'react-hot-toast';
import { fetchJson } from '../../api';
import type { CRMLead, Item } from '../../types';
import { errorMessageOf } from '../../utils';
import { QUERY_KEYS } from '../../lib/queryKeys';
import { ITEM_PICK_WITH_RESERVED_URL } from '../../lib/permissions/pickLists';
import { pickedInvoiceLines, type LeadPick } from '../../lib/crm/leadPicks';
import { canIssueLeadProforma } from '../../lib/crm/leadProformaRule';
import { leadProformaState } from '../../lib/crm/leadProformaState';
import { leadPartyDifferences, leadPartyName, type LeadPartyDecision } from '../../lib/customers/leadParty';
import { partyNumbersOf } from '../../lib/customers/partyMatch';
import { useConvertLeadToCustomerMutation } from '../queries/useCustomerQueries';
import type { useLeadPartyQuestion } from './useLeadPartyQuestion';

const NO_PICKS: LeadPick[] = [];
const named = (names: readonly string[]) => names.map(name => `«${name}»`).join('، ');

/** «صدور پیش‌فاکتور» of a sales file: its party first, then the form of the proforma, with the goods picked in its stock tab */
export function useLeadProformaIssue({ askParty, sendWithPartyAnswer }: Pick<ReturnType<typeof useLeadPartyQuestion>, 'askParty' | 'sendWithPartyAnswer'>) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  // v10.2 package 7 (OBS-R2-31): one conversion at a time; a second click while it runs does nothing
  const convertingRef = useRef(false);
  const convertLead = useConvertLeadToCustomerMutation();
  const [convertingLeadId, setConvertingLeadId] = useState<number | null>(null);

  /**
   * Full review fixes, package 8: the proforma goes to this party's account, so a file that says another name or phone than
   * its party is shown before the form opens, and the seller may say it is a new customer. Null when they stop there.
   */
  const convertWithParty = async (lead: CRMLead) => {
    let answered: LeadPartyDecision | undefined;
    const convert = async (partyDecision?: LeadPartyDecision) => {
      answered = partyDecision;
      toast.loading('در حال ثبت رسمی مشتری و انتقال به صدور پیش‌فاکتور...', { id: 'convert-lead' });
      try {
        return await convertLead.mutateAsync({ leadId: lead.id, partyDecision });
      } finally {
        toast.dismiss('convert-lead');
      }
    };
    const res = await sendWithPartyAnswer(convert);
    const party = res?.customer;
    if (!res || !party || answered) return res;
    // the file as the server has it now, which a colleague may have edited since this list was read
    const file = res.lead ?? lead;
    const differences = leadPartyDifferences(file, party);
    if (differences.length === 0) return res;
    const decision = await askParty({
      who: { name: leadPartyName(file), phone: file.phone || '' },
      candidates: [{ id: party.id, name: party.name, contactName: party.contactName || '', phone: partyNumbersOf(party).join(', '), by: 'linked' }],
    }, differences);
    if (!decision) return null;
    return decision.choice === 'same' ? res : sendWithPartyAnswer(convert, decision);
  };

  /** v12 evaluation: the picked goods as the picker of the form reads them, with what is reserved of each, read now */
  const readPicked = async (picks: readonly LeadPick[], currency: string | undefined) => {
    if (picks.length === 0) return pickedInvoiceLines([], [], currency);
    const ids = picks.map(p => p.itemId).join(',');
    const res = await queryClient.fetchQuery({
      queryKey: [...QUERY_KEYS.items.all, 'options', { reserved: 1, ids }],
      queryFn: ({ signal }) => fetchJson<{ data?: Item[] }>(`${ITEM_PICK_WITH_RESERVED_URL}&ids=${ids}`, { signal }),
      staleTime: 0,
    });
    return pickedInvoiceLines(picks, res?.data ?? [], currency);
  };

  const issueProforma = async (lead: CRMLead, picks: readonly LeadPick[] = NO_PICKS) => {
    if (Number(lead.hasProforma) === 1) {
      toast.error('برای این پرونده فروش قبلاً پیش‌فاکتور صادر شده است. هر پرونده فروش تنها مجاز به داشتن یک پیش‌فاکتور است.');
      return;
    }

    // v11 6.3p (U17): any open lead; the saved proforma moves it to «پیش‌فاکتور و پیشنهاد», not the conversion
    if (!canIssueLeadProforma(lead)) {
      toast.error('پرونده فروش بسته‌شده («فروش موفق» یا «از دست رفته») پیش‌فاکتور تازه نمی‌گیرد.');
      return;
    }

    if (convertingRef.current) return;
    convertingRef.current = true;
    setConvertingLeadId(lead.id);
    try {
      // before the party is recorded, so a failure here leaves nothing behind
      const picked = await readPicked(picks, lead.currency);
      const res = await convertWithParty(lead);
      if (!res) return;
      if (res.customerCreated) toast.success('مشتری با موفقیت در حساب‌ها ثبت گردید.');
      if (picked.missing.length > 0) toast.error(`${named(picked.missing)} دیگر در فهرست کالا نیست و به پیش‌فاکتور نرفت.`, { duration: 8000 });
      if (picked.withoutPrice.length > 0) toast(`${named(picked.withoutPrice)} قیمتی به ارز این پرونده ندارد؛ قیمت را در پیش‌فاکتور بنویسید.`, { duration: 8000 });

      // Navigate to create invoice page with pre-filled buyer details
      // v10.0.177 (OBS-R2-30): نشانی خریدار فقط از مشتری، نه یادداشت پرونده؛ v10.0.213 (OBS-R1-102): فرم فاکتور فروش
      void navigate('/invoices/create', { state: leadProformaState(lead, res.customer, picked.lines) });
    } catch (err) {
      toast.error(errorMessageOf(err) || 'خطا در تبدیل پرونده فروش به مشتری');
    } finally {
      convertingRef.current = false;
      setConvertingLeadId(null);
    }
  };

  return { issueProforma, convertingLeadId };
}
