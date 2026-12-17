import type { ColumnBaseConfig } from '~/column.ts';
import { entityKind } from '~/entity.ts';
import { MySqlColumn, MySqlColumnBuilder } from '~/mysql-core/columns/common.ts';
import type { MySqlTable } from '~/mysql-core/table.ts';

export class MariaDbInet6Builder extends MySqlColumnBuilder<{
	dataType: 'string inet';
	data: string;
	driverParam: string;
}> {
	static override readonly [entityKind]: string = 'MariaDbInet6Builder';

	constructor(name: string) {
		super(name, 'string inet', 'MariaDbInet6');
	}

	/** @internal */
	override build(table: MySqlTable) {
		return new MariaDbInet6(table, this.config as any);
	}
}

export class MariaDbInet6<T extends ColumnBaseConfig<'string inet'>> extends MySqlColumn<T> {
	static override readonly [entityKind]: string = 'MariaDbInet6';

	/**
	 * No codec: the server sends the value as text in both protocols and inside JSON
	 * @internal
	 */
	override readonly codec = undefined;

	getSQLType(): string {
		return 'inet6';
	}
}

/**
 * MariaDB's `inet6` type: an IPv6 address, 16 bytes in the table, a string in the application.
 *
 * The server returns the shortest form of the address, in lower case: `2001:DB8:0:0:0:FF00:42:8329` comes back as
 * `2001:db8::ff00:42:8329`.
 */
export function inet6(name?: string): MariaDbInet6Builder {
	return new MariaDbInet6Builder(name ?? '');
}
