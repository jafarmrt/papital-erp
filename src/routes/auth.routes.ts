import { Router, type Request, type Response } from 'express';
import jwt from 'jsonwebtoken';
import { eq } from 'drizzle-orm';
import { orm } from '../db/drizzle.js';
import { users, roles, appSettings } from '../db/schema.js';
import { AUTH_COOKIE_NAME, getAuthCookieOptions, sessionLifetimeOfRole, authenticateToken, getJwtSecret, JWT_VERIFY_OPTIONS, shouldExposeTokenInBody } from '../middleware/auth.js';
import { z } from 'zod';
import { validate } from '../middleware/validate.js';
import { logActivity, extractClientIp } from '../lib/auditLogger.js';
import { logger } from '../middleware/logger.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { AppError, ForbiddenError, UnauthorizedError, ValidationError } from '../errors/customErrors.js';
import { safeCompareTokens } from '../lib/timingSafeCompare.js';
import { runInitialSetup } from '../services/auth/initialSetup.service.js';
import { closeSessionOnLogout, issueSessionCookie, renewSessionCookie } from '../services/auth/userSessions.service.js';
import {
  checkAccountLockout,
  recordFailedAttempt,
  resetFailedAttempts,
  verifyPasswordConstantWork,
  loginLockedError,
  markPasswordNotChecked,
  markSecondStepAsked,
  GENERIC_LOGIN_FAILURE_MESSAGE
} from '../services/auth/loginSecurity.service.js';
import { notSyntheticTestUsername, isSyntheticTestUsername, SYNTHETIC_USERNAME_REFUSED } from '../lib/syntheticUsers.js';
import { USERNAME_FORMAT_INVALID, usernameFormatError } from '../lib/users/usernameRules.js';
import { MIN_PASSWORD_LENGTH, PASSWORD_TOO_SHORT_MESSAGE, PASSWORD_TOO_SIMPLE, newPasswordError, simplePasswordError } from '../lib/auth/passwordPolicy.js';
import { publicUserView } from '../lib/auth/publicUser.js';
import { FULL_NAME_MAX_LENGTH, FULL_NAME_TOO_LONG_MESSAGE } from '../lib/users/profileFields.js';
import { roleDisplayName } from '../lib/users/roleDisplayName.js';
import { normalizeRialDisplayUnit } from '../lib/rialDisplay.js';
import {
  SETUP_USERNAME_MIN_LENGTH, SETUP_USERNAME_TOO_SHORT_MESSAGE, SETUP_COMPANY_NAME_REQUIRED_MESSAGE,
  SETUP_DEFAULT_PASSWORD_MESSAGE, SETUP_STATE_UNREADABLE_MESSAGE,
} from '../lib/auth/setupRules.js';
import { assertSetupToken } from '../services/auth/setupToken.js';
import { readKnownDevice, rememberDevice, type DeviceAccount } from '../services/auth/knownDevice.js';
import { checkAfterPassword } from '../services/auth/afterPassword.js';
import { SECOND_STEP_REQUIRED, SECOND_STEP_REQUIRED_MESSAGE, SECOND_STEP_UNREADABLE, SECOND_STEP_WRONG, SECOND_STEP_WRONG_MESSAGE } from '../lib/auth/secondStep.js';
import { notifyAdmins } from '../services/notifications/securityNotices.js';
import { isSystemAdminRole } from '../lib/permissions/permissionCatalog.js';

const router = Router();

// v7.0.28 (TD-186 / audit P1-5): منطق قفل حساب به سرویس loginSecurity منتقل شد (RULE 01)؛
// توابع برای سازگاری با تست‌ها و فراخوان‌های موجود دوباره صادر می‌شوند.
export { checkAccountLockout, recordFailedAttempt, resetFailedAttempts } from '../services/auth/loginSecurity.service.js';

const loginSchema = z.object({
  body: z.object({
    username: z.string().min(1, 'نام کاربری الزامی است'),
    password: z.string().min(1, 'رمز عبور الزامی است'),
    // the second step, for an account that has turned it on
    code: z.string().max(20).optional(),
  })
});

