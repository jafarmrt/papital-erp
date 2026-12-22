import crypto from 'node:crypto';

/** Time-based one-time codes (RFC 6238: HMAC-SHA1, six digits, thirty seconds), as every authenticator app makes them */
const STEP_SECONDS = 30;
/** a code of the step before or after is accepted too, for a phone clock that is a little off */
const DRIFT_STEPS = 1;
const SECRET_BYTES = 20;
const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const ISSUER = 'Papital ERP';

export function newTotpKey(): string {
  let bits = '';
  for (const byte of crypto.randomBytes(SECRET_BYTES)) bits += byte.toString(2).padStart(8, '0');
  return (bits.match(/.{5}/g) ?? []).map(five => BASE32[parseInt(five, 2)]).join('');
}

function keyBytes(key: string): Buffer {
  const bits = [...key].map(letter => BASE32.indexOf(letter).toString(2).padStart(5, '0')).join('');
  return Buffer.from((bits.match(/.{8}/g) ?? []).map(eight => parseInt(eight, 2)));
}

export function totpStepAt(nowMs: number): number {
  return Math.floor(nowMs / 1000 / STEP_SECONDS);
}

export function totpCode(key: string, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = crypto.createHmac('sha1', keyBytes(key)).update(counter).digest();
  const offset = mac[mac.length - 1] & 0x0f;
  return String((mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

/** The step whose code was typed, or null. A step is used once: `after` is the last one that was accepted. */
export function matchingTotpStep(key: string, code: string, nowMs: number, after = 0): number | null {
  const now = totpStepAt(nowMs);
  let found: number | null = null;
  for (let step = now - DRIFT_STEPS; step <= now + DRIFT_STEPS; step += 1) {
    const same = crypto.timingSafeEqual(Buffer.from(totpCode(key, step)), Buffer.from(code.padEnd(6).slice(0, 6)));
    if (same && step > after && found === null) found = step;
  }
  return found;
}

/** The address an authenticator app on the same phone opens to add the account */
export function totpLink(key: string, username: string): string {
  const label = encodeURIComponent(`${ISSUER}:${username}`);
  return `otpauth://totp/${label}?secret=${key}&issuer=${encodeURIComponent(ISSUER)}&digits=6&period=${STEP_SECONDS}`;
}
