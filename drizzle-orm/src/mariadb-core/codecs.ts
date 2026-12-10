import type { Codecs } from '~/codecs.ts';
import type { MySqlType } from '~/mysql-core/codecs.ts';

/** Codec keys of the types MariaDB has and MySQL does not. A type whose values need no conversion has none */
export type MariaDbOnlyType = 'vector';

export type MariaDbType = MySqlType | MariaDbOnlyType;

export type MariaDbCodecs = Codecs<MariaDbType>;
