import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { CodeText } from '../../components/common/CodeText';
import { codeInText, withCodesInText } from '../../utils';
import { activityLogSearchTerm } from '../../services/system/activityLogQuery.service';
import { normalizeSearchText, searchMatches } from '../../lib/search/searchText';

/** Full review, package 9: a code reads from its start to its end, on one line, wherever it stands in a Persian sentence. */
afterEach(cleanup);

describe('a code on screen', () => {
  it('keeps its own direction, stays on one line and has Persian digits', () => {
    const { container } = render(<p dir="rtl">کالا <CodeText value="1405-N-060-01" /></p>);
    const code = container.querySelector('bdi');
    expect(code?.textContent).toBe('۱۴۰۵-N-۰۶۰-۰۱');
    expect(code?.getAttribute('dir')).toBe('ltr');
    expect(code?.className).toContain('whitespace-nowrap');
  });

  it('shows the given text where there is no code', () => {
    const { container } = render(<><CodeText value={null} fallback="بدون کد" /><CodeText value="" /></>);
    expect(container.textContent).toBe('بدون کد');
    expect(container.querySelector('bdi')).toBeNull();
  });

  it('in a label it is set apart by marks that a search does not see', () => {
    const label = `${codeInText('1405-N-060-01')} - گردنبند`;
    expect(label).toBe('\u2066۱۴۰۵-N-۰۶۰-۰۱\u2069 - گردنبند');
    expect(codeInText('')).toBe('');
    expect(normalizeSearchText(label)).toBe('1405-n-060-01 - گردنبند');
    expect(searchMatches('060-01 - گر', label)).toBe(true);
    expect(searchMatches(codeInText('N-060'), label)).toBe(true);
  });
});

describe('a stored sentence', () => {
  it('keeps the direction of the codes in it and nothing else', () => {
    expect(withCodesInText('کالای 1405-N-060-01 - گردنبند ویرایش شد')).toBe('کالای \u20661405-N-060-01\u2069 - گردنبند ویرایش شد');
    for (const whole of ['invoice-1405.pdf', '/product/silver-ring-12', 'PR-1405/12', 'WH_MAIN-1', 'ali-reza@x.com']) {
      expect(withCodesInText(`نشانی ${whole}، ثبت شد.`)).toBe(`نشانی \u2066${whole}\u2069، ثبت شد.`);
    }
    expect(withCodesInText('کالای A-12.')).toBe('کالای \u2066A-12\u2069.');
    expect(withCodesInText('در 1405/10/02 ساعت 12:30')).toBe('در 1405/10/02 ساعت 12:30');
    // copied from the page into the search of the log, it finds its row
    expect(activityLogSearchTerm(withCodesInText('کالای 1405-N-060-01'))).toBe('کالای 1405-N-060-01');
    expect(withCodesInText('ورود کاربر')).toBe('ورود کاربر');
    expect(withCodesInText(null)).toBe('');
  });
});

/** the code of a record, as the expression names it: `item.code`, `row.itemCode`, `p.project_code`, `product.sku` */
const NAMES_A_CODE = /(?:\.|^)(?:code|sku)$|Code$|_code$/;

/** its label is the text of an input the user edits, so it holds no marks */
const EDITED_LABEL = /AccountSearchSelect\.tsx$/;

describe('every code in an element', () => {
  const files = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? files(full) : /\.tsx?$/.test(entry.name) ? [full.split(path.sep).join('/')] : [];
  });

  it('goes through CodeText, not a bare formatPersianCode or the raw value', () => {
    const bare: string[] = [];
    for (const file of ['src/components', 'src/pages', 'src/hooks', 'src/lib'].flatMap(files).filter(name => !name.endsWith('/CodeText.tsx'))) {
      const source = fs.readFileSync(file, 'utf8');
      const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
      const visit = (node: ts.Node) => {
        if (ts.isJsxExpression(node) && node.expression && !ts.isJsxAttribute(node.parent)) {
          const text = node.expression.getText();
          if (text.startsWith('codeInText(')) return;
          const formatted = /^formatPersian(?:Code|Number)\(([^()]*)\)/.exec(text)?.[1] ?? text;
          if (NAMES_A_CODE.test(formatted.split('||')[0].trim()) && !/\s\?\s|=>/.test(text)) {
            bare.push(`${file}:${tree.getLineAndCharacterOfPosition(node.getStart()).line + 1} ${text}`);
          }
        }
        // in a sentence or a label built in code: `codeInText`; an accessible name is read aloud, not laid out
        if (ts.isJsxAttribute(node) && node.name.getText() === 'aria-label') return;
        if (ts.isTemplateSpan(node) && /^formatPersianCode\(/.test(node.expression.getText())) {
          const names = /^formatPersianCode\(([^()]*)\)/.exec(node.expression.getText())?.[1].split('||') ?? [];
          if (names.some(name => NAMES_A_CODE.test(name.trim())) && !EDITED_LABEL.test(file)) {
            bare.push(`${file}:${tree.getLineAndCharacterOfPosition(node.getStart()).line + 1} ${node.expression.getText()}`);
          }
        }
        ts.forEachChild(node, visit);
      };
      visit(tree);
    }
    expect(bare, 'show it with <CodeText value={…} /> (src/components/common/CodeText.tsx)').toEqual([]);
  });

  it('is never an element inside an option, which holds plain text only', () => {
    const inOption = [...files('src/components'), ...files('src/pages')].filter(file => (
      [...fs.readFileSync(file, 'utf8').matchAll(/<option\b[\s\S]*?<\/option>/g)].some(([option]) => option.includes('<CodeText'))
    ));
    expect(inOption).toEqual([]);
  });
});
