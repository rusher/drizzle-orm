import 'dotenv/config';
import { count, defineRelations, desc, DrizzleQueryError, eq, gt, is, type SQL, sql } from 'drizzle-orm';
import { drizzle, mariadbCodecs, type MariaDbDriverDatabase, mariadbInitSql } from 'drizzle-orm/mariadb';
import {
	bigint,
	binary,
	boolean,
	date,
	datetime,
	decimal,
	getTableConfig,
	getViewConfig,
	inet4,
	inet6,
	int,
	isMariaDbVersionAtLeast,
	json,
	lastval,
	type MariaDbDialect,
	mariadbSchema,
	mariadbSequence,
	mariadbTable,
	MariaDbVectorIndex,
	mariadbView,
	nextval,
	oldValue,
	parseMariaDbVersion,
	QueryBuilder,
	serial,
	setval,
	snakeCase,
	text,
	timestamp,
	uuid,
	varchar,
	vecDistance,
	vecDistanceCosine,
	vecDistanceEuclidean,
	vector,
	vectorIndex,
} from 'drizzle-orm/mariadb-core';
import { migrate } from 'drizzle-orm/mariadb/migrator';
import * as mariadb from 'mariadb';
import { Readable } from 'node:stream';
import { describe, expect, vi } from 'vitest';
import { mariadbConnectionString, mariadbInitSqlOption, mariadbTest as test } from '../mysql/instrumentation';
import { tests } from '../mysql/mysql-common';
import { createOrdersTable, createUserTable, usersMigratorTable } from '../mysql/schema2';
import { allTypesWithReplacementsSkips, allTypesWithReplacementsTests } from '../mysql/unsupported-types';

const skips = new Set([
	...allTypesWithReplacementsSkips,
	// A result nothing maps comes in the connector's own format, not as mysql2's `[result, fields]`:
	// 'statements resolve to the result of the connector' and the three tests after it
	'delete with returning all fields',
	'delete with returning partial',
	'insert+update+delete returning sql',
	'insert many with returning',
	'insert via db.execute + select via db.execute',
	'insert via db.execute w/ query builder',
	'update with returning all fields + partial',
	'update with returning partial',
	'transaction',
	'transaction with options (set isolationLevel)',
	'mySchema :: delete returning sql',
	'mySchema :: delete with returning all fields',
	'mySchema :: insert returning sql',
	'mySchema :: update with returning partial',
	// MariaDB has no lateral joins: 'lateral joins are refused'
	'left join (lateral)',
	'inner join (lateral)',
	'cross join (lateral)',
	'Mappers - JsonObject: joined subquery',
	'Mappers - JsonObject: joined subquery - Jit mappers',
	// A shared lock is `lock in share mode`: 'select for ...: locking clauses of MariaDB'
	'select for ...',
	// Needs MariaDB 12.3.1: 'with ... update and with ... delete need MariaDB 12.3.1'
	'with ... delete',
	'with ... update',
]);

const dialectOf = (db: unknown) => (db as { dialect: MariaDbDialect }).dialect;

/** The database of the test as what it is: the fixture, shared with MySQL, types it as a MySQL database */
const mariadbOf = (db: unknown) => db as MariaDbDriverDatabase;

const one = (db: { select: (fields: any) => any }): Promise<{ one: number }[]> =>
	db.select({ one: sql<number>`1` }).from(sql`dual`);

/** Options of a connection to a database of the test server, without its init SQL */
const connectionConfig = (database?: string): mariadb.ConnectionConfig => {
	const url = new URL(mariadbConnectionString());
	return {
		host: url.hostname,
		port: Number(url.port),
		user: url.username,
		password: url.password,
		database: database ?? url.pathname.slice(1),
	};
};

/** A pool of one connection, and a second connection to kill that one with */
const poolOfOne = async () => {
	const admin = await mariadb.createConnection(mariadbConnectionString());
	const pool = mariadb.createPool(mariadbConnectionString('connectionLimit=1', mariadbInitSqlOption));
	return {
		db: drizzle({ client: pool }),
		kill: async (connectionId: unknown) => {
			await admin.query(`kill ${Number(connectionId)}`);
			await new Promise((resolve) => setTimeout(resolve, 200));
		},
		close: async () => {
			await pool.end();
			await admin.end();
		},
	};
};

