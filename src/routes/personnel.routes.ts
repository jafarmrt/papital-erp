import { Router } from 'express';
import { eq, and, desc } from 'drizzle-orm';
import { orm } from '../db/drizzle.js';
import { personnel, users } from '../db/schema.js';
import { authenticateToken, invalidateUserAuthCache } from '../middleware/auth.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { authorizePermission, userHasRoleOrPermission } from '../middleware/authorize.js';
import { logActivity } from '../lib/auditLogger.js';
import { BadRequestError, ConflictError, NotFoundError } from '../errors/customErrors.js';
import { personnelAuditChanges, personnelAuditSnapshot } from '../services/personnel/personnelAudit.js';
import { logger } from '../middleware/logger.js';
import { z } from 'zod';
import { personnelBulkImportSchema } from './importRows.schemas.js';
import { validate, paramsIdSchema, numericIdString, decimalInput } from '../middleware/validate.js';
import { normalizePhoneNumber, normalizeNationalId, isoToJalaliDate } from '../utils.js';
import { businessTodayIsoDate } from '../lib/businessClock.js';
import { requireStorageDate } from '../lib/storageDate.js';
import { canAccessSensitivePersonnelData, sanitizePersonnelRecord } from '../lib/piiMasker.js';
import { READ_PERMISSIONS } from '../lib/recordReadPermissions.js';
import { encryptSecret, decryptSecret } from '../lib/secretBox.js';
import { money } from '../lib/money.js';
import { OptimisticLockError, checkOccVersion, nextVersion } from '../lib/occHelper.js';
import { fin } from '../lib/financialDecimal.js';
import { PERSONNEL_IMPORT_DEFAULTS, parseEmploymentStatusCell, parseGenderCell, parseNationalityCell } from '../lib/personnel/personnelImportCells.js';
import { assertPersonnelDeletable } from '../services/personnel/personnelDeleteGuard.js';
import { payslipSalaryDifferences, requestedSalaryTerms, salaryTermsAudit, salaryTermsOfPersonnel, sameSalaryTerms, withSalaryTerms, writeSalaryTerms } from '../services/personnel/personnelSalaryTerms.js';
import { insertPersonnel, softDeletePersonnel, updatePersonnelAtVersion } from '../services/personnel/personnelWrite.service.js';
import { requirePersonnelNationalId } from '../services/personnel/personnelNationalId.js';
import { paddedNationalIdNotice, readImportedNationalId } from '../lib/personnel/nationalIdCell.js';
import { assertPersonnelCodeAvailable, guardPersonnelCode, isPersonnelCodeUniqueViolation, personnelCodeKey, personnelCodeTakenMessage } from '../services/personnel/personnelCode.js';
import { assertPersonnelNationalIdAvailable, guardPersonnelNationalId, isPersonnelNationalIdUniqueViolation, personnelNationalIdKey, personnelNationalIdTakenMessage } from '../services/personnel/personnelNationalIdUnique.js';
import {
  assertPersonnelUserLinkChange, guardPersonnelUserLink, parsePersonnelUserId, recordPersonnelUserLinkChange, resolvePersonnelUserLink,
} from '../services/personnel/personnelUserLink.js';
import { PERSONNEL_USER_LINK_PERMISSION } from '../lib/personnel/personnelUserLinks.js';
import {
  assertMayCloseLeaverAccount, assertMayCloseLinkedAccount, assertSameLinkedAccount, closeDeletedFileAccount, closeLeaverAccount,
} from '../services/personnel/personnelAccountClose.js';
import { personnelReadScope, scopePersonnelRow, withoutNobitexPassword } from '../services/personnel/personnelFieldScope.js';
import { PERSONNEL_DETAIL_COLUMNS, countPersonnelRows, listPersonnelRows, personnelListStats } from '../services/personnel/personnelList.js';
import { parsePagination, parsePickListLimit } from '../lib/pagination.js';
import { SALARY_TYPE_LABELS, salaryTypeOf } from '../lib/personnel/salaryType.js';
import { PERSONNEL_PICK_REQUEST_LIMIT } from '../lib/personnel/personnelList.js';

const router = Router();


/**
 * v7.0.139 (TD-189): رمز نوبیتکس پرسنل در پایگاه‌داده رمزنگاری‌شده (AES-256-GCM، src/lib/secretBox.ts) است.
 * پاسخ API برای کاربر مجاز متن ساده را می‌دهد (sanitizePersonnelRecord برای بقیه خالی می‌کند)؛ متن رمزشده هرگز بیرون نمی‌رود.
 */
function openPersonnelSecret<T extends { nobitexPassword?: string | null }>(record: T): T {
  return { ...record, nobitexPassword: decryptSecret(record.nobitexPassword) ?? '' };
}

/**
 * مقدار ذخیره‌شده تازه رمز نوبیتکس در ویرایش:
 * - فیلد نیامده یا همان مقدار فعلی ← مقدار ذخیره‌شده دست نمی‌خورد (بدون رمزنگاری دوباره)
 * - خالی، وقتی کاربر رمز فعلی را نمی‌بیند (نبود دسترسی یا کلید) ← مقدار فعلی حفظ می‌شود تا ذخیره فرم آن را پاک نکند
 * - مقدار تازه ← رمزنگاری (بدون کلید خطای 503 و هرگز ذخیره ساده)
 */
