import { DrizzleError } from '~/errors.ts';
import type { MySqlColumn } from '~/mysql-core/columns/common.ts';
import type { SelectedFieldsFlat, SelectedFieldsOrdered } from '~/mysql-core/query-builders/select.types.ts';
import type { MySqlTable } from '~/mysql-core/table.ts';
import type { SQL } from '~/sql/sql.ts';
import { Table } from '~/table.ts';
import { orderSelectedFields, type RowsMapper } from '~/utils.ts';
import { selectsDates } from '../dates.ts';
import type { MariaDbDialect } from '../dialect.ts';
import type { MariaDbPreparedQuery, MariaDbSession } from '../session.ts';

/** The `returning` clauses of a table that depend on nothing but the table */
interface TableReturning {
	all?: SelectedFieldsOrdered;
	ids?: SelectedFieldsOrdered;
}

// Ordered once for a dialect, not for each query
const tableReturning = new WeakMap<MariaDbDialect, WeakMap<MySqlTable, TableReturning>>();
// The mapper of the rows of a clause, made when a query is first prepared with it: once for a clause of a table
const mappers = new WeakMap<SelectedFieldsOrdered, { mapper: RowsMapper<any> | undefined; dates: boolean }>();

function returningOfTable(table: MySqlTable, dialect: MariaDbDialect): TableReturning {
	let tables = tableReturning.get(dialect);
	if (!tables) tableReturning.set(dialect, tables = new WeakMap());
	let returning = tables.get(table);
	if (!returning) tables.set(table, returning = {});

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
		return cached.all ??= orderSelectedFields<MySqlColumn>(table[Table.Symbol.Columns], undefined, dialect.codecs);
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

	return cached.ids = orderSelectedFields<MySqlColumn>(ids, undefined, dialect.codecs);
}

/** @internal The rows of a `returning` clause, decoded as the rows of a `select` are */
export function prepareReturning(
	builder: { getSQL(): SQL },
	session: MariaDbSession<any, any>,
	dialect: MariaDbDialect,
	returning: SelectedFieldsOrdered,
): MariaDbPreparedQuery<any> {
	let read = mappers.get(returning);
	if (read === undefined) {
		read = { mapper: dialect.mapperGenerators.rows(returning, undefined), dates: selectsDates(returning) };
		mappers.set(returning, read);
	}

	return session.prepareQuery(dialect.sqlToQuery(builder.getSQL()), 'arrays', read.mapper, read.dates);
}
