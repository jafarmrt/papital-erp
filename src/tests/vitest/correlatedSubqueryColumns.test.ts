import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PgDialect } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { qualifiedColumn } from '../../db/qualifiedColumn';
import { mediaSections, storefrontOrders } from '../../db/schema';

/**
 * Site review fix 1b: in a Drizzle select without a join, a column put straight into a `sql` template of the field list
 * prints without its table, so in a correlated subquery the outer row's column binds to the subquery's own table. Three
 * such subqueries gave wrong counts and markers («سفارش‌های من» item count, «رسید در انتظار بررسی», media section file
 * counts). This guard reads src for a field-list subquery of a join-less select that names a column of the select's own
 * `.from()` table directly; it must name it with `qualifiedColumn`.
 */
const ROOT = join(import.meta.dirname, '../../..');

function* sourceFiles(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      if (name !== 'tests') yield* sourceFiles(path);
    } else if (/\.tsx?$/.test(name)) yield path;
  }
}

/** the index of the bracket that closes the one at `open` */
function closing(text: string, open: number): number {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    const c = text[i];
    if (c === '{' || c === '(' || c === '[') depth++;
    else if (c === '}' || c === ')' || c === ']') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function unqualifiedOuterColumns(text: string): number[] {
  const lines: number[] = [];
  for (const match of text.matchAll(/\.(?:select|selectDistinct)\(\{/g)) {
    const open = match.index + match[0].length - 1;
    const end = closing(text, open);
    if (end < 0) continue;
    const fields = text.slice(open, end);
    if (!/\(\s*SELECT\b/i.test(fields)) continue;
    const after = text.slice(end, end + 4000);
    const from = /^\}\)\s*\.from\(\s*(?:[A-Za-z_$][\w$]*\.)?([A-Za-z_$][\w$]*)\s*\)/.exec(after);
    if (!from) continue;
    const statementEnd = after.search(/;\n/);
    if (/Join\(/.test(after.slice(0, statementEnd < 0 ? after.length : statementEnd))) continue;
    const outer = new RegExp(`\\$\\{\\s*${from[1].replace(/\$/g, '\\$')}\\.\\w+\\s*\\}`);
    for (const template of fields.matchAll(/sql(?:<[^>]*>)?`([^`]*)`/g)) {
      if (/\(\s*SELECT\b/i.test(template[1]) && outer.test(template[1])) lines.push(text.slice(0, match.index).split('\n').length);
    }
  }
  return lines;
}

describe('correlated subqueries in a select field list (site review fix 1b)', () => {
  it('names the outer column with its table', () => {
    const dialect = new PgDialect();
    expect(dialect.sqlToQuery(sql`x = ${qualifiedColumn(storefrontOrders.id)}`).sql).toBe('x = "storefront_orders"."id"');
    expect(dialect.sqlToQuery(sql`${qualifiedColumn(mediaSections.id)}`).sql).toBe('"media_sections"."id"');
  });

  it('finds the unqualified outer column, and only it', () => {
    const distinct = "db.selectDistinct({ n: sql<number>`(SELECT 1 FROM ${b} WHERE b.a_id = ${a.id})` }).from(schema.a);\n";
    const bad = "db.select({ n: sql<number>`(SELECT count(*) FROM ${b} WHERE b.a_id = ${a.id})` }).from(a).where(x);\n";
    const joined = "db.select({ n: sql<number>`(SELECT count(*) FROM ${b} WHERE b.a_id = ${a.id})` }).from(a).innerJoin(c, y);\n";
    const good = "db.select({ n: sql<number>`(SELECT count(*) FROM ${b} WHERE b.a_id = ${qualifiedColumn(a.id)})` }).from(a);\n";
    expect(unqualifiedOuterColumns(bad)).toEqual([1]);
    expect(unqualifiedOuterColumns(distinct)).toEqual([1]);
    expect(unqualifiedOuterColumns(joined)).toEqual([]);
    expect(unqualifiedOuterColumns(good)).toEqual([]);
  });

  it('src has no field-list subquery that names its own table\'s column without the table', () => {
    const found: string[] = [];
    for (const file of sourceFiles(join(ROOT, 'src'))) {
      for (const line of unqualifiedOuterColumns(readFileSync(file, 'utf8'))) found.push(`${relative(ROOT, file)}:${line}`);
    }
    expect(found).toEqual([]);
  });
});
