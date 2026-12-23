/**
 * An empty list says why it is empty (full review, package 9).
 *
 * A screen that shows its «nothing is recorded» text whenever its rows are missing says it also when the server did not
 * answer. `ListState` / `ListStateRow` (`src/components/common/ListState.tsx`) take the state of the read and show
 * loading, a failed read with «تلاش دوباره», or the empty text. This scanner finds a Persian text shown under a test for an
 * empty list (`rows.length === 0`, `!rows.length`, the other branch of `rows.length > 0`, `total === 0`) that does not go
 * through them. The baseline `scripts/empty-list-states-baseline.json` holds the places written before; it only shrinks
 * (Vitest `listStateGuard.test.ts`).
 *
 * After moving a list: `npx tsx scripts/empty-list-states.ts --update`.
 */
import fs from 'fs';
import path from 'path';
import ts from 'typescript';

export const EMPTY_LIST_ROOTS = ['src/pages', 'src/components'];
export const EMPTY_LIST_BASELINE = 'scripts/empty-list-states-baseline.json';

const STATE_COMPONENTS = new Set(['ListState', 'ListStateRow', 'ReadGate']);
const PERSIAN = /[\u0600-\u06FF]/;
const COUNT_NAME = /(^|\.)(length|size|total|count)$|(Total|Count)$/;
/** a count of faults: «no error» is not an empty list */
const FAULT_COUNT = /(error|warning|problem|mismatch|discrepan\w*)s?(Total|Count|\.length)$/i;

export interface EmptyListText {
  file: string;
  line: number;
  test: string;
}

const isZero = (node: ts.Expression) => ts.isNumericLiteral(node) && node.text === '0';
const isOne = (node: ts.Expression) => ts.isNumericLiteral(node) && node.text === '1';

function unwrap(node: ts.Expression): ts.Expression {
  return ts.isParenthesizedExpression(node) ? unwrap(node.expression) : node;
}

/** `x.length`, `x?.length`, `x.length ?? 0`, `total`, `rowCount` */
function isCount(node: ts.Expression, sf: ts.SourceFile): boolean {
  const inner = unwrap(node);
  if (ts.isBinaryExpression(inner) && (inner.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken || inner.operatorToken.kind === ts.SyntaxKind.BarBarToken)) {
    return isCount(inner.left, sf);
  }
  const name = inner.getText(sf).replace(/[?!]/g, '');
  return COUNT_NAME.test(name) && !FAULT_COUNT.test(name);
}

/** 'empty' when the test is true for an empty list, 'filled' when it is false for one, else null */
function meaningOf(test: ts.Expression, sf: ts.SourceFile): 'empty' | 'filled' | null {
  const node = unwrap(test);
  if (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.ExclamationToken) {
    const inner = unwrap(node.operand);
    if (isCount(inner, sf)) return 'empty';
    const meaning = meaningOf(inner, sf);
    return meaning === 'empty' ? 'filled' : meaning === 'filled' ? 'empty' : null;
  }
  if (ts.isBinaryExpression(node)) {
    const kind = node.operatorToken.kind;
    if (kind === ts.SyntaxKind.AmpersandAmpersandToken || kind === ts.SyntaxKind.BarBarToken) {
      const parts = [meaningOf(node.left, sf), meaningOf(node.right, sf)];
      if (parts.includes('empty')) return 'empty';
      return parts.includes('filled') ? 'filled' : null;
    }
    if (!isCount(node.left, sf)) return null;
    if (kind === ts.SyntaxKind.EqualsEqualsEqualsToken || kind === ts.SyntaxKind.EqualsEqualsToken) return isZero(node.right) ? 'empty' : null;
    if (kind === ts.SyntaxKind.LessThanEqualsToken) return isZero(node.right) ? 'empty' : null;
    if (kind === ts.SyntaxKind.LessThanToken) return isOne(node.right) ? 'empty' : null;
    if (kind === ts.SyntaxKind.GreaterThanToken || kind === ts.SyntaxKind.ExclamationEqualsEqualsToken) return isZero(node.right) ? 'filled' : null;
    return null;
  }
  return isCount(node, sf) ? 'filled' : null;
}

/** a text put straight into the page: `<p>{rows.length === 0 ? 'متن' : …}</p>`, not an attribute or an option of a call */
function standsInPage(node: ts.Node): boolean {
  const parent = node.parent;
  if (ts.isParenthesizedExpression(parent) || ts.isConditionalExpression(parent) || ts.isBinaryExpression(parent)) return standsInPage(parent);
  return ts.isJsxExpression(parent) && (ts.isJsxElement(parent.parent) || ts.isJsxFragment(parent.parent));
}

