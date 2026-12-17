import { getMySqlColumnBuilders } from '~/mysql-core/columns/all.ts';
import { mariadbEnum } from '../aliases.ts';
import { bit } from './bit.ts';
import { inet4 } from './inet4.ts';
import { inet6 } from './inet6.ts';
import { mariadbSet } from './set.ts';
import { uuid } from './uuid.ts';
import { vector } from './vector.ts';
import { xmltype } from './xmltype.ts';

/** The column builders the columns callback of `mariadbTable` receives: MySQL's, and the types it has none for */
export function getMariaDbColumnBuilders() {
	return {
		...getMySqlColumnBuilders(),
		bit,
		inet4,
		inet6,
		mariadbEnum,
		mariadbSet,
		uuid,
		vector,
		xmltype,
	};
}

export type MariaDbColumnBuilders = ReturnType<typeof getMariaDbColumnBuilders>;
