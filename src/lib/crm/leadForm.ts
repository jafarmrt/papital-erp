import type { ContactPerson, CRMLead } from '../../types';
import { getFutureJalaliDate, isoToJalaliDate } from '../../utils';
import type { LostLeadProformaDecision } from './lostLeadProforma';
import { leadProbability, probabilityAfterMove, probabilityOfStage } from './leadStageProbability';

/** The window of a sales file (`CRMLeadModal`): its fields, as it opens for a new file and for a saved one */
export interface LeadForm {
  title: string;
  customerId: string;
  customerName: string;
  phone: string;
  company: string;
  contacts: ContactPerson[];
  source: string;
  stage: string;
  estimatedValue: number;
  currency: string;
  probability: number;
  assignedTo: string;
  assignedPersonnelId: number | null;
  expectedCloseDate: string;
  notes: string;
  lostReason: string;
  lostReasonNote: string;
  proformaDecision: LostLeadProformaDecision | '';
  /** v12 evaluation: only a new file asks these two; a saved one records its follow-ups as activities */
  nextFollowUpDate: string;
  nextFollowUpTask: string;
}

interface LeadFormSeller { name: string; personnelId: number | null }

const FIRST_STAGE = 'lead';

export function newLeadForm(seller: LeadFormSeller): LeadForm {
  return {
    title: '', customerId: '', customerName: '', phone: '', company: '', contacts: [],
    source: 'تماس تلفنی',
    stage: FIRST_STAGE,
    estimatedValue: 0,
    currency: 'IRR',
    probability: probabilityOfStage(FIRST_STAGE),
    assignedTo: seller.name,
    assignedPersonnelId: seller.personnelId,
    expectedCloseDate: getFutureJalaliDate(30),
    notes: '', lostReason: '', lostReasonNote: '', proformaDecision: '',
    nextFollowUpDate: '', nextFollowUpTask: '',
  };
}

export function leadFormOf(lead: CRMLead, seller: LeadFormSeller): LeadForm {
  const stage = lead.stage || FIRST_STAGE;
  return {
    ...newLeadForm(seller),
    title: lead.title,
    customerId: lead.customerId ? String(lead.customerId) : '',
    customerName: lead.customerName || '',
    phone: lead.phone || '',
    company: lead.company || '',
    contacts: Array.isArray(lead.contacts) ? lead.contacts : [],
    source: lead.source || 'تماس تلفنی',
    stage,
    estimatedValue: lead.estimatedValue || 0,
    currency: lead.currency || 'IRR',
    probability: leadProbability({ stage, probability: lead.probability }),
    // v7.0.132 (TD-232): تاریخ ذخیره‌شده میلادی ISO است؛ فرم شمسی می‌گیرد
    expectedCloseDate: isoToJalaliDate(lead.expectedCloseDate) || getFutureJalaliDate(30),
    notes: lead.notes || '',
    lostReason: lead.lostReason || '',
    lostReasonNote: lead.lostReasonNote || '',
  };
}

/** The chance follows the stage picked in the form, by the rule of a move in the funnel */
export function withLeadStage<T extends { stage: string; probability: number }>(form: T, stage: string): T {
  return { ...form, stage, probability: probabilityAfterMove(form.stage, stage, form.probability) };
}
