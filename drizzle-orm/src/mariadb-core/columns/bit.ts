import type { ColumnBaseConfig } from '~/column.ts';
import { entityKind } from '~/entity.ts';
import { DrizzleError } from '~/errors.ts';
import { MySqlColumn, MySqlColumnBuilder } from '~/mysql-core/columns/common.ts';
import type { MySqlTable } from '~/mysql-core/table.ts';
import { getColumnNameAndConfig } from '~/utils.ts';

const bitString = /^[01]+$/;

export class MariaDbBitBuilder extends MySqlColumnBuilder<
	{
		dataType: 'string binary';
		data: string;
		driverParam: number | bigint;
	},
	{ length: number; isLengthExact: true }
> {
	static override readonly [entityKind]: string = 'MariaDbBitBuilder';

	constructor(name: string, config: MariaDbBitConfig) {
		super(name, 'string binary', 'MariaDbBit');
		this.config.length = config.length ?? 1;
		this.config.isLengthExact = true;
	}

	/** @internal */
	override build(table: MySqlTable) {
		return new MariaDbBit(table, this.config as any);
	}
}

export class MariaDbBit<T extends ColumnBaseConfig<'string binary'>>
	extends MySqlColumn<T, { length: number; isLengthExact: true }>
{
	static override readonly [entityKind]: string = 'MariaDbBit';

	/** @internal */
	override readonly codec = 'bit';

	getSQLType(): string {
		return `bit(${this.length})`;
	}

	/** The bits the codec read, which are whole bytes outside of JSON and start at the first `1` inside it */
	override mapFromDriverValue = (value: string): string => {
		const length = this.length!;
		return value.length > length ? value.slice(-length) : value.padStart(length, '0');
	};

	/** The bits as the number they are: the server reads text given to a `bit` column as bytes */
	override mapToDriverValue = (value: string): number | bigint => {
		if (!bitString.test(value)) {
			throw new DrizzleError({ message: `Invalid value for a bit column, expected a string of 0 and 1: "${value}"` });
		}
		// A number holds 53 bits exactly
		return value.length <= 53 ? Number.parseInt(value, 2) : BigInt(`0b${value}`);
	};
}

export interface MariaDbBitConfig {
	/** Number of bits, 1 to 64. 1 without it */
	length?: number;
}

/**
 * The `bit` type: a fixed number of bits, a string of `0` and `1` of that length in the application.
 *
 * The server sends what it computes from a `bit` column as a number in text where a column is sent as bytes:
 * `min()` and `max()` with no `group by`, `coalesce()`, a scalar subquery. Read such an expression as a number,
 * ``sql<number>`cast(max(${devices.flags}) as unsigned)` ``, not as the column.
 *
 * @example
 * ```ts
 * const devices = mariadbTable('devices', { flags: bit({ length: 8 }) });
 * await db.insert(devices).values({ flags: '00000101' });
 * ```
 */
export function bit(config?: MariaDbBitConfig): MariaDbBitBuilder;
export function bit(name: string, config?: MariaDbBitConfig): MariaDbBitBuilder;
export function bit(a?: string | MariaDbBitConfig, b: MariaDbBitConfig = {}) {
	const { name, config } = getColumnNameAndConfig<MariaDbBitConfig>(a, b);
	return new MariaDbBitBuilder(name, config);
}