// Login
router.get('/check-setup', asyncHandler(async (req, res) => {
  const { sql, inArray } = await import('drizzle-orm');
  let count: number;
  try {
    const result = await orm.select({ count: sql<number>`count(*)` })
      .from(users)
      .where(notSyntheticTestUsername(users.username));
    count = Number(result[0]?.count || 0);
  } catch (dbErr) {
    // V3.0.7 (TD-065): the public route never runs the seed. v10.0.228 (OBS-R1-14): a database error is a 503, never
    // «not set up», which used to open the setup wizard on an installed system whose database was briefly unreachable.
    logger.error(`[check-setup] Database error: ${dbErr instanceof Error ? dbErr.message : String(dbErr)}`);
    throw new AppError(SETUP_STATE_UNREADABLE_MESSAGE, 503, 'SETUP_STATE_UNREADABLE');
  }
  
  let companyName = '';
  let companyLogo = '';

  if (count > 0) {
    const settings = await orm.select().from(appSettings).where(inArray(appSettings.key, ['company_name', 'company_logo']));
    const rawName = settings.find(s => s.key === 'company_name')?.value || '';
    companyName = (rawName === 'سامانه انبارداری' || rawName === 'سامانه انبار پاپیتال') ? 'سامانه جامع ERP پاپیتال' : (rawName || 'سامانه جامع ERP پاپیتال');
    companyLogo = settings.find(s => s.key === 'company_logo')?.value || '';
  }

  res.json({ 
    isSetup: count > 0,
    companyName,
    companyLogo
  });
}));

router.get('/public-settings', asyncHandler(async (req, res) => {
  const { inArray } = await import('drizzle-orm');
  let settings: { key: string; value: string }[] = [];
  try {
    settings = await orm.select().from(appSettings).where(inArray(appSettings.key, ['company_name', 'company_logo', 'currency']));
  } catch (dbErr) {
    // V3.0.7 (TD-065): اجرای seed از مسیر عمومی ممنوع (fail-safe به مقادیر پیش‌فرض)
    logger.error(`[public-settings] Database error: ${dbErr instanceof Error ? dbErr.message : String(dbErr)}`);
  }
  const rawName = settings.find(s => s.key === 'company_name')?.value || '';
  const name = (rawName === 'سامانه انبارداری' || rawName === 'سامانه انبار پاپیتال') ? 'سامانه جامع ERP پاپیتال' : (rawName || 'سامانه جامع ERP پاپیتال');
  const logo = settings.find(s => s.key === 'company_logo')?.value || '';
  const currency = normalizeRialDisplayUnit(settings.find(s => s.key === 'currency')?.value);

  res.json({
    companyName: name,
    companyLogo: logo,
    currency,
    settings
  });
}));

const setupSchema = z.object({
  body: z.object({
    username: z.string().trim().min(SETUP_USERNAME_MIN_LENGTH, SETUP_USERNAME_TOO_SHORT_MESSAGE),
    password: z.string().min(MIN_PASSWORD_LENGTH, PASSWORD_TOO_SHORT_MESSAGE),
    fullName: z.string().min(1, 'نام و نام خانوادگی الزامی است').max(FULL_NAME_MAX_LENGTH, FULL_NAME_TOO_LONG_MESSAGE),
    // v9.0.392 (TD-622، تصمیم ت۸): نام شرکت روی سربرگ فاکتور چاپ می‌شود؛ پیش‌فرض ندارد و اجباری است
    companyName: z.string({ error: SETUP_COMPANY_NAME_REQUIRED_MESSAGE }).trim().min(1, SETUP_COMPANY_NAME_REQUIRED_MESSAGE),
    warehouseName: z.string().optional().default('انبار مرکزی'),
    phone: z.string().optional().default(''),
    address: z.string().optional().default(''),
    logo: z.string().optional().default(''),
    // v9.0.275 (TD-667، تصمیم ت۱): واحد نمایش مبالغ ریالی، فقط ریال یا تومان
    currency: z.enum(['IRR', 'TOMAN'], { message: 'واحد نمایش مبالغ فقط «ریال» یا «تومان» است' }).optional().default('IRR'),
    setupToken: z.string().optional(),
  })
});

