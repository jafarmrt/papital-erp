/**
 * The answer of `GET /global-search`, one contract for the server and the header search. A section the reader may not open is
 * empty; a section whose query failed is named in `failedSections`, never read as «nothing found».
 */
export interface GlobalSearchItem {
  id: number;
  name: string;
  code: string;
  type: string;
  category: string | null;
  unit: string | null;
  currentStock: number | null;
  thumbnail: string | null;
}

export interface GlobalSearchCustomer {
  id: number;
  name: string;
  city: string | null;
  province: string | null;
  address: string | null;
}

export interface GlobalSearchDocument {
  id: number;
  ref_number: string;
  buyer_name: string | null;
  type: string;
  date: string;
}

export interface GlobalSearchProject {
  id: number;
  project_code: string;
  title: string;
  status: string | null;
  customer_name: string | null;
}

export interface GlobalSearchPersonnel {
  id: number;
  fullName: string;
  personnelCode: string | null;
  jobTitle: string | null;
  employmentStatus: string | null;
}

export interface GlobalSearchVoucher {
  id: number;
  voucherNumber: number;
  date: string;
  description: string;
  /** the total the voucher list shows (`voucherShownTotal`) */
  amount: number;
  currency: string;
}

export interface GlobalSearchTreasury {
  id: number;
  transactionNumber: string;
  type: string;
  date: string;
  partyName: string;
  amount: number;
  currency: string | null;
  status: string | null;
}

export interface GlobalSearchPayslip {
  id: number;
  payrollNumber: string;
  personnelName: string | null;
  title: string;
  /** the net payable, in rials */
  netPayable: number;
}

export interface GlobalSearchBankAccount {
  id: number;
  title: string;
  type: string;
  bankName: string | null;
  accountNumber: string | null;
}

export interface GlobalSearchSections {
  items: GlobalSearchItem[];
  customers: GlobalSearchCustomer[];
  documents: GlobalSearchDocument[];
  projects: GlobalSearchProject[];
  personnel: GlobalSearchPersonnel[];
  vouchers: GlobalSearchVoucher[];
  treasury: GlobalSearchTreasury[];
  payslips: GlobalSearchPayslip[];
  bankAccounts: GlobalSearchBankAccount[];
}

export type GlobalSearchSection = keyof GlobalSearchSections;

export interface GlobalSearchResult extends GlobalSearchSections {
  failedSections: GlobalSearchSection[];
}

/** the sections in the order they are shown, with the name the reader sees */
export const GLOBAL_SEARCH_SECTION_LABELS: Readonly<Record<GlobalSearchSection, string>> = {
  items: 'کالاها و مواد اولیه',
  customers: 'طرف حساب‌ها',
  documents: 'اسناد و فاکتورها',
  projects: 'پروژه‌ها',
  personnel: 'همکاران',
  vouchers: 'سندهای حسابداری',
  treasury: 'دریافت‌ها و پرداخت‌ها',
  payslips: 'فیش‌های حقوقی',
  bankAccounts: 'حساب‌های بانکی و صندوق‌ها',
};

export const GLOBAL_SEARCH_SECTIONS = Object.keys(GLOBAL_SEARCH_SECTION_LABELS) as GlobalSearchSection[];

export function emptyGlobalSearchResult(): GlobalSearchResult {
  return {
    items: [], customers: [], documents: [], projects: [], personnel: [], vouchers: [], treasury: [], payslips: [], bankAccounts: [],
    failedSections: [],
  };
}

/** the answer read by the browser: a section that is missing or not a list is empty */
export function readGlobalSearchResult(answer: unknown): GlobalSearchResult {
  const body = (answer && typeof answer === 'object' ? answer : {}) as Partial<Record<keyof GlobalSearchResult, unknown>>;
  const result = emptyGlobalSearchResult();
  const sections = result as unknown as Record<GlobalSearchSection, unknown[]>;
  for (const section of GLOBAL_SEARCH_SECTIONS) {
    const rows = body[section];
    if (Array.isArray(rows)) sections[section] = rows;
  }
  if (Array.isArray(body.failedSections)) {
    result.failedSections = GLOBAL_SEARCH_SECTIONS.filter(section => (body.failedSections as unknown[]).includes(section));
  }
  return result;
}
