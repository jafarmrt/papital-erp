/**
 * Persian text writes its numbers in Persian digits (v12 evaluation, look and accessibility).
 *
 * `latin-digits-ratchet.ts` finds a number VALUE put on a screen without a formatter; this one finds digits typed into the
 * text itself («مثال: 1001», «حساب (4001)»): every string, template piece and JSX text of `src` that holds both a Persian
 * letter and a Latin digit. A Latin name keeps its digits (`v7.0.31`, `MP4`, `PW-001`, `1404-N-101-01`, `JetBrains2`), and so
 * do SQL, a pattern, a digit map and the changelogs and tests. Vitest `textDigitsV12.test.ts` requires no gap.
 */
import fs from 'fs';
import path from 'path';
import ts from 'typescript';

const SKIPPED = /^src\/(tests|data\/changelogs)\//;
const PERSIAN = /[\u0621-\u064A\u067E\u0686\u0698\u06A9\u06AF\u06CC]/;
/** a Latin word with digits in it, or a code whose parts are joined to one */
const LATIN_NAME = /[\w.\-/:%?=]*[A-Za-z_][\w.\-/:%?=]*/g;
const NOT_TEXT = /0123456789|\\d|\bis_deleted\b|\b(SELECT|FROM|WHERE|UPDATE|INSERT)\b/;

export interface TextDigitGap { file: string; line: number; text: string }

export function textDigitGapsOfSource(source: string, file: string): TextDigitGap[] {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const gaps: TextDigitGap[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddleOrTemplateTail(node) || ts.isJsxText(node)) {
      const text = node.text;
      if (PERSIAN.test(text) && !NOT_TEXT.test(text) && /[0-9]/.test(text.replace(LATIN_NAME, ''))) {
        gaps.push({ file, line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1, text: text.trim().slice(0, 90) });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return gaps;
}

function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return /\.tsx?$/.test(entry.name) ? [full] : [];
  });
}

export function repositoryTextDigitGaps(root = process.cwd()): TextDigitGap[] {
  return sourceFiles(path.join(root, 'src')).flatMap(full => {
    const file = path.relative(root, full).split(path.sep).join('/');
    return SKIPPED.test(file) ? [] : textDigitGapsOfSource(fs.readFileSync(full, 'utf8'), file);
  });
}

if (process.argv[1]?.endsWith('text-digits.ts')) {
  const gaps = repositoryTextDigitGaps();
  for (const gap of gaps) console.log(`${gap.file}:${gap.line} ${gap.text}`);
  console.log(gaps.length === 0 ? 'Text digits OK: Persian text writes Persian digits' : `${gaps.length} texts with Latin digits`);
  process.exitCode = gaps.length === 0 ? 0 : 1;
}