/** the branch shows a Persian text in the page, not through the shared state components */
function showsBareText(branch: ts.Expression, sf: ts.SourceFile): boolean {
  let element = false;
  let text = false;
  const visit = (node: ts.Node) => {
    if ((ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node))) {
      const tag = (ts.isJsxElement(node) ? node.openingElement.tagName : node.tagName).getText(sf);
      if (STATE_COMPONENTS.has(tag)) return;
      element = true;
    }
    // a further test inside the branch is judged on its own
    if (node !== branch && ts.isConditionalExpression(node) && meaningOf(node.condition, sf)) return;
    if ((ts.isJsxText(node) || ts.isStringLiteralLike(node) || ts.isTemplateHead(node)) && PERSIAN.test(node.text)) text = true;
    ts.forEachChild(node, visit);
  };
  visit(branch);
  return text && (element || standsInPage(branch));
}

export function emptyListTextsOfSource(source: string, file: string): EmptyListText[] {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found: EmptyListText[] = [];
  const report = (node: ts.Node, test: ts.Expression) => found.push({
    file,
    line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1,
    test: test.getText(sf).replace(/\s+/g, ' '),
  });
  const visit = (node: ts.Node) => {
    if (ts.isConditionalExpression(node)) {
      const meaning = meaningOf(node.condition, sf);
      const branch = meaning === 'empty' ? node.whenTrue : meaning === 'filled' ? node.whenFalse : null;
      if (branch && showsBareText(branch, sf)) report(branch, node.condition);
    } else if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) {
      const inTest = ts.isBinaryExpression(node.parent) || (ts.isConditionalExpression(node.parent) && node.parent.condition === node);
      if (!inTest && meaningOf(node.left, sf) === 'empty' && showsBareText(node.right, sf)) report(node.right, node.left);
    } else if (ts.isIfStatement(node) && meaningOf(node.expression, sf) === 'empty') {
      const answer = ts.isBlock(node.thenStatement) ? node.thenStatement.statements.find(ts.isReturnStatement) : node.thenStatement;
      if (answer && ts.isReturnStatement(answer) && answer.expression && showsBareText(answer.expression, sf)) report(answer, node.expression);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return found;
}

function tsxFiles(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return tsxFiles(full);
    return entry.name.endsWith('.tsx') ? [full] : [];
  });
}

export function repositoryEmptyListTexts(root = process.cwd()): EmptyListText[] {
  return EMPTY_LIST_ROOTS.flatMap((dir) => tsxFiles(path.join(root, dir))).sort().flatMap((full) =>
    emptyListTextsOfSource(fs.readFileSync(full, 'utf8'), path.relative(root, full).split(path.sep).join('/')),
  );
}

export function countsByFile(found: EmptyListText[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const site of found) counts[site.file] = (counts[site.file] ?? 0) + 1;
  return counts;
}

/** the files with more bare empty texts than the baseline allows, as `file: allowed -> found` */
export function grownFiles(counts: Record<string, number>, baseline: Record<string, number>): string[] {
  return Object.entries(counts).filter(([file, count]) => count > (baseline[file] ?? 0)).map(([file, count]) => `${file}: ${baseline[file] ?? 0} -> ${count}`);
}

export function readEmptyListBaseline(root = process.cwd()): Record<string, number> {
  return JSON.parse(fs.readFileSync(path.join(root, EMPTY_LIST_BASELINE), 'utf8')) as Record<string, number>;
}

if (process.argv[1]?.endsWith('empty-list-states.ts')) {
  const found = repositoryEmptyListTexts();
  if (process.argv.includes('--update')) {
    // the baseline only goes down
    const grown = grownFiles(countsByFile(found), readEmptyListBaseline());
    if (grown.length > 0) {
      process.stderr.write(`Not updated, use ListState / ListStateRow in:\n${grown.join('\n')}\n`);
      process.exit(1);
    }
    fs.writeFileSync(path.join(process.cwd(), EMPTY_LIST_BASELINE), `${JSON.stringify(countsByFile(found), null, 2)}\n`);
  }
  // the source text of a test may hold Persian, so the terminal gets the place only
  for (const site of found) process.stdout.write(`${site.file}:${site.line}\n`);
  process.stdout.write(`${found.length} empty-list texts outside ListState in ${Object.keys(countsByFile(found)).length} files\n`);
}
