// v12 phase 12d review (round 2): the email hidden in part fits `sent_to`, and only a refusal for good stops the tries
import { describe, expect, it } from 'vitest';
import { STOCK_ALERT_SENT_TO_MAX, maskedEmail } from '../../lib/storefront/storefrontStockAlertContracts';
import { nothingSentFailure, refusedForGood, shopSideFailure } from '../../services/storefront/storefrontEmailClient';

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
    expect(refusedForGood({ code: 'EAUTH', responseCode: 535, command: 'AUTH PLAIN' })).toBe(false);
    expect(refusedForGood({ code: 'EENVELOPE', command: 'API', message: 'No recipients defined' })).toBe(true);
    expect(refusedForGood({ code: 'ECONNECTION' })).toBe(false);
    expect(refusedForGood(undefined)).toBe(false);
  });

  it('names a failure of the shop\'s own server or settings, never one of a message', () => {
    for (const err of [{ code: 'ECONNECTION' }, { code: 'ETIMEDOUT' }, { code: 'EAUTH', responseCode: 535 }, { code: 'EENVELOPE', responseCode: 530, command: 'RCPT TO' }, { code: 'EENVELOPE', responseCode: 553, command: 'MAIL FROM' }]) {
      expect(shopSideFailure(err), JSON.stringify(err)).toBe(true);
    }
    for (const err of [{ code: 'EENVELOPE', responseCode: 550, command: 'RCPT TO' }, { code: 'EENVELOPE', responseCode: 450, command: 'RCPT TO' }, { code: 'EMESSAGE', responseCode: 554, command: 'DATA' }, undefined]) {
      expect(shopSideFailure(err), JSON.stringify(err)).toBe(false);
    }
  });

  it('gives a try back only when the message cannot have gone (round 5)', () => {
    // the shapes nodemailer 10 gives (round 6)
    for (const err of [
      { code: 'EAUTH', responseCode: 535, command: 'AUTH PLAIN' }, { code: 'ETLS' }, { code: 'EDNS' },
      { code: 'ESOCKET', originalCode: 'ECONNREFUSED', command: 'CONN' }, { code: 'ESOCKET', originalCode: 'ERR_SSL_WRONG_VERSION_NUMBER', command: 'CONN' },
      { code: 'ESOCKET', originalCode: 'DEPTH_ZERO_SELF_SIGNED_CERT', command: 'CONN' },
      { code: 'ETIMEDOUT', timeoutType: 'GREETING_TIMEOUT', command: 'CONN' }, { code: 'ETIMEDOUT', timeoutType: 'CONNECT_TIMEOUT', command: 'CONN' },
      { code: 'ETIMEDOUT', timeoutType: 'UPGRADE_TIMEOUT', command: 'CONN' }, { code: 'ESOCKET', originalCode: 'EHOSTUNREACH', command: 'CONN' },
      { code: 'ESOCKET', originalCode: 'ENETUNREACH', command: 'CONN' }, { code: 'ESOCKET', originalCode: 'ERR_SSL_SSLV3_ALERT_HANDSHAKE_FAILURE', command: 'CONN' },
      { code: 'EENVELOPE', responseCode: 553, command: 'MAIL FROM' },
    ]) {
      expect(nothingSentFailure(err), JSON.stringify(err)).toBe(true);
    }
    for (const err of [
      { code: 'ETIMEDOUT', timeoutType: 'SOCKET_TIMEOUT', command: 'CONN' }, { code: 'ESOCKET', originalCode: 'ECONNRESET', command: 'CONN' },
      { code: 'ECONNECTION', command: 'CONN' }, { code: 'EMESSAGE', command: 'MAIL FROM' },
      { code: 'ESOCKET', originalCode: 'ERR_SSL_DECRYPTION_FAILED_OR_BAD_RECORD_MAC', command: 'CONN' },
      { code: 'ESOCKET', originalCode: 'ERR_SSL_SSLV3_ALERT_BAD_RECORD_MAC', command: 'CONN' }, { code: 'EENVELOPE', responseCode: 552, command: 'MAIL FROM' },
      { code: 'EENVELOPE', responseCode: 550, command: 'RCPT TO' },
    ]) {
      expect(nothingSentFailure(err), JSON.stringify(err)).toBe(false);
    }
    // a lost connection still stops a queue; a too-large message is not the shop's side
    expect(shopSideFailure({ code: 'ETIMEDOUT', command: 'CONN' })).toBe(true);
    expect(shopSideFailure({ code: 'EMESSAGE', command: 'MAIL FROM' })).toBe(false);
  });
});
