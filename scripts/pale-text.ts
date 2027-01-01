/**
 * No text paler than it can be read (v12 evaluation, look and accessibility).
 *
 * On the light cards of the app `slate-400` is 2.6 to 1 and `emerald-600`, `amber-600`, `teal-600` and `orange-600` stay
 * under 4 to 1; text needs 4.5 (WCAG AA). So an element that holds words takes `slate-500` (`slate-600` on a `slate-100`
 * tab) and the 700 of a colour; a red is readable from its 600 on white, a blue or purple from its 600 on white and on a 50 tint. An icon keeps its tint, and so does text on a dark surface (a `bg-*-700` or darker, black
 * or a gradient around it in the same file). `-- --fix` rewrites the gaps. Vitest `paleTextV12.test.ts` requires none.
 */
import fs from 'fs';
import path from 'path';
import ts from 'typescript';

export const PALE_ROOTS = ['src/pages', 'src/components'];

const PALE = /(?<![\w:-])text-(slate|gray|emerald|amber|teal|orange|green|yellow|cyan|lime|sky|red|rose|pink|fuchsia|purple|violet|indigo|blue)-(300|400|500|600)(?![\w/])/g;
const DARK_SURFACE = /(?<![\w:-])(bg-(?:slate|gray|zinc|neutral|indigo|blue|purple|emerald|rose|red|amber|violet|teal|sky|cyan)-(?:600|700|800|900|950)(?!\/(?:5|[1-3][05])\b)|bg-black(?!\/(?:5|[1-3][05])\b)|bg-(?:gradient|linear)-(?!.*(?<![\w:-])from-(?:white|\w+-(?:50|100|200)))|from-(?:\w+)-(?:600|700|800|900|950)|from-black)/;
/** the grey of a tab strip or a chip and the tint of a coloured card, on which `slate-500` is under 4.5 to 1 */
const GREY_SURFACE = /(?<![\w:-])bg-(?:(?:slate|gray)-(?:100|200)|(?!slate|gray|white)\w+-(?:50|100|200))(?![\w])/;
const LIGHT_SURFACE = /(?<![\w:-])bg-(white(?!\/(?:5|[1-4][05])\b)|\w+-(50|100|200))(?!\w)/;

/** they stand in the dark side menu, whose background is in another file */
const IN_THE_DARK_MENU = /(layout\/(AppVersionLabel|Sidebar\w*)|pwa\/InstallAppButton)\.tsx$/;
/** a full tint (from `/60`); a faint one hardly changes the white behind it */
const FULL_TINT = /(?<![\w:-])bg-(?:(?:slate|gray)-(?:100|200)|(?!slate|gray|white)\w+-(?:50|100|200))(?!\w|\/(?:5|[1-5][05])\b)/;

/** the background of a page or a total row, on which a red 600 is already under 4.5 to 1 */
const FAINT_SURFACE = /(?<![\w:-])bg-(?:slate|gray)-50(?!\w)/;
const REDS = /^(red|rose|pink|fuchsia)$/;
const DEEP = /^(purple|violet|indigo|blue)$/;

/** a gradient that starts light */
const LIGHT_GRADIENT = /(?<![\w:-])bg-(?:gradient|linear)-.*(?<![\w:-])from-\w+-(?:50|100|200)/;

type Surface = 'dark' | 'grey' | 'faint' | 'light';

function surfaceOf(classes: string): Surface | undefined {
  if (DARK_SURFACE.test(classes)) return 'dark';
  if (GREY_SURFACE.test(classes) || LIGHT_GRADIENT.test(classes)) return 'grey';
  if (FAINT_SURFACE.test(classes)) return 'faint';
  return LIGHT_SURFACE.test(classes) ? 'light' : undefined;
}