async function nextNobitexPassword(
  incoming: unknown,
  existing: { nobitexPassword: string | null; userId: number | null },
  user: Parameters<typeof canAccessSensitivePersonnelData>[0]
): Promise<string> {
  const stored = existing.nobitexPassword || '';
  if (incoming === undefined || incoming === null) return stored;
  const plain = String(incoming).trim();
  const current = decryptSecret(stored);
  if (current !== null && plain === current) return stored;
  if (plain === '' && stored !== '') {
    const canSee = current !== null && await canAccessSensitivePersonnelData(user, existing.userId ?? undefined);
    if (!canSee) return stored;
  }
  return encryptSecret(plain);
}

router.use(authenticateToken);

// v9.0.27 (TD-438، TD-385): حقوق ماهانه با decimalInput (ارقام فارسی و جداکننده هزارگان پذیرفته، متن خطا) و نامنفی؛
// خانه خالی فرم یعنی صفر، نیامدن فیلد در ویرایش یعنی حقوق فعلی. پیش‌تر «abc» صفر و «-5000000» منفی ذخیره می‌شد.
const monthlySalaryInput = z.preprocess(
  v => (typeof v === 'string' && v.trim() === '' ? '0' : v),
  decimalInput('حقوق ماهانه'),
).refine(v => v === undefined || !fin(v).isNegative(), 'حقوق ماهانه نمی‌تواند منفی باشد');

// v7.0.140: بدنه ثبت و ویرایش پرسنل یکی است (پیش‌تر دو بار تکرار شده بود)
const personnelBodySchema = z.object({
  firstName: z.string().optional(),
  lastName: z.string().optional(),
  fullName: z.string().optional(),
  personnelCode: z.string().optional(),
  userId: z.union([z.number(), z.string(), z.null()]).optional(),
  gender: z.string().optional(),
  birthDate: z.string().optional(),
  nationality: z.string().optional(),
  nationalId: z.string().optional(),
  phone: z.string().optional(),
  employmentStatus: z.string().optional(),
  salaryType: z.enum(['none', 'piecework', 'monthly_fixed', 'mixed']).optional(),
  monthlySalary: monthlySalaryInput.optional(),
  // v12: the whole list of dated salaries, the first one with an empty date; an edit changes the salary only with it
  salaryTerms: z.array(z.object({
    effectiveFrom: z.string(),
    salaryType: z.enum(['none', 'piecework', 'monthly_fixed', 'mixed']),
    monthlySalary: monthlySalaryInput.optional(),
  })).min(1).max(100).optional(),
  jobTitle: z.string().optional(),
  education: z.string().optional(),
  // v10.0.199 (TD-1086): «آغاز همکاری»؛ حقوق ثابت از این روز آغاز می‌شود
  startDate: z.string().optional(),
  // v10.0.210 (TD-1087، طرح حقوق ت۵ الف): کسورات قانونی فیش فقط برای پرسنل مشمول حساب می‌شود
  isInsuranceCovered: z.boolean().optional(),
  isTaxCovered: z.boolean().optional(),
  isEidiCovered: z.boolean().optional(),
  // v10.2 بستهٔ ۹ (پیشخوان گروهی): پیش‌فرض روشن؛ نبودنش در ویرایش مقدار فعلی را نگه می‌دارد
  isBirthdayVisible: z.boolean().optional(),
  endDate: z.string().optional(),
  terminationReason: z.string().optional(),
  specializedSkills: z.string().optional(),
  otherSkills: z.string().optional(),
  referralSource: z.string().optional(),
  cardNumber: z.string().optional(),
  accountNumber: z.string().optional(),
  shebaNumber: z.string().optional(),
  bankName: z.string().optional(),
  nobitexUsername: z.string().optional(),
  nobitexPassword: z.string().optional(),
  address: z.string().optional(),
  notes: z.string().optional()
});

const createPersonnelSchema = z.object({
  body: personnelBodySchema
});

/**
 * v9.0.30 (TD-442، تصمیم D5 الف): ویرایش پرسنل نسخه رکوردی را که فرم از آن ساخته شده می‌فرستد (مثل TD-403)؛
 * نسخه کهنه ۴۰۹ OCC_CONFLICT است. پیش‌تر ذخیره دوم دو مدیر تغییر اول را بی صدا پاک می‌کرد.
 */
const updatePersonnelSchema = z.object({
  body: personnelBodySchema.extend({
    version: z.coerce.number({ message: 'نسخه رکورد پرسنل ارسال نشده است؛ صفحه را بازخوانی کنید و دوباره ویرایش کنید.' })
      .int('نسخه رکورد باید عدد صحیح باشد').positive('نسخه رکورد باید مثبت باشد'),
    // the linked sign-in account closes with the end of employment (`personnelAccountClose.ts`)
    closeUserAccount: z.boolean().optional(),
  }),
  params: z.object({
    id: numericIdString
  })
});

