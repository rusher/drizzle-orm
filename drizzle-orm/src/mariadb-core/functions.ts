import type { AnyColumn } from '~/column.ts';
import { is } from '~/entity.ts';
import { DrizzleError } from '~/errors.ts';
import type { MySqlColumn } from '~/mysql-core/columns/common.ts';
import { Placeholder, type SQL, sql, type SQLWrapper } from '~/sql/sql.ts';
import { vectorToBytes } from './columns/vector.ts';
import type { MariaDbSequence } from './sequence.ts';

/**
 * The value a column had before an `update`, in its `returning` clause (MariaDB 13.0.1).
 *
 * @example
 * ```ts
 * await db.update(cars)
 *   .set({ color: 'red' })
 *   .returning({ id: cars.id, before: oldValue(cars.color), after: cars.color });
 * ```
 */
export function oldValue<TColumn extends MySqlColumn>(
	column: TColumn,
): SQL<TColumn['_']['notNull'] extends true ? TColumn['_']['data'] : TColumn['_']['data'] | null> {
	return sql`old_value(${column})`.mapWith(column) as SQL<any>;
}

/**
 * A vector given to a function of the server: its numbers, a placeholder for them, a `vector` column, or an
 * expression
 */
export type VectorOperand = readonly number[] | SQLWrapper;

type NullOfVectorOperand<T> = T extends readonly number[] | Placeholder ? never
	: T extends AnyColumn ? T['_']['notNull'] extends true ? never : null
	: T extends SQL<infer TData> | SQL.Aliased<infer TData> ? null extends TData ? null : never
	: null;

/** What a distance function returns: `null` when one of the vectors is */
export type VectorDistance<TLeft extends VectorOperand, TRight extends VectorOperand> =
	| number
	| NullOfVectorOperand<TLeft>
	| NullOfVectorOperand<TRight>;

const vectorEncoder = { mapToDriverValue: vectorToBytes };

const vectorOperand = (operand: VectorOperand): SQLWrapper =>
	Array.isArray(operand) || is(operand, Placeholder)
		? sql.param(operand as number[] | Placeholder<string, number[]>, vectorEncoder)
		: operand as SQLWrapper;

const vectorDistance = (name: string) =>
<TLeft extends VectorOperand, TRight extends VectorOperand>(
	left: TLeft,
	right: TRight,
): SQL<VectorDistance<TLeft, TRight>> => sql`${sql.raw(name)}(${vectorOperand(left)}, ${vectorOperand(right)})`;

/**
 * Euclidean (L2) distance between two vectors (MariaDB 11.7): the smaller, the closer. The server returns `null`
 * for vectors of different sizes.
 *
 * @example
 * ```ts
 * // The 5 documents closest to an embedding, and how far each is
 * const distance = vecDistanceEuclidean(documents.embedding, embedding);
 * await db.select({ id: documents.id, distance }).from(documents).orderBy(distance).limit(5);
 * ```
 */
export const vecDistanceEuclidean = vectorDistance('vec_distance_euclidean');

/**
 * Cosine distance between two vectors (MariaDB 11.7): 0 for the same direction, 2 for opposite ones. The server
 * returns `null` for vectors of different sizes.
 *
 * @example
 * ```ts
 * await db.select().from(documents).orderBy(vecDistanceCosine(documents.embedding, embedding)).limit(5);
 * ```
 */
export const vecDistanceCosine = vectorDistance('vec_distance_cosine');

/**
 * Distance between a column and a vector, in the measure of the vector index of the column (MariaDB 11.8). The
 * server refuses it for a column without a vector index.
 *
 * @example
 * ```ts
 * await db.select().from(documents).orderBy(vecDistance(documents.embedding, embedding)).limit(5);
 * ```
 */
export const vecDistance = vectorDistance('vec_distance');

/**
 * Takes the next number of a sequence. A number is taken once, by whoever asks first, and is not given back when
 * the transaction rolls back.
 *
 * The number is read as a `number`: for a sequence that goes past `Number.MAX_SAFE_INTEGER`, write
 * `` sql<bigint>`nextval(${sequence})`.mapWith(BigInt) ``.
 *
 * @example
 * ```ts
 * const [{ number }] = await db.select({ number: nextval(orderNumbers) }).from(sql`dual`);
 * await db.insert(orders).values({ number: nextval(orderNumbers), customerId: 1 });
 * ```
 */
export function nextval(sequence: MariaDbSequence): SQL<number> {
	return sql`nextval(${sequence})`.mapWith(Number);
}

/** The number this connection last took from a sequence with `nextval`, `null` when it has taken none */
export function lastval(sequence: MariaDbSequence): SQL<number | null> {
	return sql`lastval(${sequence})`.mapWith(Number);
}

/**
 * Moves a sequence: its next number is the one after `value`, or `value` itself with `isUsed: false`. The result
 * is `value`, a `bigint` when it is given as one, or `null` when the sequence was already past it and stayed where
 * it was.
 *
 * The server takes `value` as a literal, so it is written in the SQL: it cannot be a placeholder.
 */
export function setval(
	sequence: MariaDbSequence,
	value: number,
	options?: { isUsed?: boolean },
): SQL<number | null>;
export function setval(
	sequence: MariaDbSequence,
	value: bigint,
	options?: { isUsed?: boolean },
): SQL<bigint | null>;
export function setval(
	sequence: MariaDbSequence,
	value: number | bigint,
	{ isUsed = true }: { isUsed?: boolean } = {},
): SQL<number | bigint | null> {
	const isBigInt = typeof value === 'bigint';
	// It is written in the SQL as it is: nothing but an integer gets there
	if (!isBigInt && !Number.isSafeInteger(value)) {
		throw new DrizzleError({ message: `setval() takes an integer, as a bigint past the safe integers: got ${value}` });
	}
	return sql<number | bigint | null>`setval(${sequence}, ${sql.raw(`${value}${isUsed ? '' : ', false'}`)})`
		.mapWith(isBigInt ? BigInt : Number);
}
