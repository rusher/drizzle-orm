import { createPool, type Pool, type PoolConfig } from 'mariadb';
import { entityKind } from '~/entity.ts';
import { DefaultLogger } from '~/logger.ts';
import type { MariaDbCodecs } from '~/mariadb-core/codecs.ts';
import { MariaDbDatabase } from '~/mariadb-core/db.ts';
import { MariaDbDialect } from '~/mariadb-core/dialect.ts';
import type { MariaDbVersion } from '~/mariadb-core/version.ts';
import type { AnyRelations, EmptyRelations } from '~/relations.ts';
import { type DrizzleConfig, jitCompatCheck } from '~/utils.ts';
import { mariadbCodecs } from './codecs.ts';
import type { MariaDbClient, MariaDbQueryResultHKT } from './session.ts';
import { MariaDbDriverSession, mariadbInitSql } from './session.ts';

export type DrizzleMariaDbConfig<TRelations extends AnyRelations> = DrizzleConfig<TRelations> & {
	/** Codecs of MySQL's types and of the ones only MariaDB has, {@link mariadbCodecs} by default */
	codecs?: MariaDbCodecs | undefined;
	/**
	 * Version of the MariaDB server, like `'11.8.2'`: SQL is generated for it.
	 *
	 * By default, the version is read from the first connection (the server sends it when a connection opens), and
	 * SQL built before that is generated for the oldest supported version. When set, the server is not asked.
	 */
	serverVersion?: string | MariaDbVersion | undefined;
};

export class MariaDbDriverDatabase<
	TRelations extends AnyRelations = EmptyRelations,
> extends MariaDbDatabase<MariaDbQueryResultHKT, TRelations> {
	static override readonly [entityKind]: string = 'MariaDbDriverDatabase';
}

function construct<
	TRelations extends AnyRelations = EmptyRelations,
	TClient extends MariaDbClient = Pool,
>(
	client: TClient,
	config: DrizzleMariaDbConfig<TRelations> = {},
	/** `false` for a client whose connections are known to run {@link mariadbInitSql} */
	checkGroupConcatMaxLen = true,
): MariaDbDriverDatabase<TRelations> & {
	$client: TClient;
} {
	const dialect = new MariaDbDialect({
		useJitMappers: jitCompatCheck(config.jit),
		codecs: config.codecs ?? mariadbCodecs,
		serverVersion: config.serverVersion,
	});
	let logger;
	if (config.logger === true) {
		logger = new DefaultLogger();
	} else if (config.logger !== false) {
		logger = config.logger;
	}

	const relations = config.relations ?? {} as TRelations;
	const session = new MariaDbDriverSession(client, dialect, relations, {
		logger,
		paramsInErrors: config.paramsInErrors,
		checkGroupConcatMaxLen,
	});
	const db = new MariaDbDriverDatabase(
		dialect,
		session,
		relations,
	) as MariaDbDriverDatabase<TRelations>;
	(<any> db).$client = client;

	return db as any;
}

/**
 * A database on a pool whose connections run {@link mariadbInitSql} when they open, before their own init SQL, and
 * are in UTC, unless a time zone is asked for
 */
function constructWithPool<TRelations extends AnyRelations>(
	connection: string | PoolConfig,
	config?: DrizzleMariaDbConfig<TRelations>,
) {
	if (typeof connection !== 'string') {
		const initSql = [mariadbInitSql].concat(connection.initSql ?? []);
		// A time zone that is asked for is kept, with the dates the connector reads in it. An option may be there with
		// no value
		const utc = connection.timezone === undefined
			? { timezone: 'Z', utcDates: connection.utcDates ?? true }
			: undefined;
		return construct(createPool({ ...connection, ...utc, initSql }), config, false);
	}

	const options: string[] = [];
	if (!/[?&]timezone=/.test(connection)) {
		options.push('timezone=Z');
		if (!/[?&]utcDates=/.test(connection)) options.push('utcDates=true');
	}
	// One statement fits in a connection string: the one it already has is kept, and its connections are checked
	const hasOwnInitSql = /[?&]initSql=/.test(connection);
	if (!hasOwnInitSql) options.push(`initSql=${encodeURIComponent(mariadbInitSql)}`);
	const url = options.length > 0
		? `${connection}${connection.includes('?') ? '&' : '?'}${options.join('&')}`
		: connection;
	return construct(createPool(url), config, hasOwnInitSql);
}

/**
 * Driver quirks:
 * - SQL depends on the version of the MariaDB server: it is read from the first connection, see `serverVersion`
 * - connections Drizzle opens raise `group_concat_max_len` to `max_allowed_packet` for the session (`initSql`), as
 *   MariaDB cuts the `json_arrayagg()` results of relational queries at it. A client passed as `client` is only
 *   checked once, and not when `serverVersion` is set, as its server is asked nothing: add
 *   `set session group_concat_max_len = @@max_allowed_packet` to its `initSql`
 * - queries run in the text protocol, the ones prepared with `.prepare()` as server-side prepared statements
 * - `db.execute()` and queries that return no rows return what the connector returns, an `insertId` is a `bigint`.
 *   The `metaAsArray` and `namedPlaceholders` options of the client do not apply to the queries Drizzle sends
 * - a `Date` is the date and time in UTC, read or written, in every query of a builder. Connections Drizzle opens
 *   are in UTC (`timezone: 'Z'`, `utcDates: true`), so that what the server computes, like `now()`, and what
 *   `db.execute()` reads or sends are in UTC too. A client passed as `client` is used as it is: create it with
 *   these two options
 * - a `date`, `datetime` or `timestamp` made of zeros is read as `null`
 * - `float` values are rounded to 6 significant digits by the text protocol
 * - `time` values keep 6 fractional digits in server-side prepared statements
 * - rows Drizzle maps are decoded the same whatever the client's own decoding options are (`typeCast`,
 *   `dateStrings`, `bigIntAsNumber`, `decimalAsNumber`, `autoJsonMap`, ...): these only apply to `db.execute()`
 * - the connector decodes them: `mariadb` 3.5.6 is the first version that does it the way Drizzle reads them
 */
export function drizzle<
	TRelations extends AnyRelations = EmptyRelations,
	TClient extends MariaDbClient = Pool,
>(
	...params: [
		string,
	] | [
		string,
		DrizzleMariaDbConfig<TRelations>,
	] | [
		(
			& DrizzleMariaDbConfig<TRelations>
			& ({
				connection: string | PoolConfig;
			} | {
				client: TClient;
			})
		),
	]
): MariaDbDriverDatabase<TRelations> & {
	$client: TClient;
} {
	if (typeof params[0] === 'string') return constructWithPool(params[0], params[1]) as any;

	const { connection, client, ...config } = params[0] as
		& { connection?: PoolConfig | string; client?: TClient }
		& DrizzleMariaDbConfig<TRelations>;

	return (client ? construct(client, config) : constructWithPool(connection!, config)) as any;
}

export namespace drizzle {
	export function mock<
		TRelations extends AnyRelations = EmptyRelations,
	>(
		config?: DrizzleMariaDbConfig<TRelations>,
	): MariaDbDriverDatabase<TRelations> & {
		$client: '$client is not available on drizzle.mock()';
	} {
		return construct({} as any, config) as any;
	}
}
