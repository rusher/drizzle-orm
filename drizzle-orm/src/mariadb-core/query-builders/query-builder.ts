import { entityKind, is } from '~/entity.ts';
import { QueryBuilder as MySqlQueryBuilder } from '~/mysql-core/query-builders/query-builder.ts';
import { MariaDbDialect, type MariaDbDialectConfig } from '../dialect.ts';

/** Builds queries without a database, in MariaDB's SQL: for the server version of its dialect, the oldest by default */
export class QueryBuilder extends MySqlQueryBuilder {
	static override readonly [entityKind]: string = 'MariaDbQueryBuilder';

	constructor(dialect?: MariaDbDialect | MariaDbDialectConfig) {
		super(is(dialect, MariaDbDialect) ? dialect : new MariaDbDialect(dialect));
	}
}
