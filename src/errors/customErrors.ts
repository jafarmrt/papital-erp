import { BODY_TOO_LARGE_MESSAGE } from '../lib/attachments/attachmentBodyLimit.js';
export class AppError extends Error {
  public readonly statusCode: number;
  public readonly code: string;
  public readonly errorCode: string;
  public readonly details?: unknown;
  public readonly isOperational: boolean;

  constructor(
    message: string,
    statusCode = 500,
    code = 'INTERNAL_ERROR',
    details?: unknown,
    isOperational = true
  ) {
    super(message);
    Object.setPrototypeOf(this, new.target.prototype);
    this.name = this.constructor.name;
    this.statusCode = statusCode;
    this.code = code;
    this.errorCode = code;
    this.details = details;
    this.isOperational = isOperational;
    Error.captureStackTrace(this, this.constructor);
  }

  toJSON() {
    return {
      error: this.message,
      code: this.code || this.errorCode,
      statusCode: this.statusCode,
      ...(this.details !== undefined ? { details: this.details } : {}),
    };
  }
}

/**
 * TD-470: کد ماشینی خطا (مانند WF_TASK_STALE) در `code` پاسخ می‌آید، نه درون پیام فارسی که به کاربر نشان داده می‌شود.
 */
export class NotFoundError extends AppError {
  constructor(message = 'مورد درخواستی یافت نشد', details?: unknown, code = 'NOT_FOUND') {
    super(message, 404, code, details);
  }
}

export class BadRequestError extends AppError {
  constructor(message = 'درخواست نامعتبر است', details?: unknown) {
    super(message, 400, 'BAD_REQUEST', details);
  }
}

export class ValidationError extends AppError {
  constructor(message = 'اطلاعات ورودی معتبر نیست', details?: unknown, code = 'VALIDATION_ERROR') {
    super(message, 422, code, details);
  }
}

export class ConflictError extends AppError {
  constructor(message = 'شناسه یا مقدار ارسالی با داده‌های موجود تداخل دارد', details?: unknown, code = 'CONFLICT') {
    super(message, 409, code, details);
  }
}

export class UnauthorizedError extends AppError {
  constructor(message = 'احراز هویت لازم است', details?: unknown) {
    super(message, 401, 'UNAUTHORIZED', details);
  }
}

export class ForbiddenError extends AppError {
  constructor(message = 'دسترسی غیرمجاز', details?: unknown, code = 'FORBIDDEN') {
    super(message, 403, code, details);
  }
}

export class BusinessLogicError extends AppError {
  constructor(message = 'قوانین و الزامات کسب‌وکار نقض شده است', details?: unknown) {
    super(message, 422, 'BUSINESS_LOGIC', details);
  }
}

/**
 * 10.3 package 6 (TD-1386, review of #380): a refusal whose Persian message names a person or an amount (a payslip's
 * personnel, an advance balance). The user reads it as any refusal; the error log keeps its code and route, never its text
 */
export class PrivateRefusalError extends AppError {
  constructor(message: string, statusCode: number, code: string, details?: unknown) {
    super(message, statusCode, code, details);
  }
}

export class InsufficientStockError extends AppError {
  constructor(message = 'موجودی کالا برای اجرای این عملیات کافی نیست', details?: unknown) {
    super(message, 400, 'INSUFFICIENT_STOCK', details);
  }
}

export class UnbalancedVoucherError extends AppError {
  constructor(message = 'سند حسابداری موازنه نیست و مجموع بدهکار با بستانکار برابر نیست', details?: unknown) {
    super(message, 422, 'ACCOUNTING_UNBALANCED', details);
  }
}

export interface NormalizedError {
  message: string;
  statusCode: number;
  code: string;
  details?: unknown;
  stack?: string;
  /** TD-1320: the stack carries the database's own text (the SQL and its parameters): log files only, never the answer */
  internal?: boolean;
  /** TD-1320: the database's own reason of a DATABASE_ERROR, for the log entry and the terminal line, never the answer */
  logDetails?: DatabaseErrorLogDetails;
  /** TD-1386: the message names a person or an amount (`PrivateRefusalError`): the answer only, never the log */
  privateMessage?: boolean;
}

/** The parts of a node-postgres error that say why the database refused, without the SQL text or its parameters */
export interface DatabaseErrorLogDetails {
  sqlState?: string;
  dbMessage?: string;
  constraint?: string;
  table?: string;
}

const textOf = (value: unknown): string | undefined => (typeof value === 'string' && value !== '' ? value : undefined);

