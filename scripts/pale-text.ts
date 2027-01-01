/**
 * No text paler than it can be read (v12 evaluation, look and accessibility).
 *
 * On the light cards of the app `slate-400` is 2.6 to 1 and `emerald-600`, `amber-600`, `teal-600` and `orange-600` stay
 * under 4 to 1; text needs 4.5 (WCAG AA). So an element that holds words takes `slate-500` (`slate-600` on a `slate-100`
 * tab) and the 700 of a colour. An icon keeps its tint, and so does text on a dark surface (a `bg-*-700` or darker, black
 * or a gradient around it in the same file). `-- --fix` rewrites the gaps. Vitest `paleTextV12.test.ts` requires none.
 */
import fs from 'fs';
import path from 'path';
import ts from 'typescript';

export const PALE_ROOTS = ['src/pages', 'src/components'];

const PALE = /(?<![\w:-])text-(slate|gray|emerald|amber|teal|orange|green|yellow|cyan|lime)-(300|400|500|600)(?![\w/])/g;
const DARK_SURFACE = /(?<![\w:-])(bg-(?:slate|gray|zinc|neutral|indigo|blue|purple|emerald|rose|red|amber|violet|teal|sky|cyan)-(?:600|700|800|900|950)|bg-black|bg-gradient|from-(?:\w+)-(?:600|700|800|900|950)|from-black)/;
/** the grey of a tab strip or a chip and the tint of a coloured card, on which `slate-500` is under 4.5 to 1 */
const GREY_SURFACE = /(?<![\w:-])bg-(?:(?:slate|gray)-(?:100|200)|(?!slate|gray|white)\w+-(?:50|100|200))(?![\w])/;
const LIGHT_SURFACE = /(?<![\w:-])bg-(white|\w+-(50|100|200))(?!\w)/;

/** they stand in the dark side menu, whose background is in another file */
const IN_THE_DARK_MENU = /layout\/(AppVersionLabel|Sidebar\w*)\.tsx$/;

type Surface = 'dark' | 'grey' | 'light';

function surfaceOf(classes: string): Surface | undefined {
  if (DARK_SURFACE.test(classes)) return 'dark';
  if (GREY_SURFACE.test(classes)) return 'grey';
  return LIGHT_SURFACE.test(classes) ? 'light' : undefined;
}

/** the readable step of a pale one; `undefined` when the class can be read on that surface */
export function readableTextClass(color: string, step: string, surface: Surface = 'light'): string | undefined {
  if (surface === 'dark') return undefined;
  if (color === 'slate' || color === 'gray') {
    if (surface === 'grey') return step === '600' ? undefined : `text-${color}-600`;
    return step === '300' || step === '400' ? `text-${color}-500` : undefined;
  }
  return step === '600' || step === '500' ? `text-${color}-700` : undefined;
}

export interface PaleTextGap {
  file: string;
  line: number;
  pale: string;
  readable: string;
  start: number;
}

const hasLetters = (text: string) => /[\p{L}\p{N}]/u.test(text);

/** a colour of its own, so the child does not take the one of the element around it */
const OWN_COLOR = /(?<![\w:-])text-(\w+-\d{2,3}|white|black|inherit|current)/;

/** whether the element shows words in its own colour: text, a value in braces, a code, or a child that has no colour */
function showsText(element: ts.JsxElement): boolean {
  return element.children.some(child => {
    if (ts.isJsxSelfClosingElement(child)) return child.tagName.getText() === 'CodeText';
    if (ts.isJsxElement(child)) return !OWN_COLOR.test(child.openingElement.attributes.getText()) && showsText(child);
    if (ts.isJsxText(child)) return hasLetters(child.text);
    if (!ts.isJsxExpression(child) || !child.expression) return false;
    let found = false;
    const visit = (node: ts.Node) => {
      if (found || ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node) || ts.isJsxFragment(node)) return;
      if (ts.isConditionalExpression(node)) { visit(node.whenTrue); visit(node.whenFalse); return; }
      if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) { visit(node.right); return; }
      if (ts.isParenthesizedExpression(node)) { visit(node.expression); return; }
      if (ts.isStringLiteralLike(node)) { found = hasLetters(node.text); return; }
      if (ts.isJsxExpression(node) || node.kind === ts.SyntaxKind.NullKeyword) return;
      // '★'.repeat(3) is a picture, not words
      if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && ts.isStringLiteralLike(node.expression.expression)) { visit(node.expression.expression); return; }
      if (ts.isCallExpression(node) && node.arguments.some(a => ts.isArrowFunction(a) || ts.isFunctionExpression(a))) return;
      if (ts.isIdentifier(node) && /children|icon/i.test(node.text)) return;
      found = true;
    };
    visit(child.expression);
    return found;
  });
}

