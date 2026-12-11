import { DrizzleError } from '~/errors.ts';
import type { MySqlColumn } from '~/mysql-core/columns/common.ts';
import type { SelectedFieldsFlat, SelectedFieldsOrdered } from '~/mysql-core/query-builders/select.types.ts';
import type { MySqlTable } from '~/mysql-core/table.ts';
import type { SQL } from '~/sql/sql.ts';
import { Table } from '~/table.ts';
import { orderSelectedFields, type RowsMapper } from '~/utils.ts';
import type { MariaDbDialect } from '../dialect.ts';
import type { MariaDbPreparedQuery, MariaDbSession } from '../session.ts';

/** The `returning` clauses of a table that depend on nothing but the table, each with the mapper of its rows */
interface TableReturning {
	all?: SelectedFieldsOrdered;
	ids?: SelectedFieldsOrdered;
}

// Ordered and given a mapper once for a dialect, not for each query
const tableReturning = new WeakMap<MariaDbDialect, WeakMap<MySqlTable, TableReturning>>();
const tableMappers = new WeakMap<SelectedFieldsOrdered, RowsMapper<any> | undefined>();

function returningOfTable(table: MySqlTable, dialect: MariaDbDialect): TableReturning {
	let tables = tableReturning.get(dialect);
	if (!tables) tableReturning.set(dialect, tables = new WeakMap());
	let returning = tables.get(table);
	if (!returning) tables.set(table, returning = {});

	return returning;
}

function orderForTable(fields: Record<string, MySqlColumn>, dialect: MariaDbDialect): SelectedFieldsOrdered {
	const returning = orderSelectedFields<MySqlColumn>(fields, undefined, dialect.codecs);
	if (returning.length > 0) tableMappers.set(returning, dialect.mapperGenerators.rows(returning, undefined));

	return returning;
}

/**
 * @internal
 * The fields of a `returning` clause, each with the codec that decodes it: the given ones, of which a clause has
 * one at least, or every column of the table
 */
export function orderReturning(
	fields: SelectedFieldsFlat | undefined,
	table: MySqlTable,
	dialect: MariaDbDialect,
): SelectedFieldsOrdered {
	if (fields === undefined) {
		const cached = returningOfTable(table, dialect);
		return cached.all ??= orderForTable(table[Table.Symbol.Columns], dialect);
	}

	const returning = orderSelectedFields<MySqlColumn>(fields, undefined, dialect.codecs);
	if (returning.length === 0) throw new DrizzleError({ message: '`returning()` needs at least one field' });

	return returning;
}

/**
 * @internal
 * The fields of the `returning` clause of `$returningId()`: the primary key columns that the database or a
 * `$defaultFn` generates. None when the table has no such column
 */
export function orderReturningIds(table: MySqlTable, dialect: MariaDbDialect): SelectedFieldsOrdered {
	const cached = returningOfTable(table, dialect);
	if (cached.ids) return cached.ids;

	const ids: Record<string, MySqlColumn> = {};
	const columns: Record<string, MySqlColumn & { autoIncrement?: boolean }> = table[Table.Symbol.Columns];
	for (const key of Object.keys(columns)) {
		const column = columns[key]!;
		if (column.primary && (column.autoIncrement || column.defaultFn !== undefined)) ids[key] = column;
	}

	return cached.ids = orderForTable(ids, dialect);
}

/** @internal The rows of a `returning` clause, decoded as the rows of a `select` are */
export function prepareReturning(
	builder: { getSQL(): SQL },
	session: MariaDbSession<any, any>,
	dialect: MariaDbDialect,
	returning: SelectedFieldsOrdered,
): MariaDbPreparedQuery<any> {
	return session.prepareQuery(
		dialect.sqlToQuery(builder.getSQL()),
		'arrays',
		tableMappers.get(returning) ?? dialect.mapperGenerators.rows(returning, undefined),
	);
}