// Bring the server up with `bash compose/dockers.sh up mariadb` and export MARIADB_CONNECTION_STRING
describe.skipIf(!process.env['MARIADB_CONNECTION_STRING'])('mariadb', () => {
	tests(test, skips);
	allTypesWithReplacementsTests(test, { float: 1.0486 });

	test('statements resolve to the result of the connector', async ({ db, push }) => {
		const users = createUserTable('mdb_users_1');
		await push({ users });

		expect(await db.insert(users).values([{ name: 'John' }, { name: 'Jane' }]))
			.toMatchObject({ affectedRows: 2, insertId: 1n });
		expect(await db.update(users).set({ name: 'Jack' }).where(eq(users.name, 'John')))
			.toMatchObject({ affectedRows: 1 });
		expect(await db.delete(users)).toMatchObject({ affectedRows: 2 });
	});

	test('db.execute resolves to the result of the connector', async ({ db, push }) => {
		const users = createUserTable('mdb_users_2');
		await push({ users });

		const inserted = await db.execute(
			sql`insert into ${users} (${sql.identifier(users.name.name)}) values (${'John'})`,
		);
		expect(inserted).toMatchObject({ affectedRows: 1, insertId: 1n });

		// Rows as the connector decodes them: `serial` is a `bigint`
		const rows = await db.execute(sql`select id, name from ${users}`) as unknown as Record<string, unknown>[] & {
			meta: unknown[];
		};
		expect([...rows]).toEqual([{ id: 1n, name: 'John' }]);
		expect(rows.meta).toHaveLength(2);

		expect(await db.execute(db.insert(users).values({ name: 'Jane' }))).toMatchObject({ affectedRows: 1 });
	});

	test('transaction', async ({ db, push }) => {
		const users = mariadbTable('mdb_users_transactions', {
			id: serial('id').primaryKey(),
			balance: int('balance').notNull(),
		});
		const products = mariadbTable('mdb_products_transactions', {
			id: serial('id').primaryKey(),
			price: int('price').notNull(),
			stock: int('stock').notNull(),
		});
		await push({ users, products });

		const userId = Number((await db.insert(users).values({ balance: 100 })).insertId);
		const user = await db.select().from(users).where(eq(users.id, userId)).then((rows) => rows[0]!);
		const productId = Number((await db.insert(products).values({ price: 10, stock: 10 })).insertId);
		const product = await db.select().from(products).where(eq(products.id, productId)).then((rows) => rows[0]!);

		await db.transaction(async (tx) => {
			await tx.update(users).set({ balance: user.balance - product.price }).where(eq(users.id, user.id));
			await tx.update(products).set({ stock: product.stock - 1 }).where(eq(products.id, product.id));
		});
		expect(await db.select().from(users)).toEqual([{ id: 1, balance: 90 }]);

		await db.transaction(async (tx) => {
			await tx.update(users).set({ balance: 0 }).where(eq(users.id, user.id));
		}, { isolationLevel: 'serializable', accessMode: 'read write' });
		expect(await db.select().from(users)).toEqual([{ id: 1, balance: 0 }]);
	});

	test('transaction: its statements are sent in order, logged, and fail as queries do', async () => {
		const queries: string[] = [];
		const pool = mariadb.createPool(mariadbConnectionString(mariadbInitSqlOption));
		const db = drizzle({ client: pool, logger: { logQuery: (query) => queries.push(query) } });
		const logged = () => queries.splice(0);
		try {
			// `set transaction` is for the next transaction: the server refuses it once the transaction has begun
			await db.transaction(async (tx) => {
				await tx.execute(sql`select 1`);
				await tx.transaction(async (nested) => {
					await nested.execute(sql`select 2`);
				});
			}, { isolationLevel: 'serializable' });
			expect(logged()).toStrictEqual([
				'set transaction isolation level serializable',
				'begin',
				'select 1',
				'savepoint sp1',
				'select 2',
				'release savepoint sp1',
				'commit',
			]);

			await db.transaction(async () => {}, {
				isolationLevel: 'read committed',
				accessMode: 'read only',
				withConsistentSnapshot: true,
			});
			expect(logged()).toStrictEqual([
				'set transaction isolation level read committed',
				'start transaction with consistent snapshot, read only',
				'commit',
			]);

			await expect(db.transaction(async (tx) => {
				await tx.transaction(async () => {
					throw new Error('inner');
				});
			})).rejects.toThrow('inner');
			expect(logged()).toStrictEqual(['begin', 'savepoint sp1', 'rollback to savepoint sp1', 'rollback']);

			// A statement the server refuses is the error of a query
			await expect(db.transaction(async () => {}, { isolationLevel: 'snapshot' as 'serializable' })).rejects
				.toMatchObject({ query: 'set transaction isolation level snapshot', cause: { code: 'ER_PARSE_ERROR' } });
			expect(logged()).toStrictEqual(['set transaction isolation level snapshot', 'begin', 'rollback']);
			expect(await one(db)).toEqual([{ one: 1 }]);
		} finally {
			await pool.end();
		}
	});

	test('transaction: what opens it is sent with its first statement', async () => {
		const textOf = (query: string | { sql: string }) => typeof query === 'string' ? query : query.sql;

		// The first statement is given to the connector before `begin` is answered, and so for a savepoint
		const connection = await mariadb.createConnection(mariadbConnectionString(mariadbInitSqlOption));
		const events: string[] = [];
		const query = connection.query.bind(connection) as (query: unknown, values?: unknown) => Promise<unknown>;
		connection.query = ((statement: string | { sql: string }, values?: unknown) => {
			events.push(`sent: ${textOf(statement)}`);
			return query(statement, values).finally(() => events.push(`answered: ${textOf(statement)}`));
		}) as typeof connection.query;
		try {
			const db = drizzle({ client: connection });
			await one(db);
			events.length = 0;

			await db.transaction(async (tx) => {
				await tx.execute(sql`select 1`);
				await tx.transaction(async (nested) => {
					await nested.execute(sql`select 2`);
				});
			});
			expect(events).toStrictEqual([
				'sent: begin',
				'sent: select 1',
				'answered: begin',
				'answered: select 1',
				'sent: savepoint sp1',
				'sent: select 2',
				'answered: savepoint sp1',
				'answered: select 2',
				'sent: release savepoint sp1',
				'answered: release savepoint sp1',
				'sent: commit',
				'answered: commit',
			]);
		} finally {
			await connection.end();
		}

		// A statement that opens nothing is the error of the transaction, whatever ran or failed behind it
		const refusing = (refused: string) => {
			const sent: string[] = [];
			const release = vi.fn(async () => {});
			const client = {
				getConnection: async () => ({
					release,
					query: async (statement: string | { sql: string }) => {
						const text = textOf(statement);
						sent.push(text);
						if (text === refused || refused === 'all') throw new Error(`refused: ${text}`);
						return [];
					},
				}),
			};
			return { sent, release, db: drizzle({ client: client as unknown as mariadb.Pool, serverVersion: '11.8.2' }) };
		};

		const lost = refusing('all');
		await expect(lost.db.transaction(async (tx) => {
			await tx.execute(sql`select 1`);
		})).rejects.toMatchObject({ query: 'begin', cause: { message: 'refused: begin' } });
		expect(lost.sent).toStrictEqual(['begin', 'select 1', 'rollback']);
		expect(lost.release).toHaveBeenCalledTimes(1);

		const notBegun = refusing('begin');
		await expect(notBegun.db.transaction(async () => 'done')).rejects.toMatchObject({ query: 'begin' });
		expect(notBegun.sent).toStrictEqual(['begin', 'rollback']);
		expect(notBegun.release).toHaveBeenCalledTimes(1);

		const notSaved = refusing('savepoint sp1');
		await expect(notSaved.db.transaction(async (tx) => {
			await tx.transaction(async (nested) => {
				await nested.execute(sql`select 2`);
			});
		})).rejects.toMatchObject({ query: 'savepoint sp1' });
		expect(notSaved.sent).toStrictEqual([
			'begin',
			'savepoint sp1',
			'select 2',
			'rollback to savepoint sp1',
			'rollback',
		]);
		expect(notSaved.release).toHaveBeenCalledTimes(1);
	});

	test('$returningId reads the rows the server inserted', async ({ db, push, client }) => {
		const users = mariadbTable('mdb_returning_1', {
			id: serial('id').primaryKey(),
			name: varchar('name', { length: 32 }).notNull().unique(),
		});
		await push({ users });

		const query = db.insert(users).values({ name: 'John' }).$returningId();
		expect(query.toSQL().sql).toMatch(/ returning `id`$/);
		expect(await query).toStrictEqual([{ id: 1 }]);
		expect(await db.insert(users).values([{ name: 'Jane' }, { name: 'Jack' }]).$returningId())
			.toStrictEqual([{ id: 2 }, { id: 3 }]);

		// Only the row that was inserted, with its own id
		const ignored = await db.insert(users).ignore().values([{ name: 'John' }, { name: 'Jill' }]).$returningId();
		expect(ignored).toStrictEqual(await db.select({ id: users.id }).from(users).where(eq(users.name, 'Jill')));

		// Ids are not deduced from the first one: here they are 10 apart, as on a Galera cluster
		await client.query('set session auto_increment_increment = 10');
		try {
			const ids = await db.insert(users).values([{ name: 'a' }, { name: 'b' }, { name: 'c' }]).$returningId();
			expect(ids[1]!.id - ids[0]!.id).toBe(10);
			expect(ids).toStrictEqual(
				await db.select({ id: users.id }).from(users).where(gt(users.id, ignored[0]!.id)).orderBy(users.id),
			);
		} finally {
			await client.query('set session auto_increment_increment = 1');
		}
	});

	test('$returningId: primary key from $defaultFn', async ({ db, push }) => {
		const keys = ['ao865jf3mcmkfkk8o5ri495z', 'dyqs529eom0iczo2efxzbcut'];
		let next = 0;
		const users = mariadbTable('mdb_returning_2', {
			id: varchar('id', { length: 32 }).primaryKey().$defaultFn(() => keys[next++]!),
			name: text('name').notNull(),
		});
		await push({ users });

		expect(await db.insert(users).values([{ name: 'John' }, { name: 'Jane' }]).$returningId())
			.toStrictEqual([{ id: keys[0] }, { id: keys[1] }]);
	});

	test('$returningId decodes the ids as their columns are read', async ({ db: mysqlDb, client }) => {
		const db = mariadbOf(mysqlDb);
		const events = mariadbTable('mdb_returning_ids_1', {
			id: bigint('id', { mode: 'bigint', unsigned: true }).autoincrement().primaryKey(),
			name: varchar('name', { length: 32 }).notNull(),
		});
		const labels = mariadbTable('mdb_returning_ids_2', {
			id: bigint('id', { mode: 'string', unsigned: true }).autoincrement().primaryKey(),
			name: varchar('name', { length: 32 }).notNull(),
		});
		let nextFlags = 5;
		const devices = mariadbTable('mdb_returning_ids_3', (t) => ({
			flags: t.bit('flags', { length: 8 }).primaryKey().$defaultFn(() => (nextFlags++).toString(2).padStart(8, '0')),
			name: t.varchar('name', { length: 32 }).notNull(),
		}));
		const tokens = mariadbTable('mdb_returning_ids_4', {
			token: binary('token', { length: 4 }).primaryKey().$defaultFn(() => 'abcd'),
			name: varchar('name', { length: 32 }).notNull(),
		});
		// Not generated: no id to return
		const plain = mariadbTable('mdb_returning_ids_5', { id: int('id').primaryKey() });

		for (const name of ['mdb_returning_ids_1', 'mdb_returning_ids_2']) {
			await client.query(
				`create table ${name} (id bigint unsigned auto_increment primary key, name varchar(32) not null) `
					+ 'auto_increment = 9007199254740993',
			);
		}
		await client.query('create table mdb_returning_ids_3 (flags bit(8) primary key, name varchar(32) not null)');
		await client.query('create table mdb_returning_ids_4 (token binary(4) primary key, name varchar(32) not null)');
		await client.query('create table mdb_returning_ids_5 (id int primary key)');

		// Past the safe integers, where the id deduced from an OK packet is no longer exact
		expect(await db.insert(events).values([{ name: 'a' }, { name: 'b' }]).$returningId())
			.toStrictEqual([{ id: 9007199254740993n }, { id: 9007199254740994n }]);
		expect(await db.insert(labels).values({ name: 'a' }).$returningId()).toStrictEqual([{ id: '9007199254740993' }]);
		expect(await db.insert(devices).values([{ name: 'a' }, { name: 'b' }]).$returningId())
			.toStrictEqual([{ flags: '00000101' }, { flags: '00000110' }]);
		expect(await db.insert(tokens).values({ name: 'a' }).$returningId()).toStrictEqual([{ token: 'abcd' }]);
		expect(await db.insert(plain).values({ id: 1 }).$returningId()).toStrictEqual([]);

		// In the binary protocol, and read one by one
		expect(
			await db.insert(events).values({ name: sql.placeholder('name') }).$returningId().prepare().execute({ name: 'c' }),
		)
			.toStrictEqual([{ id: 9007199254740995n }]);
		const streamed: { id: bigint }[] = [];
		for await (const row of db.insert(events).values([{ name: 'd' }, { name: 'e' }]).$returningId().iterator()) {
			streamed.push(row);
		}
		expect(streamed).toStrictEqual([{ id: 9007199254740996n }, { id: 9007199254740997n }]);
	});

	const createCarsTable = (name: string) =>
		mariadbTable(name, {
			id: serial('id').primaryKey(),
			brand: varchar('brand', { length: 32 }).notNull().unique(),
			price: decimal('price', { precision: 10, scale: 2 }).notNull().default('0.00'),
			sold: boolean('sold').notNull().default(false),
			tags: json('tags').$type<string[]>(),
		});

	test('insert ... returning', async ({ db: mysqlDb, push }) => {
		const db = mariadbOf(mysqlDb);
		const cars = createCarsTable('mdb_returning_3');
		await push({ cars });

		expect(
			await db.insert(cars).values([{ brand: 'BMW', price: '10.50', tags: ['a', 'b'] }, { brand: 'Audi' }]).returning(),
		)
			.toStrictEqual([
				{ id: 1, brand: 'BMW', price: '10.50', sold: false, tags: ['a', 'b'] },
				{ id: 2, brand: 'Audi', price: '0.00', sold: false, tags: null },
			]);
		expect(
			await db.insert(cars).values({ brand: 'Fiat' }).returning({
				id: cars.id,
				upper: sql<string>`upper(${cars.brand})`,
			}),
		).toStrictEqual([{ id: 3, upper: 'FIAT' }]);

		// The rows are the ones the statement wrote: the updated one too, the ignored one not
		expect(
			await db.insert(cars).values([{ brand: 'BMW', sold: true }, { brand: 'Kia' }])
				.onDuplicateKeyUpdate({ set: { price: '99.00' } })
				.returning({ brand: cars.brand, price: cars.price, sold: cars.sold }),
		).toStrictEqual([{ brand: 'BMW', price: '99.00', sold: false }, { brand: 'Kia', price: '0.00', sold: false }]);
		expect(
			await db.insert(cars).ignore().values([{ brand: 'Kia' }, { brand: 'Seat' }]).returning({ brand: cars.brand }),
		)
			.toStrictEqual([{ brand: 'Seat' }]);

		// `returning()` goes before `onDuplicateKeyUpdate()` as well as after it. `$returningId()` goes with neither
		const upsert = db.insert(cars).values([{ brand: 'BMW' }, { brand: 'Volvo' }])
			.returning({ brand: cars.brand, price: cars.price })
			.onDuplicateKeyUpdate({ set: { price: '55.00' } });
		expect(upsert.toSQL().sql).toMatch(/ on duplicate key update `price` = \? returning `brand`, `price`$/);
		expect(await upsert).toStrictEqual([{ brand: 'BMW', price: '55.00' }, { brand: 'Volvo', price: '0.00' }]);
		const refused = /`\$returningId` cannot be used with `onDuplicateKeyUpdate`: use `returning`/;
		const insert = () => db.insert(cars).values({ brand: 'BMW' }).$dynamic();
		expect(() => insert().$returningId().onDuplicateKeyUpdate({ set: { sold: true } })).toThrow(refused);
		expect(() => insert().onDuplicateKeyUpdate({ set: { sold: true } }).$returningId()).toThrow(refused);

		// Every column of the table, as each database decodes them: the fields are ordered once for each
		const jit = drizzle({ client: (db as unknown as { $client: mariadb.Pool }).$client, jit: true });
		for (const database of [jit, db, jit]) {
			const [car] = await database.insert(cars).values({ brand: `Tesla ${await database.$count(cars)}`, tags: ['x'] })
				.returning();
			expect(car).toStrictEqual({ id: car!.id, brand: car!.brand, price: '0.00', sold: false, tags: ['x'] });
			expect(await database.delete(cars).where(eq(cars.id, car!.id)).returning()).toStrictEqual([car]);
		}

		// A clause has a field, in every statement
		const noField = /`returning\(\)` needs at least one field/;
		expect(() => db.insert(cars).values({ brand: 'x' }).returning({})).toThrow(noField);
		expect(() => db.update(cars).set({ sold: true }).returning({})).toThrow(noField);
		expect(() => db.delete(cars).returning({})).toThrow(noField);

		const prepared = db.insert(cars).values({ brand: sql.placeholder('brand') }).returning({ brand: cars.brand })
			.prepare();
		expect(await prepared.execute({ brand: 'Opel' })).toStrictEqual([{ brand: 'Opel' }]);
		expect(await prepared.execute({ brand: 'Saab' })).toStrictEqual([{ brand: 'Saab' }]);

		expect(
			await db.transaction((tx) => tx.insert(cars).values({ brand: 'Lada' }).returning({ brand: cars.brand })),
		).toStrictEqual([{ brand: 'Lada' }]);

		// The rows can be read one by one
		const streamed: { brand: string }[] = [];
		const stream = db.insert(cars).values([{ brand: 'Mini' }, { brand: 'Smart' }]).returning({ brand: cars.brand });
		for await (const row of stream.iterator()) streamed.push(row);
		expect(streamed).toStrictEqual([{ brand: 'Mini' }, { brand: 'Smart' }]);

		// The clause closes the statement, before its comment
		expect(db.insert(cars).values({ brand: 'x' }).returning({ id: cars.id }).comment({ app: 'test' }).toSQL().sql)
			.toBe(
				"insert into `mdb_returning_3` (`id`, `brand`, `price`, `sold`, `tags`) values (default, ?, default, default, default) returning `id` /*app='test'*/",
			);
	});

	test('delete ... returning', async ({ db: mysqlDb, push }) => {
		const db = mariadbOf(mysqlDb);
		const cars = createCarsTable('mdb_returning_4');
		await push({ cars });
		await db.insert(cars).values([{ brand: 'BMW', tags: ['a'] }, { brand: 'Audi' }, { brand: 'Fiat' }, {
			brand: 'Kia',
		}]);

		expect(await db.delete(cars).where(eq(cars.brand, 'BMW')).returning())
			.toStrictEqual([{ id: 1, brand: 'BMW', price: '0.00', sold: false, tags: ['a'] }]);
		expect(await db.delete(cars).orderBy(desc(cars.id)).limit(1).returning({ id: cars.id, brand: cars.brand }))
			.toStrictEqual([{ id: 4, brand: 'Kia' }]);
		expect(await db.delete(cars).where(eq(cars.brand, 'none')).returning()).toStrictEqual([]);

		const prepared = db.delete(cars).where(eq(cars.id, sql.placeholder('id'))).returning({ brand: cars.brand })
			.prepare();
		expect(await prepared.execute({ id: 2 })).toStrictEqual([{ brand: 'Audi' }]);
		expect(await prepared.execute({ id: 2 })).toStrictEqual([]);

		expect(db.delete(cars).where(eq(cars.id, 3)).returning({ id: cars.id }).toSQL())
			.toMatchObject({ sql: 'delete from `mdb_returning_4` where `mdb_returning_4`.`id` = ? returning `id`' });
		expect(await db.select({ brand: cars.brand }).from(cars)).toStrictEqual([{ brand: 'Fiat' }]);
	});

	test('update ... returning needs MariaDB 13.0.1', async ({ db: mysqlDb, push, client }) => {
		const db = mariadbOf(mysqlDb);
		const cars = createCarsTable('mdb_returning_5');
		await push({ cars });
		await db.insert(cars).values([{ brand: 'BMW', price: '10.00' }, { brand: 'Audi', price: '20.00' }]);

		const sell = () => db.update(cars).set({ sold: true }).where(eq(cars.brand, 'BMW')).returning();

		// What the server itself does is what the dialect has to know about its version
		const serverSupportsIt = await client.query('update mdb_returning_5 set sold = sold returning id')
			.then(() => true, () => false);
		expect(dialectOf(db).supports('updateReturning')).toBe(serverSupportsIt);

		if (!serverSupportsIt) {
			const message =
				/`update \.\.\. returning` requires MariaDB 13\.0\.1 or later, the server version is \d+\.\d+\.\d+$/;
			expect(() => sell().toSQL()).toThrow(message);
			await expect((async () => await sell())()).rejects.toThrow(message);
			// Without the clause, the update is the one of every version
			expect(await db.update(cars).set({ sold: true }).where(eq(cars.brand, 'BMW'))).toMatchObject({ affectedRows: 1 });
			return;
		}

		expect(await sell()).toStrictEqual([{ id: 1, brand: 'BMW', price: '10.00', sold: true, tags: null }]);
		expect(
			await db.update(cars).set({ price: sql`${cars.price} * 2` }).orderBy(cars.id).limit(2).returning({
				id: cars.id,
				before: oldValue(cars.price),
				after: cars.price,
			}),
		).toStrictEqual([{ id: 1, before: '10.00', after: '20.00' }, { id: 2, before: '20.00', after: '40.00' }]);
		expect(await db.update(cars).set({ sold: false }).where(eq(cars.brand, 'none')).returning()).toStrictEqual([]);

		const prepared = db.update(cars).set({ tags: ['x'] }).where(eq(cars.id, sql.placeholder('id')))
			.returning({ before: oldValue(cars.tags), after: cars.tags }).prepare();
		expect(await prepared.execute({ id: 2 })).toStrictEqual([{ before: null, after: ['x'] }]);
	});

	test('lateral joins are refused', async ({ db }) => {
		const users = createUserTable('mdb_users_3');
		const sq = db.select().from(users).as('sq');
		const message = 'MariaDB does not support lateral joins';

		for (const join of ['leftJoinLateral', 'innerJoinLateral', 'crossJoinLateral'] as const) {
			const query = (db.select().from(users)[join] as (...args: unknown[]) => any)(sq, sql`true`);
			expect(() => query.toSQL()).toThrow(message);
			await expect((async () => await query)()).rejects.toThrow(message);
		}

		// In a query built without the database's own select builder too
		expect(() => db.$with('lateral').as((qb) => qb.select().from(users).crossJoinLateral(sq))).toThrow(message);
	});

	test('select for ...: locking clauses of MariaDB', async ({ db, push }) => {
		const users = createUserTable('mdb_users_4');
		await push({ users });

		const update = db.select().from(users).for('update');
		const share = db.select().from(users).for('share');
		const shareSkipLocked = db.select().from(users).for('share', { skipLocked: true });
		const updateNoWait = db.select().from(users).for('update', { noWait: true });

		expect(update.toSQL().sql).toMatch(/ for update$/);
		expect(share.toSQL().sql).toMatch(/ lock in share mode$/);
		expect(shareSkipLocked.toSQL().sql).toMatch(/ lock in share mode skip locked$/);
		expect(updateNoWait.toSQL().sql).toMatch(/ for update nowait$/);

		for (const query of [update, share, shareSkipLocked, updateNoWait]) expect(await query).toEqual([]);
	});

	test('queries built without a database are in the SQL of MariaDB', async ({ db, push }) => {
		const users = createUserTable('mdb_users_6');
		await push({ users });

		const qb = new QueryBuilder();
		expect(qb.select().from(users).for('share').toSQL().sql).toMatch(/ lock in share mode$/);
		expect(() => qb.select().from(users).leftJoinLateral(qb.select().from(users).as('sq'), sql`true`).toSQL())
			.toThrow('MariaDB does not support lateral joins');
		expect(dialectOf(new QueryBuilder({ serverVersion: '12.3.1' }).select().from(users)).serverVersion)
			.toStrictEqual({ major: 12, minor: 3, patch: 1 });

		// A database runs them, and the callbacks of its builders build with its own dialect
		await db.insert(users).values({ name: 'John' });
		expect(await db.select().from(qb.select({ name: users.name }).from(users).as('names')))
			.toStrictEqual([{ name: 'John' }]);
		const copy = db.insert(users).select((qb) => {
			expect(dialectOf(qb.select().from(users))).toBe(dialectOf(db));
			return qb.select().from(users).for('share');
		});
		expect(copy.toSQL().sql).toMatch(/ lock in share mode$/);
	});

	test('views: the callback of as() builds in the SQL of MariaDB', async ({ db, push }) => {
		const users = createUserTable('mdb_users_view');
		await push({ users });
		await db.insert(users).values({ name: 'John' });

		for (
			const view of [
				mariadbView('mdb_view'),
				snakeCase.view('mdb_view'),
				mariadbSchema('drizzle').view('mdb_view'),
			]
		) {
			const names = view.as((qb: QueryBuilder) => qb.select({ name: users.name }).from(users).for('share'));
			const { query } = getViewConfig(names);
			expect(db.select().from(sql`(${query}) v`).toSQL().sql).toMatch(/ lock in share mode\) v$/);
			expect(() =>
				view.as((qb: QueryBuilder) => qb.select().from(users).crossJoinLateral(qb.select().from(users).as('sq')))
			)
				.toThrow('MariaDB does not support lateral joins');
		}

		const names = mariadbView('mdb_view').as((qb) => qb.select({ name: users.name }).from(users));
		await db.execute(sql`create or replace view ${names} as ${getViewConfig(names).query}`);
		try {
			expect(await db.select().from(names)).toStrictEqual([{ name: 'John' }]);
		} finally {
			await db.execute(sql`drop view ${names}`);
		}
	});

	test('with ... update and with ... delete need MariaDB 12.3.1', async ({ db, push, client }) => {
		const orders = createOrdersTable('mdb_orders_1');
		await push({ orders });
		await db.insert(orders).values([
			{ region: 'Europe', product: 'A', amount: 10, quantity: 1 },
			{ region: 'Europe', product: 'B', amount: 30, quantity: 3 },
			{ region: 'US', product: 'A', amount: 50, quantity: 5 },
		]);

		const average = db.$with('average_amount').as(
			db.select({ value: sql`avg(${orders.amount})`.as('value') }).from(orders),
		);
		const aboveAverage = gt(orders.amount, sql`(select * from ${average})`);
		const update = () => db.with(average).update(orders).set({ quantity: 0 }).where(aboveAverage);
		const remove = () => db.with(average).delete(orders).where(aboveAverage);

		// What the server itself does is what the dialect has to know about its version
		const serverSupportsIt = await client
			.query('with a as (select 1 as x) update mdb_orders_1 set quantity = quantity where id in (select x from a)')
			.then(() => true, () => false);
		expect(dialectOf(db).supports('cteInUpdateDelete')).toBe(serverSupportsIt);

		if (!serverSupportsIt) {
			const message = /requires MariaDB 12\.3\.1 or later, the server version is \d+\.\d+\.\d+$/;
			expect(() => update().toSQL()).toThrow(message);
			expect(() => remove().toSQL()).toThrow(message);
			await expect((async () => await update())()).rejects.toThrow(message);
			return;
		}

		await update();
		expect(await db.select({ id: orders.id, quantity: orders.quantity }).from(orders).orderBy(orders.id))
			.toEqual([{ id: 1, quantity: 1 }, { id: 2, quantity: 3 }, { id: 3, quantity: 0 }]);
		await remove();
		expect(await db.select({ id: orders.id }).from(orders).orderBy(orders.id)).toEqual([{ id: 1 }, { id: 2 }]);
	});

	test('server version: known at once for a connection, on first query for a pool', async ({ db }) => {
		const rows = await db.execute(sql`select version() as version`) as unknown as { version: string }[];
		const serverVersion = parseMariaDbVersion(rows[0]!.version);

		// The fixture's client is a connection
		expect(dialectOf(db).serverVersion).toEqual(serverVersion);

		const pool = mariadb.createPool(mariadbConnectionString(mariadbInitSqlOption));
		try {
			const pooled = drizzle({ client: pool });
			expect(dialectOf(pooled).isServerVersionKnown).toBe(false);
			expect(await one(pooled)).toEqual([{ one: 1 }]);
			expect(dialectOf(pooled).isServerVersionKnown).toBe(true);
			expect(dialectOf(pooled).serverVersion).toEqual(serverVersion);

			// A configured version is used as it is, whatever the server is
			const configured = drizzle({ client: pool, serverVersion: '10.11.2' });
			expect(dialectOf(configured).isServerVersionKnown).toBe(true);
			await one(configured);
			expect(dialectOf(configured).serverVersion).toEqual({ major: 10, minor: 11, patch: 2 });
			expect(dialectOf(drizzle({ client: pool, serverVersion: '99.0.0' })).supports('cteInUpdateDelete')).toBe(true);
		} finally {
			await pool.end();
		}
	});

	test.skipIf(!process.env['MYSQL_CONNECTION_STRING'])('a MySQL server is refused', async () => {
		const url = new URL(process.env['MYSQL_CONNECTION_STRING']!.replace(/^mysql:/, 'mariadb:'));
		url.searchParams.set('allowPublicKeyRetrieval', 'true');
		const pool = mariadb.createPool(url.href);
		try {
			await expect(one(drizzle({ client: pool }))).rejects.toThrow(
				/^drizzle-orm\/mariadb needs a MariaDB server, this one reports ".+": use drizzle-orm\/mysql2 for MySQL$/,
			);
		} finally {
			await pool.end();
		}
	});

	test('a pool that gives no connection fails a query as every failed query', async () => {
		const pool = mariadb.createPool({ ...connectionConfig(), port: 1, acquireTimeout: 300, connectTimeout: 300 });
		try {
			const db = drizzle({ client: pool });
			// The version of the server could not be read: the query is what fails, and the next one asks again
			await expect(one(db)).rejects.toThrow(DrizzleQueryError);
			await expect(one(db)).rejects.toThrow(DrizzleQueryError);
			await expect(db.execute(sql`select 1`)).rejects.toThrow(DrizzleQueryError);
		} finally {
			await pool.end();
		}
	});

	test('pools drizzle creates raise group_concat_max_len, next to the init SQL they are given', async () => {
		const isRaised = sql`select @@group_concat_max_len = @@max_allowed_packet as raised, @mdb_own as own`;

		const fromUrl = drizzle(mariadbConnectionString());
		try {
			expect(await fromUrl.execute(isRaised)).toMatchObject([{ raised: 1, own: null }]);
		} finally {
			await fromUrl.$client.end();
		}

		for (const initSql of ['set @mdb_own = 7', ['set @mdb_own = 6', 'set @mdb_own = @mdb_own + 1']]) {
			const fromConfig = drizzle({ connection: { ...connectionConfig(), initSql } });
			try {
				expect(await fromConfig.execute(isRaised)).toMatchObject([{ raised: 1, own: 7n }]);
			} finally {
				await fromConfig.$client.end();
			}
		}

		// A connection string holds one statement: its own is kept, and the limit that is not raised is warned about
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const ownInitSql = drizzle(mariadbConnectionString(`initSql=${encodeURIComponent('set @mdb_own = 7')}`));
		try {
			await one(ownInitSql);
			expect(warn).toHaveBeenCalledTimes(1);
			expect(warn.mock.calls[0]![0]).toContain('group_concat_max_len');
			expect(await ownInitSql.execute(isRaised)).toMatchObject([{ raised: 0, own: 7n }]);
		} finally {
			warn.mockRestore();
			await ownInitSql.$client.end();
		}
	});

	test('a client without the init SQL is warned about once', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const plain = mariadb.createPool(mariadbConnectionString());
		const prepared = mariadb.createPool(mariadbConnectionString(mariadbInitSqlOption));
		try {
			const db = drizzle({ client: plain });
			await one(db);
			await one(db);
			expect(warn).toHaveBeenCalledTimes(1);
			expect(warn.mock.calls[0]![0]).toContain(`Add "${mariadbInitSql}" to the \`initSql\` option`);

			await one(drizzle({ client: prepared }));
			expect(warn).toHaveBeenCalledTimes(1);
		} finally {
			warn.mockRestore();
			await plain.end();
			await prepared.end();
		}
	});

	test('uuid, inet4 and inet6 columns', async ({ client }) => {
		const hosts = mariadbTable('mdb_hosts', (t) => ({
			id: t.uuid('id').primaryKey(),
			name: t.varchar('name', { length: 32 }).notNull(),
		}));
		const addresses = mariadbTable('mdb_addresses', {
			id: serial('id').primaryKey(),
			hostId: uuid('host_id').notNull(),
			v4: inet4('v4'),
			v6: inet6('v6'),
		});
		const relations = defineRelations({ hosts, addresses }, (r) => ({
			hosts: { addresses: r.many.addresses({ from: r.hosts.id, to: r.addresses.hostId }) },
		}));
		expect([hosts.id, addresses.v4, addresses.v6].map((column) => column.getSQLType()))
			.toStrictEqual(['uuid', 'inet4', 'inet6']);

		await client.query('create table mdb_hosts (id uuid primary key, name varchar(32) not null)');
		await client.query('create table mdb_addresses (id serial primary key, host_id uuid not null, v4 inet4, v6 inet6)');

		const db = drizzle({ connection: connectionConfig(client.database), relations });
		try {
			// Whatever the form written, the server returns one form
			const id = '550e8400-e29b-41d4-a716-446655440000';
			expect(
				await db.insert(hosts).values({ id: '550E8400E29B41D4A716446655440000', name: 'gateway' }).returning(),
			).toStrictEqual([{ id, name: 'gateway' }]);
			await db.insert(addresses).values([
				{ hostId: id, v4: '192.168.1.10', v6: '2001:DB8:0:0:0:FF00:42:8329' },
				{ hostId: id.toUpperCase() },
			]);

			const rows = [
				{ id: 1, hostId: id, v4: '192.168.1.10', v6: '2001:db8::ff00:42:8329' },
				{ id: 2, hostId: id, v4: null, v6: null },
			];
			// Text protocol, binary protocol, and inside the JSON of a relational query
			const byHost = db.select().from(addresses).where(eq(addresses.hostId, sql.placeholder('host')))
				.orderBy(addresses.id);
			expect(await byHost.execute({ host: id.toUpperCase() })).toStrictEqual(rows);
			expect(await byHost.prepare().execute({ host: id })).toStrictEqual(rows);
			expect(await db.query.hosts.findMany({ with: { addresses: { orderBy: { id: 'asc' } } } }))
				.toStrictEqual([{ id, name: 'gateway', addresses: rows }]);

			expect(await db.select({ v6: addresses.v6 }).from(addresses).where(eq(addresses.v6, '2001:db8::ff00:42:8329')))
				.toStrictEqual([{ v6: '2001:db8::ff00:42:8329' }]);
		} finally {
			await db.$client.end();
		}
	});

	test('bit and set columns', async ({ client }) => {
		const racks = mariadbTable('mdb_racks', {
			id: serial('id').primaryKey(),
			name: varchar('name', { length: 32 }).notNull(),
		});
		const devices = mariadbTable('mdb_devices', (t) => ({
			id: t.serial('id').primaryKey(),
			rackId: t.bigint('rack_id', { mode: 'number', unsigned: true }).notNull(),
			on: t.bit('on').notNull(),
			flags: t.bit('flags', { length: 12 }),
			mask: t.bit('mask', { length: 64 }),
			roles: t.mariadbSet('roles', ['admin', 'editor', 'viewer']).notNull(),
		}));
		const relations = defineRelations({ racks, devices }, (r) => ({
			racks: { devices: r.many.devices({ from: r.racks.id, to: r.devices.rackId }) },
		}));
		expect([devices.on, devices.flags, devices.mask, devices.roles].map((column) => column.getSQLType()))
			.toStrictEqual(['bit(1)', 'bit(12)', 'bit(64)', "set('admin','editor','viewer')"]);

		await client.query('create table mdb_racks (id serial primary key, name varchar(32) not null)');
		await client.query(
			'create table mdb_devices (id serial primary key, rack_id bigint unsigned not null, `on` bit(1) not null, '
				+ "flags bit(12), mask bit(64), roles set('admin','editor','viewer') not null)",
		);

		const db = drizzle({ connection: connectionConfig(client.database), relations });
		try {
			await db.insert(racks).values({ name: 'A1' });
			// 64 bits with the highest one set: more than a `number` holds
			const high = `1${'0'.repeat(60)}101`;
			const low = `${'0'.repeat(60)}1010`;
			const rows = [
				// The members of a set come back in the order of its declaration
				{ id: 1, rackId: 1, on: '1', flags: '000000000101', mask: high, roles: ['admin', 'viewer'] },
				{ id: 2, rackId: 1, on: '0', flags: null, mask: low, roles: [] },
			];
			expect(
				await db.insert(devices).values([
					{ rackId: 1, on: '1', flags: '000000000101', mask: high, roles: ['viewer', 'admin'] },
					{ rackId: 1, on: '0', mask: low, roles: [] },
				]).returning(),
			).toStrictEqual(rows);

			// Text protocol, binary protocol, and inside the JSON of a relational query
			const all = db.select().from(devices).orderBy(devices.id);
			expect(await all).toStrictEqual(rows);
			expect(await all.prepare().execute()).toStrictEqual(rows);
			expect(await db.query.racks.findMany({ with: { devices: { orderBy: { id: 'asc' } } } }))
				.toStrictEqual([{ id: 1, name: 'A1', devices: rows }]);

			const idsWhere = (where: SQL) => db.select({ id: devices.id }).from(devices).where(where).orderBy(devices.id);
			// A placeholder of a filter takes the value as it is: the column has to be named to convert it
			const prepared = db.select({ id: devices.id }).from(devices)
				.where(eq(devices.mask, sql.param(sql.placeholder('mask'), devices.mask))).prepare();
			expect(await idsWhere(eq(devices.flags, '000000000101'))).toStrictEqual([{ id: 1 }]);
			expect(await idsWhere(eq(devices.on, '0'))).toStrictEqual([{ id: 2 }]);
			expect(await idsWhere(eq(devices.mask, high))).toStrictEqual([{ id: 1 }]);
			expect(await prepared.execute({ mask: high })).toStrictEqual([{ id: 1 }]);
			expect(await prepared.execute({ mask: low })).toStrictEqual([{ id: 2 }]);
			expect(await idsWhere(eq(devices.roles, ['admin', 'viewer']))).toStrictEqual([{ id: 1 }]);
			expect(await idsWhere(eq(devices.roles, []))).toStrictEqual([{ id: 2 }]);
			expect(await idsWhere(sql`find_in_set('viewer', ${devices.roles})`)).toStrictEqual([{ id: 1 }]);

			expect(() => db.insert(devices).values({ rackId: 1, on: '2', roles: [] }).toSQL())
				.toThrow(/expected a string of 0 and 1: "2"/);
		} finally {
			await db.$client.end();
		}
	});

	test('dates are read by the connector in UTC, or from text, to the same values', async ({ client }) => {
		const events = mariadbTable('mdb_events', {
			id: int('id').primaryKey(),
			day: date('day'),
			at: datetime('at', { fsp: 6 }),
			seen: timestamp('seen', { fsp: 3 }),
			atText: datetime('at_text', { mode: 'string', fsp: 6 }),
		});
		const notes = mariadbTable('mdb_event_notes', {
			id: int('id').primaryKey(),
			eventId: int('event_id').notNull(),
			at: datetime('at', { fsp: 3 }).notNull(),
		});
		const relations = defineRelations({ events, notes }, (r) => ({
			events: { notes: r.many.notes({ from: r.events.id, to: r.notes.eventId }) },
			notes: { event: r.one.events({ from: r.notes.eventId, to: r.events.id }) },
		}));
		await client.query(
			'create table mdb_events (id int primary key, day date, at datetime(6), seen timestamp(3) null, '
				+ 'at_text datetime(6))',
		);
		await client.query(
			'create table mdb_event_notes (id int primary key, event_id int not null, at datetime(3) not null)',
		);

		// What a query asks the connector for: `Date` values only when every date of its rows is mapped to one
		const asked: { sql: string; dateStrings?: boolean; utcDates?: boolean }[] = [];
		const recorder = {
			query: async (options: typeof asked[number]) => {
				asked.push(options);
				return [];
			},
		};
		const recorded = drizzle({ client: recorder as unknown as mariadb.Connection, relations, serverVersion: '11.8.2' });
		await recorded.select({ id: events.id, day: events.day, at: events.at, seen: events.seen }).from(events);
		await recorded.select().from(events);
		await recorded.select({ at: events.at, text: sql<string>`at` }).from(events);
		await recorded.select({ id: events.id }).from(events);
		await recorded.select({ at: sql<Date>`max(${events.at})`.mapWith(events.at) }).from(events);
		await recorded.query.notes.findMany({ with: { event: true } });
		await recorded.query.events.findMany({ with: { notes: true } });
		await recorded.select({ at: events.at, json: sql.jsonObject({ at: events.at }) }).from(events);
		await recorded.insert(notes).values({ id: 1, eventId: 1, at: new Date() });
		await recorded.update(notes).set({ eventId: 2 });
		await recorded.delete(notes);
		await recorded.execute(sql`select 1`);
		// Codecs that are not the driver's own are given text
		const textCodecs = {
			...mariadbCodecs,
			datetime: { ...mariadbCodecs.datetime, normalize: (value: string) => new Date(`${value.replace(' ', 'T')}Z`) },
		};
		await drizzle({ client: recorder as unknown as mariadb.Connection, codecs: textCodecs, serverVersion: '11.8.2' })
			.select({ id: events.id, at: events.at }).from(events);
		await drizzle({
			client: recorder as unknown as mariadb.Connection,
			codecs: { ...mariadbCodecs },
			serverVersion: '11.8.2',
		}).select({ id: events.id, at: events.at }).from(events);
		expect(asked.map(({ dateStrings, utcDates }) => ({ dateStrings, utcDates }))).toStrictEqual([
			{ dateStrings: false, utcDates: true },
			// A date read as text, a field with no column behind it, no date at all
			{ dateStrings: true, utcDates: true },
			{ dateStrings: true, utcDates: true },
			{ dateStrings: true, utcDates: true },
			// An expression read as a column, and the table of a relational query: its relations are JSON
			{ dateStrings: false, utcDates: true },
			{ dateStrings: false, utcDates: true },
			{ dateStrings: true, utcDates: true },
			// JSON is text whatever dates are read as
			{ dateStrings: false, utcDates: true },
			// A statement of a builder sends a `Date` in UTC as well. `execute()` is the client's
			{ dateStrings: undefined, utcDates: true },
			{ dateStrings: undefined, utcDates: true },
			{ dateStrings: undefined, utcDates: true },
			{ dateStrings: undefined, utcDates: undefined },
			{ dateStrings: true, utcDates: true },
			{ dateStrings: false, utcDates: true },
		]);

		const db = drizzle({ connection: connectionConfig(client.database), relations });
		try {
			// Connections Drizzle opens are in UTC
			expect(await db.execute(sql`select @@time_zone as tz`)).toStrictEqual([{ tz: '+00:00' }]);

			const at = new Date('2024-02-29T12:34:56.789Z');
			await db.insert(events).values([
				{
					id: 1,
					day: new Date('2024-02-29'),
					at,
					seen: new Date('2024-02-29T23:30:15.042Z'),
					atText: '2024-02-29 12:34:56.789123',
				},
				{ id: 2 },
			]);
			// Zero dates, and a year `Date.UTC()` reads as 1950
			await client.query(
				"insert into mdb_events values (3, '0000-00-00', '0000-00-00 00:00:00', null, '0000-00-00 00:00:00'), "
					+ "(4, '0050-03-04', '0050-03-04 05:06:07.891234', '1970-01-02 00:00:00.5', '0050-03-04 05:06:07.891234')",
			);
			await db.insert(notes).values({ id: 1, eventId: 1, at });

			const rows = [
				{ id: 1, day: new Date('2024-02-29T00:00:00.000Z'), at, seen: new Date('2024-02-29T23:30:15.042Z') },
				{ id: 2, day: null, at: null, seen: null },
				{ id: 3, day: null, at: null, seen: null },
				{
					id: 4,
					day: new Date('0050-03-04T00:00:00.000Z'),
					at: new Date('0050-03-04T05:06:07.891Z'),
					seen: new Date('1970-01-02T00:00:00.500Z'),
				},
			];
			const texts = ['2024-02-29 12:34:56.789123', null, '0000-00-00 00:00:00.000000', '0050-03-04 05:06:07.891234'];
			const withText = rows.map((row, i) => ({ ...row, atText: texts[i] }));

			// Read as `Date` by the connector, in both protocols
			const dates = db.select({ id: events.id, day: events.day, at: events.at, seen: events.seen }).from(events)
				.orderBy(events.id);
			expect(await dates).toStrictEqual(rows);
			expect(await dates.prepare().execute()).toStrictEqual(rows);
			// Read as text next to a date that stays text: every digit of it is kept
			const all = db.select().from(events).orderBy(events.id);
			expect(await all).toStrictEqual(withText);
			expect(await all.prepare().execute()).toStrictEqual(withText);
			// And inside the JSON of a relation
			expect(await db.query.events.findMany({ with: { notes: true }, orderBy: { id: 'asc' } })).toStrictEqual(
				withText.map((row) => ({ ...row, notes: row.id === 1 ? [{ id: 1, eventId: 1, at }] : [] })),
			);
			expect(await db.query.notes.findFirst({ with: { event: true } })).toStrictEqual({
				id: 1,
				eventId: 1,
				at,
				event: withText[0],
			});

			// Next to JSON, where a date is text
			expect(
				await db.select({ id: events.id, at: events.at, json: sql.jsonObject({ at: events.at, day: events.day }) })
					.from(events).where(eq(events.id, 1)),
			).toStrictEqual([{ id: 1, at, json: { at, day: new Date('2024-02-29T00:00:00.000Z') } }]);
			// And by codecs that only take text
			expect(
				await drizzle({ client: db.$client, codecs: textCodecs }).select({ id: events.id, at: events.at }).from(events)
					.where(eq(events.id, 1)),
			).toStrictEqual([{ id: 1, at }]);

			// A `Date` given as it is, to no column, is sent in UTC as well
			const sameAt = db.select({ id: events.id }).from(events).where(sql`${events.at} = ${at}`);
			expect(await sameAt).toStrictEqual([{ id: 1 }]);
			expect(await sameAt.prepare().execute()).toStrictEqual([{ id: 1 }]);
			// And what nothing maps is read in UTC on these connections
			expect(await db.execute(sql`select at from mdb_events where id = 1`)).toStrictEqual([{ at }]);
		} finally {
			await db.$client.end();
		}

		// A connection string, and a time zone that is asked for
		const url = mariadbConnectionString();
		const fromUrl = drizzle(url);
		const localDates = drizzle(`${url}${url.includes('?') ? '&' : '?'}utcDates=false`);
		const local = drizzle({ connection: { ...connectionConfig(client.database), timezone: 'local' } });
		const noon = sql`select cast('2024-02-29 12:34:56.789' as datetime(3)) as at`;
		try {
			expect(await fromUrl.execute(sql`select @@time_zone as tz`)).toStrictEqual([{ tz: '+00:00' }]);
			expect(await fromUrl.execute(noon)).toStrictEqual([{ at: new Date('2024-02-29T12:34:56.789Z') }]);
			// What nothing maps is read as the connection string asks
			expect(await localDates.execute(sql`select @@time_zone as tz`)).toStrictEqual([{ tz: '+00:00' }]);
			// In a time zone that is not UTC, whatever the one of the process is
			const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
			process.env['TZ'] = 'America/New_York';
			try {
				expect(await localDates.execute(noon)).toStrictEqual([{ at: new Date('2024-02-29T17:34:56.789Z') }]);
			} finally {
				process.env['TZ'] = timeZone;
			}
			expect(await local.execute(sql`select @@time_zone = @@global.time_zone as same`)).toStrictEqual([{ same: 1 }]);
			// Rows Drizzle maps are the same there
			expect(await local.select({ at: events.at }).from(events).where(eq(events.id, 1)))
				.toStrictEqual([{ at: new Date('2024-02-29T12:34:56.789Z') }]);
			// And a `Date` a statement is given as it is, is sent in UTC
			const at = new Date('2024-02-29T12:34:56.789Z');
			await local.update(events).set({ day: null }).where(sql`${events.at} = ${at}`);
			expect(await local.select({ id: events.id }).from(events).where(sql`${events.at} = ${at} and day is null`))
				.toStrictEqual([{ id: 1 }]);
			await local.delete(notes).where(sql`${notes.at} = ${at}`);
			expect(await local.$count(notes)).toBe(0);
		} finally {
			await fromUrl.$client.end();
			await localDates.$client.end();
			await local.$client.end();
		}
	});

	test('vector column', async ({ db: mysqlDb, client }) => {
		const documents = mariadbTable('mdb_documents', {
			id: serial('id').primaryKey(),
			title: varchar('title', { length: 32 }).notNull(),
		});
		const chunks = mariadbTable('mdb_chunks', (t) => ({
			id: t.serial('id').primaryKey(),
			documentId: t.bigint('document_id', { mode: 'number', unsigned: true }).notNull(),
			embedding: t.vector('embedding', { dimensions: 3 }).notNull(),
			wide: t.vector('wide', { dimensions: 200 }),
		}));
		const relations = defineRelations({ documents, chunks }, (r) => ({
			documents: { chunks: r.many.chunks({ from: r.documents.id, to: r.chunks.documentId }) },
		}));
		expect([chunks.embedding, chunks.wide].map((column) => column.getSQLType()))
			.toStrictEqual(['vector(3)', 'vector(200)']);

		const created = await client.query(
			'create table mdb_chunks (id serial primary key, document_id bigint unsigned not null, '
				+ 'embedding vector(3) not null, wide vector(200))',
		).then(() => true, () => false);
		expect(created).toBe(isMariaDbVersionAtLeast(dialectOf(mysqlDb).serverVersion, { major: 11, minor: 7, patch: 0 }));
		if (!created) return;
		await client.query('create table mdb_documents (id serial primary key, title varchar(32) not null)');

		const db = drizzle({ connection: connectionConfig(client.database), relations });
		try {
			await db.insert(documents).values({ title: 'manual' });
			// Numbers a 32-bit float holds exactly, and three it does not. A long vector is written another way
			const wide = new Array(200).fill(0).map((_, i) => i / 4 - 10);
			const rows = [
				{ id: 1, documentId: 1, embedding: [1, 2.5, -3], wide },
				{ id: 2, documentId: 1, embedding: [0.1, 0.2, 0.3].map(Math.fround), wide: null },
			];
			expect(
				await db.insert(chunks).values([
					{ documentId: 1, embedding: [1, 2.5, -3], wide },
					{ documentId: 1, embedding: [0.1, 0.2, 0.3] },
				]).returning(),
			).toStrictEqual(rows);

			// Text protocol, binary protocol, and inside the JSON of a relational query: the same numbers
			const all = db.select().from(chunks).orderBy(chunks.id);
			expect(await all).toStrictEqual(rows);
			expect(await all.prepare().execute()).toStrictEqual(rows);
			expect(await db.query.documents.findMany({ with: { chunks: { orderBy: { id: 'asc' } } } }))
				.toStrictEqual([{ id: 1, title: 'manual', chunks: rows }]);

			expect(await db.select({ id: chunks.id }).from(chunks).where(eq(chunks.embedding, [0.1, 0.2, 0.3])))
				.toStrictEqual([{ id: 2 }]);
		} finally {
			await db.$client.end();
		}
	});

	test('vector index and distance functions', async ({ db: mysqlDb, client }) => {
		const db = mariadbOf(mysqlDb);
		const places = mariadbTable('mdb_places', {
			id: serial('id').primaryKey(),
			position: vector('position', { dimensions: 2 }).notNull(),
			previous: vector('previous', { dimensions: 2 }),
		}, (t) => [vectorIndex('mdb_places_position_idx').on(t.position).m(8).distance('cosine')]);

		// The index is one of the indexes of the table, with what a vector index has more
		const [index] = getTableConfig(places).indexes;
		expect(is(index, MariaDbVectorIndex) && index.vector).toStrictEqual({ m: 8, distance: 'cosine' });
		expect(index!.config).toMatchObject({ name: 'mdb_places_position_idx', columns: [places.position] });
		expect(() => (vectorIndex('idx').on(places.position) as any).using('btree')).toThrow(/no `using` clause/);

		const created = await client.query(
			'create table mdb_places (id serial primary key, position vector(2) not null, previous vector(2), '
				+ 'vector index mdb_places_position_idx (position) m=8 distance=cosine)',
		).then(() => true, () => false);
		expect(created).toBe(isMariaDbVersionAtLeast(dialectOf(db).serverVersion, { major: 11, minor: 7, patch: 0 }));
		if (!created) return;

		await db.insert(places).values([
			{ position: [3, 4], previous: [0, 0] },
			{ position: [0, 1] },
			{ position: [-6, -8], previous: [-6, -5] },
		]);

		// The numbers, a placeholder for them, or another column
		const fromOrigin = vecDistanceEuclidean(places.position, [0, 0]);
		expect(await db.select({ id: places.id, distance: fromOrigin }).from(places).orderBy(fromOrigin))
			.toStrictEqual([{ id: 2, distance: 1 }, { id: 1, distance: 5 }, { id: 3, distance: 10 }]);
		const nearest = db.select({ id: places.id }).from(places)
			.orderBy(vecDistanceEuclidean(places.position, sql.placeholder('to'))).limit(1);
		expect(await nearest.execute({ to: [-5, -8] })).toStrictEqual([{ id: 3 }]);
		expect(await nearest.prepare().execute({ to: [3, 3] })).toStrictEqual([{ id: 1 }]);
		expect(
			await db.select({ id: places.id, moved: vecDistanceEuclidean(places.previous, places.position) }).from(places)
				.orderBy(places.id),
		).toStrictEqual([{ id: 1, moved: 5 }, { id: 2, moved: null }, { id: 3, moved: 3 }]);

		// Cosine distance: 0 in the same direction, 2 in the opposite one
		const direction = vecDistanceCosine(places.position, [3, 4]);
		const byDirection = [{ id: 1, distance: 0 }, { id: 2, distance: 0.2 }, { id: 3, distance: 2 }];
		const rounded = (rows: { id: number; distance: number }[]) =>
			rows.map((row) => ({ ...row, distance: Number(row.distance.toFixed(6)) }));
		expect(rounded(await db.select({ id: places.id, distance: direction }).from(places).orderBy(direction)))
			.toStrictEqual(byDirection);

		// `vec_distance` is the measure of the index, the cosine one here
		if (isMariaDbVersionAtLeast(dialectOf(db).serverVersion, { major: 11, minor: 8, patch: 0 })) {
			const indexed = vecDistance(places.position, [3, 4]);
			expect(rounded(await db.select({ id: places.id, distance: indexed }).from(places).orderBy(indexed).limit(3)))
				.toStrictEqual(byDirection);
		}
	});

	test('xmltype column', async ({ db: mysqlDb, client }) => {
		const db = mariadbOf(mysqlDb);
		const feeds = mariadbTable('mdb_feeds', (t) => ({ id: t.serial('id').primaryKey(), body: t.xmltype('body') }));
		expect(feeds.body.getSQLType()).toBe('xmltype');

		const created = await client.query('create table mdb_feeds (id serial primary key, body xmltype)')
			.then(() => true, () => false);
		expect(created).toBe(isMariaDbVersionAtLeast(dialectOf(db).serverVersion, { major: 12, minor: 3, patch: 0 }));
		if (!created) return;

		const rows = [{ id: 1, body: '<feed><title>News</title></feed>' }, { id: 2, body: null }];
		expect(await db.insert(feeds).values([{ body: rows[0]!.body }, {}]).returning()).toStrictEqual(rows);
		const all = db.select().from(feeds).orderBy(feeds.id);
		expect(await all).toStrictEqual(rows);
		expect(await all.prepare().execute()).toStrictEqual(rows);
		expect(
			await db.select({ title: sql<string>`extractvalue(${feeds.body}, '/feed/title')` }).from(feeds)
				.where(eq(feeds.id, 1)),
		).toStrictEqual([{ title: 'News' }]);
	});

	test('sequences', async ({ db: mysqlDb, client }) => {
		const db = mariadbOf(mysqlDb);
		const orderNumbers = mariadbSequence('mdb_order_numbers', { startWith: 1000, increment: 10 });
		const qualified = mariadbSchema(client.database!).sequence('mdb_order_numbers');
		const orders = mariadbTable('mdb_orders', {
			number: bigint('number', { mode: 'number' }).primaryKey(),
			customer: varchar('customer', { length: 32 }).notNull(),
		});
		expect(orderNumbers).toMatchObject({
			seqName: 'mdb_order_numbers',
			seqOptions: { startWith: 1000, increment: 10 },
			schema: undefined,
		});
		expect(qualified.schema).toBe(client.database);

		await client.query('create sequence mdb_order_numbers start with 1000 increment by 10');
		await client.query('create table mdb_orders (number bigint primary key, customer varchar(32) not null)');
		const last = () => db.select({ last: lastval(orderNumbers) }).from(sql`dual`);
		const next = db.select({ number: nextval(qualified) }).from(sql`dual`);

		expect(await last()).toStrictEqual([{ last: null }]);
		expect(await next).toStrictEqual([{ number: 1000 }]);
		expect(await next.prepare().execute()).toStrictEqual([{ number: 1010 }]);
		expect(
			await db.insert(orders).values([
				{ number: nextval(orderNumbers), customer: 'Dan' },
				{ number: nextval(orderNumbers), customer: 'Andrew' },
			]).returning(),
		).toStrictEqual([{ number: 1020, customer: 'Dan' }, { number: 1030, customer: 'Andrew' }]);
		expect(await last()).toStrictEqual([{ last: 1030 }]);

		// Moved forward, not back; with `isUsed: false` the value itself is the next number
		const move = (sequence: typeof orderNumbers, value: number | bigint, options?: { isUsed?: boolean }) =>
			db.select({ at: setval(sequence, value as number, options) }).from(sql`dual`);
		expect(await move(orderNumbers, 2000)).toStrictEqual([{ at: 2000 }]);
		expect(await move(orderNumbers, 1500)).toStrictEqual([{ at: null }]);
		expect(await next).toStrictEqual([{ number: 2010 }]);
		// A value given as a `bigint` is read as one
		expect(await move(qualified, 3000n, { isUsed: false })).toStrictEqual([{ at: 3000n }]);
		expect(await db.select({ number: sql<bigint>`next value for ${orderNumbers}`.mapWith(BigInt) }).from(sql`dual`))
			.toStrictEqual([{ number: 3000n }]);
		expect(() => setval(orderNumbers, 1.5)).toThrow(/takes an integer/);
		// It is written in the SQL: nothing but an integer gets there
		expect(() => setval(orderNumbers, '1); drop table mdb_orders_seq; -- ' as unknown as number))
			.toThrow(/takes an integer/);

		const far = mariadbSequence('mdb_far_numbers');
		await client.query('create sequence mdb_far_numbers maxvalue 9223372036854775806');
		expect(await db.select({ at: setval(far, 9007199254740993n) }).from(sql`dual`))
			.toStrictEqual([{ at: 9007199254740993n }]);
	});

	test('relations: more than 1 MiB is read whole, a result the server cut is an error', async ({ client }) => {
		const users = mariadbTable('mdb_big_users', { id: serial('id').primaryKey(), name: text('name').notNull() });
		const posts = mariadbTable('mdb_big_posts', {
			id: serial('id').primaryKey(),
			userId: bigint('user_id', { mode: 'number', unsigned: true }).notNull(),
			content: text('content').notNull(),
		});
		const relations = defineRelations({ users, posts }, (r) => ({
			users: { posts: r.many.posts({ from: r.users.id, to: r.posts.userId }) },
		}));

		const config = connectionConfig(client.database);
		await client.query('create table mdb_big_users (id serial primary key, name text not null)');
		await client.query(
			'create table mdb_big_posts (id serial primary key, user_id bigint unsigned not null, content text not null)',
		);
		await client.query("insert into mdb_big_users (name) values ('John')");
		// 300 posts of 8 kB: 2.4 MB in one `json_arrayagg()`
		await client.query("insert into mdb_big_posts (user_id, content) select 1, repeat('x', 8000) from seq_1_to_300");

		const db = drizzle({ connection: config, relations });
		try {
			const user = await db.query.users.findFirst({ with: { posts: true } });
			expect(user!.posts).toHaveLength(300);
			expect(user!.posts.every((post) => post.content.length === 8000)).toBe(true);
		} finally {
			await db.$client.end();
		}

		// A client of the user's own that keeps the server's default limit: the query fails, the process goes on
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const pool = mariadb.createPool(config);
		try {
			await expect(drizzle({ client: pool, relations }).query.users.findFirst({ with: { posts: true } })).rejects
				.toMatchObject({ cause: { code: 'ER_PARSING_JSON' } });
			expect(warn).toHaveBeenCalledTimes(1);
		} finally {
			warn.mockRestore();
			await pool.end();
		}
	});

	test('rows are decoded the same in both protocols, whatever the options of the client', async ({ client }) => {
		const types = mariadbTable('mdb_types', {
			id: serial('id').primaryKey(),
			big: bigint('big', { mode: 'bigint' }).notNull(),
			price: decimal('price', { precision: 20, scale: 4 }).notNull(),
			at: datetime('at', { fsp: 3 }).notNull(),
			ok: boolean('ok').notNull(),
			data: json('data').$type<{ a: number[] }>(),
			name: varchar('name', { length: 16 }),
		});
		const row = {
			id: 1,
			big: 9223372036854775807n,
			price: '1234567890123456.7890',
			at: new Date('2025-03-12T01:32:41.623Z'),
			ok: true,
			data: { a: [1, 2] },
			name: null,
		};

		await client.query(
			'create table mdb_types (id serial primary key, big bigint not null, price decimal(20,4) not null, '
				+ 'at datetime(3) not null, ok boolean not null, data json, name varchar(16), '
				+ "tags set('a', 'b', 'c') not null default 'a,c')",
		);

		for (
			const options of [
				{},
				{
					bigIntAsNumber: true,
					decimalAsNumber: true,
					checkNumberRange: true,
					supportBigNumbers: true,
					bigNumberStrings: true,
					dateStrings: true,
					autoJsonMap: false,
					jsonStrings: true,
					setAsString: false,
					rowsAsArray: true,
					metaAsArray: true,
					timezone: '+05:00',
					typeCast: () => 'cast',
				},
			]
		) {
			const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
			const connection = await mariadb.createConnection({
				...connectionConfig(client.database),
				initSql: mariadbInitSql,
				...options,
			});
			try {
				const db = drizzle({ client: connection });
				await db.delete(types);
				await db.insert(types).values(row);

				expect(await db.select().from(types)).toStrictEqual([row]);
				expect(await db.select().from(types).where(eq(types.id, sql.placeholder('id'))).prepare().execute({ id: 1 }))
					.toStrictEqual([row]);
				// No column to tell how to decode these: an integer as a number while it is exact, as text beyond
				expect(
					await db.select({
						count: sql`count(*)`,
						exact: sql`cast(9007199254740991 as unsigned)`,
						beyond: sql`cast(9007199254740993 as unsigned)`,
						sum: sql`sum(${types.price})`,
						json: sql`json_object('id', ${types.id})`,
						set: sql`tags`,
					}).from(types),
				).toStrictEqual([{
					count: 1,
					exact: 9007199254740991,
					beyond: '9007199254740993',
					sum: '1234567890123456.7890',
					json: { id: 1 },
					set: 'a,c',
				}]);
				// The check of `group_concat_max_len` read the numbers of the server, not what the client casts them to
				expect(warn).not.toHaveBeenCalled();
			} finally {
				warn.mockRestore();
				await connection.end();
			}
		}
	});

	test('queries are sent and results read the same, whatever the options of the client', async ({ push, client }) => {
		const users = createUserTable('mdb_users_7');
		await push({ users });

		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const connection = await mariadb.createConnection({
			...connectionConfig(client.database),
			initSql: mariadbInitSql,
			metaAsArray: true,
			namedPlaceholders: true,
			nestTables: true,
			rowsAsArray: true,
		});
		try {
			const db = drizzle({ client: connection });

			// Parameters are positional, and a result is not a pair with its metadata
			expect(await db.insert(users).values([{ name: 'John' }, { name: 'Jane' }])).toMatchObject({ affectedRows: 2 });
			expect(await db.update(users).set({ name: 'Jack' }).where(eq(users.id, 2))).toMatchObject({ affectedRows: 1 });
			expect(await db.execute(sql`delete from ${users} where ${users.id} = ${1}`)).toMatchObject({ affectedRows: 1 });
			expect(await db.insert(users).values({ name: 'Jill' }).$returningId()).toStrictEqual([{ id: 3 }]);

			// Rows asked for as objects or as arrays are that
			const names = sql`select ${users.name} from ${users} where ${users.id} > ${1} order by ${users.id}`;
			expect(await db.execute(names, 'objects')).toStrictEqual([{ name: 'Jack' }, { name: 'Jill' }]);
			expect(await db.execute(names, 'arrays')).toStrictEqual([['Jack'], ['Jill']]);
			expect(await db.select({ name: users.name }).from(users).where(gt(users.id, 1)).orderBy(users.id))
				.toStrictEqual([{ name: 'Jack' }, { name: 'Jill' }]);

			// The check of `group_concat_max_len` reads its row whatever form the client reads rows in
			expect(warn).not.toHaveBeenCalled();
		} finally {
			warn.mockRestore();
			await connection.end();
		}
	});

	test('.prepare() runs as a server-side prepared statement', async ({ db, push, client }) => {
		const users = createUserTable('mdb_users_5');
		await push({ users });
		await db.insert(users).values([{ name: 'John', jsonb: ['a'] }, { name: 'Jane' }]);

		const executions = async () => Number((await client.query("show session status like 'Com_stmt_execute'"))[0].Value);
		const before = await executions();

		const prepared = db.select().from(users).where(eq(users.id, sql.placeholder('id'))).limit(sql.placeholder('limit'))
			.prepare();
		const john = await prepared.execute({ id: 1, limit: 1 });
		expect(await prepared.execute({ id: 2, limit: 1 })).toMatchObject([{ id: 2, name: 'Jane', jsonb: null }]);
		expect(await executions() - before).toBe(2);

		// The same row, read without preparing: no statement is executed on the server for it
		expect(await db.select().from(users).where(eq(users.id, 1)).limit(1)).toStrictEqual(john);
		expect(john).toMatchObject([{ id: 1, name: 'John', verified: false, jsonb: ['a'] }]);
		expect(await executions() - before).toBe(2);
	});

	test('iterator reads every row, and stopping early leaves the connection free', async ({ db }) => {
		const numbers = () => db.select({ n: sql<number>`seq` }).from(sql`seq_1_to_50000`).iterator();

		let read = 0;
		let sum = 0;
		for await (const row of numbers()) {
			read++;
			sum += row.n;
		}
		expect(read).toBe(50000);
		expect(sum).toBe(50000 * 50001 / 2);

		read = 0;
		for await (const _ of numbers()) {
			if (++read === 3) break;
		}
		expect(read).toBe(3);
		expect(await db.select({ n: count() }).from(sql`seq_1_to_3`)).toEqual([{ n: 3 }]);
	});

	test('iterator frees the connection when the query is not sent, or ends as soon as it is stopped', async () => {
		const numbers = (pool: unknown) =>
			drizzle({ client: pool as mariadb.Pool, serverVersion: '11.8.2' }).select({ n: sql<number>`n` })
				.from(sql`numbers`).iterator();
		const poolOf = (queryStream: () => Readable) => {
			const release = vi.fn(async () => {});
			return { release, pool: { getConnection: async () => ({ queryStream, release }) } };
		};

		const unsent = poolOf(() => {
			throw new Error('not sent');
		});
		await expect(numbers(unsent.pool).next()).rejects.toMatchObject({ cause: { message: 'not sent' } });
		expect(unsent.release).toHaveBeenCalledTimes(1);

		// A stream that ends while it is being closed, not later
		const closed = poolOf(() => {
			const stream = new Readable({ objectMode: true, read() {} });
			for (const n of [1, 2, 3]) stream.push([n]);
			return Object.assign(stream, { close: () => stream.emit('end') });
		});
		for await (const row of numbers(closed.pool)) {
			expect(row).toStrictEqual({ n: 1 });
			break;
		}
		expect(closed.release).toHaveBeenCalledTimes(1);

		// A stream that cannot be closed
		const stuck = poolOf(() => {
			const stream = new Readable({ objectMode: true, read() {} });
			stream.push([1]);
			return Object.assign(stream, {
				close: () => {
					throw new Error('not closed');
				},
			});
		});
		await expect((async () => {
			for await (const _ of numbers(stuck.pool)) break;
		})()).rejects.toThrow('not closed');
		expect(stuck.release).toHaveBeenCalledTimes(1);
	});

	test('iterator rejects when the connection is dropped mid-stream', async () => {
		const { db, kill, close } = await poolOfOne();
		try {
			const iterator = db.select({ id: sql<number>`connection_id()`.as('id') })
				.from(sql`seq_1_to_3000000 t`)
				.iterator();

			let rows = 0;
			await expect((async () => {
				for await (const row of iterator) {
					if (rows++ === 0) await kill(row.id);
				}
			})()).rejects.toMatchObject({ cause: { fatal: true } });
			expect(rows).toBeLessThan(3000000);

			// The broken connection was discarded, the pool hands out a working one
			expect(await one(db)).toEqual([{ one: 1 }]);
		} finally {
			await close();
		}
	});

	test('transaction rejects with the original error when the connection is dropped', async () => {
		const { db, kill, close } = await poolOfOne();
		try {
			// The failure of the query, not the one of the rollback attempted on a dead connection
			await expect(db.transaction(async (tx) => {
				const rows = await tx.execute(sql`select connection_id() as id`) as unknown as { id: bigint }[];
				await kill(rows[0]!.id);
				await tx.execute(sql`select 1`);
			})).rejects.toMatchObject({ query: 'select 1' });

			expect(await one(db)).toEqual([{ one: 1 }]);
		} finally {
			await close();
		}
	});

	test('migrator', async ({ db }) => {
		await db.execute(sql`drop table if exists ${sql.identifier('__drizzle_migrations')}`);
		await db.execute(sql`drop table if exists ${usersMigratorTable}`);
		await db.execute(sql`drop table if exists ${sql.identifier('cities_migration')}`);
		await db.execute(sql`drop table if exists ${sql.identifier('users_migration')}`);

		// The migration of `drizzle2/mysql` in MariaDB's syntax: `serial` cannot be followed by `auto_increment`
		await migrate(db as any, { migrationsFolder: './drizzle2/mariadb' });
		// Applied migrations are not run again
		await migrate(db as any, { migrationsFolder: './drizzle2/mariadb' });

		await db.insert(usersMigratorTable).values({ name: 'John', email: 'email' });
		expect(await db.select().from(usersMigratorTable)).toEqual([{ id: 1, name: 'John', email: 'email' }]);
	});
});