export function paleTextGapsOfSource(source: string, file: string): PaleTextGap[] {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const classOf = (element: ts.JsxElement) => element.openingElement.attributes.properties.filter(ts.isJsxAttribute)
    .find(a => a.name.getText(sf) === 'className')?.initializer;
  const gaps: PaleTextGap[] = [];
  if (IN_THE_DARK_MENU.test(file)) return gaps;
  /** the strings of a className, each with whether only one side of a condition has it */
  const classStrings = (initializer: ts.Node) => {
    const found: Array<{ start: number; text: string; conditional: boolean }> = [];
    const walk = (node: ts.Node, conditional: boolean) => {
      if (ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddleOrTemplateTail(node)) {
        found.push({ start: node.getStart(sf), text: node.getText(sf), conditional });
      } else if (ts.isConditionalExpression(node)) { walk(node.whenTrue, true); walk(node.whenFalse, true); } else ts.forEachChild(node, child => walk(child, conditional));
    };
    walk(initializer, false);
    return found;
  };
  const alwaysOn = (element: ts.JsxElement) => {
    const initializer = classOf(element);
    return initializer ? classStrings(initializer).filter(s => !s.conditional).map(s => s.text).join(' ') : '';
  };
  const darkAtTimes = (element: ts.JsxElement) => {
    const initializer = classOf(element);
    return Boolean(initializer) && classStrings(initializer as ts.Node).some(s => s.conditional && surfaceOf(s.text) === 'dark');
  };
  const surfaceAround = (element: ts.JsxElement): Surface => {
    for (let p: ts.Node = element; p; p = p.parent) {
      if (!ts.isJsxElement(p)) continue;
      // a row that turns dark when it is open tints its own text with the same condition, so it is left alone
      if (p !== element && darkAtTimes(p)) return 'dark';
      const surface = surfaceOf(alwaysOn(p));
      if (surface) return surface;
    }
    return 'light';
  };
  const visit = (node: ts.Node) => {
    if (ts.isJsxElement(node)) {
      const initializer = classOf(node);
      if (initializer && initializer.getText(sf).search(PALE) >= 0 && showsText(node)) {
        for (const part of classStrings(initializer)) {
          for (const match of part.text.matchAll(PALE)) {
            const readable = readableTextClass(match[1], match[2], surfaceOf(part.text) ?? surfaceAround(node));
            if (!readable) continue;
            const start = part.start + match.index;
            gaps.push({ file, line: sf.getLineAndCharacterOfPosition(start).line + 1, pale: match[0], readable, start });
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return gaps;
}

function tsxFiles(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return tsxFiles(full);
    return entry.name.endsWith('.tsx') ? [full] : [];
  });
}

export function repositoryPaleTextGaps(root = process.cwd()): PaleTextGap[] {
  return PALE_ROOTS.flatMap(dir => tsxFiles(path.join(root, dir))).flatMap(full =>
    paleTextGapsOfSource(fs.readFileSync(full, 'utf8'), path.relative(root, full).split(path.sep).join('/')));
}

if (process.argv[1]?.endsWith('pale-text.ts')) {
  const gaps = repositoryPaleTextGaps();
  if (process.argv.includes('--fix')) {
    for (const file of new Set(gaps.map(gap => gap.file))) {
      let source = fs.readFileSync(file, 'utf8');
      for (const gap of gaps.filter(g => g.file === file).sort((a, b) => b.start - a.start)) {
        source = source.slice(0, gap.start) + gap.readable + source.slice(gap.start + gap.pale.length);
      }
      fs.writeFileSync(file, source);
    }
    console.log(`${gaps.length} pale texts rewritten`);
  } else {
    for (const gap of gaps) console.log(`${gap.file}:${gap.line} ${gap.pale} -> ${gap.readable}`);
    console.log(gaps.length === 0 ? 'Pale text OK: every text can be read' : `${gaps.length} texts too pale to read`);
    process.exitCode = gaps.length === 0 ? 0 : 1;
  }
}
