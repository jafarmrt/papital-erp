import { downloadSheet, loadXlsx } from '../../lib/excel/downloadSheet';
import { PieceworkTask } from '../../types';

/**
 * Downloads a blank or sample template Excel file for piecework tasks
 */
export async function downloadPieceworkTemplate(): Promise<void> {
  const sampleData = [
    {
      'کد کار': 'PW-001',
      'عنوان کار': 'مونتاژ زنجیر و قفل',
      'دسته‌بندی': 'مونتاژ',
      'نرخ پایه': 35000,
      'واحد سنجش': 'عدد',
      'توضیحات': 'مونتاژ دستی زنجیر با اتصال حلقه و قفل استیل'
    },
    {
      'کد کار': 'PW-002',
      'عنوان کار': 'سمباده و پولیش بدنه',
      'دسته‌بندی': 'سمباده و روتوش',
      'نرخ پایه': 25000,
      'واحد سنجش': 'عدد',
      'توضیحات': 'سمباده‌کاری سطحی دو طرف'
    },
    {
      'کد کار': 'PW-003',
      'عنوان کار': 'بسته‌بندی و الصاق بارکد',
      'دسته‌بندی': 'بسته‌بندی',
      'نرخ پایه': 12000,
      'واحد سنجش': 'بسته',
      'توضیحات': 'قرار دادن در سلفون و کارتن کوچک'
    }
  ];

  // column widths for readability
  await downloadSheet(sampleData, 'عناوین_کاری', 'piecework-tasks-template.xlsx', [
    { wch: 12 }, // کد کار
    { wch: 30 }, // عنوان کار
    { wch: 20 }, // دسته‌بندی
    { wch: 15 }, // نرخ پایه
    { wch: 12 }, // واحد سنجش
    { wch: 45 }  // توضیحات
  ]);
}

/**
 * Exports existing piecework tasks to an Excel file (.xlsx)
 */
export async function exportPieceworkTasksToExcel(tasks: PieceworkTask[], fileName = 'piecework-tasks-export.xlsx'): Promise<void> {
  const exportData = tasks.map((t, idx) => ({
    'ردیف': idx + 1,
    'کد کار': t.code || `PW-${String(t.id).padStart(3, '0')}`,
    'عنوان کار': t.title,
    'دسته‌بندی': t.category || 'سایر',
    'نرخ پایه': Number(t.defaultRate) || 0,
    'واحد سنجش': t.unit || 'عدد',
    'توضیحات': t.description || '',
    'وضعیت': [1, true].includes(t.isActive as number | boolean) ? 'فعال' : 'غیرفعال'
  }));

  await downloadSheet(exportData, 'عناوین_و_نرخ_کارها', fileName, [
    { wch: 8 },  // ردیف
    { wch: 14 }, // کد کار
    { wch: 35 }, // عنوان کار
    { wch: 22 }, // دسته‌بندی
    { wch: 16 }, // نرخ پایه
    { wch: 14 }, // واحد سنجش
    { wch: 45 }, // توضیحات
    { wch: 12 }  // وضعیت
  ]);
}

/** The first sheet of an Excel or CSV file, as the server reads it */
export interface PieceworkTaskFile {
  name: string;
  rows: Array<Record<string, unknown>>;
  /** the sheet's own number of each row; an empty row of the sheet is not in `rows` */
  rowNumbers: number[];
}

export async function readPieceworkTaskFile(file: File): Promise<PieceworkTaskFile> {
  const arrayBuffer = await file.arrayBuffer();
  // 10.3 package 6 (I-05): the xlsx library loads when a file is made or read, not with the page
  const xlsx = await loadXlsx();
  const workbook = xlsx.read(arrayBuffer, { type: 'array' });

  if (!workbook.SheetNames || workbook.SheetNames.length === 0) {
    throw new Error('فایل اکسل هیچ برگه‌ای ندارد.');
  }
  const rows: Array<Record<string, unknown>> = xlsx.utils.sheet_to_json(workbook.Sheets[workbook.SheetNames[0]]);
  if (rows.length === 0) {
    throw new Error('در برگهٔ نخست این فایل ردیفی پیدا نشد.');
  }
  return { name: file.name, rows, rowNumbers: rows.map((row, i) => Number((row as { __rowNum__?: number }).__rowNum__ ?? i + 1) + 1) };
}