router.post('/setup', validate(setupSchema), asyncHandler(async (req, res) => {
  // 1. Enforce setup token (SEC-012 / S-4; v11 phase 6.2, X18: in every environment but test)
  const isProduction = process.env.NODE_ENV === 'production';
  const headerToken = (req.headers['x-setup-token'] as string || '').trim();
  const bodyToken = (req.body?.setupToken as string || '').trim();
  assertSetupToken(headerToken || bodyToken, req.ip);

  const { username, password, fullName, companyName, warehouseName, phone, address, logo, currency } = req.body;
  if (isProduction && (password === 'admin123456' || password.length < MIN_PASSWORD_LENGTH)) {
    throw new ValidationError(password === 'admin123456' ? SETUP_DEFAULT_PASSWORD_MESSAGE : PASSWORD_TOO_SHORT_MESSAGE);
  }
  const tUsername = (username || '').trim();
  // v9.0.76 (TD-521): مدیر نخست با پیشوند کاربران آزمون شمرده نمی‌شد و راه‌اندازی دوباره باز می‌ماند
  if (isSyntheticTestUsername(tUsername)) {
    throw new ValidationError(SYNTHETIC_USERNAME_REFUSED);
  }
  // OBS-R1-30 (ت۴۰): the first admin's username follows the rule of every new username
  const usernameError = usernameFormatError(tUsername);
  if (usernameError) throw new ValidationError(usernameError, undefined, USERNAME_FORMAT_INVALID);
  const passwordError = simplePasswordError(password, tUsername);
  if (passwordError) throw new ValidationError(passwordError, undefined, PASSWORD_TOO_SIMPLE);

  // v10.0.46 (L5 E7, TD-960): admin, default warehouse, company settings and the audit row in one transaction under
  // the transaction advisory lock 79234 (SEC-012); the company logo stays a data URL in app_settings (V3.1.11)
  const user = await runInitialSetup({
    username: tUsername, password, fullName, companyName, warehouseName, phone, address, logo: logo || '', currency,
    ipAddress: extractClientIp(req),
  });

  // Clean up residual test artifacts once the setup has run (only a setup that created the admin gets here)
  // TST-001: computed specifier keeps src/tests out of the production bundle
  try {
    const spec = ['..', 'tests', 'fixtures', 'dbTestHelper.js'].join('/');
    const { cleanupAllTestFixtures } = await import(/* @vite-ignore */ spec);
    await cleanupAllTestFixtures();
  } catch {
    // Non-blocking
  }

  // 10.2 package 8 (D-07): the first admin's device gets its session row like any login
  const { token, csrfToken, sid } = await issueSessionCookie(req, res, user);
  rememberDevice(req, res, sid);

  // V3.0.6 (BUG-08) / v7.0.27 (TD-185): توکن فقط در کوکی HttpOnly؛ فیلد token تنها با EXPOSE_TOKEN_IN_BODY=true
  res.json({
    success: true,
    user: publicUserView(user),
    ...(shouldExposeTokenInBody() ? { token } : {}),
    csrfToken
  });
}));

/**
 * An admin's sign-in: from a browser that has not signed in to this account before, the admins are told, the account's own
 * holder too. The answer never waits on a failed notice; the browser is remembered only once the notice is written.
 */
async function adminSignedIn(req: Request, res: Response, admin: DeviceAccount, sid: string): Promise<boolean> {
  try {
    const { known, otherAccounts } = await readKnownDevice(req, admin);
    if (!known) await orm.transaction(tx => notifyAdmins(tx, 'admin_new_device'));
    rememberDevice(req, res, sid, otherAccounts);
    return !known;
  } catch (err) {
    logger.error(`[New Admin Device Notice Error] ${err instanceof Error ? err.message : String(err)}`);
    return true;
  }
}

interface SignInUser { id: number; username: string; fullName: string | null }

/** a sign-in while its username is locked: one audit row and the 429 with the minutes left */
async function refuseLockedSignIn(req: Request, username: string, minutes: number): Promise<never> {
  logger.warn(`[Login Rejected] Account ${username} is locked for ${minutes} more minute(s)`);
  await logActivity({
    username,
    action: 'LOGIN_FAILED',
    entity: 'احراز هویت',
    description: `تلاش ناموفق برای ورود با نام کاربری مسدود موقت «${username}» (${minutes} دقیقه باقی‌مانده)`,
    ipAddress: extractClientIp(req),
    details: { reason: 'حساب به‌طور موقت مسدود است', remainingMinutes: minutes, status: 'account_locked', method: 'نام کاربری و رمز عبور', userAgent: (req.headers['user-agent'] as string) || '' },
    req
  });
  throw loginLockedError(minutes);
}

