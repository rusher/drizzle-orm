import { entityKind, is } from '~/entity.ts';
import { type SQL, sql, type SQLWrapper } from '~/sql/sql.ts';

export type MariaDbSequenceOptions = {
	increment?: number | string;
	minValue?: number | string;
	maxValue?: number | string;
	startWith?: number | string;
	cache?: number | string;
	cycle?: boolean;
};

/** A sequence. In a query it is its name: `` sql`next value for ${sequence}` `` */
export class MariaDbSequence implements SQLWrapper {
	static readonly [entityKind]: string = 'MariaDbSequence';
	static [Symbol.hasInstance](value: unknown): boolean {
		return is(value, this);
	}

	constructor(
		public readonly seqName: string,
		public readonly seqOptions: MariaDbSequenceOptions | undefined,
		public readonly schema: string | undefined,
	) {}

	getSQL(): SQL {
		const name = sql.identifier(this.seqName);
		return this.schema === undefined ? sql`${name}` : sql`${sql.identifier(this.schema)}.${name}`;
	}

	/** A name takes no parentheses */
	shouldOmitSQLParens(): boolean {
		return true;
	}
}

/**
 * Declares a sequence: a generator of numbers of the server that tables share, or that a number is taken from
 * before the row it goes to is written.
 *
 * @example
 * ```ts
 * const orderNumbers = mariadbSequence('order_numbers', { startWith: 1000 });
 *
 * await db.insert(orders).values({ number: nextval(orderNumbers), customerId: 1 });
 * ```
 */
export function mariadbSequence(name: string, options?: MariaDbSequenceOptions): MariaDbSequence {
	return mariadbSequenceWithSchema(name, options, undefined);
}

/** @internal */
export function mariadbSequenceWithSchema(
	name: string,
	options?: MariaDbSequenceOptions,
	schema?: string,
): MariaDbSequence {
	return new MariaDbSequence(name, options, schema);
}
