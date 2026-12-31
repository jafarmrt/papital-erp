/**
 * v12 evaluation: a sales file that is lost while its proforma is still open. The proforma goes on holding its goods unless
 * somebody says otherwise, so the save asks: `cancel` voids it with the file, `keep` leaves it as it is.
 */
export const LOST_LEAD_PROFORMA_DECISIONS = ['cancel', 'keep'] as const;
export type LostLeadProformaDecision = (typeof LOST_LEAD_PROFORMA_DECISIONS)[number];

/** 409 of a save that closes such a file without the answer */
export const LOST_LEAD_PROFORMA_CODE = 'CRM_LEAD_PROFORMA_DECISION_NEEDED';

/** Said when the cancel that goes with the file is stopped, for example by money received on the proforma */
export const LOST_LEAD_KEEP_HINT = 'برای بستن پرونده بی لغو آن، «پیش‌فاکتور بماند» را انتخاب کنید.';
