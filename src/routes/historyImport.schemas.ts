import { z } from 'zod';
import { NO_BANK_KINDS, TREASURY_IMPORT_MAX_ROWS } from '../lib/historyImport/treasuryHistoryImport.js';
import { STOCK_IMPORT_MAX_ROWS } from '../lib/historyImport/stockHistoryImport.js';
import { OLD_OPENING_WITHDRAW_MAX_ITEMS } from '../lib/historyImport/oldOpening.js';
import { INVOICE_APPROVAL_TEXT_MAX } from '../lib/transactions/invoiceApproval.js';
import { WORK_LOG_IMPORT_MAX_ROWS } from '../lib/historyImport/workLogImport.js';

const TEXT_MAX = 1000;
const optionalId = z.coerce.number().int().positive().max(2147483647).nullable().optional();

// v11 history import (tool 1): one resolved Excel row; the window has already turned each name into an id
const treasuryImportRowSchema = z.object({
  rowNo: z.coerce.number().int().positive(),
  sheet: z.string().trim().min(1).max(100),
  date: z.string().max(40),
  kind: z.enum(['receipt', 'payment', 'transfer', 'payslip', 'colleague_expense', 'credit_purchase', 'colleague_purchase']),
  // tool 4 and request 20: a purchase on credit, or what a colleague paid from their own pocket, moves no account of ours (0)
  bankAccountId: z.coerce.number().int().nonnegative('حساب نقد و بانک ردیف مشخص نیست'),
  toBankAccountId: optionalId,
  // the amount is read again by the service, which names the row in its message
  amount: z.union([z.string().max(40), z.number()]).transform(v => String(v)),
  partyType: z.enum(['customer', 'supplier', 'personnel', 'other']).optional(),
  partyId: optionalId,
  partyName: z.string().max(TEXT_MAX).optional(),
  purpose: z.enum(['advance', 'colleague_account', 'partner_account', 'other']).nullable().optional(),
  // v12 colleague sales part B2: the euro rate of a partner row, or of a foreign account (read again by the service). The
  // window sends the cell of every row as written, so a remark in it refuses no other row (v12 full review, package 5);
  // a number beside a customer's rials is read (request 21, `settlementOfNamedInvoice`)
  rate: z.union([z.string().max(TEXT_MAX), z.number()]).transform(v => String(v)).nullable().optional(),
  contraAccountId: optionalId,
  personnelId: optionalId,
  invoiceRef: z.string().max(TEXT_MAX).optional(),
  costCenter: z.string().max(TEXT_MAX).optional(),
  projectId: optionalId,
  description: z.string().max(TEXT_MAX).optional(),
  settleOldest: z.boolean().optional(),
  purchaseRef: z.string().max(TEXT_MAX).optional(),
  duplicateAccepted: z.boolean().optional(),
  // the advance the user accepted on a wages row, compared by the service with what it finds
  advanceAccepted: z.string().max(40).optional(),
  // request 18: the purchase numbers whose goods have not come in, compared by the service with what it finds
  receiptAwaited: z.string().max(TEXT_MAX).optional(),
  // request 20: the supplier an expense row names as its party, for a notice only
  namedSupplierId: optionalId,
}).strict().refine(row => NO_BANK_KINDS.includes(row.kind) === (row.bankAccountId === 0), {
  message: 'حساب نقد و بانک ردیف مشخص نیست', path: ['bankAccountId'],
}).refine(row => row.kind !== 'colleague_expense' || (!!row.personnelId && !!row.contraAccountId), {
  message: 'همکار و حساب هزینهٔ ردیف مشخص نیست', path: ['personnelId'],
}).refine(row => row.kind !== 'credit_purchase' || (!!row.partyId && !!row.contraAccountId), {
  message: 'تأمین‌کننده و حساب خرید نسیهٔ ردیف مشخص نیست', path: ['partyId'],
}).refine(row => row.kind !== 'colleague_purchase' || (!!row.personnelId && !!row.partyId), {
  message: 'همکار و تأمین‌کنندهٔ ردیف مشخص نیست', path: ['personnelId'],
});

export const treasuryHistoryImportSchema = z.object({
  body: z.object({
    commit: z.boolean(),
    rows: z.array(treasuryImportRowSchema)
      .min(1, 'پرونده ردیفی برای ورود ندارد')
      .max(TREASURY_IMPORT_MAX_ROWS, `هر بار حداکثر ${TREASURY_IMPORT_MAX_ROWS.toLocaleString('fa-IR')} ردیف وارد می‌شود؛ پرونده را ماه به ماه بدهید`),
  }).strict(),
});