// GET /api/personnel/export - Export all personnel for Excel
router.get('/personnel/export', authorizePermission('personnel.manage'), asyncHandler(async (req, res) => {
  try {
    const list = await orm
      .select({
        id: personnel.id,
        firstName: personnel.firstName,
        lastName: personnel.lastName,
        fullName: personnel.fullName,
        personnelCode: personnel.personnelCode,
        gender: personnel.gender,
        birthDate: personnel.birthDate,
        nationality: personnel.nationality,
        nationalId: personnel.nationalId,
        phone: personnel.phone,
        employmentStatus: personnel.employmentStatus,
        salaryType: personnel.salaryType,
        monthlySalary: personnel.monthlySalary,
        jobTitle: personnel.jobTitle,
        education: personnel.education,
        startDate: personnel.startDate,
        endDate: personnel.endDate,
        terminationReason: personnel.terminationReason,
        isInsuranceCovered: personnel.isInsuranceCovered,
        isTaxCovered: personnel.isTaxCovered,
        isEidiCovered: personnel.isEidiCovered,
        specializedSkills: personnel.specializedSkills,
        otherSkills: personnel.otherSkills,
        referralSource: personnel.referralSource,
        cardNumber: personnel.cardNumber,
        accountNumber: personnel.accountNumber,
        shebaNumber: personnel.shebaNumber,
        bankName: personnel.bankName,
        address: personnel.address,
        notes: personnel.notes,
        createdAt: personnel.createdAt
      })
      .from(personnel)
      .where(eq(personnel.isDeleted, 0))
      .orderBy(desc(personnel.id));

    const exportRows = list.map((p) => ({
      'کد پرسنلی': p.personnelCode || '',
      'نام': p.firstName || '',
      'نام خانوادگی': p.lastName || '',
      'نام و نام خانوادگی': p.fullName || '',
      'عنوان شغلی': p.jobTitle || '',
      'شماره تماس': p.phone ? normalizePhoneNumber(p.phone) : '',
      'کد ملی': p.nationalId ? normalizeNationalId(p.nationalId) : '',
      'وضعیت همکاری': p.employmentStatus || 'فعال',
      'جنسیت': p.gender || 'مرد',
      'تاریخ تولد': isoToJalaliDate(p.birthDate) || p.birthDate || '',
      'تاریخ آغاز همکاری': isoToJalaliDate(p.startDate) || p.startDate || '',
      // OBS-R2-57 (TD-1321): the whole dossier. The import reads only «ملیت» of these (as stored, an empty cell unchanged), so a
      // re-imported export changes nothing
      'ملیت': p.nationality || '',
      'تاریخ پایان همکاری': isoToJalaliDate(p.endDate) || p.endDate || '',
      'علت قطع همکاری': p.terminationReason || '',
      'نوع حقوق': SALARY_TYPE_LABELS[salaryTypeOf(p.salaryType)],
      'حقوق ماهانه': p.monthlySalary == null ? 0 : fin(p.monthlySalary).toNumber(),
      'مشمول بیمه': Number(p.isInsuranceCovered) === 1 ? 'بله' : 'خیر',
      'مشمول مالیات حقوق': Number(p.isTaxCovered) === 1 ? 'بله' : 'خیر',
      'مشمول عیدی': Number(p.isEidiCovered) === 1 ? 'بله' : 'خیر',
      'تحصیلات': p.education || '',
      'شماره شبا': p.shebaNumber || '',
      'شماره کارت': p.cardNumber || '',
      'شماره حساب': p.accountNumber || '',
      'نام بانک': p.bankName || '',
      'مهارت‌های تخصصی': p.specializedSkills || '',
      'سایر مهارت‌ها': p.otherSkills || '',
      'معرف': p.referralSource || '',
      'آدرس': p.address || '',
      'توضیحات': p.notes || ''
    }));

    res.json({ rows: exportRows, total: exportRows.length });
  } catch (err) {
    logger.error({ message: 'Error exporting personnel', error: err });
    throw err;
  }
}));