/** a right password that got no further than the second step: a row of its own, since nothing else is left of it */
async function noteRightPassword(req: Request, user: SignInUser, status: 'second_step_asked' | 'second_step_unreadable', outcome: string): Promise<void> {
  await orm.transaction(tx => logActivity({
    req, tx, userId: user.id, username: user.username, userFullName: user.fullName || user.username,
    action: 'LOGIN_CODE_ASKED', entity: 'احراز هویت', entityId: user.id,
    description: `رمز حساب ${user.fullName || user.username} درست وارد شد و ${outcome}`,
    ipAddress: extractClientIp(req), details: { status, userAgent: (req.headers['user-agent'] as string) || '' },
  }));
}

async function askForCode(req: Request, res: Response, user: SignInUser): Promise<never> {
  await noteRightPassword(req, user, 'second_step_asked', 'کد دوم خواسته شد');
  markSecondStepAsked(res);
  throw new AppError(SECOND_STEP_REQUIRED_MESSAGE, 401, SECOND_STEP_REQUIRED);
}

router.post(['/login', '/auth/login'], validate(loginSchema), asyncHandler(async (req, res) => {
  const { username, password, code } = req.body;
  const tUsername = (username || '').trim();
  const clientIp = extractClientIp(req);
  const userAgent = (req.headers['user-agent'] as string) || '';

  // v7.0.28 (TD-186 / audit P1-5): پاسخ‌های یکسان برای کاربر موجود/ناموجود، قفل تدریجی و bcrypt غیرهمگام.
  // دلیل واقعی شکست فقط در لاگ ممیزی سمت سرور ثبت می‌شود.

  // 1. Progressive lockout per (username + IP), account-wide after 50 failures (v7.0.70 / TD-187);
  //    applies equally to unknown usernames
  const lockout = await checkAccountLockout(tUsername, clientIp);
  if (lockout.isLocked) {
    // v11 phase 6.2 (X15): refused before any password check, so the address limiter does not count it
    markPasswordNotChecked(res);
    await refuseLockedSignIn(req, tUsername, lockout.remainingMinutes || 1);
  }

  const [user] = await orm.select().from(users).where(eq(users.username, tUsername)).limit(1);
  const activeUser = user && user.isDeleted !== 1 ? user : undefined;

  // 2. Same bcrypt work for existing, deleted and unknown usernames (no timing oracle)
  const isMatch = await verifyPasswordConstantWork(password, activeUser?.password);

  // 3. After a right password: the lock once more, and the code of an account that has turned the second step on
  const after = activeUser && isMatch
    ? await checkAfterPassword(activeUser.id, { username: tUsername, ip: clientIp, code }).catch(async (err: unknown) => {
      if (err instanceof AppError && err.code === SECOND_STEP_UNREADABLE) await noteRightPassword(req, activeUser, 'second_step_unreadable', 'کد دوم روی سرور سنجیده نشد');
      throw err;
    })
    : null;
  if (after?.result === 'locked') await refuseLockedSignIn(req, tUsername, after.minutes);
  if (activeUser && after?.result === 'code_asked') await askForCode(req, res, activeUser);
  const wrongCode = after?.result === 'code_wrong' ? after.failure : null;
  const method = wrongCode || (after?.result === 'passed' && after.secondStep) ? 'نام کاربری، رمز عبور و کد دوم' : 'نام کاربری و رمز عبور';

  if (activeUser && after?.result === 'passed') {
    await resetFailedAttempts(activeUser.id, { username: tUsername, ip: clientIp });

    // v10.1.37 (N-01, TD-1283): seven days for a role holding workshop.long_session, else 24 hours.
    // 10.2 package 8 (D-07): each login is one device's session row, which the token names (`sid`)
    const lifetime = await sessionLifetimeOfRole(activeUser.role);
    const { token, csrfToken, sid } = await issueSessionCookie(req, res, activeUser, lifetime);
    const newAdminDevice = isSystemAdminRole(activeUser.role) && await adminSignedIn(req, res, activeUser, sid);

    // v9.0.224 (TD-540): سجل ورود نام نقش را هم نگه می‌دارد تا جزئیات رویداد کد نقش نشان ندهد
    const [roleRow] = await orm.select({ name: roles.name }).from(roles).where(eq(roles.code, activeUser.role ?? '')).limit(1);
    await logActivity({
      userId: activeUser.id,
      username: activeUser.username,
      userFullName: activeUser.fullName || activeUser.username,
      action: 'LOGIN',
      entity: 'احراز هویت',
      entityId: activeUser.id,
      description: `ورود موفق کاربر ${activeUser.fullName || activeUser.username} به سامانه`,
      ipAddress: clientIp,
      details: { role: activeUser.role, roleName: roleDisplayName(activeUser.role, roleRow?.name), method, status: 'success', userAgent, ...(newAdminDevice ? { newDevice: true } : {}) },
      req
    });

    return res.json({
      success: true,
      user: publicUserView(activeUser),
      // v7.0.27 (TD-185 / audit P1-4): توکن فقط در کوکی HttpOnly؛ فیلد token تنها با EXPOSE_TOKEN_IN_BODY=true
      ...(shouldExposeTokenInBody() ? { token } : {}),
      csrfToken,
      // told only to the person who just typed it; neither stored nor logged
      ...(newPasswordError(password, activeUser.username) ? { passwordTooSimple: true } : {})
    });
  }

  // 4. Failure: deleted accounts do not count towards a lock; existing and unknown usernames do
  const failStatus = user && user.isDeleted === 1
    ? { locked: false, remainingAttempts: 0, remainingMinutes: undefined }
    : wrongCode ?? await recordFailedAttempt(tUsername, clientIp);
  const internalReason = !user ? 'user_not_found' : user.isDeleted === 1 ? 'user_deleted' : failStatus.locked ? 'account_locked_now' : wrongCode ? 'wrong_second_step' : 'wrong_password';

  await logActivity({
    userId: user?.id,
    username: user?.username || tUsername,
    userFullName: user ? (user.fullName || user.username) : undefined,
    action: 'LOGIN_FAILED',
    entity: 'احراز هویت',
    entityId: user?.id,
    description: `تلاش ناموفق برای ورود با نام کاربری «${tUsername}» (${internalReason})`,
    ipAddress: clientIp,
    details: {
      status: internalReason,
      isLocked: failStatus.locked,
      remainingMinutes: failStatus.remainingMinutes,
      method,
      userAgent
    },
    req
  });

  if (failStatus.locked) {
    const minutes = failStatus.remainingMinutes || 1;
    throw loginLockedError(minutes);
  }
  if (wrongCode) throw new AppError(SECOND_STEP_WRONG_MESSAGE, 401, SECOND_STEP_WRONG);
  throw new UnauthorizedError(GENERIC_LOGIN_FAILURE_MESSAGE);
}));

