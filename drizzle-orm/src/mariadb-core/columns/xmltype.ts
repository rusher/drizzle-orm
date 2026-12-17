import type { ColumnBaseConfig } from '~/column.ts';
import { entityKind } from '~/entity.ts';
import { MySqlColumn, MySqlColumnBuilder } from '~/mysql-core/columns/common.ts';
import type { MySqlTable } from '~/mysql-core/table.ts';

export class MariaDbXmlTypeBuilder extends MySqlColumnBuilder<{
	dataType: 'string';
	data: string;
	driverParam: string;
}> {
	static override readonly [entityKind]: string = 'MariaDbXmlTypeBuilder';

	constructor(name: string) {
		super(name, 'string', 'MariaDbXmlType');
	}

	/** @internal */
	override build(table: MySqlTable) {
		return new MariaDbXmlType(table, this.config as any);
	}
}

export class MariaDbXmlType<T extends ColumnBaseConfig<'string'>> extends MySqlColumn<T> {
	static override readonly [entityKind]: string = 'MariaDbXmlType';

	/**
	 * No codec: the server sends the value as text in both protocols and inside JSON
	 * @internal
	 */
	override readonly codec = undefined;

	getSQLType(): string {
		return 'xmltype';
	}
}

/**
 * MariaDB's `xmltype` type, of MariaDB 12.3 and later: an XML document, a string in the application. The server
 * refuses a value that is not well-formed XML.
 */
export function xmltype(name?: string): MariaDbXmlTypeBuilder {
	return new MariaDbXmlTypeBuilder(name ?? '');
}
