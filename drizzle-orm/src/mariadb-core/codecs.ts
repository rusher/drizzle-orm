import type { Codecs } from '~/codecs.ts';
import type { MySqlType } from '~/mysql-core/codecs.ts';

export type MariaDbType = MySqlType;

export type MariaDbCodecs = Codecs<MariaDbType>;