const decimalText = z.union([z.string().max(40), z.number()]).transform(v => String(v));
const warehouseCode = z.string().trim().max(100).nullable().optional();

// v11 history import (tools 2 and 3): one resolved warehouse or sales Excel row; the window has already turned each code and name into an id
const stockImportRowSchema = z.object({
  rowNo: z.coerce.number().int().positive(),
  sheet: z.string().trim().min(1).max(100),
  date: z.string().max(40),
  kind: z.enum(['opening', 'purchase', 'production', 'consumption', 'waste', 'transfer', 'conversion_out', 'conversion_in', 'sale', 'return']),
  itemCode: z.string().trim().min(1, 'کد کالای ردیف خالی است').max(100),
  // the quantity and cost are read again by the service, which names the row in its message
  quantity: decimalText,
  unit: z.string().trim().max(50).nullish(),
  unitCost: decimalText.nullable().optional(),
  warehouse: warehouseCode,
  toWarehouse: warehouseCode,
  together: z.boolean().optional(),
  supplierId: optionalId,
  recipientPersonnelId: optionalId,
  invoiceRef: z.string().max(100).optional(),
  customerId: optionalId,
  unitPrice: decimalText.nullable().optional(),
  // v12 colleague sales part B3: a euro invoice line (read again by the service)
  currency: z.enum(['EUR']).nullable().optional(),
  exchangeRate: decimalText.nullable().optional(),
  leadId: optionalId,
  // v12: the number printed on the paper invoice (its length is checked with the document)
  paperNumber: z.string().max(200).optional(),
  // request 23: the invoice waits for its own approval
  awaitingApproval: z.boolean().optional(),
  awaitingReason: z.string().max(INVOICE_APPROVAL_TEXT_MAX).optional(),
  slipRef: z.string().max(TEXT_MAX).optional(),
  description: z.string().max(TEXT_MAX).optional(),
  duplicateAccepted: z.boolean().optional(),
}).strict();

export const stockHistoryImportSchema = z.object({
  body: z.object({
    commit: z.boolean(),
    rows: z.array(stockImportRowSchema)
      .min(1, 'پرونده ردیفی برای ورود ندارد')
      .max(STOCK_IMPORT_MAX_ROWS, `هر بار حداکثر ${STOCK_IMPORT_MAX_ROWS.toLocaleString('fa-IR')} ردیف وارد می‌شود؛ پرونده را ماه به ماه بدهید`),
  }).strict(),
});

/** tool 8: the items whose old opening is taken back before the replay */
export const oldOpeningWithdrawSchema = z.object({
  body: z.object({
    itemIds: z.array(z.number().int().positive()).min(1).max(OLD_OPENING_WITHDRAW_MAX_ITEMS),
  }),
});

/** Tool 9: «پایان ورود سابقه» is sent only with the confirmation the window asks for. */
export const historyImportCloseSchema = z.object({
  body: z.object({ confirm: z.literal(true) }).strict(),
});

// v12 work-log import: one resolved row of the sheet «کارکرد و پروژه»; the window has already turned each name into an id
const workLogImportRowSchema = z.object({
  rowNo: z.coerce.number().int().positive(),
  month: z.string().trim().regex(/^\d{4}-\d{2}$/, 'ماه ردیف خوانده نشد'),
  personnelId: z.coerce.number().int().positive('همکار ردیف مشخص نیست').max(2147483647),
  taskId: z.coerce.number().int().positive('عنوان کاری ردیف مشخص نیست').max(2147483647),
  projectId: z.coerce.number().int().positive().max(2147483647).nullable(),
  // the quantity, rate and total are read again by the service, which names the row in its message
  quantity: decimalText,
  unitRate: decimalText,
  excelTotal: decimalText.optional(),
  notes: z.string().max(TEXT_MAX).optional(),
  duplicateAccepted: z.boolean().optional(),
}).strict();

export const workLogHistoryImportSchema = z.object({
  body: z.object({
    commit: z.boolean(),
    rows: z.array(workLogImportRowSchema)
      .min(1, 'پرونده ردیفی برای ورود ندارد')
      .max(WORK_LOG_IMPORT_MAX_ROWS, `هر بار حداکثر ${WORK_LOG_IMPORT_MAX_ROWS.toLocaleString('fa-IR')} ردیف وارد می‌شود؛ پرونده را ماه به ماه بدهید`),
  }).strict(),
});
