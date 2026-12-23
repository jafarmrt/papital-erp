import { describe, expect, it } from 'vitest';
import { isCancelAction } from '../../lib/workflow/refusalAction';
import { WorkflowTransitionExecutor } from '../../services/workflow/workflowTransitionExecutor';

/** Full review fixes, package 8: whether an action refuses a record decides its inbox card and the notice to its maker */
const REFUSALS = [
  'رد', 'رد درخواست', 'رد و بازگشت', 'رد تأیید قبلی', '«رد» سند', 'ردّ درخواست', 'ردِ درخواست', 'ردکردن درخواست', 'رد\u200cشده',
  'برگشت و رد سند تأییدشده', 'اعلام رد تأییدیه', 'تأیید رد درخواست', 'تغییر وضعیت به رد شده', 'رد درخواست لغو',
  'عدم تأیید', 'عدم تایید سند', 'عدم تائید', 'عدم تأييد', 'عدم\u200cتأیید', 'لغو سفارش', 'مخالفت با درخواست', 'ثبت رد', 'اعلام رد', 'درخواست لغو', '(لغو)', 'عدم تأییدیه',
  'لغو یا رد سفارش', 'رد یا لغو', 'رد/لغو', 'مخالفت یا رد', 'رد / برگشت جهت اصلاح', 'رد یا بازگشت به پیش‌نویس',
  'رد یا عدم پذیرش', 'رد/عدم موافقت', 'رد/برگشت برای تأیید مجدد', 'رد فاکتور/سند تأییدشده',
  'ابطال یا لغو سفارش', 'انصراف یا لغو درخواست', 'برگشت یا رد درخواست', 'عودت یا رد فاکتور', 'عدم پذیرش یا رد درخواست',
];
const NOT_REFUSALS = [
  'تأیید موارد ارسالی', 'ثبت برآورد هزینه', 'تأیید عملکرد مالی', 'ردیابی مرسوله', 'مورد تأیید است', 'بازگشت به پیش‌نویس', '',
  'بررسی و تایید یا رد', 'تأیید یا رد', 'تأیید نهایی یا رد', 'تأیید/رد', 'تأیید (یا رد)', 'تأیید یا عدم تأیید', 'بازگشت پس از رد',
  'تأیید یا رد درخواست', 'تأیید یا رد نهایی', 'رد یا تأیید', 'برگشت یا تأیید', 'بازگشت یا ارسال', 'بررسی یا رد', 'ارسال به مدیر یا رد', 'امضا یا رد', 'تأیید و رد', 'تأیید - رد', 'تأیید / لغو سفارش', 'بازگشایی سند رد شده', 'بازگشایی پس از لغو', 'بازگشت بعد از رد سند',
];

describe('isNegativeTransition', () => {
  it('reads a refusal from a title only where it stands as a word', () => {
    expect(REFUSALS.filter(title => !WorkflowTransitionExecutor.isNegativeTransition('action_1', title))).toEqual([]);
    expect(NOT_REFUSALS.filter(title => WorkflowTransitionExecutor.isNegativeTransition('action_1', title))).toEqual([]);
  });

  it('reads a refusal from the action key', () => {
    expect(['reject', 'reject_request', 'qc_fail', 'cancel_order'].every(key => WorkflowTransitionExecutor.isNegativeTransition(key, ''))).toBe(true);
    expect(WorkflowTransitionExecutor.isNegativeTransition('approve', '')).toBe(false);
  });

  it('tells a cancellation from a refusal', () => {
    expect([isCancelAction('cancel_order'), isCancelAction('reject_request'), isCancelAction(null)]).toEqual([true, false, false]);
  });
});