// POST /api/personnel/bulk-import - Bulk import personnel from Excel
router.post('/personnel/bulk-import', authorizePermission('personnel.manage'), validate(personnelBulkImportSchema), asyncHandler(async (req, res) => {
  try {
    const { rows = [], updateIfExists = true } = req.body;

    if (!Array.isArray(rows) || rows.length === 0) {
      throw new BadRequestError('لیست پرسنل جهت ثبت ارسال نشده است.');
    }

    let createdCount = 0;
    let updatedCount = 0;
    const errors: Array<{ row: number; code?: string; name?: string; message: string }> = [];
    const warnings: Array<{ row: number; code?: string; name?: string; message: string }> = [];

    // Fetch existing active personnel to check codes
    const existingPersonnel = await orm
      .select()
      .from(personnel)
      .where(eq(personnel.isDeleted, 0));

    const codeMap = new Map<string, typeof personnel.$inferSelect>();
    existingPersonnel.forEach((p) => {
      // v9.0.28 (TD-439): کد با همان کلید یکتایی (بی حساسیت به حروف و فاصله)؛ با تکرار قدیمی نخستین پرسنل می‌ماند
      const key = personnelCodeKey(p.personnelCode);
      if (key && !codeMap.has(key)) codeMap.set(key, p);
    });

    const nowIso = new Date().toISOString();

    for (let i = 0; i < rows.length; i++) {
      const item = rows[i];
      const rowIndex = i + 1;

      try {
        const firstName = String(item.firstName || '').trim();
        const lastName = String(item.lastName || '').trim();
        let fullName = String(item.fullName || '').trim();

        if (!fullName) {
          if (firstName || lastName) {
            fullName = `${firstName} ${lastName}`.trim();
          } else {
            errors.push({ row: rowIndex, message: 'نام یا نام خانوادگی مشخص نشده است.' });
            continue;
          }
        }

        const personnelCode = String(item.personnelCode || '').trim();
        const phone = normalizePhoneNumber(item.phone || '');
        // v9.0.248 (TD-673، تصمیم ت۵ ب): فقط ورود اکسل کد ۸ و ۹ رقمی را با صفر پر می‌کند و ردیف را در گزارش فهرست می‌کند
        const importedNationalId = readImportedNationalId(item.nationalId);
        if (importedNationalId.error) {
          errors.push({ row: rowIndex, code: String(item.personnelCode ?? ''), name: fullName, message: importedNationalId.error });
          continue;
        }
        const nationalId = importedNationalId.value;
        if (importedNationalId.padded) {
          warnings.push({ row: rowIndex, code: String(item.personnelCode ?? ''), name: fullName, message: paddedNationalIdNotice(nationalId) });
        }
        const jobTitle = String(item.jobTitle || '').trim();
        // v9.0.25 (TD-436، تصمیم D3): خانه خالی جنسیت، وضعیت همکاری و ملیت در به‌روزرسانی یعنی «بی تغییر»؛ پیش‌فرض فقط برای پرسنل تازه
        const gender = parseGenderCell(item.gender);
        const employmentStatus = parseEmploymentStatusCell(item.employmentStatus);
        // v7.0.135 (TD-232): تاریخ تولد میلادی ISO ذخیره می‌شود؛ تاریخ نامعتبر خطای همان ردیف است
        const birthDate = requireStorageDate(String(item.birthDate || '').trim(), 'تاریخ تولد');
        // v10.0.199 (TD-1086): خانه خالی «تاریخ آغاز همکاری» یعنی بی تغییر
        const startDate = requireStorageDate(String(item.startDate || '').trim(), 'تاریخ آغاز همکاری');
        const nationality = parseNationalityCell(item.nationality);
        const education = String(item.education || '').trim();
        const cardNumber = String(item.cardNumber || '').trim();
        const accountNumber = String(item.accountNumber || '').trim();
        const shebaNumber = String(item.shebaNumber || '').trim();
        const bankName = String(item.bankName || '').trim();
        const specializedSkills = String(item.specializedSkills || '').trim();
        const otherSkills = String(item.otherSkills || '').trim();
        const referralSource = String(item.referralSource || '').trim();
        const address = String(item.address || '').trim();
        const notes = String(item.notes || '').trim();

        // Check if existing by personnelCode
        const existing = personnelCode ? codeMap.get(personnelCodeKey(personnelCode)) : null;

        // OBS-R2-53: each row is its own transaction (rows are independent and reported one by one): the personnel write and its
        // audit row commit together, so a row whose audit fails leaves no personnel behind; the other rows still go in.
        if (existing && !updateIfExists) {
          errors.push({
            row: rowIndex,
            code: personnelCode,
            name: fullName,
            message: `کد پرسنلی «${personnelCode}» تکراری است و به‌روزرسانی غیرفعال بود.`
          });
        } else if (existing) {
          const updated = await orm.transaction(async (tx) => {
            // OBS-R2-56 (ت۴۰): کد ملی تازه یا عوض‌شده میان پرسنل فعال یکتاست
            if (nationalId && personnelNationalIdKey(nationalId) !== personnelNationalIdKey(existing.nationalId)) {
              await assertPersonnelNationalIdAvailable(nationalId, tx, existing.id);
            }
            const row = await updatePersonnelAtVersion(tx, existing.id, existing.version, {
                firstName: firstName || existing.firstName,
                lastName: lastName || existing.lastName,
                fullName: fullName || existing.fullName,
                phone: phone || existing.phone,
                nationalId: nationalId || existing.nationalId,
                jobTitle: jobTitle || existing.jobTitle,
                gender: gender ?? existing.gender,
                employmentStatus: employmentStatus ?? existing.employmentStatus,
                birthDate: birthDate || existing.birthDate,
                startDate: startDate || existing.startDate,
                nationality: nationality ?? existing.nationality,
                education: education || existing.education,
                cardNumber: cardNumber || existing.cardNumber,
                accountNumber: accountNumber || existing.accountNumber,
                shebaNumber: shebaNumber || existing.shebaNumber,
                bankName: bankName || existing.bankName,
                specializedSkills: specializedSkills || existing.specializedSkills,
                otherSkills: otherSkills || existing.otherSkills,
                referralSource: referralSource || existing.referralSource,
                address: address || existing.address,
                notes: notes || existing.notes,
                updatedAt: nowIso,
                version: nextVersion(existing.version)
              }, existing.birthDate);
            // v9.0.30 (TD-442): پرسنلی که از خواندن فهرست تا این ردیف ویرایش یا حذف شده بازنویسی نمی‌شود
            if (!row) throw new ConflictError(`پرسنل «${existing.fullName}» هم‌زمان ویرایش یا حذف شده است؛ این ردیف به‌روز نشد.`, undefined, 'OCC_CONFLICT');

            // v9.0.26 (TD-437): یک ردیف ممیزی برای هر پرسنل، با مقدار قبل و بعد فیلدهای تغییرکرده
            await logActivity({
              tx, req, action: 'UPDATE', entity: 'پرسنل', entityId: existing.id,
              description: `به‌روزرسانی پرسنل «${row.fullName}» از ورود اکسل (ردیف ${rowIndex})`,
              details: personnelAuditChanges(existing, row)
            });
            return row;
          });
          codeMap.set(personnelCodeKey(personnelCode), updated);
          updatedCount++;
        } else {
          const newRecord = await orm.transaction(async (tx) => {
            await assertPersonnelNationalIdAvailable(nationalId, tx);
            const row = await insertPersonnel(tx, {
              firstName,
              lastName,
              fullName,
              personnelCode,
              gender: gender ?? PERSONNEL_IMPORT_DEFAULTS.gender,
              birthDate,
              startDate,
              nationality: nationality ?? PERSONNEL_IMPORT_DEFAULTS.nationality,
              nationalId,
              phone,
              employmentStatus: employmentStatus ?? PERSONNEL_IMPORT_DEFAULTS.employmentStatus,
              jobTitle,
              education,
              cardNumber,
              accountNumber,
              shebaNumber,
              bankName,
              specializedSkills,
              otherSkills,
              referralSource,
              address,
              notes,
              createdAt: nowIso,
              updatedAt: nowIso
            });
            await logActivity({
              tx, req, action: 'CREATE', entity: 'پرسنل', entityId: row.id,
              description: `ثبت پرسنل «${row.fullName}» از ورود اکسل (ردیف ${rowIndex})`,
              details: { after: personnelAuditSnapshot(row) }
            });
            return row;
          });
          if (personnelCode) {
            codeMap.set(personnelCodeKey(personnelCode), newRecord);
          }
          createdCount++;
        }
      } catch (rowErr) {
        errors.push({
          row: rowIndex,
          message: isPersonnelCodeUniqueViolation(rowErr)
            ? personnelCodeTakenMessage(String(item.personnelCode ?? ''))
            : isPersonnelNationalIdUniqueViolation(rowErr)
            ? personnelNationalIdTakenMessage(readImportedNationalId(item.nationalId).value)
            : rowErr instanceof Error ? rowErr.message : (typeof rowErr === 'string' ? rowErr : 'خطا در ثبت ردیف')
        });
      }
    }

    await logActivity({
      req,
      userId: req.user?.id,
      username: req.user?.username || 'سیستم',
      action: 'CREATE',
      entity: 'پرسنل',
      description: `ورود دسته‌جمعی پرسنل از اکسل: ${createdCount} پرسنل جدید، ${updatedCount} به‌روزرسانی شده${errors.length > 0 ? ` (${errors.length} خطا)` : ''}`
    });

    res.json({
      success: true,
      createdCount,
      updatedCount,
      totalProcessed: rows.length,
      errors,
      warnings
    });
  } catch (err) {
    logger.error({ message: 'Error bulk importing personnel', error: err });
    throw err;
  }
}));

