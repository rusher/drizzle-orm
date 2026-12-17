import { getMySqlColumnBuilders } from '~/mysql-core/columns/all.ts';
import { mariadbEnum } from '../aliases.ts';
import { inet4 } from './inet4.ts';
import { inet6 } from './inet6.ts';
import { uuid } from './uuid.ts';
import { vector } from './vector.ts';
import { xmltype } from './xmltype.ts';

/** The column builders the columns callback of `mariadbTable` receives: MySQL's, and the types only MariaDB has */
export function getMariaDbColumnBuilders() {
	return {
		...getMySqlColumnBuilders(),
		inet4,
		inet6,
		mariadbEnum,
		uuid,
		vector,
		xmltype,
	};
}

export type MariaDbColumnBuilders = ReturnType<typeof getMariaDbColumnBuilders>;
