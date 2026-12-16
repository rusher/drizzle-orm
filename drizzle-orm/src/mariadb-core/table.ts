import type { Casing } from '~/casing.ts';
import { entityKind } from '~/entity.ts';
import { MySqlTable, type MySqlTableFn, mysqlTableWithSchema, type TableConfig } from '~/mysql-core/table.ts';
import { getMariaDbColumnBuilders, type MariaDbColumnBuilders } from './columns/all.ts';

/** A MariaDB table: a MySQL table to everything that reads MySQL tables */
export class MariaDbTable<T extends TableConfig = TableConfig> extends MySqlTable<T> {
	static override readonly [entityKind]: string = 'MariaDbTable';
}

/** `mysqlTable`'s signatures, with MariaDB's column builders in the columns callback */
export type MariaDbTableFn<TSchemaName extends string | undefined = undefined> = MySqlTableFn<
	TSchemaName,
	MariaDbColumnBuilders
>;

/** @internal */
export function mariadbTableWithSchema<TSchemaName extends string | undefined>(
	schema: TSchemaName,
	casing: Casing | undefined,
	customizeTableName?: (name: string) => string,
): MariaDbTableFn<TSchemaName> {
	return ((name, columns, extraConfig) =>
		mysqlTableWithSchema(
			(customizeTableName ? customizeTableName(name) : name) as typeof name,
			typeof columns === 'function' ? columns(getMariaDbColumnBuilders()) : columns,
			extraConfig,
			schema,
			casing,
			name,
			MariaDbTable as typeof MySqlTable,
		)) as MariaDbTableFn<TSchemaName>;
}

/** @internal */
export function mariadbTableWithCasing(casing: Casing | undefined): MariaDbTableFn {
	return mariadbTableWithSchema(undefined, casing);
}

export const mariadbTable = mariadbTableWithCasing(undefined);

export function mariadbTableCreator(
	customizeTableName: (name: string) => string,
	casing?: Casing | undefined,
): MariaDbTableFn {
	return mariadbTableWithSchema(undefined, casing, customizeTableName);
}