// GET /api/personnel - List personnel
// OBS-R2-57 / OBS-R1-69 (TD-1321): filtered in SQL; with `page` one page `{ data, total, page, limit, stats }`, without it the
// array the pick lists read, capped by `limit` (at most PERSONNEL_PICK_REQUEST_LIMIT); `activeOnly=1` leaves out leavers
router.get('/personnel', authorizePermission(...READ_PERMISSIONS.personnel), asyncHandler(async (req, res) => {
  const [canViewSensitive, scope] = await Promise.all([canAccessSensitivePersonnelData(req.user), personnelReadScope(req.user)]);
  const filter = {
    search: typeof req.query.search === 'string' ? req.query.search : '',
    status: typeof req.query.status === 'string' ? req.query.status : '',
    activeOnly: req.query.activeOnly === '1',
    scope, canViewSensitive,
  };
  // v9.0.23 (TD-434): هر ردیف فقط با فیلدهای دامنه خواننده؛ رمز نوبیتکس هرگز در فهرست نیست
  const view = (rows: Awaited<ReturnType<typeof listPersonnelRows>>) =>
    rows.map(p => scopePersonnelRow(withoutNobitexPassword(sanitizePersonnelRecord(p, canViewSensitive)), scope));
  if (req.query.page !== undefined) {
    const { page, limit, offset } = parsePagination(req.query, { limit: 15 });
    const [rows, total, stats] = await Promise.all([
      listPersonnelRows(filter, { limit, offset }), countPersonnelRows(filter), personnelListStats(),
    ]);
    return res.json({ data: view(await withSalaryTerms(orm, rows)), total, page, limit, stats });
  }
  const rows = await listPersonnelRows(filter, { limit: parsePickListLimit(req.query.limit, PERSONNEL_PICK_REQUEST_LIMIT) });
  res.json(view(scope.salary ? await withSalaryTerms(orm, rows) : rows));
}));

// GET /api/personnel/:id - Single personnel detail
router.get('/personnel/:id', authorizePermission(...READ_PERMISSIONS.personnel), validate(paramsIdSchema), asyncHandler(async (req, res) => {
  const id = Number(req.params.id);
  const [record] = await orm
    .select(PERSONNEL_DETAIL_COLUMNS)
    .from(personnel)
    .leftJoin(users, eq(personnel.userId, users.id))
    .where(and(eq(personnel.id, id), eq(personnel.isDeleted, 0)));

  if (!record) {
    throw new NotFoundError('اطلاعات پرسنل مورد نظر یافت نشد');
  }

  const [canViewSensitive, scope] = await Promise.all([canAccessSensitivePersonnelData(req.user, record.userId), personnelReadScope(req.user)]);
  const [withTerms] = await withSalaryTerms(orm, [record]);
  res.json(scopePersonnelRow(sanitizePersonnelRecord(openPersonnelSecret(withTerms), canViewSensitive), scope));
}));

