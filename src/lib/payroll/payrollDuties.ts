/**
 * v10.0.193 (TD-1083 / TD-1084, OBS-R2-48, payroll duties plan decisions t1 to t3 «الف»): a payslip is issued as a draft
 * and approved separately with `piecework.payroll_approve`; the user who issued a payslip does not approve it. The system
 * admin is exempt, and the audit row names who acted. One rule for the server (`src/services/piecework/payrollDuties.ts`)
 * and the payroll screens, which show the button disabled with the reason.
 *
 * v11 (owner's decision 7 Aban 1405, for the 1405 replay and after: the accountant issues, the manager approves): once
 * another user has approved the payslip, its issuer may pay it and void its payment. The payslip keeps who approved it
 * (`approvedById`, migration 0012); a payslip with no approver (approved before v11, or issued already approved before
 * v10.0.193) or approved by its issuer as system admin is not paid by its issuer.
 *
 * v12 (full review fixes, package 2): the figures of a payslip are its issuer's and those of the user who last changed an
 * amount of the draft (`amountsEditedById`, migration 0056), so both follow the issuer's rule. And nobody approves or pays
 * their own payslip (its personnel is linked to them), as a workshop reviewer never approves their own report.
 */

export const PAYROLL_ISSUER_CANNOT_APPROVE = 'PAYROLL_ISSUER_CANNOT_APPROVE';
export const PAYROLL_ISSUER_CANNOT_PAY = 'PAYROLL_ISSUER_CANNOT_PAY';
export const PAYROLL_EDITOR_CANNOT_APPROVE = 'PAYROLL_EDITOR_CANNOT_APPROVE';
export const PAYROLL_EDITOR_CANNOT_PAY = 'PAYROLL_EDITOR_CANNOT_PAY';
export const PAYROLL_OWN_PAYSLIP = 'PAYROLL_OWN_PAYSLIP';

export type PayrollDuty = 'approve' | 'pay';

export interface PayrollDutyViewer {
  id: number;
  isAdmin: boolean;
}

/** What the rule reads of a payslip; `personnelUserId` is the user its personnel is linked to */
export interface PayrollDutyFacts {
  createdById?: number | null;
  amountsEditedById?: number | null;
  approvedById?: number | null;
  personnelUserId?: number | null;
  status?: string | null;
}

export interface PayrollDutyRefusal {
  code: string;
  message: string;
}

/** Why this user may not do this duty on the payslip, or null when they may */
export function payrollDutyRefusal(payroll: PayrollDutyFacts, viewer: PayrollDutyViewer | null, duty: PayrollDuty): PayrollDutyRefusal | null {
  if (!viewer || viewer.isAdmin) return null;
  const isViewer = (id: number | null | undefined) => id !== null && id !== undefined && id === viewer.id;
  if (isViewer(payroll.personnelUserId)) {
    return {
      code: PAYROLL_OWN_PAYSLIP,
      message: duty === 'approve'
        ? 'این فیش حقوق خودتان است؛ تأیید آن با کاربر دیگری است.'
        : 'این فیش حقوق خودتان است؛ پرداخت آن و ابطال پرداختش با کاربر دیگری است.',
    };
  }
  const isIssuer = isViewer(payroll.createdById);
  if (!isIssuer && !isViewer(payroll.amountsEditedById)) return null;
  if (duty === 'approve') {
    return isIssuer
      ? { code: PAYROLL_ISSUER_CANNOT_APPROVE, message: 'این فیش را خودتان صادر کرده‌اید؛ تأیید آن با کاربر دیگری است.' }
      : { code: PAYROLL_EDITOR_CANNOT_APPROVE, message: 'مبلغ این فیش را آخرین بار خودتان تغییر داده‌اید؛ تأیید آن با کاربر دیگری است.' };
  }
  const approverId = payroll.approvedById ?? null;
  const isDraft = !payroll.status || payroll.status === 'draft';
  if (!isDraft && approverId !== null && approverId !== viewer.id) return null;
  const code = isIssuer ? PAYROLL_ISSUER_CANNOT_PAY : PAYROLL_EDITOR_CANNOT_PAY;
  const did = isIssuer ? 'این فیش را خودتان صادر' : 'مبلغ این فیش را خودتان تغییر';
  if (isDraft) return { code, message: `${did} ${isIssuer ? 'کرده‌اید' : 'داده‌اید'}؛ پس از تأیید کاربر دیگری می‌توانید آن را بپردازید.` };
  // once something is paid, the payslip no longer returns to draft: what is left is the rest of the payment and its void
  if (payroll.status !== 'approved') {
    return {
      code,
      message: approverId === viewer.id
        ? `${isIssuer ? 'این فیش را خودتان صادر و تأیید کرده‌اید' : 'مبلغ این فیش را خودتان تغییر داده و آن را تأیید کرده‌اید'}؛ پرداخت آن و ابطال پرداختش با کاربر دیگری است.`
        : 'تأییدکنندهٔ این فیش ثبت نشده است (پیش از این نسخه تأیید شده)؛ پرداخت آن و ابطال پرداختش با کاربر دیگری است.',
    };
  }
  return {
    code,
    message: approverId === viewer.id
      ? `${isIssuer ? 'این فیش را خودتان صادر و تأیید کرده‌اید' : 'مبلغ این فیش را خودتان تغییر داده و آن را تأیید کرده‌اید'}؛ پرداخت آن با کاربر دیگری است.`
      : 'تأییدکنندهٔ این فیش ثبت نشده است (پیش از این نسخه تأیید شده)؛ پرداخت آن با کاربر دیگری است، یا اگر سند حسابداری آن هنوز پیش‌نویس است، کاربر دیگری فیش را به پیش‌نویس برگرداند و دوباره تأیید کند.',
  };
}
