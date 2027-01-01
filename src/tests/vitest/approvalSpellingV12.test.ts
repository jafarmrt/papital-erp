import { afterEach, describe, expect, it, vi } from 'vitest';
import { approvalSpelling, withApprovalSpelling } from '../../lib/text/approvalSpelling';
import { workflowTaskArrivedNotice } from '../../lib/notifications/notificationNotices';
import { FORBIDDEN } from '../../../scripts/ui-wording-ratchet';

const fetchJson = vi.hoisted(() => vi.fn());
vi.mock('../../api', () => ({ fetchJson }));
afterEach(() => fetchJson.mockReset());

describe('v12 evaluation: the word for approval is written one way', () => {
  it('the old spelling of a stored name is written with the one of the app', () => {
    expect(approvalSpelling('تایید مدیر و تائید مالی')).toBe('تأیید مدیر و تأیید مالی');
    expect(approvalSpelling('تأیید')).toBe('تأیید');
  });

  it('only names, titles and descriptions change; a comment stays as its writer wrote it', () => {
    const answer = { data: [{ id: 3, stepTitle: 'تایید مدیر', comment: 'تایید شد', actions: [{ name: 'تایید', code: 'approve' }], at: null }] };
    expect(withApprovalSpelling(answer)).toEqual({
      data: [{ id: 3, stepTitle: 'تأیید مدیر', comment: 'تایید شد', actions: [{ name: 'تأیید', code: 'approve' }], at: null }],
    });
  });

  it('the workflow reads pass through it', async () => {
    const { fetchWorkflow } = await import('../../lib/workflow/fetchWorkflow');
    fetchJson.mockResolvedValue({ title: 'تایید فاکتور' });
    expect(await fetchWorkflow('/workflows/1')).toEqual({ title: 'تأیید فاکتور' });
    expect(fetchJson).toHaveBeenCalledWith('/workflows/1');
  });

  it('the notice of a new task writes an old stored step name with it', () => {
    expect(workflowTaskArrivedNotice({ taskTitle: 'تایید مدیر', entityLabel: 'فاکتور', reference: '12' }).message).toContain('«تأیید مدیر»');
  });

  it('the wording ratchet refuses the old spelling in a new text', () => {
    expect(FORBIDDEN.test('تایید نهایی')).toBe(true);
    expect(FORBIDDEN.test('تأییدات')).toBe(true);
    expect(FORBIDDEN.test('تأیید نهایی')).toBe(false);
  });
});