// POST /api/personnel - Create new personnel
router.post('/personnel', authorizePermission('personnel.manage'), validate(createPersonnelSchema), asyncHandler(async (req, res) => {
  try {
    const {
      firstName = '',
      lastName = '',
      fullName: reqFullName,
      personnelCode = '',
      userId = null,
      gender = 'مرد',
      birthDate = '',
      nationality = 'ایرانی',
      nationalId = '',
      phone = '',
      employmentStatus = 'فعال',
      jobTitle = '',
      education = '',
      startDate = '',
      isInsuranceCovered = false,
      isTaxCovered = false,
      isEidiCovered = true,
      isBirthdayVisible = true,
      endDate = '',
      terminationReason = '',
      specializedSkills = '',
      otherSkills = '',
      referralSource = '',
      cardNumber = '',
      accountNumber = '',
      shebaNumber = '',
      bankName = '',
      nobitexUsername = '',
      nobitexPassword = '',
      address = '',
      notes = ''
    } = req.body;

    const computedFullName = reqFullName && reqFullName.trim() !== '' 
      ? reqFullName.trim() 
      : `${firstName} ${lastName}`.trim() || 'بدون نام';

    const nowIso = new Date().toISOString();
    const salaryTerms = requestedSalaryTerms(req.body, null, await businessTodayIsoDate());
    const currentSalary = salaryTerms[salaryTerms.length - 1];

    // v9.0.24 (TD-435): کاربر متصل زیر قفل ردیف کاربر سنجیده می‌شود (ناموجود ۴۲۲، وصل به پرسنل فعال دیگر ۴۰۹)
    // v9.0.28 (TD-439): کد پرسنلی با کلید lower(btrim) میان پرسنل فعال یکتاست؛ نقض ایندکس 0054 همان پیام فارسی ۴۰۰ است
    // OBS-R2-56 (ت۴۰): کد ملی غیرخالی میان پرسنل فعال یکتاست (۴۰۹ PERSONNEL_NATIONAL_ID_TAKEN، ایندکس 0122)
    const newNationalId = requirePersonnelNationalId(nationalId);
    // v11 phase 6.2 (X6): linking an account needs «مدیریت کاربران»
    assertPersonnelUserLinkChange(null, parsePersonnelUserId(userId), await userHasRoleOrPermission(req.user, PERSONNEL_USER_LINK_PERMISSION));
    const inserted = await guardPersonnelNationalId(newNationalId, () => guardPersonnelCode(personnelCode, () => guardPersonnelUserLink(() => orm.transaction(async (tx) => {
      await assertPersonnelCodeAvailable(personnelCode, tx);
      await assertPersonnelNationalIdAvailable(newNationalId, tx);
      const linkedUserId = await resolvePersonnelUserLink(tx, userId);
      const row = await insertPersonnel(tx, {
          firstName: firstName.trim(),
          lastName: lastName.trim(),
          fullName: computedFullName,
          personnelCode: personnelCode.trim(),
          userId: linkedUserId,
          gender,
          birthDate: requireStorageDate(birthDate, 'تاریخ تولد'),
          nationality,
          nationalId: newNationalId,
          phone: normalizePhoneNumber(phone),
          employmentStatus,
          salaryType: currentSalary.salaryType,
          monthlySalary: money(currentSalary.monthlySalary ?? 0),
          jobTitle: jobTitle.trim(),
          education: education.trim(),
          startDate: requireStorageDate(startDate, 'تاریخ آغاز همکاری'),
          isInsuranceCovered: isInsuranceCovered === true ? 1 : 0,
          isTaxCovered: isTaxCovered === true ? 1 : 0,
          isEidiCovered: isEidiCovered === true ? 1 : 0,
          isBirthdayVisible: isBirthdayVisible === true ? 1 : 0,
          endDate: requireStorageDate(endDate, 'تاریخ پایان همکاری'),
          terminationReason,
          specializedSkills,
          otherSkills,
          referralSource,
          cardNumber: cardNumber.trim(),
          accountNumber: accountNumber.trim(),
          shebaNumber: shebaNumber.trim(),
          bankName: bankName.trim(),
          nobitexUsername: nobitexUsername.trim(),
          nobitexPassword: encryptSecret(nobitexPassword.trim()),
          address: address.trim(),
          notes: notes.trim(),
          createdAt: nowIso,
          updatedAt: nowIso
        });
      await writeSalaryTerms(tx, row.id, salaryTerms, req.user?.id);

      await logActivity({
        userId: req.user?.id,
        username: req.user?.username || 'سیستم',
        action: 'CREATE',
        entity: 'پرسنل',
        entityId: row.id,
        description: `ثبت پرسنل جدید «${computedFullName}» (کد پرسنلی: ${personnelCode || '---'})`,
        details: { after: { ...personnelAuditSnapshot(row), ...(salaryTerms.length > 1 ? { salaryTerms: salaryTermsAudit(salaryTerms) } : {}) } },
        req,
        tx
      });
      await recordPersonnelUserLinkChange(tx, { req, personnelId: row.id, fullName: computedFullName, before: null, after: linkedUserId });
      return row;
    }))));

    res.status(201).json(openPersonnelSecret(inserted));
  } catch (err) {
    logger.error({ message: 'Error creating personnel', error: err });
    throw err;
  }
}));

