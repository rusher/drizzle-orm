import type { Casing } from '~/casing.ts';
import { entityKind } from '~/entity.ts';
import { MySqlTable, type MySqlTableFn, mysqlTableWithSchema, type TableConfig } from '~/mysql-core/table.ts';

/** A MariaDB table: a MySQL table to everything that reads MySQL tables */
export class MariaDbTable<T extends TableConfig = TableConfig> extends MySqlTable<T> {
	static override readonly [entityKind]: string = 'MariaDbTable';
}

/** @internal */
export function mariadbTableWithSchema<TSchemaName extends string | undefined>(
	schema: TSchemaName,
	casing: Casing | undefined,
	customizeTableName?: (name: string) => string,
): MySqlTableFn<TSchemaName> {
	return ((name, columns, extraConfig) =>
		mysqlTableWithSchema(
			(customizeTableName ? customizeTableName(name) : name) as typeof name,
			columns,
			extraConfig,
			schema,
			casing,
			name,
			MariaDbTable as typeof MySqlTable,
		)) as MySqlTableFn<TSchemaName>;
}

/** @internal */
export function mariadbTableWithCasing(casing: Casing | undefined): MySqlTableFn {
	return mariadbTableWithSchema(undefined, casing);
}

export const mariadbTable = mariadbTableWithCasing(undefined);

export function mariadbTableCreator(
	customizeTableName: (name: string) => string,
	casing?: Casing | undefined,
): MySqlTableFn {
	return mariadbTableWithSchema(undefined, casing, customizeTableName);
}
