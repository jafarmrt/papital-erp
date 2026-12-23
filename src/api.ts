import { fetchThroughStartup } from './lib/systemStarting';
import { holdReplayedSubmissionKey, inFlightRetryDelayMs, isInFlightResponse, releaseSubmissionKey, settlesSubmissionKey, submissionKeyFor } from './lib/submissionKey';
import { PASSWORD_RESET_REQUIRED } from './lib/auth/passwordReset';
import { BODY_TOO_LARGE_MESSAGE } from './lib/attachments/attachmentBodyLimit';
import { ACCOUNTS_LOCKED, LOCKED_PERIOD_HEADER, encodeLockedPeriodReason } from './lib/accounting/accountingLock';
import { askLockedPeriodReason } from './lib/accounting/lockedPeriodPrompt';
import { SUBMISSION_REPLAYED_EVENT, idempotentReplayMessage, isIdempotentReplay } from './lib/idempotentReplay';

export const API_URL = '/api';

export class ApiError extends Error {
  public readonly code: string;
  public readonly status: number;
  public readonly details?: any;

  constructor(message: string, code = 'INTERNAL_ERROR', status = 500, details?: any) {
    super(message);
    Object.setPrototypeOf(this, new.target.prototype);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export class ProtocolError extends ApiError {
  constructor(message: string, status = 500, details?: any) {
    super(message, 'PROTOCOL_ERROR', status, details);
    this.name = 'ProtocolError';
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export function isAbortError(err: unknown): boolean {
  if (!err) return false;
  if (typeof err === 'object') {
    const e = err as any;
    if (e.name === 'AbortError') return true;
    if (typeof e.message === 'string' && (
      e.message.includes('The operation was aborted') ||
      e.message.toLowerCase().includes('aborted') ||
      e.message.toLowerCase().includes('user aborted')
    )) {
      return true;
    }
  }
  return false;
}

let inMemoryCsrfToken: string | null = null;
let inMemoryAuthToken: string | null = null;

export function setCsrfToken(token: string | null | undefined): void {
  inMemoryCsrfToken = token || null;
  if (typeof document !== 'undefined') {
    if (token) {
      document.cookie = `csrf_token=${encodeURIComponent(token)}; path=/; SameSite=Lax; Secure; max-age=86400`;
    } else {
      document.cookie = `csrf_token=; path=/; SameSite=Lax; Secure; max-age=0`;
    }
    try {
      localStorage.removeItem('csrf_token');
    } catch {
      // Ignore if localStorage unavailable
    }
  }
}

export function getCsrfToken(): string | null {
  if (inMemoryCsrfToken) return inMemoryCsrfToken;
  if (typeof document !== 'undefined') {
    const match = document.cookie.match(/(?:^|;\s*)csrf_token=([^;]*)/);
    if (match && match[1]) {
      const decoded = decodeURIComponent(match[1]);
      inMemoryCsrfToken = decoded;
      return decoded;
    }
  }
  return null;
}

let activeCsrfRefreshPromise: Promise<string | null> | null = null;

async function refreshActiveCsrfToken(): Promise<string | null> {
  if (activeCsrfRefreshPromise) {
    return activeCsrfRefreshPromise;
  }
  activeCsrfRefreshPromise = (async () => {
    try {
      const csrfRes = await fetch(`${API_URL}/auth/csrf`, {
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' }
      });
      if (csrfRes.ok) {
        const csrfData = await csrfRes.json().catch(() => null);
        if (csrfData?.csrfToken) {
          setCsrfToken(csrfData.csrfToken);
          return csrfData.csrfToken;
        }
      }
      return null;
    } catch {
      return null;
    } finally {
      activeCsrfRefreshPromise = null;
    }
  })();
  return activeCsrfRefreshPromise;
}

export function setAuthToken(token: string | null | undefined): void {
  inMemoryAuthToken = token || null;
}

export function getAuthToken(): string | null {
  return inMemoryAuthToken;
}

/**
 * مسیرهای ورود، راه‌اندازی و بررسی نشست: بدون پیش‌گرفتن توکن CSRF و کلید Idempotency،
 * و پاسخ 401 آن‌ها کاربر را خارج نمی‌کند.
 * v7.0.61 (audit P3-9): تطبیق دقیق مسیر؛ پیش‌تر `includes('/me')` مسیرهایی مثل `/menu-visibility`
 * و هر مسیری که رشته جستجویش «/login» یا «/setup» داشت را هم عمومی حساب می‌کرد.
 */
const PUBLIC_API_PATHS = new Set([
  '/login', '/auth/login',
  '/check-setup', '/setup',
  '/public-settings',
  '/csrf', '/auth/csrf',
  '/me', '/auth/me',
]);

function apiPathOf(endpoint: string): string {
  let path = endpoint.split(/[?#]/)[0];
  if (!path.startsWith('/')) path = `/${path}`;
  if (path === '/api' || path.startsWith('/api/')) path = path.substring(4);
  if (path.length > 1 && path.endsWith('/')) path = path.slice(0, -1);
  return path;
}

export function isPublicApiEndpoint(endpoint: string): boolean {
  return PUBLIC_API_PATHS.has(apiPathOf(endpoint));
}

/**
 * v10.1.44 (OBS-R2-18): the only answers whose `token` / `csrfToken` the browser keeps: the session endpoints
 * (login, setup, CSRF, session check) and the profile, which answers a fresh session after a password change.
 * A field of the same name in any other answer is data, never the session.
 */
const SESSION_TOKEN_PATHS = new Set([
  '/login', '/auth/login',
  '/setup',
  '/csrf', '/auth/csrf',
  '/me', '/auth/me',
  '/users/profile',
  // 10.2 package 8 (D-07): «بستن دستگاه‌های دیگر» issues this device's token again
  '/auth/sessions/close-others',
]);

export function issuesSessionTokens(endpoint: string): boolean {
  return SESSION_TOKEN_PATHS.has(apiPathOf(endpoint));
}

/** v9.0.307 (TD-670): پیام قطع ارتباط هنگام ثبت؛ معلوم نیست کارساز ثبت را انجام داده است یا نه */
export const UNCONFIRMED_MUTATION_MESSAGE = 'ارتباط با سرور قطع شد و معلوم نیست ثبت انجام شد یا نه. وضعیت را بررسی کنید و اگر ثبت نشده بود، دوباره بفرستید.';

/** v9.0.308 (TD-679): پیام پایان انتظار برای ثبتی که کارساز هنوز انجامش می‌دهد */
export const IN_FLIGHT_STILL_RUNNING_MESSAGE = 'ثبت پیشین هنوز در سرور در حال انجام است. کمی بعد وضعیت را بررسی کنید؛ ارسال دوباره نتیجه همان ثبت را می‌گیرد.';

/** بیشینه بار انتظار برای نتیجه درخواستی که سرور «در حال پردازش» گزارش می‌کند (هر بار به اندازه Retry-After) */
const IN_FLIGHT_MAX_WAITS = 15;

export interface FetchJsonOptions extends RequestInit {
  /**
   * 10.3: the caller handles the «already registered» notice (`isIdempotentReplay`) itself; without it a write answered with
   * the notice fails with `ApiError` code `IDEMPOTENT_REPLAY` and the notice text
   */
  acceptReplay?: boolean;
}

/** The options as `fetch` takes them */
function requestInitOf(options?: FetchJsonOptions): RequestInit | undefined {
  if (!options || !('acceptReplay' in options)) return options;
  const init: FetchJsonOptions = { ...options };
  delete init.acceptReplay;
  return init;
}

/**
 * v8.0.79 (TD-329): `inFlightWaits` شمار انتظارهای انجام‌شده برای پاسخ ۴۰۹ «در حال پردازش» است (فقط فراخوانی درونی).
 */
export async function fetchJson<T = any>(endpoint: string, options?: FetchJsonOptions, retries = 1, inFlightWaits = 0): Promise<T> {
  const method = (options?.method || 'GET').toUpperCase();
  const isMutation = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method);
  const cleanEndpoint = endpoint.startsWith('/') ? endpoint : `/${endpoint}`;
  const isPublicEndpoint = isPublicApiEndpoint(cleanEndpoint);

  // Proactively acquire CSRF token if missing for mutation requests on authenticated routes
  let csrfToken = getCsrfToken();
  if (isMutation && !csrfToken && !isPublicEndpoint && typeof window !== 'undefined') {
    const refreshedToken = await refreshActiveCsrfToken();
    if (refreshedToken) {
      csrfToken = refreshedToken;
    }
  }

  const authToken = getAuthToken();
  
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(csrfToken ? { 'X-CSRF-Token': csrfToken } : {}),
    ...(authToken ? { 'Authorization': `Bearer ${authToken}` } : {}),
    ...((options?.headers as Record<string, string>) || {}),
  };

  // Auto-attach Idempotency-Key for mutating requests if not explicitly supplied
  // v8.0.79 (TD-329): کلید از محتوای ارسال (submissionKeyFor) و در تلاش دوباره همان کلید؛ options فراخواننده دست نمی‌خورد
  let idempotencyKey: string | null = null;
  if (isMutation && !isPublicEndpoint) {
    const existingKey = headers['Idempotency-Key'] || headers['idempotency-key'] || headers['x-idempotency-key'];
    idempotencyKey = existingKey || submissionKeyFor(method, cleanEndpoint, options?.body);
    headers['Idempotency-Key'] = idempotencyKey;
  }
  const sameKeyOptions = (): FetchJsonOptions | undefined => (idempotencyKey
    ? { ...options, headers: { ...(options?.headers as Record<string, string>), 'Idempotency-Key': idempotencyKey } }
    : options);
  const settleKey = (status: number) => {
    if (idempotencyKey && settlesSubmissionKey(status)) releaseSubmissionKey(idempotencyKey);
  };

  const normalizedEndpoint = cleanEndpoint.startsWith('/api/')
    ? cleanEndpoint.substring(4)
    : cleanEndpoint === '/api'
    ? ''
    : cleanEndpoint;
  const url = `${API_URL}${normalizedEndpoint}`;

  let res: Response;
  try {
    // v9.0.164 (TD-584): while the server finishes an update it answers 503 SYSTEM_STARTING; wait and resend
    res = await fetchThroughStartup(() => fetch(url, {
      ...requestInitOf(options),
      credentials: 'include', // Automatically passes and receives HttpOnly Secure cookies
      headers,
    }), options?.signal);
  } catch (err: any) {
    if (isAbortError(err) || options?.signal?.aborted) {
      const abortErr = new Error('The operation was aborted.');
      abortErr.name = 'AbortError';
      throw (err?.name === 'AbortError' ? err : abortErr);
    }
    // v9.0.307 (TD-670، B16-06، تصمیم ت۳-الف): فقط خواندن خودکار دوباره فرستاده می‌شود. درخواست تغییردهنده شاید به کارساز
    // رسیده و ثبت شده باشد و بیشتر مسیرها کلید تکرار را نمی‌خوانند؛ کاربر وضعیت را می‌بیند و اگر لازم بود خودش دوباره
    // می‌فرستد، با همان کلید (کلید پس از خطای شبکه آزاد نمی‌شود)
    if (retries > 0 && !isMutation) {
      await new Promise(resolve => setTimeout(resolve, 800));
      return fetchJson(endpoint, sameKeyOptions(), retries - 1, inFlightWaits);
    }
    if (isMutation) throw new ApiError(UNCONFIRMED_MUTATION_MESSAGE, 'NETWORK_ERROR', 0);
    throw new ApiError(`ارتباط با سرور برقرار نشد: ${err?.message || 'خطای شبکه'}`, 'NETWORK_ERROR', 0);
  }

  if (!res.ok) {
    let data: any;
    try {
      const text = await res.text();
      data = text ? JSON.parse(text) : {};
    } catch (parseErr: any) {
      if (isAbortError(parseErr) || options?.signal?.aborted) {
        const abortErr = new Error('The operation was aborted.');
        abortErr.name = 'AbortError';
        throw (parseErr?.name === 'AbortError' ? parseErr : abortErr);
      }
      settleKey(res.status);
      // a proxy in front of the server refuses a very large request with its own page, not with the API's JSON
      if (res.status === 413) throw new ApiError(BODY_TOO_LARGE_MESSAGE, 'PAYLOAD_TOO_LARGE', 413);
      throw new ProtocolError(
        `پاسخ خطای سرور با قالب معتبر JSON دریافت نشد (وضعیت ${res.status}): ${parseErr?.message || 'خطای شیوه ارتباط'}`,
        res.status
      );
    }
    // v8.0.79 (TD-329): درخواست اول با همین کلید هنوز در سرور اجرا می‌شود؛ پس از مکث همان کلید نتیجه‌اش را می‌گیرد
    if (idempotencyKey && isInFlightResponse(res.status, data?.code) && inFlightWaits < IN_FLIGHT_MAX_WAITS) {
      await new Promise(resolve => setTimeout(resolve, inFlightRetryDelayMs(res.headers.get('Retry-After'))));
      return fetchJson(endpoint, sameKeyOptions(), retries, inFlightWaits + 1);
    }
    // v9.0.308 (TD-679، B16-15): درخواست اول هنوز در کارساز اجراست؛ کلید نگه داشته می‌شود تا ارسال دوباره کاربر همان
    // کلید را بفرستد و نتیجه همان درخواست را بگیرد، نه ثبتی تازه و بی‌محافظت کنار آن
    if (idempotencyKey && isInFlightResponse(res.status, data?.code)) {
      throw new ApiError(IN_FLIGHT_STILL_RUNNING_MESSAGE, 'IDEMPOTENCY_IN_FLIGHT', 409, data?.details ?? null);
    }

    if (res.status === 401) {
      if (typeof window !== 'undefined' && !isPublicEndpoint) {
        setCsrfToken(null);
        setAuthToken(null);
        window.dispatchEvent(new CustomEvent('auth:unauthorized'));
      }
    }

    const isCsrfError = 
      res.status === 403 && (
        data.error === 'CSRF token invalid' ||
        (typeof data.message === 'string' && (data.message.includes('CSRF') || data.message.includes('توکن امنیتی'))) ||
        (typeof data.error === 'string' && (data.error.includes('CSRF') || data.error.includes('توکن امنیتی')))
      );

    // Auto-heal and retry on CSRF mismatch/expiry
    if (isCsrfError && retries > 0 && typeof window !== 'undefined') {
      const newCsrf = await refreshActiveCsrfToken();
      if (newCsrf) {
        return fetchJson(endpoint, sameKeyOptions(), retries - 1, inFlightWaits);
      }
    }
    // 10.3 (part 2 review L1): after the CSRF resend above, which settles the key itself; before, a 403 released it first,
    // so a resend answered with the notice left none for the next click
    settleKey(res.status);

    const code = data.code || data.errorCode || data.errorObject?.code || 'UNKNOWN_ERROR';
    const errorMessage = 
      data.message || 
      (typeof data.error === 'string' ? data.error : '') ||
      data.errorObject?.message || 
      `خطا در برقراری ارتباط با سرور (${res.status})`;
    const details = data.details || data.errorDetails || data.errorObject?.details || null;

    // v12: a day of the locked period: a user who may write there gives a reason and the same request goes out again with it
    if (code === ACCOUNTS_LOCKED && isMutation && !headers[LOCKED_PERIOD_HEADER]) {
      const reason = await askLockedPeriodReason(details?.lockDate);
      if (reason) {
        const withReason = { ...(options?.headers as Record<string, string>), [LOCKED_PERIOD_HEADER]: encodeLockedPeriodReason(reason) };
        return fetchJson(endpoint, { ...options, headers: withReason }, retries, inFlightWaits);
      }
    }

    if (res.status === 403) {
      // v9.0.219 (TD-523): رمز موقت؛ برنامه به برگه تغییر رمز می‌رود
      if (code === PASSWORD_RESET_REQUIRED && typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('auth:password-reset-required'));
      }
      const forbiddenMsg = data.message || (typeof data.error === 'string' ? data.error : '') || 'دسترسی غیرمجاز یا نشانه ورود منقضی شده است (۴۰۳)';
      throw new ApiError(forbiddenMsg, code || 'AUTHORIZATION_ERROR', 403, details);
    }
    if (res.status === 429) {
      const rateLimitMsg = data.message || (typeof data.error === 'string' ? data.error : '') || data.errorObject?.message || 'تعداد درخواست‌های شما بیش از حد مجاز است. لطفاً چند لحظه صبر کنید (۴۲۹)';
      // v9.0.220 (TD-539): قفل ورود با `locked` و `remainingMinutes` در جزئیات خطا می‌ماند؛ صفحه ورود شمارش را از همین می‌سازد
      const lockout = data.locked === true ? { locked: true, remainingMinutes: data.remainingMinutes } : null;
      throw new ApiError(rateLimitMsg, code || 'RATE_LIMIT_EXCEEDED', 429, details ?? lockout);
    }
    throw new ApiError(errorMessage, code, res.status, details);
  }

  let jsonResponse: T;
  try {
    if (res.status === 204) {
      jsonResponse = {} as T;
    } else {
      const text = await res.text();
      jsonResponse = (text ? JSON.parse(text) : {}) as T;
    }
  } catch (parseErr: any) {
    if (isAbortError(parseErr) || options?.signal?.aborted) {
      const abortErr = new Error('The operation was aborted.');
      abortErr.name = 'AbortError';
      throw (parseErr?.name === 'AbortError' ? parseErr : abortErr);
    }
    settleKey(res.status);
    throw new ProtocolError(
      `پاسخ سرور قابل تفسیر به JSON نیست (وضعیت ${res.status}): ${parseErr?.message || 'خطای شیوه ارتباط'}`,
      res.status
    );
  }
  // 10.3 (ARCH review finding 1): the «already registered» notice answers a resend whose first run committed (its answer was
  // lost or not kept, or the server stopped before keeping it). The open lists read the record; a caller reading the answer's
  // fields gets the notice as an error, never an answer without them, unless it handles the notice itself (`acceptReplay`).
  // The key is held for half an hour, so a form left open sends it again and gets the notice again, never a second record
  // (part 2 review M1, L2)
  if (isMutation && isIdempotentReplay(jsonResponse)) {
    if (idempotencyKey) holdReplayedSubmissionKey(idempotencyKey);
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(SUBMISSION_REPLAYED_EVENT));
    if (!options?.acceptReplay) throw new ApiError(idempotentReplayMessage(jsonResponse), 'IDEMPOTENT_REPLAY', res.status);
  } else {
    settleKey(res.status);
  }
  if (issuesSessionTokens(endpoint)) {
    if ((jsonResponse as any)?.csrfToken) {
      setCsrfToken((jsonResponse as any).csrfToken);
    }
    if ((jsonResponse as any)?.token) {
      setAuthToken((jsonResponse as any).token);
    }
  }
  return jsonResponse;
}
