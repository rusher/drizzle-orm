import type { Casing } from '~/casing.ts';
import { entityKind } from '~/entity.ts';
import type { QueryBuilder as MySqlQueryBuilder } from '~/mysql-core/query-builders/query-builder.ts';
import { type MySqlViewFn, mysqlViewWithSchema, ViewBuilder } from '~/mysql-core/view.ts';
import type { TypedQueryBuilder } from '~/query-builders/query-builder.ts';
import type { ColumnsSelection } from '~/sql/sql.ts';
import { QueryBuilder } from './query-builders/query-builder.ts';

/** Builds a view as MySQL's builder does, from a query in MariaDB's SQL when it is given as a callback */
export class MariaDbViewBuilder<
	TName extends string = string,
	TSchema extends string | undefined = undefined,
> extends ViewBuilder<TName, TSchema> {
	static override readonly [entityKind]: string = 'MariaDbViewBuilder';

	override as<TSelectedFields extends ColumnsSelection>(
		qb: TypedQueryBuilder<TSelectedFields> | ((qb: MySqlQueryBuilder) => TypedQueryBuilder<TSelectedFields>),
	) {
		return super.as(typeof qb === 'function' ? qb(new QueryBuilder()) : qb);
	}
}

/** @internal */
export function mariadbViewWithSchema<TSchema extends string | undefined>(
	schema: TSchema,
	casing: Casing | undefined,
): MySqlViewFn<TSchema> {
	return ((name, columns) =>
		columns
			? mysqlViewWithSchema(name, columns, schema, casing)
			: new MariaDbViewBuilder(name, schema)) as MySqlViewFn<TSchema>;
}

/** A view of MariaDB is declared as one of MySQL */
export const mariadbView = mariadbViewWithSchema(undefined, undefined);
