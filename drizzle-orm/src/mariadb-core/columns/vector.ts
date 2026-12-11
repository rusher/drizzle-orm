import type { ColumnBaseConfig } from '~/column.ts';
import { entityKind } from '~/entity.ts';
import type { MySqlType } from '~/mysql-core/codecs.ts';
import { MySqlColumn, MySqlColumnBuilder } from '~/mysql-core/columns/common.ts';
import type { MySqlTable } from '~/mysql-core/table.ts';
import { getColumnNameAndConfig } from '~/utils.ts';
import type { MariaDbOnlyType } from '../codecs.ts';

export class MariaDbVectorBuilder extends MySqlColumnBuilder<
	{
		dataType: 'array vector';
		data: number[];
		driverParam: Buffer;
	},
	{ length: number; isLengthExact: true }
> {
	static override readonly [entityKind]: string = 'MariaDbVectorBuilder';

	constructor(name: string, config: MariaDbVectorConfig) {
		super(name, 'array vector', 'MariaDbVector');
		this.config.length = config.dimensions;
		this.config.isLengthExact = true;
	}

	/** @internal */
	override build(table: MySqlTable) {
		return new MariaDbVector(table, this.config as any);
	}
}

export class MariaDbVector<T extends ColumnBaseConfig<'array vector'>>
	extends MySqlColumn<T, { length: number; isLengthExact: true }>
{
	static override readonly [entityKind]: string = 'MariaDbVector';

	/**
	 * A key of `MariaDbType`. Codecs are found by key as plain text, so it does not have to be one of MySQL's
	 * @internal
	 */
	override readonly codec = 'vector' satisfies MariaDbOnlyType as string as MySqlType;

	getSQLType(): string {
		return `vector(${this.length})`;
	}

	override mapToDriverValue = vectorToBytes;
}

/** A vector as the server stores it: each number as a 32-bit float, the low byte first */
export function vectorToBytes(vector: readonly number[]): Buffer {
	const { length } = vector;
	const bytes = Buffer.allocUnsafe(length * 4);
	if (length > 128) {
		// A view writes the numbers of a long vector up to 1.6 times faster. For a shorter one it costs more than it saves
		const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
		for (let i = 0; i < length; i++) view.setFloat32(i * 4, vector[i]!, true);
	} else {
		for (let i = 0; i < length; i++) bytes.writeFloatLE(vector[i]!, i * 4);
	}
	return bytes;
}

export interface MariaDbVectorConfig {
	/** Number of values of each vector, 16383 at most */
	dimensions: number;
}

/**
 * MariaDB's `vector` type, of MariaDB 11.7 and later: an array of numbers of a fixed size.
 *
 * The server stores each number as a 32-bit float, so a number comes back as the nearest one of them: `0.1` is
 * read as `0.10000000149011612`.
 */
export function vector(config: MariaDbVectorConfig): MariaDbVectorBuilder;
export function vector(name: string, config: MariaDbVectorConfig): MariaDbVectorBuilder;
export function vector(a: string | MariaDbVectorConfig, b?: MariaDbVectorConfig) {
	const { name, config } = getColumnNameAndConfig<MariaDbVectorConfig>(a, b);
	return new MariaDbVectorBuilder(name, config);
}