/** the readable step of a pale one; `undefined` when the class can be read on that surface */
export function readableTextClass(color: string, step: string, surface: Surface = 'light'): string | undefined {
  if (surface === 'dark') return undefined;
  if (color === 'slate' || color === 'gray') {
    if (surface === 'grey') return step === '600' ? undefined : `text-${color}-600`;
    return step === '300' || step === '400' ? `text-${color}-500` : undefined;
  }
  if (DEEP.test(color) || (REDS.test(color) && surface === 'light')) return step === '600' ? undefined : `text-${color}-600`;
  return `text-${color}-700`;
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
const OWN_COLOR = /(?<![\w:-])text-(?:\w+-\d{2,3}|white|black|\[#[^\]]*\])/;

interface ClassString { start: number; text: string; conditional: boolean }

const classOf = (element: ts.JsxElement) => element.openingElement.attributes.properties.filter(ts.isJsxAttribute)
  .find(a => a.name.getText() === 'className')?.initializer;

/** the strings of a className, each with whether only one side of a condition has it */
function classStrings(initializer: ts.Node | undefined): ClassString[] {
  const found: ClassString[] = [];
  const walk = (node: ts.Node, conditional: boolean) => {
    if (ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddleOrTemplateTail(node)) {
      found.push({ start: node.getStart(), text: node.getText(), conditional });
    } else if (ts.isConditionalExpression(node)) { walk(node.whenTrue, true); walk(node.whenFalse, true); } else ts.forEachChild(node, child => walk(child, conditional));
  };
  if (initializer) walk(initializer, false);
  return found;
}

const alwaysOn = (element: ts.JsxElement) => classStrings(classOf(element)).filter(s => !s.conditional).map(s => s.text).join(' ');
const darkAtTimes = (element: ts.JsxElement) => classStrings(classOf(element)).some(s => s.conditional && surfaceOf(s.text) === 'dark');

const tintedAtTimes = (element: ts.JsxElement) => classStrings(classOf(element)).some(s => s.conditional && FULL_TINT.test(s.text));

/** whether the colour of a className always comes from itself; a value that is not written there may hold one */
function hasOwnColor(node: ts.Node | undefined): boolean {
  if (!node) return false;
  if (ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddleOrTemplateTail(node)) return OWN_COLOR.test(node.text);
  if (ts.isConditionalExpression(node)) return hasOwnColor(node.whenTrue) && hasOwnColor(node.whenFalse);
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) return false;
  if (ts.isIdentifier(node) || ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) return true;
  if (ts.isCallExpression(node)) return !/^(cn|clsx|twMerge)$/.test(node.expression.getText()) || node.arguments.some(hasOwnColor);
  return ts.forEachChild(node, child => hasOwnColor(child) || undefined) ?? false;
}

/**
 * The surfaces on which an element shows words in its own colour: text, a value in braces, a code, or a child that has
 * no colour. `undefined` is the surface of the element itself; a child with a background of its own gives that one.
 */
function wordSurfaces(element: ts.JsxElement | ts.JsxFragment, own?: Surface): Set<Surface | undefined> {
  const found = new Set<Surface | undefined>();
  const addElement = (node: ts.JsxElement | ts.JsxSelfClosingElement | ts.JsxFragment) => {
    if (ts.isJsxSelfClosingElement(node)) { if (node.tagName.getText() === 'CodeText') found.add(own); return; }
    if (ts.isJsxFragment(node)) { wordSurfaces(node, own).forEach(s => found.add(s)); return; }
    const tag = node.openingElement.tagName.getText();
    // a component may bring a colour, and the title of a picture is not shown
    if (!/^([a-z]|motion\.|(React\.)?Fragment$)/.test(tag) || tag === 'svg' || tag === 'title') return;
    if (hasOwnColor(classOf(node)) || /(?<![\w:-])sr-only/.test(alwaysOn(node))) return;
    const surface = darkAtTimes(node) ? 'dark' : surfaceOf(alwaysOn(node));
    wordSurfaces(node, surface ?? own).forEach(s => found.add(s));
  };
  const isElement = (node: ts.Node) => ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node) || ts.isJsxFragment(node);
  /** the elements that a callback returns, as in a list made with `map` */
  const elementsOf = (node: ts.Node) => {
    if (isElement(node)) addElement(node as ts.JsxElement); else ts.forEachChild(node, elementsOf);
  };
  const visit = (node: ts.Node) => {
    if (isElement(node)) { addElement(node as ts.JsxElement); return; }
    if (ts.isConditionalExpression(node)) { visit(node.whenTrue); visit(node.whenFalse); return; }
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) { visit(node.right); return; }
    if (ts.isParenthesizedExpression(node)) { visit(node.expression); return; }
    if (ts.isStringLiteralLike(node)) { if (hasLetters(node.text)) found.add(own); return; }
    if (ts.isJsxExpression(node) || node.kind === ts.SyntaxKind.NullKeyword) return;
    // '★'.repeat(3) is a picture, not words
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && ts.isStringLiteralLike(node.expression.expression)) { visit(node.expression.expression); return; }
    if (ts.isCallExpression(node)) {
      const callbacks = node.arguments.filter(a => ts.isArrowFunction(a) || ts.isFunctionExpression(a));
      if (callbacks.length > 0) { callbacks.forEach(elementsOf); return; }
    }
    if (ts.isIdentifier(node) && /children|icon/i.test(node.text)) return;
    found.add(own);
  };
  for (const child of element.children) {
    if (ts.isJsxText(child)) { if (hasLetters(child.text)) found.add(own); } else if (!ts.isJsxExpression(child)) addElement(child);
    else if (child.expression) visit(child.expression);
  }
  return found;
}

/** the hardest surface to read on; where a part of the words stands on a dark one, the colour is for that part and stays */
function hardest(surfaces: Surface[]): Surface {
  if (surfaces.includes('dark')) return 'dark';
  if (surfaces.includes('grey')) return 'grey';
  return surfaces.includes('faint') ? 'faint' : 'light';
}

export function paleTextGapsOfSource(source: string, file: string): PaleTextGap[] {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const gaps: PaleTextGap[] = [];
  if (IN_THE_DARK_MENU.test(file)) return gaps;
  const surfaceAround = (element: ts.JsxElement): Surface => {
    for (let p: ts.Node = element; p; p = p.parent) {
      if (!ts.isJsxElement(p)) continue;
      // a row that turns dark when it is open tints its own text with the same condition, so it is left alone
      if (p !== element && darkAtTimes(p)) return 'dark';
      const always = alwaysOn(p);
      // a row that is tinted while it is selected must be readable then too
      if (p !== element && !/(?<![\w:-])bg-white(?![\w/])/.test(always) && tintedAtTimes(p)) return 'grey';
      const surface = surfaceOf(always);
      if (surface) return surface;
    }
    return 'light';
  };
  const visit = (node: ts.Node) => {
    if (ts.isJsxElement(node)) {
      const initializer = classOf(node);
      const shown = initializer && initializer.getText(sf).search(PALE) >= 0 ? [...wordSurfaces(node)] : [];
      if (shown.length > 0) {
        for (const part of classStrings(initializer)) {
          const itself = surfaceOf(part.text) ?? surfaceAround(node);
          const surface = hardest(shown.map(s => s ?? itself));
          for (const match of part.text.matchAll(PALE)) {
            const readable = readableTextClass(match[1], match[2], surface);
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