// PUT /api/personnel/:id - Update personnel
router.put('/personnel/:id', authorizePermission('personnel.manage'), validate(updatePersonnelSchema), asyncHandler(async (req, res) => {
  try {
    const id = Number(req.params.id);

    const [existing] = await orm
      .select()
      .from(personnel)
      .where(and(eq(personnel.id, id), eq(personnel.isDeleted, 0)));

    if (!existing) {
      throw new NotFoundError('اطلاعات پرسنل مورد نظر یافت نشد');
    }

    // v9.0.30 (TD-442): نسخه فرم باید نسخه فعلی باشد؛ نوشتن هم فقط با همان نسخه (ویرایش هم‌زمان میان خواندن و نوشتن)
    const expectedVersion = Number(req.body.version);
    checkOccVersion(existing, { entityType: 'Personnel', entityId: id, expectedVersion });

    const {
      firstName = existing.firstName,
      lastName = existing.lastName,
      fullName: reqFullName,
      personnelCode = existing.personnelCode,
      userId = existing.userId,
      gender = existing.gender,
      birthDate = existing.birthDate,
      nationality = existing.nationality,
      nationalId = existing.nationalId,
      phone = existing.phone,
      employmentStatus = existing.employmentStatus,
      jobTitle = existing.jobTitle,
      education = existing.education,
      startDate = existing.startDate,
      isInsuranceCovered = existing.isInsuranceCovered === 1,
      isTaxCovered = existing.isTaxCovered === 1,
      isEidiCovered = existing.isEidiCovered === 1,
      isBirthdayVisible = existing.isBirthdayVisible === 1,
      endDate = existing.endDate,
      terminationReason = existing.terminationReason,
      specializedSkills = existing.specializedSkills,
      otherSkills = existing.otherSkills,
      referralSource = existing.referralSource,
      cardNumber = existing.cardNumber,
      accountNumber = existing.accountNumber,
      shebaNumber = existing.shebaNumber,
      bankName = existing.bankName,
      nobitexUsername = existing.nobitexUsername,
      nobitexPassword,
      address = existing.address,
      notes = existing.notes
    } = req.body;

    const computedFullName = reqFullName && reqFullName.trim() !== '' 
      ? reqFullName.trim() 
      : `${firstName} ${lastName}`.trim() || existing.fullName;

    const nowIso = new Date().toISOString();
    const storedTerms = await salaryTermsOfPersonnel(orm, existing);
    const salaryTerms = requestedSalaryTerms(req.body, storedTerms, await businessTodayIsoDate());
    const salaryChanged = !sameSalaryTerms(storedTerms, salaryTerms);
    const currentSalary = salaryTerms[salaryTerms.length - 1];
    const nextNobitex = await nextNobitexPassword(nobitexPassword, existing, req.user);
    // v11 phase 6.2 (X6): a change of the account needs «مدیریت کاربران», and never goes straight to another account
    const requestedUserId = parsePersonnelUserId(userId);
    assertPersonnelUserLinkChange(existing.userId ?? null, requestedUserId,
      requestedUserId === (existing.userId ?? null) || await userHasRoleOrPermission(req.user, PERSONNEL_USER_LINK_PERMISSION));

    // v9.0.24 (TD-435): پیوند تازه یا عوض‌شده کاربر زیر قفل ردیف کاربر سنجیده می‌شود؛ پیوند فعلی دست نمی‌خورد
    const codeChanged = personnelCodeKey(personnelCode) !== personnelCodeKey(existing.personnelCode);
    const nextNationalId = requirePersonnelNationalId(nationalId, existing.nationalId);
    const closeAccount = req.body.closeUserAccount === true;
    if (closeAccount) await assertMayCloseLeaverAccount(req, employmentStatus);
    const nationalIdChanged = personnelNationalIdKey(nextNationalId) !== personnelNationalIdKey(existing.nationalId);
    const { closedAccount, salaryDifferences } = await guardPersonnelNationalId(nextNationalId, () => guardPersonnelCode(personnelCode ?? '', () => guardPersonnelUserLink(() => orm.transaction(async (tx) => {
      const closed = closeAccount
        ? await closeLeaverAccount(tx, req, existing.userId ?? null, { personnelId: id, personnelName: computedFullName, event: 'employment_ended' }) : null;
      if (codeChanged) await assertPersonnelCodeAvailable(personnelCode ?? '', tx, id);
      if (nationalIdChanged) await assertPersonnelNationalIdAvailable(nextNationalId, tx, id);
      const linkedUserId = requestedUserId === existing.userId ? requestedUserId : await resolvePersonnelUserLink(tx, requestedUserId, id);
      const updated = await updatePersonnelAtVersion(tx, id, existing.version, {
          firstName: firstName ? firstName.trim() : '',
          lastName: lastName ? lastName.trim() : '',
          fullName: computedFullName,
          personnelCode: personnelCode ? personnelCode.trim() : '',
          userId: linkedUserId,
          gender,
          birthDate: requireStorageDate(birthDate, 'تاریخ تولد'),
          nationality,
          nationalId: nextNationalId,
          phone: phone ? normalizePhoneNumber(phone) : '',
          employmentStatus,
          // V10-4.4: مدل حقوق ثابت/ترکیبی
          salaryType: currentSalary.salaryType,
          monthlySalary: money(currentSalary.monthlySalary ?? 0),
          jobTitle: jobTitle ? jobTitle.trim() : '',
          education: education ? education.trim() : '',
          startDate: requireStorageDate(startDate, 'تاریخ آغاز همکاری'),
          isInsuranceCovered: isInsuranceCovered === true ? 1 : 0,
          isTaxCovered: isTaxCovered === true ? 1 : 0,
          isEidiCovered: isEidiCovered === true ? 1 : 0,
          isBirthdayVisible: isBirthdayVisible === true ? 1 : 0,
          endDate: requireStorageDate(endDate, 'تاریخ پایان همکاری'),
          terminationReason: terminationReason || '',
          specializedSkills: specializedSkills || '',
          otherSkills: otherSkills || '',
          referralSource: referralSource || '',
          cardNumber: cardNumber ? cardNumber.trim() : '',
          accountNumber: accountNumber ? accountNumber.trim() : '',
          shebaNumber: shebaNumber ? shebaNumber.trim() : '',
          bankName: bankName ? bankName.trim() : '',
          nobitexUsername: nobitexUsername ? nobitexUsername.trim() : '',
          nobitexPassword: nextNobitex,
          address: address ? address.trim() : '',
          notes: notes ? notes.trim() : '',
          updatedAt: nowIso,
          version: nextVersion(existing.version)
        }, existing.birthDate);
      if (!updated) throw new OptimisticLockError({ entityType: 'Personnel', entityId: id, expectedVersion });
      if (salaryChanged) await writeSalaryTerms(tx, id, salaryTerms, req.user?.id);
      const changes = personnelAuditChanges(existing, updated);

      await logActivity({
        userId: req.user?.id,
        username: req.user?.username || 'سیستم',
        action: 'UPDATE',
        entity: 'پرسنل',
        entityId: id,
        description: `ویرایش اطلاعات پرسنل «${computedFullName}» (کد ${id})`,
        details: salaryChanged
          ? { ...changes, before: { ...changes.before, salaryTerms: salaryTermsAudit(storedTerms) }, after: { ...changes.after, salaryTerms: salaryTermsAudit(salaryTerms) } }
          : changes,
        req,
        tx
      });
      await recordPersonnelUserLinkChange(tx, { req, personnelId: id, fullName: computedFullName, before: existing.userId ?? null, after: linkedUserId });
      return { closedAccount: closed, salaryDifferences: salaryChanged ? await payslipSalaryDifferences(tx, updated, salaryTerms) : [] };
    }))));
    if (closedAccount) invalidateUserAuthCache(closedAccount.id);

    res.json({ status: 'ok', message: 'اطلاعات پرسنل با موفقیت ویرایش شد', closedAccount: closedAccount?.username ?? null, payslipSalaryDifferences: salaryDifferences });
  } catch (err) {
    logger.error({ message: 'Error updating personnel', error: err });
    throw err;
  }
}));

