/**
 * Every list, date and number field has a name a screen reader can say (v12 evaluation, look and accessibility).
 *
 * `label-links.ts` checks that a label points at its field; this one starts from the field: a `<select>`, a field of its own
 * (`<input>`, `<textarea>`) and the shared ones (`JalaliDateInput`, `DecimalInput`, `SearchableSelect`, ...) each need
 * `aria-label` (`ariaLabel`), `aria-labelledby`, a `<label>` around it or a `<label htmlFor>` with its `id`. A plain text
 * field may be named by its `placeholder`, as browsers do; a list, a tick and a date have none. A field that passes its own
 * `id` or spreads its props is named where it is used. A `<button>` that holds no words (an icon, «×») needs `aria-label` or
 * `title`. Vitest `fieldNamesV12.test.ts` requires no gap in pages and components.
 */
import fs from 'fs';
import path from 'path';
import ts from 'typescript';

export const FIELD_ROOTS = ['src/pages', 'src/components'];

const SHARED_FIELDS = new Set([
  'JalaliDateInput', 'DecimalInput', 'FinancialAmountInput', 'SearchableSelect', 'AccountSearchSelect', 'MentionTextarea', 'TimeOfDayInput',
]);
/** they show their own placeholder text, which names them like a plain text field */
const NAMED_BY_PLACEHOLDER = new Set(['input', 'textarea', 'MentionTextarea', 'DecimalInput', 'FinancialAmountInput']);
/** they draw the `<label>` of their `label` themselves */
const NAMED_BY_LABEL = new Set(['FinancialAmountInput', 'TimeOfDayInput']);
const NO_PLACEHOLDER_TYPE = /checkbox|radio|range|date|color|time/;
const NAME_ATTRIBUTES = ['aria-label', 'ariaLabel', 'aria-labelledby'];

type Opening = ts.JsxOpeningElement | ts.JsxSelfClosingElement;

export interface FieldNameGap {
  file: string;
  line: number;
  field: string;
}

const openingOf = (node: ts.JsxElement | ts.JsxSelfClosingElement): Opening => (ts.isJsxElement(node) ? node.openingElement : node);
const attributesOf = (node: Opening) => node.attributes.properties.filter(ts.isJsxAttribute);

/** whether an element shows words: text with a letter or digit, or a value that is not an element (an icon is one) */
function showsWords(element: ts.JsxElement | ts.JsxFragment, sf: ts.SourceFile): boolean {
  const inValue = (node: ts.Expression): boolean => {
    if (ts.isParenthesizedExpression(node)) return inValue(node.expression);
    if (ts.isJsxElement(node) || ts.isJsxFragment(node)) return showsWords(node, sf);
    if (ts.isJsxSelfClosingElement(node) || node.kind === ts.SyntaxKind.NullKeyword) return false;
    if (ts.isConditionalExpression(node)) return inValue(node.whenTrue) || inValue(node.whenFalse);
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) return inValue(node.right);
    return ts.isStringLiteralLike(node) ? /[\p{L}\p{N}]/u.test(node.text) : true;
  };
  return element.children.some(child => {
    if (ts.isJsxText(child)) return /[\p{L}\p{N}]/u.test(child.text);
    if (ts.isJsxExpression(child)) return child.expression ? inValue(child.expression) : false;
    return ts.isJsxElement(child) || ts.isJsxFragment(child) ? showsWords(child, sf) : false;
  });
}

export function fieldNameGapsOfSource(source: string, file: string): FieldNameGap[] {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const textOf = (node: Opening, name: string) => {
    const found = attributesOf(node).find(a => a.name.getText(sf) === name);
    return found ? (found.initializer?.getText(sf) ?? '') : undefined;
  };
  const labelled = new Set<string>();
  const fields: Opening[] = [];
  const buttons: Array<ts.JsxElement | ts.JsxSelfClosingElement> = [];
  const visit = (node: ts.Node) => {
    if ((ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) && openingOf(node).tagName.getText(sf) === 'button') buttons.push(node);
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tag = node.tagName.getText(sf);
      const htmlFor = textOf(node, 'htmlFor');
      if (htmlFor) labelled.add(htmlFor);
      if (/^(input|select|textarea)$/.test(tag) || SHARED_FIELDS.has(tag)) fields.push(node);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);

  const insideLabel = (node: ts.Node) => {
    for (let p = node.parent; p; p = p.parent) if (ts.isJsxElement(p) && p.openingElement.tagName.getText(sf) === 'label') return true;
    return false;
  };
  const named = (node: Opening) => {
    const tag = node.tagName.getText(sf);
    const type = textOf(node, 'type') ?? '';
    if (/hidden|file|submit|button/.test(type)) return true;
    if (NAME_ATTRIBUTES.some(name => (textOf(node, name) ?? '""') !== '""')) return true;
    if (NAMED_BY_LABEL.has(tag) && textOf(node, 'label')) return true;
    if (node.attributes.properties.some(ts.isJsxSpreadAttribute) || insideLabel(node)) return true;
    const id = textOf(node, 'id');
    if (id && (labelled.has(id) || /^\{(props\.)?\w*[iI]d\}$/.test(id))) return true;
    return NAMED_BY_PLACEHOLDER.has(tag) && !NO_PLACEHOLDER_TYPE.test(type) && (textOf(node, 'placeholder') ?? '""') !== '""';
  };
  const wordless = (button: ts.JsxElement | ts.JsxSelfClosingElement) => !(ts.isJsxElement(button) && showsWords(button, sf))
    && ![...NAME_ATTRIBUTES, 'title'].some(name => (textOf(openingOf(button), name) ?? '""') !== '""')
    && !openingOf(button).attributes.properties.some(ts.isJsxSpreadAttribute);
  return [...fields.filter(node => !named(node)), ...buttons.filter(wordless).map(openingOf)].map(node => ({
    file, line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1, field: node.tagName.getText(sf),
  }));
}

function tsxFiles(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return tsxFiles(full);
    return entry.name.endsWith('.tsx') ? [full] : [];
  });
}

export function repositoryFieldNameGaps(root = process.cwd()): FieldNameGap[] {
  return FIELD_ROOTS.flatMap(dir => tsxFiles(path.join(root, dir))).flatMap(full =>
    fieldNameGapsOfSource(fs.readFileSync(full, 'utf8'), path.relative(root, full).split(path.sep).join('/')));
}

if (process.argv[1]?.endsWith('field-names.ts')) {
  const gaps = repositoryFieldNameGaps();
  for (const gap of gaps) console.log(`${gap.file}:${gap.line} ${gap.field}`);
  console.log(gaps.length === 0 ? 'Field names OK: every field has a name' : `${gaps.length} fields without a name`);
  process.exitCode = gaps.length === 0 ? 0 : 1;
}
