import dns from 'node:dns/promises';
import net from 'node:net';
import nodemailer from 'nodemailer';
import { isPrivateOrReservedIp, withDnsTimeout } from '../../lib/ssrfGuard.js';
import { logger } from '../../middleware/logger.js';
import type { EmailSecurity } from '../../lib/storefront/storefrontEmailRules.js';

/**
 * v12 phase 8e (owner's decision 7): the one client of the site's mail server (SMTP, through `nodemailer`).
 *
 * - The server is the one in the settings; its name is resolved here and every address checked as the SSRF guard checks
 *   a web address (AGENTS.md §5.7): an inside, loopback or reserved address is refused. The connection then goes to the
 *   checked address itself, with the name kept for the certificate, so a name that answers otherwise a moment later
 *   (DNS rebinding) never takes it inside. Only the database tests send to a server on this machine
 *   (`ERP_EMAIL_TEST_SMTP` = `127.0.0.1:<port>`, read only while `NODE_ENV` is test).
 * - The password never enters a log, an error or an answer; a failure is reduced to its kind, in Persian.
 * - Every send has its timeouts; a mail is plain text with a fixed subject, never an amount or another person's name.
 */
export const EMAIL_TEST_SMTP_ENV = 'ERP_EMAIL_TEST_SMTP';

/** Whether a host typed in the settings is this machine's test server of the database tests (never outside them) */
export const isTestMailServer = (host: string, port: number, env: NodeJS.ProcessEnv = process.env): boolean =>
  env.NODE_ENV === 'test' && host === '127.0.0.1' && env[EMAIL_TEST_SMTP_ENV] === `${host}:${port}`;
const TIMEOUT_MS = 10_000;

export interface EmailServer {
  host: string;
  port: number;
  security: EmailSecurity;
  username: string;
  password: string;
  fromAddress: string;
  fromName: string;
}

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
}

/**
 * v12 phase 12d: `retryable` false when the receiving server refused the recipient or the mail itself for good
 * (`refusedForGood`); `shopSide` true when the failure is the shop's own server or settings, not this message
 * (`shopSideFailure`): a queue then stops for now instead of trying the next messages; `nothingSent` true when, besides,
 * the message cannot have gone (`nothingSentFailure`), so its try may be given back.
 */
export type EmailSendResult = { ok: true } | { ok: false; error: string; retryable?: boolean; shopSide?: boolean; nothingSent?: boolean };

const UNSAFE = 'نشانی سرور ایمیل داخلی یا رزروشده است و برای امنیت پذیرفته نمی‌شود.';

type Lookup = (host: string) => Promise<Array<{ address: string }>>;
const systemLookup: Lookup = (host) => dns.lookup(host, { all: true });

/** The address to connect to, checked; a test server on this machine only in the database tests */
export async function checkedAddress(host: string, port: number, env: NodeJS.ProcessEnv = process.env, lookup: Lookup = systemLookup): Promise<{ address: string } | { error: string }> {
  if (isTestMailServer(host, port, env)) return { address: host };
  if (net.isIP(host)) return isPrivateOrReservedIp(host) ? { error: UNSAFE } : { address: host };
  let found: Array<{ address: string }> = [];
  try {
    found = await withDnsTimeout(lookup(host));
  } catch {
    found = [];
  }
  if (found.length === 0) return { error: 'نام سرور ایمیل پیدا نشد؛ آن را بررسی کنید.' };
  if (found.some(a => isPrivateOrReservedIp(a.address))) return { error: UNSAFE };
  return { address: found[0].address };
}

/** A Persian sentence for a failure, never the server's own words (they may carry its address or a user name) */
function failureOf(err: unknown): string {
  const code = String((err as { code?: unknown })?.code ?? '');
  const message = String((err as Error)?.message ?? '');
  if (/certificate|altnames|self[- ]signed|CERT_|unable to verify/i.test(message)) return 'گواهی امنیتی سرور ایمیل با نام آن نمی‌خواند یا معتبر نیست؛ نام سرور را همان‌گونه بنویسید که سرویس ایمیل گفته است.';
  if (code === 'EAUTH') return 'سرور ایمیل نام کاربری یا رمز را نپذیرفت.';
  if (code === 'ETIMEDOUT' || code === 'ESOCKET' && /timeout/i.test(message)) return 'سرور ایمیل در زمان پاسخ نداد.';
  if (code === 'ECONNECTION' || code === 'ECONNREFUSED' || code === 'ESOCKET' || code === 'EDNS') return 'به سرور ایمیل وصل نشد؛ نام، درگاه و رمزگذاری را بررسی کنید.';
  if (code === 'ETLS') return 'رمزگذاری با سرور ایمیل برقرار نشد؛ نوع رمزگذاری را بررسی کنید.';
  if (code === 'EENVELOPE') return 'سرور ایمیل نشانی فرستنده یا گیرنده را نپذیرفت.';
  if (code === 'EMESSAGE') return 'سرور ایمیل نامه را نپذیرفت.';
  return 'فرستادن ایمیل نشد.';
}