/** Only a real node-postgres error gives its reason: a Drizzle error without one carries the SQL text in its message */
function databaseErrorLogDetails(pgErr: Record<string, unknown>): DatabaseErrorLogDetails | undefined {
  if (typeof pgErr.severity !== 'string') return undefined;
  return { sqlState: textOf(pgErr.code), dbMessage: textOf(pgErr.message), constraint: textOf(pgErr.constraint), table: textOf(pgErr.table) };
}

/** TD-1320: what any environment answers for a database error no rule above names; the SQL stays in the log files */
export const DATABASE_ERROR_MESSAGE = 'خطای پایگاه‌داده در انجام درخواست رخ داد.';

/** A Drizzle query error (it carries the query and its parameters) or a raw node-postgres error (severity and SQLSTATE) */
function isDatabaseError(errObj: Record<string, unknown>, pgErr: Record<string, unknown>): boolean {
  if (typeof errObj.query === 'string' && 'params' in errObj) return true;
  return typeof pgErr.severity === 'string' && typeof pgErr.code === 'string' && /^[0-9A-Z]{5}$/.test(pgErr.code);
}

/**
 * Normalizes PostgreSQL / Drizzle / Zod / JWT / system errors into safe, operational error objects.
 * Prevents internal database queries, constraints, or schemas from leaking to frontend users.
 */
/** v10.1.47 (OBS-R1-57): قیدهای پایگاه‌داده‌ای که پیام فیلدی دارند (پشتیبان پیش‌سنجی سرویس در رقابت هم‌زمان) */
const CONSTRAINT_FIELD_ERRORS: Record<string, { pgCode: string; message: string; statusCode: number; code: string }> = {
  uq_cheques_sayad_number_active: {
    pgCode: '23505', statusCode: 409, code: 'CHEQUE_SAYAD_TAKEN',
    message: 'این شناسه صیادی پیش‌تر برای چک دیگری ثبت شده است.',
  },
  chk_bank_balance_nonneg: {
    pgCode: '23514', statusCode: 422, code: 'BANK_BALANCE_NEGATIVE',
    message: 'مانده حساب بانکی منفی نمی‌شود؛ مبلغ یا حساب را بررسی کنید.',
  },
};

/** v9.0.312 (TD-594): خطاهای `body-parser` (کلید: `err.type`) با پیام فارسی، وضعیت و کد پایدار */
export const INVALID_JSON_BODY = { message: 'بدنه درخواست JSON معتبر نیست؛ داده را بررسی و دوباره ارسال کنید.', statusCode: 400, code: 'INVALID_JSON_BODY' };
const BODY_PARSER_ERRORS: Record<string, { message: string; statusCode: number; code: string }> = {
  'entity.parse.failed': INVALID_JSON_BODY,
  'parameters.too.many': { message: 'شمار پارامترهای درخواست بیش از حد مجاز است.', statusCode: 413, code: 'PAYLOAD_TOO_LARGE' },
  'encoding.unsupported': { message: 'کدگذاری بدنه درخواست پشتیبانی نمی‌شود.', statusCode: 415, code: 'UNSUPPORTED_BODY_ENCODING' },
  'charset.unsupported': { message: 'نویسه‌گان بدنه درخواست پشتیبانی نمی‌شود.', statusCode: 415, code: 'UNSUPPORTED_BODY_ENCODING' },
  'request.aborted': { message: 'ارسال درخواست نیمه‌کاره قطع شد.', statusCode: 400, code: 'REQUEST_ABORTED' },
  'request.size.invalid': { message: 'اندازه بدنه درخواست با سرآیند آن نمی‌خواند.', statusCode: 400, code: 'INVALID_BODY_SIZE' },
};

/**
 * v10.0.x (OBS-R1-05): PostgreSQL concurrency and time-limit errors are transient; the user is told to
 * try again instead of seeing «خطای داخلی سرور». Deadlock (40P01), serialization failure (40001) and
 * lock not available (55P03) are 409; a statement cancelled by its time limit (57014) is 503.
 */
export const DB_RETRY_MESSAGE = 'این عملیات با کار هم‌زمان دیگری برخورد کرد و انجام نشد؛ چند لحظه بعد دوباره تلاش کنید.';
export const DB_TIMEOUT_MESSAGE = 'پایگاه‌داده در زمان مجاز پاسخ نداد و این عملیات انجام نشد؛ چند لحظه بعد دوباره تلاش کنید.';
const PG_TRANSIENT_ERRORS: Record<string, { message: string; statusCode: number; code: string }> = {
  '40P01': { message: DB_RETRY_MESSAGE, statusCode: 409, code: 'DB_DEADLOCK_RETRY' },
  '40001': { message: DB_RETRY_MESSAGE, statusCode: 409, code: 'DB_SERIALIZATION_RETRY' },
  '55P03': { message: DB_RETRY_MESSAGE, statusCode: 409, code: 'DB_LOCK_NOT_AVAILABLE' },
  '57014': { message: DB_TIMEOUT_MESSAGE, statusCode: 503, code: 'DB_STATEMENT_TIMEOUT' },
};

