import { getTableName, sql, type Column, type SQL } from 'drizzle-orm';

/**
 * Site review fix 1b: a column as `"table"."column"` inside a `sql` template. In a Drizzle select without a join, a
 * column put straight into a `sql` template of the field list prints without its table (`"id"`); inside a correlated
 * subquery that name binds to the subquery's own table, not the outer row. Name the outer column with this.
 * Guard: `correlatedSubqueryColumns.test.ts`.
 */
export function qualifiedColumn(column: Column): SQL {
  return sql`${sql.identifier(getTableName(column.table))}.${sql.identifier(column.name)}`;
}
