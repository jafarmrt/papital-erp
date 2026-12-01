// v12 phase 12d review (round 2): the email hidden in part fits `sent_to`, and only a refusal for good stops the tries
import { describe, expect, it } from 'vitest';
import { STOCK_ALERT_SENT_TO_MAX, maskedEmail } from '../../lib/storefront/storefrontStockAlertContracts';
import { refusedForGood } from '../../services/storefront/storefrontEmailClient';

describe('stock alert email rules', () => {
  it('hides an email in part and never past the length sent_to holds', () => {
    expect(maskedEmail('buyer@example.com')).toBe('bu***@example.com');
    expect(maskedEmail('ab@example.com')).toBe('a***@example.com');
    const long = `someone@${'a'.repeat(200)}.example`;
    expect(maskedEmail(long).length).toBe(STOCK_ALERT_SENT_TO_MAX);
    expect(maskedEmail(long).startsWith('so***@')).toBe(true);
  });

  it('stops the tries only on a 5xx refusal of the recipient or the message', () => {
    expect(refusedForGood({ code: 'EENVELOPE', responseCode: 550, command: 'RCPT TO' })).toBe(true);
    expect(refusedForGood({ code: 'EMESSAGE', responseCode: 554, command: 'DATA' })).toBe(true);
    expect(refusedForGood({ code: 'EENVELOPE', responseCode: 450, command: 'RCPT TO' })).toBe(false);
    expect(refusedForGood({ code: 'EMESSAGE', responseCode: 451, command: 'DATA' })).toBe(false);
    expect(refusedForGood({ code: 'EENVELOPE', responseCode: 553, command: 'MAIL FROM' })).toBe(false);
    expect(refusedForGood({ code: 'EENVELOPE', responseCode: 550, command: 'RCPT TO', response: '550 5.7.1 Relaying denied' })).toBe(false);
    expect(refusedForGood({ code: 'EENVELOPE', responseCode: 530, command: 'RCPT TO', response: '530 Authentication required' })).toBe(false);
    expect(refusedForGood({ code: 'EENVELOPE', command: 'API', message: 'No recipients defined' })).toBe(true);
    expect(refusedForGood({ code: 'ECONNECTION' })).toBe(false);
    expect(refusedForGood(undefined)).toBe(false);
  });
});
