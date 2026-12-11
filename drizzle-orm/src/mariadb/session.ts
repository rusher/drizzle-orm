import type { Connection, ConnectionInfo, Pool, PoolConnection, QueryOptions, UpsertResult } from 'mariadb';
import type { Readable } from 'node:stream';
import { entityKind } from '~/entity.ts';
import { DrizzleError } from '~/errors.ts';
import type { Logger } from '~/logger.ts';
import { NoopLogger } from '~/logger.ts';
import { MariaDbTransaction } from '~/mariadb-core/db.ts';
import type { MariaDbDialect } from '~/mariadb-core/dialect.ts';
import { MariaDbPreparedQuery, MariaDbSession } from '~/mariadb-core/session.ts';
import type {
	AnyMySqlMapper,
	MySqlPreparedQueryConfig,
	MySqlQueryResultHKT,
	MySqlTransactionConfig,
} from '~/mysql-core/session.ts';
import type { AnyRelations } from '~/relations.ts';
import { sql } from '~/sql/sql.ts';
import type { Query } from '~/sql/sql.ts';

/** A client `drizzle()` takes: a pool, or one connection */
export type MariaDbClient = Pool | Connection;

export type MariaDbRawQueryResult = UpsertResult;
export type MariaDbRawExecuteResult =
	| UpsertResult
	| Record<string, any>[]
	| (UpsertResult | Record<string, any>[])[];

/**
 * Lets `json_arrayagg()`, which relational queries build relations with, return as much as a packet holds:
 * MariaDB cuts its result at `group_concat_max_len`, 1 MiB by default
 */
export const mariadbInitSql = 'set session group_concat_max_len = @@max_allowed_packet';

export interface MariaDbSessionOptions {
	logger?: Logger;
	paramsInErrors?: boolean;
	/**
	 * Whether to check once that connections of the client have `group_concat_max_len` raised: for clients whose
	 * connections were not created with {@link mariadbInitSql}
	 */
	checkGroupConcatMaxLen?: boolean;
}

const begin = sql`begin`;
const commit = sql`commit`;
const rollback = sql`rollback`;

/**
 * Options of a query whose rows codecs decode, whatever the client was created with. Each type is read by the
 * connector's own decoder for it, in the form that loses nothing: a `typeCast` function would return the same
 * values, but the connector calls it for every value of every row, which makes a large result 3 to 4 times slower
 * to read.
 */
const decodedRowsOptions = (sql: string, rowsAsArray: boolean): QueryOptions => ({
	sql,
	rowsAsArray,
	// `date`, `datetime` and `timestamp` as text: a `Date` would be built in the connection's time zone
	dateStrings: true,
	// `bigint` as a number in the safe integer range (e.g. `count(*)`), as exact text outside of it
	supportBigNumbers: true,
	bigNumberStrings: false,
	bigIntAsNumber: false,
	// `decimal` as text: set to `false`, it is not what `supportBigNumbers` says
	decimalAsNumber: false,
	// JSON parsed (relational queries read relations as JSON values). One that is not valid fails the query
	autoJsonMap: true,
	jsonStrings: false,
	// `set` as text
	setAsString: true,
	// `bit(1)` as its byte, like every other `bit`
	bitOneIsBoolean: false,
	// What the client may have set that changes what a value or a result is
	typeCast: undefined,
	metaAsArray: false,
	nestTables: false,
	namedPlaceholders: false,
});

/** What is read from the server once, shared by the sessions of a database */
interface ServerState {
	resolved: boolean;
	pending?: Promise<void>;
}

export class MariaDbDriverSession<
	TRelations extends AnyRelations,
