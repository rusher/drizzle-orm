import type { Equal } from 'type-tests/utils.ts';
import { Expect } from 'type-tests/utils.ts';
import {
	MariaDbDialect,
	mariadbTable,
	serial,
	vecDistance,
	vecDistanceCosine,
	vecDistanceEuclidean,
	vector,
	vectorIndex,
} from '~/mariadb-core/index.ts';
import { drizzle, mariadbCodecs } from '~/mariadb/index.ts';
import { type SQL, sql } from '~/sql/sql.ts';

const documents = mariadbTable('documents', {
	id: serial('id').primaryKey(),
	embedding: vector('embedding', { dimensions: 3 }).notNull(),
	draft: vector('draft', { dimensions: 3 }),
}, (t) => [vectorIndex('documents_embedding_idx').on(t.embedding).m(8).distance('cosine')]);

// A vector index is on a `not null` vector column, and has no `using` clause
// @ts-expect-error - nullable column
vectorIndex('documents_draft_idx').on(documents.draft);
// @ts-expect-error - not a vector
vectorIndex('documents_id_idx').on(documents.id);
// @ts-expect-error - no index type
vectorIndex('documents_embedding_idx').on(documents.embedding).using('btree');
// @ts-expect-error - not a distance of the server
vectorIndex('documents_embedding_idx').on(documents.embedding).distance('manhattan');

// A distance is a number, and `null` when one of the vectors may be
{
	const embedding: number[] = [1, 2, 3];
	Expect<Equal<SQL<number>, ReturnType<typeof ofNumbers>>>;
	const ofNumbers = () => vecDistanceEuclidean(documents.embedding, embedding);
	Expect<Equal<SQL<number>, ReturnType<typeof ofTuple>>>;
	const ofTuple = () => vecDistanceCosine([1, 2, 3] as const, documents.embedding);
	Expect<Equal<SQL<number>, ReturnType<typeof ofPlaceholder>>>;
	const ofPlaceholder = () => vecDistance(documents.embedding, sql.placeholder('to'));
	Expect<Equal<SQL<number>, ReturnType<typeof ofTypedSql>>>;
	const ofTypedSql = () => vecDistanceCosine(documents.embedding, sql<number[]>`vec_fromtext('[1,2,3]')`);

	Expect<Equal<SQL<number | null>, ReturnType<typeof ofNullable>>>;
	const ofNullable = () => vecDistanceEuclidean(documents.draft, embedding);
	Expect<Equal<SQL<number | null>, ReturnType<typeof ofColumns>>>;
	const ofColumns = () => vecDistanceCosine(documents.embedding, documents.draft);
	Expect<Equal<SQL<number | null>, ReturnType<typeof ofUntypedSql>>>;
	const ofUntypedSql = () => vecDistanceCosine(documents.embedding, sql`vec_fromtext('[1,2,3]')`);

	// @ts-expect-error - not a vector
	vecDistanceEuclidean(documents.embedding, 'near');

	const db = drizzle('mariadb://localhost/db');
	const distance = vecDistanceEuclidean(documents.embedding, embedding);
	const nearest = await db.select({ id: documents.id, distance }).from(documents).orderBy(distance).limit(5);
	Expect<Equal<{ id: number; distance: number }[], typeof nearest>>;
}

// The codecs of a MariaDB database have the types only MariaDB has
{
	const vectorCodec = {
		normalize: (bytes: Buffer): number[] => [...new Float32Array(bytes.buffer, bytes.byteOffset, bytes.length / 4)],
	};
	drizzle({ connection: 'mariadb://localhost/db', codecs: { ...mariadbCodecs, vector: vectorCodec } });
	drizzle({ connection: 'mariadb://localhost/db', codecs: { vector: vectorCodec } });
	new MariaDbDialect({ codecs: { vector: vectorCodec } });

	// @ts-expect-error - not a type of MariaDB
	new MariaDbDialect({ codecs: { hstore: vectorCodec } });
}