type MailError = { code?: unknown; responseCode?: unknown; command?: unknown; originalCode?: unknown; timeoutType?: unknown };
const SIGN_IN_REFUSED = [530, 535];
/** How nodemailer names a connection that never reached the server's greeting (round 6, read from nodemailer 10) */
const NEVER_CONNECTED = ['ECONNREFUSED', 'EHOSTUNREACH', 'ENETUNREACH', 'ENOTFOUND', 'EAI_AGAIN'];
const BEFORE_GREETING_TIMEOUTS = ['CONNECT_TIMEOUT', 'GREETING_TIMEOUT', 'UPGRADE_TIMEOUT'];
/** A TLS handshake refused (round 7: only the handshake's codes; a broken record may come after the message) */
const TLS_HANDSHAKE = ['ERR_SSL_WRONG_VERSION_NUMBER', 'ERR_SSL_UNSUPPORTED_PROTOCOL', 'ERR_SSL_NO_PROTOCOLS_AVAILABLE', 'ERR_TLS_CERT_ALTNAME_INVALID'];
const tlsFailure = (originalCode: string) => TLS_HANDSHAKE.includes(originalCode)
  || /^ERR_SSL_.*ALERT_(HANDSHAKE_FAILURE|PROTOCOL_VERSION)$/.test(originalCode) || /CERT|SELF_SIGNED|UNABLE_TO_(GET|VERIFY)/.test(originalCode);

/**
 * v12 phase 12d review (rounds 5 and 6): the message cannot have gone, because the session stopped before it was handed
 * over: the server not reached (its port closed, no route, its name not found, no greeting in time), its encryption or
 * sign-in refused (`ETLS`, a TLS error, `EAUTH`, 530, 535), or the shop's sender address refused with an answer
 * (`MAIL FROM`; without one it is nodemailer's own refusal of this message's size, and 552 is a size refusal too). Each
 * transport sends one message and signs in before it, so none of these can follow a message handed over.
 */
export function nothingSentFailure(err: unknown): boolean {
  const { code, responseCode, command, originalCode, timeoutType } = (err ?? {}) as MailError;
  const cause = String(originalCode ?? '');
  if (code === 'EDNS' || code === 'ETLS' || code === 'EAUTH') return true;
  if ((code === 'ESOCKET' || code === 'ECONNECTION') && (NEVER_CONNECTED.includes(cause) || tlsFailure(cause))) return true;
  if (code === 'ETIMEDOUT' && BEFORE_GREETING_TIMEOUTS.includes(String(timeoutType ?? ''))) return true;
  const answer = Number(responseCode);
  if (SIGN_IN_REFUSED.includes(answer)) return true;
  return (code === 'EENVELOPE' || code === 'EMESSAGE') && Boolean(answer) && answer !== 552 && String(command ?? '').toUpperCase().startsWith('MAIL');
}

/**
 * v12 phase 12d review (round 4): a failure of the shop's own side, never of this message: the server not reached or
 * not answering (`ECONNECTION`, `ETIMEDOUT`, `ESOCKET`, `EDNS`, `ETLS`), its sign-in refused (`EAUTH`, 530, 535), or
 * its sender address refused (`MAIL FROM`). The shop fixes it in its settings; until then every message would fail the
 * same. A lost connection may come after the message was handed over (round 5), so only `nothingSentFailure` gives a
 * try back.
 */
export function shopSideFailure(err: unknown): boolean {
  const { code } = (err ?? {}) as MailError;
  if (['ECONNECTION', 'ETIMEDOUT', 'ESOCKET'].includes(String(code ?? ''))) return true;
  return nothingSentFailure(err);
}

/**
 * v12 phase 12d review: the receiving server refused this message for good, so sending it again changes nothing: a 5xx
 * answer to its recipient or its content, or an address nodemailer itself could not use (no answer code). A 4xx answer
 * (greylisting, a full mailbox for now) passes and is tried again, as is a `5.7.x` answer (round 3: a rights refusal may
 * be the shop's relay as well as the recipient's policy, so it is tried again, at most `EMAIL_ATTEMPTS_MAX` times), and
 * so is a failure of the shop's own side (`shopSideFailure`).
 */
export function refusedForGood(err: unknown): boolean {
  if (shopSideFailure(err)) return false;
  const { code, responseCode, response } = (err ?? {}) as { code?: unknown; responseCode?: unknown; response?: unknown };
  if (code !== 'EENVELOPE' && code !== 'EMESSAGE') return false;
  const answer = Number(responseCode);
  if (!answer) return code === 'EENVELOPE';
  if (/\b5\.7\.\d{1,3}\b/.test(String(response ?? ''))) return false;
  return answer >= 500;
}

export async function sendEmail(server: EmailServer, message: EmailMessage): Promise<EmailSendResult> {
  const checked = await checkedAddress(server.host, server.port);
  if ('error' in checked) return { ok: false, error: checked.error, shopSide: true, nothingSent: true };
  const address = checked.address;
  const transport = nodemailer.createTransport({
    host: address,
    port: server.port,
    secure: server.security === 'tls',
    requireTLS: server.security === 'starttls',
    ignoreTLS: server.security === 'none',
    tls: { servername: net.isIP(server.host) ? undefined : server.host },
    auth: server.username ? { user: server.username, pass: server.password } : undefined,
    connectionTimeout: TIMEOUT_MS,
    greetingTimeout: TIMEOUT_MS,
    socketTimeout: TIMEOUT_MS,
    logger: false,
    debug: false,
  });
  try {
    await transport.sendMail({
      from: server.fromName ? { name: server.fromName, address: server.fromAddress } : server.fromAddress,
      to: message.to, subject: message.subject, text: message.text,
    });
    return { ok: true };
  } catch (err) {
    // only the kind of failure is logged: the server's words may carry its address or a user name
    logger.warn(`Storefront email not sent: ${String((err as { code?: unknown })?.code ?? 'unknown')}`);
    return { ok: false, error: failureOf(err), retryable: !refusedForGood(err), shopSide: shopSideFailure(err), nothingSent: nothingSentFailure(err) };
  } finally {
    transport.close();
  }
}
