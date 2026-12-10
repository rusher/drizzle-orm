import type { MySqlColumn } from '~/mysql-core/columns/common.ts';
import { type SQL, sql } from '~/sql/sql.ts';

/**
 * The value a column had before an `update`, in its `returning` clause (MariaDB 13.0.1).
 *
 * @example
 * ```ts
 * await db.update(cars)
 *   .set({ color: 'red' })
 *   .returning({ id: cars.id, before: oldValue(cars.color), after: cars.color });
 * ```
 */
export function oldValue<TColumn extends MySqlColumn>(
	column: TColumn,
): SQL<TColumn['_']['notNull'] extends true ? TColumn['_']['data'] : TColumn['_']['data'] | null> {
	return sql`old_value(${column})`.mapWith(column) as SQL<any>;
}
