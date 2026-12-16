import type { Connection, ConnectionInfo, Pool, PoolConnection, QueryOptions, UpsertResult } from 'mariadb';
import type { Readable } from 'node:stream';
import { entityKind } from '~/entity.ts';
import { DrizzleError, DrizzleQueryError } from '~/errors.ts';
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
import { fillPlaceholders } from '~/sql/sql.ts';
import type { Query } from '~/sql/sql.ts';
import { mariadbCodecs } from './codecs.ts';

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

const noParams: unknown[] = [];
const noError = (): undefined => undefined;
const asValue = (error: unknown): unknown => error;

/**
 * Options of a query whose rows codecs decode, whatever the client was created with. Each type is read by the
 * connector's own decoder for it, in the form that loses nothing: a `typeCast` function would return the same
 * values, but the connector calls it for every value of every row, which makes a large result 3 to 4 times slower
 * to read.
 */
const decodedRowsOptions = (sql: string, rowsAsArray: boolean, dates: boolean): QueryOptions => ({
	sql,
	rowsAsArray,
	// `date`, `datetime` and `timestamp` as a `Date` of the date and time in UTC, which is what their codecs make
	// of text, when every date of the rows is mapped to one. As text otherwise: it holds more digits than a `Date`
	dateStrings: !dates,
	utcDates: true,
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

/**
 * A prepared query of the driver. Its `iterator()` reads the stream of the connector itself: a row goes through one
 * generator
 */
export class MariaDbDriverPreparedQuery<T extends MySqlPreparedQueryConfig> extends MariaDbPreparedQuery<T> {
	static override readonly [entityKind]: string = 'MariaDbDriverPreparedQuery';

	constructor(
		private client: MariaDbClient,
		private pool: Pool | undefined,
		private options: QueryOptions,
		query: Query,
		mapper: AnyMySqlMapper | undefined,
		mode: 'arrays' | 'objects' | 'raw',
		logger: Logger,
		paramsInErrors: boolean | undefined,
	) {
		super(
			// A query prepared with `.prepare()` is a server-side prepared statement, which the connector caches
			(params) => this.serverSide ? client.execute(options, params) : client.query(options, params),
			undefined,
			query,
			mapper,
			mode,
			logger,
			paramsInErrors,
		);
	}

	override async *iterator(placeholderValues: Record<string, unknown> = {}): AsyncGenerator<T['iterator']> {
		const { query, mapper, pool } = this;
		const text = query._sql ? query._sql.join(' ') : query.sql;
		const params = query.params.length === 0 ? query.params : fillPlaceholders(query.params, placeholderValues);
		this.logger.logQuery(text, params);

		let connection: Connection | undefined;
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
			connection = pool ? await pool.getConnection() : this.client as Connection;
			stream = connection.queryStream(this.options, params) as Readable & { close(): void };
			stream.on('readable', notify);
			stream.on('end', finish);
			stream.on('close', finish);
			stream.on('error', (e) => {
				error = e;
				finish();
			});

			// Rows are read as they come: awaiting happens once per batch the socket delivers, not once per row
			while (true) {
				let row = stream.read();
				if (row !== null) {
					if (mapper) {
						// The rows that are there are mapped at once, as the rows of a result are
						const batch = [row];
						while ((row = stream.read()) !== null) batch.push(row);
						const mapped = mapper(batch);
						for (let i = 0; i < mapped.length; i++) yield mapped[i];
					} else {
						yield row;
					}
					continue;
				}
				if (error !== undefined) throw error;
				if (finished) return;
				await wait();
			}
		} catch (e) {
			throw new DrizzleQueryError(text, this.paramsInErrors ? params : undefined, e as Error);
		} finally {
			try {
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
			} finally {
				if (pool && connection) await (connection as PoolConnection).release();
			}
		}
	}
}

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
	/** Whether the codecs of dates are the driver's own, which take a `Date` as well as text */
	private nativeDates: boolean;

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
		const { codecs } = dialect.codecs;
		this.nativeDates = codecs.date?.normalize === mariadbCodecs.date!.normalize
			&& codecs.datetime?.normalize === mariadbCodecs.datetime!.normalize
			&& codecs.timestamp?.normalize === mariadbCodecs.timestamp!.normalize;

		// An open connection already knows its server
		if (!server.resolved && this.pool === undefined) readServerInfo((client as Connection).info, dialect);
	}

	ensureServerVersion(): Promise<void> | undefined {
		const { server } = this;
		if (server.resolved) return undefined;

		return server.pending ??= this.resolveServer().then(
			(resolved) => {
				server.resolved = resolved;
				if (!resolved) server.pending = undefined;
			},
			(error) => {
				server.pending = undefined;
				throw error;
			},
		);
	}

	/** Whether the server could be asked: a pool that gives no connection is left for the query to report */
	private async resolveServer(): Promise<boolean> {
		const { pool } = this;
		let connection: Connection;
		try {
			connection = pool ? await pool.getConnection() : this.client as Connection;
		} catch {
			return false;
		}
		try {
			readServerInfo(connection.info, this.dialect);
			if (this.options.checkGroupConcatMaxLen) await warnIfGroupConcatIsLimited(connection);
		} finally {
			if (pool) await (connection as PoolConnection).release();
		}

		return true;
	}

	/** The options of the connector for a query, see `prepareQuery` for `dates` */
	private queryOptions(
		sql: string,
		mode: 'arrays' | 'objects' | 'raw',
		mapper: AnyMySqlMapper | undefined,
		dates: boolean | undefined,
	): QueryOptions {
		// Rows read for a mapper are decoded by codecs, from one form whatever the client's options are
		if (mapper !== undefined && mode !== 'raw') {
			return decodedRowsOptions(sql, mode === 'arrays', dates === true && this.nativeDates);
		}
		// Values nothing maps are decoded as the client decodes them. What a result is made of is not the client's:
		// parameters are positional, and a result comes without its metadata
		if (mode !== 'raw') {
			return { sql, rowsAsArray: mode === 'arrays', metaAsArray: false, nestTables: false, namedPlaceholders: false };
		}
		// What a mapper reads of the outcome of a statement
		if (mapper !== undefined) {
			return { sql, insertIdAsNumber: true, utcDates: true, metaAsArray: false, namedPlaceholders: false };
		}

		// A statement of a builder: a `Date` among its parameters is sent as every builder sends it
		return dates !== undefined
			? { sql, utcDates: true, metaAsArray: false, namedPlaceholders: false }
			: { sql, metaAsArray: false, namedPlaceholders: false };
	}

	prepareQuery<T extends MySqlPreparedQueryConfig>(
		query: Query,
		mode: 'arrays' | 'objects' | 'raw',
		mapper?: AnyMySqlMapper,
		dates?: boolean,
	): MariaDbPreparedQuery<T> {
		return new MariaDbDriverPreparedQuery<T>(
			this.client,
			this.pool,
			this.queryOptions(query.sql, mode, mapper, dates),
			query,
			mapper,
			mode,
			this.logger,
			this.options.paramsInErrors,
		);
	}

	/**
	 * @internal
	 * Runs a statement that controls a transaction. It is given to the connector as it is when this is called, with
	 * nothing to build or to map, and is logged and fails as every query does
	 */
	async control(statement: string): Promise<void> {
		this.logger.logQuery(statement, noParams);
		try {
			await this.client.query(statement);
		} catch (e) {
			throw new DrizzleQueryError(statement, this.options.paramsInErrors ? noParams : undefined, e as Error);
		}
	}

	/**
	 * @internal
	 * Opens a transaction or a savepoint without waiting for the answer: its one or two statements are given to the
	 * connector when this is called, so the connector sends them in this order ahead of the first statement of the
	 * transaction, with no round trip in between. Resolves with the error of the statements, if any, for `within`.
	 * The server only refuses such a statement when it refuses what follows too, as on a lost connection
	 */
	open(first: string, second?: string): Promise<unknown> {
		const opening = second === undefined
			? this.control(first)
			: Promise.all([this.control(first), this.control(second)]);
		return opening.then(noError, asValue);
	}

	/**
	 * @internal
	 * Runs what a transaction or a savepoint is made of, then closes it: with `commit`, or with `rollback` when it
	 * failed or was not opened. With `wait`, nothing runs before the server has opened it
	 */
	async within<T>(
		opened: Promise<unknown>,
		transaction: () => Promise<T>,
		commit: string,
		rollback: string,
		wait?: boolean,
	): Promise<T> {
		try {
			let refused = wait ? await opened : undefined;
			if (refused !== undefined) throw refused;
			const result = await transaction();
			refused = await opened;
			if (refused !== undefined) throw refused;
			await this.control(commit);
			return result;
		} catch (err) {
			await this.control(rollback).catch(() => {});
			// What failed in a transaction that was not opened failed because of that
			throw (await opened) ?? err;
		}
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
			const set = config && this.getSetTransactionSQL(config);
			const start = config && this.getStartTransactionSQL(config);
			const begin = start ? this.dialect.sqlToQuery(start).sql : 'begin';
			// The server may refuse an isolation level, and nothing is to run at another one: with one, the transaction
			// waits for both statements to be answered
			const opened = set ? session.open(this.dialect.sqlToQuery(set).sql, begin) : session.open(begin);

			return await session.within(opened, () => transaction(tx), 'commit', 'rollback', set !== undefined);
		} finally {
			if (pool) await (session.client as PoolConnection).release();
		}
	}
}