> extends MariaDbSession<MariaDbQueryResultHKT, TRelations> {
	static override readonly [entityKind]: string = 'MariaDbDriverSession';

	declare protected dialect: MariaDbDialect;

	private logger: Logger;
	/** The client when it is a pool */
	private pool: Pool | undefined;

	constructor(
		private client: MariaDbClient,
		dialect: MariaDbDialect,
		private relations: TRelations,
		private options: MariaDbSessionOptions,
		// A configured version is used as is: the server is not asked anything
		private server: ServerState = { resolved: dialect.isServerVersionKnown },
	) {
		super(dialect);
		this.logger = options.logger ?? new NoopLogger();
		this.pool = 'getConnection' in client ? client : undefined;

		// An open connection already knows its server
		if (!server.resolved && this.pool === undefined) readServerInfo((client as Connection).info, dialect);
	}

	ensureServerVersion(): Promise<void> | undefined {
		const { server } = this;
		if (server.resolved) return undefined;

		return server.pending ??= this.resolveServer().then(
			() => {
				server.resolved = true;
			},
			(error) => {
				server.pending = undefined;
				throw error;
			},
		);
	}

	private async resolveServer(): Promise<void> {
		const { pool } = this;
		const connection = pool ? await pool.getConnection() : this.client as Connection;
		try {
			readServerInfo(connection.info, this.dialect);
			if (this.options.checkGroupConcatMaxLen) await warnIfGroupConcatIsLimited(connection);
		} finally {
			if (pool) await (connection as PoolConnection).release();
		}
	}

	prepareQuery<T extends MySqlPreparedQueryConfig>(
		query: Query,
		mode: 'arrays' | 'objects' | 'raw',
		mapper?: AnyMySqlMapper,
	): MariaDbPreparedQuery<T> {
		const { client, pool } = this;
		const rowsAsArray = mode === 'arrays';
		// Rows read for a mapper are decoded by codecs, from one form whatever the client's options are
		const decoded = mapper !== undefined && mode !== 'raw';
		// Values nothing maps are decoded as the client decodes them. What a result is made of is not the client's:
		// parameters are positional, and a result comes without its metadata
		const options: QueryOptions = decoded
			? decodedRowsOptions(query.sql, rowsAsArray)
			: mode !== 'raw'
			? { sql: query.sql, rowsAsArray, metaAsArray: false, nestTables: false, namedPlaceholders: false }
			: mapper !== undefined
			// What a mapper reads of the outcome of a statement
			? { sql: query.sql, insertIdAsNumber: true, metaAsArray: false, namedPlaceholders: false }
			: { sql: query.sql, metaAsArray: false, namedPlaceholders: false };

		// A query prepared with `.prepare()` is a server-side prepared statement, which the connector caches
		const executor = (params?: unknown[]): Promise<any> =>
			prepared.serverSide ? client.execute(options, params) : client.query(options, params);

		const iterator = async function*(params?: unknown[]): AsyncGenerator<any> {
			const connection = pool ? await pool.getConnection() : client as Connection;

			let stream: (Readable & { close(): void }) | undefined;
			let error: unknown;
			let finished = false;
			// Resolves when the stream has rows to read or is finished
			let wake: (() => void) | undefined;
			const wait = () =>
				new Promise<void>((resolve) => {
					wake = resolve;
				});
			const notify = () => wake?.();
			const finish = () => {
				finished = true;
				notify();
			};

			try {
				stream = connection.queryStream(options, params) as Readable & { close(): void };
				stream.on('readable', notify);
				stream.on('end', finish);
				stream.on('close', finish);
				stream.on('error', (e) => {
					error = e;
					finish();
				});

				// Rows are read as they come: awaiting happens once per batch the socket delivers, not once per row
				while (true) {
					const row = stream.read();
					if (row !== null) {
						yield row;
						continue;
					}
					if (error !== undefined) throw error;
					if (finished) return;
					await wait();
				}
			} finally {
				if (stream && !finished) {
					// Rows left unread are dropped, the connection is free once the server has sent them all.
					// A stream that is listened to for 'readable' would not flow
					stream.off('readable', notify);
					// Waited for from before the stream is told to end, in case it ends at once
					const ended = wait();
					stream.close();
					stream.resume();
					await ended;
				}

				if (pool) await (connection as PoolConnection).release();
			}
		};

		const prepared: MariaDbPreparedQuery<T> = new MariaDbPreparedQuery<T>(
			executor,
			iterator,
			query,
			mapper,
			mode,
			this.logger,
			this.options.paramsInErrors,
		);

		return prepared;
	}

	override async transaction<T>(
		transaction: (tx: MariaDbDriverTransaction<TRelations>) => Promise<T>,
		config?: MySqlTransactionConfig,
	): Promise<T> {
		await this.ensureServerVersion();

		const { pool } = this;
		const session = pool
			? new MariaDbDriverSession(await pool.getConnection(), this.dialect, this.relations, this.options, this.server)
			: this;
		const tx = new MariaDbDriverTransaction<TRelations>(
			this.dialect,
			session as MariaDbSession<any, any>,
			this.relations,
			0,
		);
		try {
			// Both are sent at once, in this order: the connector does not wait for an answer to send the next command
			const set = config && this.getSetTransactionSQL(config);
			const start = (config && this.getStartTransactionSQL(config)) || begin;
			await Promise.all([set && tx.execute(set), tx.execute(start)]);

			const result = await transaction(tx);
			await tx.execute(commit);
			return result;
		} catch (err) {
			await tx.execute(rollback).catch(() => {});
			throw err;
		} finally {
			if (pool) await (session.client as PoolConnection).release();
		}
	}
}

