import type { ColumnBaseConfig } from '~/column.ts';
import { entityKind } from '~/entity.ts';
import { MySqlColumn, MySqlColumnBuilder } from '~/mysql-core/columns/common.ts';
import type { MySqlTable } from '~/mysql-core/table.ts';
import type { Writable } from '~/utils.ts';

export class MariaDbSetBuilder<TValues extends [string, ...string[]]> extends MySqlColumnBuilder<{
	dataType: 'array';
	data: TValues[number][];
	driverParam: string;
	enumValues: TValues;
}, { enumValues: TValues }> {
	static override readonly [entityKind]: string = 'MariaDbSetBuilder';

	constructor(name: string, values: TValues) {
		super(name, 'array', 'MariaDbSet');
		this.config.enumValues = values;
	}

	/** @internal */
	override build(table: MySqlTable) {
		return new MariaDbSet(table, this.config as any);
	}
}

export class MariaDbSet<T extends ColumnBaseConfig<'array'> & { enumValues: [string, ...string[]] }>
	extends MySqlColumn<T, { enumValues: T['enumValues'] }>
{
	static override readonly [entityKind]: string = 'MariaDbSet';

	/** @internal */
	override readonly codec = 'set';

	override readonly enumValues = this.config.enumValues;

	getSQLType(): string {
		return `set(${this.enumValues!.map((value) => `'${value}'`).join(',')})`;
	}

	/** The members as the server sends them, in text and inside JSON: `a,c`, and an empty text for none */
	override mapFromDriverValue = (value: string): string[] => value === '' ? [] : value.split(',');

	override mapToDriverValue = (value: string[]): string => value.join(',');
}

/**
 * The `set` type: any number of the values it is declared with, an array of them in the application.
 *
 * The server keeps each member once and returns them in the order of the declaration, whatever order they were
 * written in. A value cannot contain a comma.
 *
 * @example
 * ```ts
 * const users = mariadbTable('users', { roles: mariadbSet(['admin', 'editor', 'viewer']).notNull() });
 * await db.insert(users).values({ roles: ['viewer', 'admin'] }); // read back as ['admin', 'viewer']
 * ```
 */
export function mariadbSet<U extends string, T extends Readonly<[U, ...U[]]>>(
	values: T | Writable<T>,
): MariaDbSetBuilder<Writable<T>>;
export function mariadbSet<U extends string, T extends Readonly<[U, ...U[]]>>(
	name: string,
	values: T | Writable<T>,
): MariaDbSetBuilder<Writable<T>>;
export function mariadbSet(
	a: string | readonly [string, ...string[]],
	b?: readonly [string, ...string[]],
): MariaDbSetBuilder<[string, ...string[]]> {
	const name = typeof a === 'string' ? a : '';
	const values = typeof a === 'string' ? b : a;
	if (!values?.length) throw new Error(`You have an empty array for "${name}" set values`);

	return new MariaDbSetBuilder(name, values as [string, ...string[]]);
}
