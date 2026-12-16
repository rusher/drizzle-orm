import { entityKind } from '~/entity.ts';
import { MySqlAsyncPreparedQuery, MySqlAsyncSession } from '~/mysql-core/async/session.ts';
import type { MySqlPreparedQueryConfig, MySqlQueryResultHKT } from '~/mysql-core/session.ts';
import type { AnyRelations, EmptyRelations } from '~/relations.ts';
import type { Query } from '~/sql/sql.ts';

export class MariaDbPreparedQuery<T extends MySqlPreparedQueryConfig> extends MySqlAsyncPreparedQuery<T> {
	static override readonly [entityKind]: string = 'MariaDbPreparedQuery';

	/**
	 * @internal
	 * Whether the query runs as a server-side prepared statement: set for queries prepared with `.prepare()`
	 */
	serverSide = false;
}

export abstract class MariaDbSession<
	TQueryResult extends MySqlQueryResultHKT = MySqlQueryResultHKT,
	TRelations extends AnyRelations = EmptyRelations,
> extends MySqlAsyncSession<TQueryResult, TRelations> {
	static override readonly [entityKind]: string = 'MariaDbSession';

	/**
	 * `dates` is given by the query builders, not by `execute()`: `true` when the `date`, `datetime` and `timestamp`
	 * values of the rows may reach the mapper as `Date`, built from the date and time in UTC, see `selectsDates`
	 */
	abstract override prepareQuery<T extends MySqlPreparedQueryConfig>(
		query: Query,
		mode: 'arrays' | 'objects' | 'raw',
		mapper?: (rows: any) => any,
		dates?: boolean,
	): MariaDbPreparedQuery<T>;

	/**
	 * @internal
	 * Makes the server version known to the dialect before SQL is generated for it: reads it from the server once,
	 * unless it is configured. Returns `undefined` when there is nothing left to wait for
	 */
	abstract ensureServerVersion(): Promise<void> | undefined;
}