export class MariaDbDriverTransaction<
	TRelations extends AnyRelations,
> extends MariaDbTransaction<MariaDbQueryResultHKT, TRelations> {
	static override readonly [entityKind]: string = 'MariaDbDriverTransaction';

	override async transaction<T>(
		transaction: (tx: MariaDbDriverTransaction<TRelations>) => Promise<T>,
	): Promise<T> {
		const savepointName = `sp${this.nestedIndex + 1}`;
		const tx = new MariaDbDriverTransaction<TRelations>(
			this.dialect,
			this.session,
			this.relations,
			this.nestedIndex + 1,
		);
		await tx.execute(sql.raw(`savepoint ${savepointName}`));
		try {
			const result = await transaction(tx);
			await tx.execute(sql.raw(`release savepoint ${savepointName}`));
			return result;
		} catch (err) {
			await tx.execute(sql.raw(`rollback to savepoint ${savepointName}`)).catch(() => {});
			throw err;
		}
	}
}

/** Gives the dialect the version of the server a connection is open to. The connector reads it from the handshake */
function readServerInfo(info: ConnectionInfo | null | undefined, dialect: MariaDbDialect): void {
	if (!info) return;

	const { serverVersion } = info;
	if (!info.isMariaDB()) {
		throw new DrizzleError({
			message:
				`drizzle-orm/mariadb needs a MariaDB server, this one reports "${serverVersion.raw}": use drizzle-orm/mysql2 for MySQL`,
		});
	}

	dialect.setDetectedServerVersion({
		major: serverVersion.major,
		minor: serverVersion.minor,
		patch: serverVersion.patch,
	});
}

async function warnIfGroupConcatIsLimited(connection: Connection): Promise<void> {
	// One row as an object, whatever form the client reads its rows in
	const [row] = await connection.query<{ len: unknown; packet: unknown }[]>({
		sql: 'select @@group_concat_max_len as len, @@max_allowed_packet as packet',
		rowsAsArray: false,
		metaAsArray: false,
		nestTables: false,
	});
	if (!row || Number(row.len) >= Number(row.packet)) return;

	console.warn(
		`MariaDB cuts json_arrayagg() results longer than group_concat_max_len, ${row.len} bytes on this connection: `
			+ `a relational query loading more than that for a relation fails or loses rows. `
			+ `Add "${mariadbInitSql}" to the \`initSql\` option of the client passed to drizzle()`,
	);
}

export interface MariaDbQueryResultHKT extends MySqlQueryResultHKT {
	type: [this['row']] extends [never] ? MariaDbRawQueryResult
		: [this['row']] extends ['unknown'] ? MariaDbRawExecuteResult
		: this['row'][];
}
