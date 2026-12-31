/**
 * v9.0.244 (TD-665 / TD-666): متن کادر مبلغ جدا از عدد آن.
 * کادر مبلغ متن خام را تا پایان ویرایش نگه می‌دارد، پس «12.» و «12.5» از دست نمی‌روند، و ورودی نامعتبر مقدار قبلی را
 * نگه می‌دارد و پیام می‌دهد، نه اینکه مبلغ را صفر کند. تعداد اعشار مجاز از `amountDecimalsOf` ارز می‌آید (ریال ۰، ارز ۴).
 */
import { normalizeDecimalString } from './numericInput.js';
import { persianNumberText } from './numberFieldDisplay.js';
import { groupSeparatorError } from './decimalInputText.js';

export interface AmountTextOptions {
  /** حداکثر رقم اعشار (`amountDecimalsOf`) */
  scale: number;
  allowNegative: boolean;
}

export type AmountTextResult =
  | { ok: true; text: string; value: number }
  | { ok: false; error: string };

/** برچسب ارزی که با کپی مبلغ از خود برنامه همراه عدد می‌آید («۱٬۲۵۰٬۰۰۰ ریال») */
const CURRENCY_SUFFIX = /\s*(ریال|تومان|دلار|یورو|درهم|پوند|IRR|USD|EUR|AED|GBP|TOMAN)\s*$/i;
const AMOUNT_TEXT = /^-?\d*(\.\d*)?$/;

/** متن تایپ‌شده یا چسبانده‌شده را می‌خواند؛ ارقام فارسی و عربی، «٫» و جداکننده‌های هزارگان پذیرفته می‌شوند */
export function readAmountText(raw: string, options: AmountTextOptions): AmountTextResult {
  const typed = String(raw ?? '').replace(CURRENCY_SUFFIX, '');
  const text = normalizeDecimalString(typed);
  if (!AMOUNT_TEXT.test(text)) return { ok: false, error: 'مبلغ فقط رقم و ممیز می‌پذیرد' };
  // v10.1.72 (TD-1288): «٬» یا «,» فقط میان دسته‌های سه‌رقمی؛ «۱۲٬۵» پیش‌تر صد و بیست و پنج خوانده می‌شد
  const groupError = groupSeparatorError(typed);
  if (groupError) return { ok: false, error: groupError };
  if (text.startsWith('-') && !options.allowNegative) return { ok: false, error: 'مبلغ منفی پذیرفته نیست' };
  const fraction = text.split('.')[1];
  if (fraction !== undefined && options.scale === 0) return { ok: false, error: 'این مبلغ اعشار ندارد' };
  if (fraction !== undefined && fraction.length > options.scale) {
    return { ok: false, error: `این مبلغ حداکثر ${String(options.scale).replace(/\d/g, d => '۰۱۲۳۴۵۶۷۸۹'[Number(d)])} رقم اعشار دارد` };
  }
  const sign = text.startsWith('-') ? '-' : '';
  const [intPart, frac] = text.replace('-', '').split('.');
  const intDigits = intPart.replace(/^0+(?=\d)/, '');
  const clean = sign + intDigits + (frac !== undefined ? `.${frac}` : '');
  const numeric = Number(`${sign}${intDigits || '0'}.${frac || '0'}`);
  return { ok: true, text: clean, value: Number.isFinite(numeric) ? numeric : 0 };
}

/**
 * متن پذیرفته‌شده برای نمایش در کادر مبلغ. v10.1.72 (TD-1288): ارقام فارسی، «٬» میان دسته‌های سه‌رقمی و ممیز «٫»
 * (پیش‌تر ارقام لاتین و «,»)، با هر صفحه‌کلیدی که کاربر تایپ کند.
 */
export function groupAmountText(text: string): string {
  if (!text) return '';
  return persianNumberText(text, true);
}

/** متن یک مقدار عددی برای کادر، بی گرد کردن و بی نماد علمی */
export function amountTextOf(value: number | string | null | undefined): string {
  if (value === null || value === undefined || value === '') return '';
  const n = typeof value === 'number' ? value : Number(normalizeDecimalString(String(value)));
  if (!Number.isFinite(n) || n === 0) return n === 0 ? '0' : '';
  const s = Math.abs(n) < 1e21 ? n.toLocaleString('en-US', { useGrouping: false, maximumFractionDigits: 20 }) : '';
  return s;
}
