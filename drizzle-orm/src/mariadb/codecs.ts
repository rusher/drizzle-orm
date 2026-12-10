import { mysql2Codecs } from '~/mysql2/codecs.ts';

/**
 * Decoders of the values of the rows read with `decodedRowsOptions`. These are in the form the mysql2 driver reads
 * its own in: text, or the type the connector has for the value
 */
export const mariadbCodecs = mysql2Codecs;
