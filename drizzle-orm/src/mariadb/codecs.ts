import type { Codec } from '~/codecs.ts';
import type { MariaDbCodecs } from '~/mariadb-core/codecs.ts';
import { mysql2Codecs } from '~/mysql2/codecs.ts';
import { sql } from '~/sql/sql.ts';

/** A `vector` value as the server sends it: each number as a 32-bit float, the low byte first */
const vectorFromBytes = (bytes: Buffer): number[] => {
	const length = bytes.length / 4;
	const vector = new Array<number>(length);
	if (length > 8) {
		// A view reads the numbers of a long vector 2 to 5 times faster. For a short one it costs more than it saves
		const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
		for (let i = 0; i < length; i++) vector[i] = view.getFloat32(i * 4, true);
	} else {
		for (let i = 0; i < length; i++) vector[i] = bytes.readFloatLE(i * 4);
	}
	return vector;
};

/** The bits of a byte, for each of its 256 values */
const byteBits = new Array<string>(256);
for (let byte = 0; byte < 256; byte++) byteBits[byte] = byte.toString(2).padStart(8, '0');

/**
 * A `date`, `datetime` or `timestamp`. The connector reads it as a `Date` of the date and time in UTC (`utcDates`)
 * when every date of a query is mapped to one, see `selectsDates`. It is text otherwise, and inside JSON, which
 * `Date` reads to the same value. A date of zeros is `null`, as the connector reads it
 */
const dateCodec = (codec: Codec | undefined): Codec => {
	const fromText = (read: ((value: string) => Date) | undefined) => (value: string): Date | null => {
		const date = read!(value);
		return Number.isNaN(date.getTime()) && value.startsWith('0000-00-00') ? null : date;
	};
	const normalize = fromText(codec!.normalize);

	return {
		...codec,
		normalize: (value: Date | string) => typeof value === 'string' ? normalize(value) : value,
		normalizeInJson: fromText(codec!.normalizeInJson),
	};
};

/**
 * Decoders of the values of the rows read with `decodedRowsOptions`. MySQL's types are in the form the mysql2
 * driver reads its own in: text, or the type the connector has for the value
 */
export const mariadbCodecs: MariaDbCodecs = {
	...mysql2Codecs,
	date: dateCodec(mysql2Codecs.date),
	datetime: dateCodec(mysql2Codecs.datetime),
	timestamp: dateCodec(mysql2Codecs.timestamp),
	bit: {
		// The bytes of the value, the high one first
		normalize: (bytes: Buffer): string => {
			let bits = '';
			for (let i = 0; i < bytes.length; i++) bits += byteBits[bytes[i]!]!;
			return bits;
		},
		// Inside JSON the bytes would be characters of the text, some of them not valid ones
		castInJson: (name) => sql`bin(${name})`,
	},
	vector: {
		normalize: vectorFromBytes,
		// Inside JSON the bytes travel as base64, so that a number is the same one however the row is read
		castInJson: (name) => sql`to_base64(${name})`,
		normalizeInJson: (value: string) => vectorFromBytes(Buffer.from(value, 'base64')),
	},
};
