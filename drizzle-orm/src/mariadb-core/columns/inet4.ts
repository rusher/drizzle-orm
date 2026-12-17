import type { ColumnBaseConfig } from '~/column.ts';
import { entityKind } from '~/entity.ts';
import { MySqlColumn, MySqlColumnBuilder } from '~/mysql-core/columns/common.ts';
import type { MySqlTable } from '~/mysql-core/table.ts';

export class MariaDbInet4Builder extends MySqlColumnBuilder<{
	dataType: 'string inet';
	data: string;
	driverParam: string;
}> {
	static override readonly [entityKind]: string = 'MariaDbInet4Builder';

	constructor(name: string) {
		super(name, 'string inet', 'MariaDbInet4');
	}

	/** @internal */
	override build(table: MySqlTable) {
		return new MariaDbInet4(table, this.config as any);
	}
}

export class MariaDbInet4<T extends ColumnBaseConfig<'string inet'>> extends MySqlColumn<T> {
	static override readonly [entityKind]: string = 'MariaDbInet4';

	/**
	 * No codec: the server sends the value as text in both protocols and inside JSON
	 * @internal
	 */
	override readonly codec = undefined;

	getSQLType(): string {
		return 'inet4';
	}
}

/**
 * MariaDB's `inet4` type: an IPv4 address, 4 bytes in the table, a string like `192.168.1.10` in the application.
 */
export function inet4(name?: string): MariaDbInet4Builder {
	return new MariaDbInet4Builder(name ?? '');
}
