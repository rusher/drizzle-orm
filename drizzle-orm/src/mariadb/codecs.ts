import type { Codec } from '~/codecs.ts';
import type { MariaDbCodecs } from '~/mariadb-core/codecs.ts';
import { mysql2Codecs } from '~/mysql2/codecs.ts';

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
};
