import { entityKind, is } from '~/entity.ts';
import { DrizzleError } from '~/errors.ts';
import type { AnyMySqlColumn } from '~/mysql-core/columns/common.ts';
import { Index, IndexBuilder } from '~/mysql-core/indexes.ts';
import type { MySqlTable } from '~/mysql-core/table.ts';

export type MariaDbVectorDistance = 'euclidean' | 'cosine';

export interface MariaDbVectorIndexOptions {
	/**
	 * Number of neighbours of a node of the index, 3 to 200: a larger one is more accurate, slower to write and
	 * larger. Without it, the server's `mhnsw_default_m` (6)
	 */
	m?: number;

	/**
	 * Measure the index is built for, which is the one a query has to sort by to use it. Without it, the server's
	 * `mhnsw_default_distance` (`euclidean`)
	 */
	distance?: MariaDbVectorDistance;
}

/** A `vector` column that a vector index can be built on: the server refuses a nullable one */
export type MariaDbVectorIndexColumn = AnyMySqlColumn<{ dataType: 'array vector'; notNull: true }>;

export class MariaDbVectorIndexBuilderOn {
	static readonly [entityKind]: string = 'MariaDbVectorIndexBuilderOn';
	static [Symbol.hasInstance](value: unknown): boolean {
		return is(value, this);
	}

	constructor(private name: string) {}

	on(column: MariaDbVectorIndexColumn): MariaDbVectorIndexBuilder {
		return new MariaDbVectorIndexBuilder(this.name, column);
	}
}

export class MariaDbVectorIndexBuilder extends IndexBuilder {
	static override readonly [entityKind]: string = 'MariaDbVectorIndexBuilder';

	/** @internal */
	vector: MariaDbVectorIndexOptions = {};

	constructor(name: string, column: MariaDbVectorIndexColumn) {
		super(name, [column], false);
	}

	/** `m` option of the index: see {@link MariaDbVectorIndexOptions.m} */
	m(m: number): this {
		this.vector.m = m;
		return this;
	}

	/** `distance` option of the index: see {@link MariaDbVectorIndexOptions.distance} */
	distance(distance: MariaDbVectorDistance): this {
		this.vector.distance = distance;
		return this;
	}

	/** A vector index has no `using` clause */
	override using(_using: never): never {
		throw new DrizzleError({ message: 'A vector index has no `using` clause' });
	}

	/** @internal */
	override build(table: MySqlTable): MariaDbVectorIndex {
		return new MariaDbVectorIndex(this.config, table, this.vector);
	}
}

/**
 * A vector index. It is an `Index` for what lists the indexes of a table, which tells it from the others with
 * `is(index, MariaDbVectorIndex)`
 */
export class MariaDbVectorIndex extends Index {
	static override readonly [entityKind]: string = 'MariaDbVectorIndex';

	readonly vector: MariaDbVectorIndexOptions;

	constructor(config: Omit<Index['config'], 'table'>, table: MySqlTable, vector: MariaDbVectorIndexOptions) {
		super(config, table);
		this.vector = { ...vector };
	}
}

/**
 * A vector index (MariaDB 11.7), for the nearest-neighbour searches on a `vector` column: a query that sorts by
 * the distance to a vector, in the measure of the index, with a `limit`.
 *
 * A table has one vector index at most, on one `not null` column.
 *
 * @example
 * ```ts
 * const documents = mariadbTable('documents', {
 *   id: serial().primaryKey(),
 *   embedding: vector({ dimensions: 1536 }).notNull(),
 * }, (t) => [vectorIndex('documents_embedding_idx').on(t.embedding).distance('cosine')]);
 *
 * await db.select().from(documents).orderBy(vecDistanceCosine(documents.embedding, embedding)).limit(5);
 * ```
 */
export function vectorIndex(name: string): MariaDbVectorIndexBuilderOn {
	return new MariaDbVectorIndexBuilderOn(name);
}