export class MariaDbDriverTransaction<
	TRelations extends AnyRelations,
> extends MariaDbTransaction<MariaDbQueryResultHKT, TRelations> {
	static override readonly [entityKind]: string = 'MariaDbDriverTransaction';

	override transaction<T>(
		transaction: (tx: MariaDbDriverTransaction<TRelations>) => Promise<T>,
	): Promise<T> {
		const savepointName = `sp${this.nestedIndex + 1}`;
		const session = this.session as MariaDbDriverSession<TRelations>;
		const tx = new MariaDbDriverTransaction<TRelations>(
			this.dialect,
			session,
			this.relations,
			this.nestedIndex + 1,
		);

		return session.within(
			session.open(`savepoint ${savepointName}`),
			() => transaction(tx),
			`release savepoint ${savepointName}`,
			`rollback to savepoint ${savepointName}`,
		);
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
	// One row as an object of the values the server sent, whatever form the client reads its rows in
	const [row] = await connection.query<{ len: unknown; packet: unknown }[]>({
		sql: 'select @@group_concat_max_len as len, @@max_allowed_packet as packet',
		rowsAsArray: false,
		metaAsArray: false,
		nestTables: false,
		typeCast: undefined,
	});
	if (!row || Number(row.len) >= Number(row.packet)) return;

	console.warn(
		`MariaDB cuts json_arrayagg() results longer than group_concat_max_len, ${row.len} bytes on this connection: `
			+ `a relational query loading more than that for a relation fails or loses rows. `
			+ `Add "${mariadbInitSql}" to the \`initSql\` option of its client: a list of statements in a configuration `
			+ `object, as a connection string holds one`,
	);
}

export interface MariaDbQueryResultHKT extends MySqlQueryResultHKT {
	type: [this['row']] extends [never] ? MariaDbRawQueryResult
		: [this['row']] extends ['unknown'] ? MariaDbRawExecuteResult
		: this['row'][];
}