// Logout endpoint - Clears the HttpOnly auth cookie
const logoutHandler = asyncHandler(async (req, res) => {
  const user = req.user;
  let targetUserId = user?.id;
  let targetUsername = user?.username;
  let targetFullName = (user as any)?.full_name || (user as any)?.fullName || user?.username;
  let closedSessionId: number | null = null;

  // V3.0.6 (BUG-08): ابطال واقعی توکن هنگام خروج — مسیر logout عمومی است و
  // authenticateToken روی آن اجرا نمی‌شود، بنابراین توکن را مستقیم از کوکی
  // راستی‌آزمایی و tokenVersion کاربر افزایش می‌دهیم تا توکن سرقت‌شده/کپی‌شده
  // حتی تا پایان اعتبار ۲۴ ساعته خود نیز پذیرفته نشود.
  // v9.0.77 (TD-528): نشست معتبر فقط با سرآیند CSRF همان نشست بسته می‌شود؛ پیش‌تر فرمی از سایت دیگر همه نشست‌های کاربر
  // را باطل می‌کرد. کوکی نامعتبر یا منقضی فقط پاک می‌شود.
  const rawToken = req.cookies?.[AUTH_COOKIE_NAME] || req.cookies?.['token'];
  type LogoutTokenPayload = { id?: number; username?: string; role?: string; csrfToken?: string; sid?: string; exp?: number; tokenVersion?: number };
  let payload: LogoutTokenPayload | null = null;
  if (rawToken) {
    try {
      payload = jwt.verify(rawToken, getJwtSecret(), JWT_VERIFY_OPTIONS) as LogoutTokenPayload;
    } catch (err) {
      logger.debug(`[Logout] Session cookie not verified: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  if (payload?.csrfToken) {
    const provided = String(req.headers['x-csrf-token'] || req.headers['x-xsrf-token'] || '');
    if (!provided || !safeCompareTokens(provided, payload.csrfToken)) {
      throw new ForbiddenError('توکن امنیتی CSRF نامعتبر است یا ارسال نشده است', undefined, 'CSRF_INVALID');
    }
  }

  try {
    if (payload) {
      targetUserId = targetUserId || payload?.id;
      targetUsername = targetUsername || payload?.username;

      if (targetUserId && payload.id === targetUserId) {
        // 10.2 package 8 (D-07, closes OBS-R1-27's «همه دستگاه‌ها»): only this device's session row is closed; the
        // user's other devices stay signed in and are closed one by one, or all at once, from the profile
        const closed = await closeSessionOnLogout({ ...payload, id: targetUserId }, req);
        closedSessionId = closed.sessionId;
        targetUsername = targetUsername || closed.username || undefined;
        targetFullName = targetFullName || closed.fullName || undefined;
      }
    }
  } catch (err) {
    // توکن نامعتبر/منقضی است — پاک‌سازی کوکی کافی است
    logger.debug(`[Logout] Token revocation skipped: ${err instanceof Error ? err.message : String(err)}`);
  }

  const clientIp = extractClientIp(req);
  const userAgent = (req.headers['user-agent'] as string) || '';

  if (targetUserId || targetUsername) {
    await logActivity({
      userId: targetUserId,
      username: targetUsername || 'کاربر',
      userFullName: targetFullName || targetUsername || '',
      action: 'LOGOUT',
      entity: 'احراز هویت',
      entityId: targetUserId,
      description: `خروج کاربر ${targetFullName || targetUsername} از سامانه`,
      ipAddress: clientIp,
      details: {
        userAgent,
        method: 'خروج از همین دستگاه',
        sessionId: closedSessionId,
        status: 'success'
      },
      req
    });
  }

  res.clearCookie(AUTH_COOKIE_NAME, getAuthCookieOptions(req));

  res.json({ success: true, message: 'خروج از حساب با موفقیت انجام شد' });
});

router.post('/logout', logoutHandler);
router.post('/auth/logout', logoutHandler);

// Check current session endpoint
const meHandler = asyncHandler(async (req, res) => {
  const userId = req.user?.id;
  if (!userId) {
    throw new UnauthorizedError('کاربر احراز هویت نشده است');
  }

  const [user] = await orm.select().from(users).where(eq(users.id, userId)).limit(1);
  if (!user || user.isDeleted === 1) {
    throw new UnauthorizedError('حساب کاربری یافت نشد یا حذف شده است');
  }

  // V3.3.12: ضمانت وجود توکن معتبر CSRF در نشست جاری — در صورت ورود از سشن‌های قدیمی،
  // توکن به صورت خودکار ارتقا یافته و کوکی جدید صادر می‌شود تا هیچ درخواست جهش وضعیتی با خطای ۴۰۳ مسدود نشود.
  let csrfToken = req.user?.csrfToken || (req as unknown as { csrfToken?: string }).csrfToken;
  if (!csrfToken) {
    csrfToken = (await renewSessionCookie(req, res, user)).csrfToken;
  }

  // V3.0.6 (BUG-08): توکن بازتولیدشده دیگر در بدنه پاسخ برگردانده نمی‌شود
  // (قبلاً هرگز به‌صورت کوکی هم ست نمی‌شد و صرفاً افشای توکن بود).
  res.json({
    authenticated: true,
    user: publicUserView(user),
    csrfToken
  });
});

router.get('/auth/me', authenticateToken, meHandler);
router.get('/me', authenticateToken, meHandler);

// Endpoint to acquire or refresh CSRF token for active session
const csrfHandler = asyncHandler(async (req, res) => {
  const userId = req.user?.id;
  if (!userId) {
    throw new UnauthorizedError('کاربر احراز هویت نشده است');
  }

  let csrfToken = req.user?.csrfToken || (req as unknown as { csrfToken?: string }).csrfToken;
  if (!csrfToken) {
    const [user] = await orm.select().from(users).where(eq(users.id, userId)).limit(1);
    if (!user || user.isDeleted === 1) throw new UnauthorizedError('حساب کاربری یافت نشد یا حذف شده است');
    csrfToken = (await renewSessionCookie(req, res, user)).csrfToken;
  }

  res.json({ success: true, csrfToken });
});

router.get('/auth/csrf', authenticateToken, csrfHandler);
router.get('/csrf', authenticateToken, csrfHandler);

export default router;
