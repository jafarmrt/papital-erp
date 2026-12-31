import { describe, expect, it } from 'vitest';
import { batchApproveMessage } from '../../lib/accounting/voucherBatch';

// request 23: a batch approval names each voucher it left out with its reason, the first five and how many more
describe('the message of a batch approval', () => {
  const refused = (n: number) => Array.from({ length: n }, (_, i) => ({ id: i + 1, voucherNumber: i + 11, reason: `R${i + 1}` }));
  it('lists up to five refusals and counts the rest', () => {
    expect(batchApproveMessage({ approvedCount: 2, refused: [] })).toBe('۲ سند پیش‌نویس تأیید حسابداری شد.');
    expect(batchApproveMessage({ approvedCount: 2, refused: refused(1) })).toContain('۱ سند تأیید نشد: سند ۱۱ (R1).');
    const many = batchApproveMessage({ approvedCount: 0, refused: refused(7) });
    expect(many).toContain('سند ۱۵ (R5) و ۲ سند دیگر');
    expect(many).not.toContain('R6');
  });
});