// DELETE /api/personnel/:id - Soft delete
// `closeUserAccount` is the id of the account the user agreed to close with the file (`personnelAccountClose.ts`)
const deletePersonnelSchema = paramsIdSchema.extend({ query: z.object({ closeUserAccount: z.string().regex(/^[1-9]\d{0,8}$/, 'شناسه حساب کاربری نامعتبر است').optional() }) });

router.delete('/personnel/:id', authorizePermission('personnel.manage'), validate(deletePersonnelSchema), asyncHandler(async (req, res) => {
  const id = Number(req.params.id);
  const closeAccountId = req.query.closeUserAccount === undefined ? null : Number(req.query.closeUserAccount);
  if (closeAccountId !== null) await assertMayCloseLinkedAccount(req);

  // v9.0.29 (TD-441، تصمیم D4 الف): زیر قفل ردیف پرسنل، فیش تسویه‌نشده، کارکرد بی فیش، مانده حساب دائم یا سند پیش‌نویس
  // حذف را با ۴۰۹ و دلیل فارسی رد می‌کند؛ راه جایگزین «قطع همکاری» است
  const closed = await orm.transaction(async (tx) => {
    const account = closeAccountId === null ? null : await closeDeletedFileAccount(tx, req, id, closeAccountId);
    const [existing] = await tx
      .select()
      .from(personnel)
      .where(and(eq(personnel.id, id), eq(personnel.isDeleted, 0)))
      .for('update');
    // thrown here, so an account closed above comes back with the refused delete
    if (!existing) throw new NotFoundError('اطلاعات پرسنل مورد نظر یافت نشد');
    if (closeAccountId !== null) assertSameLinkedAccount(existing.userId, closeAccountId);

    await assertPersonnelDeletable(existing, tx);

    await softDeletePersonnel(tx, id, new Date().toISOString());

    await logActivity({
      userId: req.user?.id,
      username: req.user?.username || 'سیستم',
      action: 'DELETE',
      entity: 'پرسنل',
      entityId: id,
      description: `حذف پرسنل «${existing.fullName}» (کد ${id})`,
      details: { before: personnelAuditSnapshot(existing) },
      req,
      tx
    });
    return account;
  });
  if (closed) invalidateUserAuthCache(closed.id);

  res.json({ status: 'ok', message: 'اطلاعات پرسنل با موفقیت حذف شد', closedAccount: closed?.username ?? null });
}));

// Asynchronous background remediation: Ensure existing records have leading zeros for phone and nationalId
export default router;
