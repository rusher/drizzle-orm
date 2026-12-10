import type { MariaDbCodecs } from '~/mariadb-core/codecs.ts';
import { mysql2Codecs } from '~/mysql2/codecs.ts';
import { sql } from '~/sql/sql.ts';

/** A `vector` value as the server sends it: each number as a 32-bit float, the low byte first */
const vectorFromBytes = (bytes: Buffer): number[] => {
	const vector = new Array<number>(bytes.length / 4);
	for (let i = 0; i < vector.length; i++) vector[i] = bytes.readFloatLE(i * 4);
	return vector;
};

/**
 * Decoders of the values of the rows read with `decodedRowsOptions`. MySQL's types are in the form the mysql2
 * driver reads its own in: text, or the type the connector has for the value
 */
export const mariadbCodecs: MariaDbCodecs = {
	...mysql2Codecs,
	vector: {
		normalize: vectorFromBytes,
		// Inside JSON the bytes travel as base64, so that a number is the same one however the row is read
		castInJson: (name) => sql`to_base64(${name})`,
		normalizeInJson: (value: string) => vectorFromBytes(Buffer.from(value, 'base64')),
	},
};