export function normalizeError(err: unknown): NormalizedError {
  if (err instanceof AppError) {
    return {
      message: err.message,
      statusCode: err.statusCode,
      code: err.code || err.errorCode,
      details: err.details,
      stack: err.stack,
      ...(err instanceof PrivateRefusalError ? { privateMessage: true } : {}),
    };
  }

  const errObj = (err && typeof err === 'object') ? (err as Record<string, unknown>) : null;

  // v9.0.255 (TD-641): body-parser's 413 reaches the user in Persian, not as "request entity too large"
  if (errObj && errObj.type === 'entity.too.large') {
    return {
      message: BODY_TOO_LARGE_MESSAGE,
      statusCode: 413,
      code: 'PAYLOAD_TOO_LARGE',
      details: { limit: errObj.limit, length: errObj.length },
      stack: typeof errObj.stack === 'string' ? errObj.stack : undefined,
    };
  }
  // v9.0.312 (TD-594، B01-14): دیگر خطاهای خواندن بدنه (body-parser) پیام فارسی و کد خودشان را می‌گیرند؛ پیش‌تر JSON ناقص
  // «Unexpected end of JSON input» با کد INTERNAL_ERROR برمی‌گرداند
  const bodyError = errObj && typeof errObj.type === 'string' ? BODY_PARSER_ERRORS[errObj.type] : undefined;
  if (errObj && bodyError) {
    return { ...bodyError, stack: typeof errObj.stack === 'string' ? errObj.stack : undefined };
  }

  // Handle OptimisticLockError
  if (errObj && (errObj.name === 'OptimisticLockError' || errObj.code === 'OCC_CONFLICT')) {
    return {
      message: 'تداخل همزمانی: این رکورد توسط کاربر دیگری تغییر یافته است. لطفاً صفحه را بازخوانی کنید.',
      statusCode: 409,
      code: 'OCC_CONFLICT',
      details: {
        expectedVersion: errObj.expectedVersion,
        currentVersion: errObj.currentVersion
      },
      stack: typeof errObj.stack === 'string' ? errObj.stack : undefined,
    };
  }

  // Handle Postgres error codes
  // v7.0.22 (TD-180): Drizzle 0.45 خطای pg را در DrizzleQueryError می‌پیچد و کد را در `cause` نگه می‌دارد؛
  // بدون باز کردن cause هیچ‌یک از نگاشت‌های زیر اجرا نمی‌شد و متن کوئری SQL به کاربر می‌رسید.
  const pgErr = (errObj && errObj.cause && typeof errObj.cause === 'object' && typeof (errObj.cause as Record<string, unknown>).code === 'string')
    ? (errObj.cause as Record<string, unknown>)
    : errObj;
  if (errObj && pgErr) {
    const code = pgErr.code || pgErr.routine;
    if (code === '23514' && pgErr.constraint === 'chk_iws_current_stock_non_negative') {
      return {
        message: 'موجودی کافی در انبار برای این عملیات وجود ندارد و منفی شدن موجودی مجاز نیست.',
        statusCode: 400,
        code: 'INSUFFICIENT_STOCK',
        stack: typeof errObj.stack === 'string' ? errObj.stack : undefined,
      };
    }
    // v7.0.75 (P3-15): قید قالب ستون‌های تاریخ متنی (chk_<table>_<column>_datefmt، مهاجرت 0028)
    if (code === '23514' && typeof pgErr.constraint === 'string' && pgErr.constraint.endsWith('_datefmt')) {
      return {
        message: 'قالب تاریخ نامعتبر است؛ تاریخ را به شکل ۱۴۰۵/۰۷/۱۰ یا 2026-10-02 وارد کنید.',
        statusCode: 422,
        code: 'INVALID_DATE_FORMAT',
        stack: typeof errObj.stack === 'string' ? errObj.stack : undefined,
      };
    }
    // v10.1.47 (OBS-R1-57): دو قید پرکاربرد خزانه پیام فیلدی خود را دارند؛ پیش‌تر پیام عمومی «تکراری» یا «نامعتبر» بود
    const fieldConstraint = typeof pgErr.constraint === 'string' && Object.hasOwn(CONSTRAINT_FIELD_ERRORS, pgErr.constraint) ? CONSTRAINT_FIELD_ERRORS[pgErr.constraint] : undefined;
    if (fieldConstraint && fieldConstraint.pgCode === code) {
      return { message: fieldConstraint.message, statusCode: fieldConstraint.statusCode, code: fieldConstraint.code, stack: typeof errObj.stack === 'string' ? errObj.stack : undefined };
    }
    if (code === '23505') {
      return {
        message: 'مقدار وارد شده تکراری است',
        statusCode: 409,
        code: 'UNIQUE_VIOLATION',
        stack: typeof errObj.stack === 'string' ? errObj.stack : undefined,
      };
    }
    if (code === '23503') {
      return {
        message: 'ارجاع به رکورد ناموجود',
        statusCode: 409,
        code: 'FOREIGN_KEY_VIOLATION',
        stack: typeof errObj.stack === 'string' ? errObj.stack : undefined,
      };
    }
    if (code === '23514') {
      return {
        message: 'مقدار وارد شده نامعتبر است',
        statusCode: 422,
        code: 'CHECK_VIOLATION',
        stack: typeof errObj.stack === 'string' ? errObj.stack : undefined,
      };
    }
    // v11 phase 6.1a (M16, S12): a value beyond its column (a quantity times a price above numeric(18,4)) is the user's
    // input, not a server fault; before, it answered 500 DATABASE_ERROR
    if (code === '22003') {
      return {
        message: 'عدد واردشده یا حاصل آن (مثلاً مقدار ضرب در قیمت) بیش از اندازهٔ مجاز است؛ عددها را بررسی کنید.',
        statusCode: 422,
        code: 'NUMERIC_OUT_OF_RANGE',
        stack: typeof errObj.stack === 'string' ? errObj.stack : undefined,
        // TD-1320: the stack holds the SQL and its values; log files only
        internal: true,
      };
    }
    const transient = typeof code === 'string' ? PG_TRANSIENT_ERRORS[code] : undefined;
    if (transient) {
      return { ...transient, stack: typeof errObj.stack === 'string' ? errObj.stack : undefined };
    }
    if (code === '23502') {
      return {
        message: 'فیلدهای الزامی فرم تکمیل نشده است',
        statusCode: 422,
        code: 'NOT_NULL_VIOLATION',
        stack: typeof errObj.stack === 'string' ? errObj.stack : undefined,
      };
    }
    // TD-1320: any other database error answers a Persian sentence; before, a test or development answer carried
    // «Failed query: <SQL> params: <values>» in its message and stack (production hid only the message of a 5xx)
    if (isDatabaseError(errObj, pgErr)) {
      return {
        message: DATABASE_ERROR_MESSAGE,
        statusCode: 500,
        code: 'DATABASE_ERROR',
        stack: typeof errObj.stack === 'string' ? errObj.stack : undefined,
        internal: true,
        logDetails: databaseErrorLogDetails(pgErr),
      };
    }
  }

  // Zod errors
  if (errObj && (errObj.name === 'ZodError' || Array.isArray(errObj.errors))) {
    return {
      message: 'اعتبارسنجی ناموفق',
      statusCode: 422,
      code: 'VALIDATION_ERROR',
      details: errObj.errors,
      stack: typeof errObj.stack === 'string' ? errObj.stack : undefined,
    };
  }

  // JWT errors
  if (errObj && (errObj.name === 'JsonWebTokenError' || errObj.name === 'TokenExpiredError')) {
    return {
      message: 'توکن نامعتبر است',
      statusCode: 401,
      code: 'INVALID_TOKEN',
      stack: typeof errObj.stack === 'string' ? errObj.stack : undefined,
    };
  }

  // Default fallback
  const isDev = process.env.NODE_ENV !== 'production';
  const rawMsg = errObj && typeof errObj.message === 'string' ? errObj.message : (typeof err === 'string' ? err : 'خطای غیرمنتظره در سرور رخ داده است');
  const rawStatus = errObj && (typeof errObj.statusCode === 'number' ? errObj.statusCode : (typeof errObj.status === 'number' ? errObj.status : 500)) || 500;
  const rawCode = errObj && typeof errObj.code === 'string' ? errObj.code : (errObj && typeof errObj.errorCode === 'string' ? errObj.errorCode : 'INTERNAL_ERROR');

  return {
    message: rawMsg,
    statusCode: rawStatus,
    code: rawCode,
    stack: errObj && typeof errObj.stack === 'string' ? errObj.stack : undefined,
    details: isDev ? errObj?.details : undefined,
  };
}
