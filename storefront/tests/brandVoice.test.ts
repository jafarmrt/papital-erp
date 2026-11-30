// Brand redesign, piece H: the brand book's voice. Every fixed word the site shows, and every default the ERP gives it,
// is read here against the brand book's word list (start plan, appendix A): no «نگوییم» word, no exclamation mark and no
// emoji. The words are read with the TypeScript parser, so a comment that names a banned word to explain it is not a
// word the site shows.
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { SHOP_INFO_DEFAULTS } from '@erp/storefront/storefrontShopInfoRules';
import { emptyHomeSection } from '@erp/storefront/storefrontHomeParts';
import { PAGE_TEMPLATES } from '@erp/storefront/storefrontPageTemplates';

/** the brand book's «نگوییم» words (appendix A), each with the reason it is out */
const BANNED: readonly [RegExp, string][] = [
  [/سفال|سرامیک|گِل|خاک‌پایه/, 'the material is «کاشی», never clay or ceramic'],
  [/زنان تهران|افغانی/, 'the makers are «زنان هنرمند در تهران», «سازندگان ایرانی و افغانستانی»'],
  [/منصفانه/, 'the trade is «تجارت عادلانه»'],
  [/دوستدار محیط|پایدار/, 'what is true and checkable: «بدون کوره؛ بدون پلاستیک یک‌بارمصرف»'],
  [/چرمی/, 'the pieces are vegan: no leather cord'],
  [/ضد ?آب|ضد ?حساسیت/, 'only tested claims'],
  [/بهترین|بی[‌ ]?نظیر|اولین و تنها/, 'facts and numbers, never superlatives'],
  [/مسجد|کاخ/, 'a motif is named, never tied to a building or a city'],
  [/۱۳۹۵|۲۰۱۶/, 'the shop was founded in اردیبهشت ۱۳۹۶'],
  [/(?<!<)!|\p{Extended_Pictographic}/u, 'no exclamation mark and no emoji'],
];
const LATIN_BANNED = /papital\.store|fair trade/i;

/** every string, template part and JSX text of a source file, with its line */
function words(name: string, source: string): { line: number; text: string }[] {
  const file = ts.createSourceFile(name, source, ts.ScriptTarget.Latest, true, name.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const found: { line: number; text: string }[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node)
      || ts.isTemplateTail(node) || ts.isJsxText(node)) found.push({ line: file.getLineAndCharacterOfPosition(node.getStart()).line + 1, text: node.text });
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

/** the problems of one text: a banned word in Persian words, or a banned name in any */
function problems(text: string): string[] {
  const out = LATIN_BANNED.test(text) ? ['a name the brand is never given'] : [];
  if (/[؀-ۿ]/.test(text)) for (const [word, why] of BANNED) if (word.test(text)) out.push(why);
  return out;
}

const SOURCES = [
  // the site's own words
  path.join(import.meta.dirname, '../app'),
  // the defaults the ERP gives the site: the home page's parts, the page templates, the shop's information, the notices
  path.join(import.meta.dirname, '../../src/lib/storefront'),
];

describe('the brand book voice', () => {
  it('finds no «نگوییم» word, exclamation mark or emoji in the site\'s fixed words or the ERP\'s defaults for it', async () => {
    const found: string[] = [];
    let files = 0;
    for (const root of SOURCES) {
      for (const name of (await readdir(root, { recursive: true })).filter(n => /\.tsx?$/.test(n))) {
        files += 1;
        for (const { line, text } of words(name, await readFile(path.join(root, name), 'utf8'))) {
          for (const why of problems(text)) found.push(`${path.relative(path.join(import.meta.dirname, '../..'), path.join(root, name))}:${line}: «${text.slice(0, 60)}»: ${why}`);
        }
      }
    }
    expect(files).toBeGreaterThan(60);
    expect(found).toEqual([]);
  });

  it('catches the words it is meant to, and lets the brand book\'s own words through', () => {
    for (const bad of ['کاشی خاک‌پایه، بدون کوره', 'متعهد به محیط زیست پایدار', 'با نقش کاشی‌کاری مسجدها', 'تجارت منصفانه', 'بند چرمی', 'بهترین هدیه',
      'گردنبند سرامیکی', 'تخفیف ویژه!', 'هدیه 🎁', 'تأسیس ۱۳۹۵']) expect(problems(bad), bad).not.toEqual([]);
    for (const good of ['بدون کوره؛ بدون پلاستیک یک‌بارمصرف', 'تجارت عادلانه', 'زنان هنرمند در تهران', 'زیورآلات کاشی', 'هر قطعه، تکه‌ای از تاریخ',
      '<!doctype html><html lang="fa">', 'گل‌های شکوفهٔ انار']) expect(problems(good), good).toEqual([]);
    expect(problems('papital.store')).not.toEqual([]);
  });

  it('gives the site the brand book\'s motto, its environment line and an empty sales team by default', () => {
    // the motto, with no full stop after it
    expect(SHOP_INFO_DEFAULTS.brandTagline).toBe('هر قطعه، تکه‌ای از تاریخ');
    const why = emptyHomeSection('homeWhy');
    expect(why.kind === 'homeWhy' && why.points.map(point => point.text)).toContain('بدون کوره؛ بدون پلاستیک یک‌بارمصرف');
    const about = PAGE_TEMPLATES.find(template => template.key === 'about')!.sections();
    const cards = about.find(section => section.kind === 'iconCards');
    expect(cards?.kind === 'iconCards' && cards.cards.map(card => card.title)).toEqual(['بدون کوره؛ بدون پلاستیک یک‌بارمصرف', 'تجارت عادلانه']);
    // three empty cards for the sales team: their names and contacts are the owner's, written in the ERP, never here
    const team = about.find(section => section.kind === 'people');
    expect(team?.kind === 'people' && team.title).toBe('تیم فروش');
    expect(team?.kind === 'people' && team.people).toEqual(Array.from({ length: 3 }, () => ({ imageAssetId: null, name: '', role: '', contact: '' })));
  });
});
