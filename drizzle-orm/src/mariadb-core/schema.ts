import type { Casing } from '~/casing.ts';
import { entityKind } from '~/entity.ts';
import { MySqlSchema } from '~/mysql-core/schema.ts';
import type { MySqlTableFn } from '~/mysql-core/table.ts';
import { mariadbTableWithSchema } from './table.ts';

export class MariaDbSchema<TName extends string = string> extends MySqlSchema<TName> {
	static override readonly [entityKind]: string = 'MariaDbSchema';

	override table: MySqlTableFn<TName> = mariadbTableWithSchema(this.schemaName, this.casing);
}

/**
 * Create a MariaDB schema.
 * https://mariadb.com/docs/server/reference/sql-statements/data-definition/create/create-database
 *
 * @param name name of the database, which MariaDB also calls a schema
 * @returns MariaDB schema
 */
export function mariadbDatabase<TName extends string>(name: TName): MariaDbSchema<TName>;
/** @internal */
export function mariadbDatabase<TName extends string>(name: TName, casing: Casing | undefined): MariaDbSchema<TName>;
/** @internal */
export function mariadbDatabase<TName extends string>(name: TName, casing?: Casing): MariaDbSchema<TName> {
	return new MariaDbSchema(name, casing);
}

/**
 * @see mariadbDatabase
 */
export const mariadbSchema = mariadbDatabase;
