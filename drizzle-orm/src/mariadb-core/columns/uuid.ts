import type { ColumnBaseConfig } from '~/column.ts';
import { entityKind } from '~/entity.ts';
import { MySqlColumn, MySqlColumnBuilder } from '~/mysql-core/columns/common.ts';
import type { MySqlTable } from '~/mysql-core/table.ts';

export class MariaDbUuidBuilder extends MySqlColumnBuilder<{
	dataType: 'string uuid';
	data: string;
	driverParam: string;
}> {
	static override readonly [entityKind]: string = 'MariaDbUuidBuilder';

	constructor(name: string) {
		super(name, 'string uuid', 'MariaDbUuid');
	}

	/** @internal */
	override build(table: MySqlTable) {
		return new MariaDbUuid(table, this.config as any);
	}
}

export class MariaDbUuid<T extends ColumnBaseConfig<'string uuid'>> extends MySqlColumn<T> {
	static override readonly [entityKind]: string = 'MariaDbUuid';

	/**
	 * No codec: the server sends the value as text in both protocols and inside JSON
	 * @internal
	 */
	override readonly codec = undefined;

	getSQLType(): string {
		return 'uuid';
	}
}

/**
 * MariaDB's `uuid` type: 16 bytes in the table, a string in the application.
 *
 * The server accepts any letter case, with or without the hyphens, and always returns the lower-case, hyphenated
 * form.
 */
export function uuid(name?: string): MariaDbUuidBuilder {
	return new MariaDbUuidBuilder(name ?? '');
}
