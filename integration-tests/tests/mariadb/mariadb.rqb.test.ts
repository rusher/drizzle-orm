import 'dotenv/config';
import { retry } from '@drizzle/test-utils';
import { drizzle } from 'drizzle-orm/mariadb';
import * as mariadb from 'mariadb';
import { expect, test } from 'vitest';
import { mariadbConnectionString } from '../mysql/instrumentation';
import { commentsTable, groupsTable, postsTable, usersTable, usersToGroupsTable } from '../mysql/mysql.schema';
import { rqbDriver } from '../mysql/rqb-driver';

rqbDriver.connect = async () => {
	const client = await retry(() => mariadb.createConnection(mariadbConnectionString()), {
		interval: 1000,
		timeout: 30000,
	});

	// 'alltypes' stores a date with milliseconds in a `datetime`: MySQL rounds it, MariaDB cuts it unless told to round
	await client.query("set session sql_mode = concat(@@sql_mode, ',TIME_ROUND_FRACTIONAL')");

	return {
		client: { query: async (sql) => [await client.query(sql)], escape: (value) => client.escape(value) },
		// The relational tests are written against the mysql2 database type; MariaDB's query API is the same
		drizzle: (relations, logger) => drizzle({ client, relations, logger }) as any,
		close: () => client.end(),
	};
};

// These check the SQL MySQL builds with lateral joins. MariaDB has none: the tests below check the same results
// and the SQL MariaDB gets instead, where each relation is a subquery in the select list.
rqbDriver.skip = new Set([
	'[Find Many] Get users with posts and groups + orderBy + limit on every level',
	'[Find Many] Get users with posts + filters / offset without orderBy',
	'[Find Many] Order by fields of relations',
	'[Find Many] Relational query strategy',
]);

// The relational tests of MySQL, run on the driver above
await import('../mysql/default/mysql.rqb.test');

test('[MariaDB] relations are subqueries, never lateral joins', async ({ mysqlDbV2: db }) => {
	await db.insert(usersTable).values([{ id: 1, name: 'Dan' }, { id: 2, name: 'Andrew' }]);
	await db.insert(postsTable).values([{ id: 1, ownerId: 1, content: 'Post1' }, {
		id: 2,
		ownerId: 1,
		content: 'Post2',
	}]);

	const query = db.query.usersTable.findMany({
		columns: { id: true },
		orderBy: { id: 'asc' },
		with: {
			posts: { columns: { id: true }, orderBy: { id: 'desc' }, with: { author: { columns: { name: true } } } },
		},
	});

	expect(query.toSQL().sql).toBe(
		"select `d0`.`id` as `id`, (select coalesce(json_arrayagg(json_object('id', `d1`.`id`, 'author', "
			+ "(select json_object('name', `d2`.`name`) from `users` as `d2` where `d1`.`owner_id` = `d2`.`id` limit 1)) "
			+ 'order by `d1`.`id` desc), json_array()) from `posts` as `d1` where `d0`.`id` = `d1`.`owner_id`) as `posts` '
			+ 'from `users` as `d0` order by `d0`.`id` asc',
	);
	expect(await query).toStrictEqual([
		{ id: 1, posts: [{ id: 2, author: { name: 'Dan' } }, { id: 1, author: { name: 'Dan' } }] },
		{ id: 2, posts: [] },
	]);
});

test('[MariaDB] Get users with posts and groups + orderBy + limit on every level', async ({ mysqlDbV2: db }) => {
	await db.insert(usersTable).values([
		{ id: 1, name: 'Dan' },
		{ id: 2, name: 'Andrew' },
		{ id: 3, name: 'Alex' },
		{ id: 4, name: 'John' },
	]);
	await db.insert(postsTable).values([
		{ id: 1, ownerId: 1, content: 'Post1' },
		{ id: 2, ownerId: 1, content: 'Post2' },
		{ id: 3, ownerId: 2, content: 'Post3' },
		{ id: 4, ownerId: 3, content: 'Post4' },
		{ id: 5, ownerId: 3, content: 'Post5' },
	]);
	await db.insert(commentsTable).values([
		{ id: 1, postId: 2, creator: 2, content: 'Comment1' },
		{ id: 2, postId: 5, creator: 1, content: 'Comment2' },
		{ id: 3, postId: 5, creator: 2, content: 'Comment3' },
	]);
	await db.insert(groupsTable).values([
		{ id: 1, name: 'Group1' },
		{ id: 2, name: 'Group2' },
		{ id: 3, name: 'Group3' },
	]);
	await db.insert(usersToGroupsTable).values([
		{ userId: 1, groupId: 1 },
		{ userId: 1, groupId: 2 },
		{ userId: 2, groupId: 3 },
		{ userId: 3, groupId: 1 },
		{ userId: 3, groupId: 3 },
	]);

	const query = db.query.usersTable.findMany({
		columns: { id: true, name: true },
		where: { posts: { content: { like: 'Post%' } } },
		orderBy: { id: 'desc' },
		limit: 2,
		offset: 1,
		extras: { lower: (t, { sql }) => sql<string>`lower(${t.name})` },
		with: {
			posts: {
				columns: { id: true, content: true },
				extras: {
					upper: (t, { sql }) => sql<string>`upper(${t.content})`,
					ownerTwice: (t, { sql }) => sql<number>`${t.ownerId} * 2`,
				},
				orderBy: { id: 'desc' },
				limit: 1,
				with: {
					comments: { columns: { id: true, content: true }, orderBy: { id: 'asc' } },
				},
			},
			groups: {
				columns: { id: true, name: true },
				extras: { upper: (t, { sql }) => sql<string>`upper(${t.name})` },
				orderBy: { id: 'desc' },
				limit: 1,
				with: {
					users: { columns: { id: true }, orderBy: { id: 'asc' } },
				},
			},
		},
	});

	const { sql } = query.toSQL();
	// Rows of the root get limited before the relations are read for them
	expect(sql).toContain('from (select `d0`.* from `users` as `d0` where ');
	// A relation is ordered and limited inside its aggregate
	expect(sql).toContain(' order by `d1`.`id` desc limit ?), json_array()) from `posts` as `d1` where ');
	expect(sql).toContain(
		' order by `d1`.`id` desc limit ?), json_array()) from `groups` as `d1` inner join `users_to_groups` as `tr0` on ',
	);
	expect(sql).not.toContain('lateral');

	expect(await query).toStrictEqual([{
		id: 2,
		name: 'Andrew',
		lower: 'andrew',
		posts: [{ id: 3, content: 'Post3', upper: 'POST3', ownerTwice: 4, comments: [] }],
		groups: [{ id: 3, name: 'Group3', upper: 'GROUP3', users: [{ id: 2 }, { id: 3 }] }],
	}, {
		id: 1,
		name: 'Dan',
		lower: 'dan',
		posts: [{
			id: 2,
			content: 'Post2',
			upper: 'POST2',
			ownerTwice: 2,
			comments: [{ id: 1, content: 'Comment1' }],
		}],
		groups: [{ id: 2, name: 'Group2', upper: 'GROUP2', users: [{ id: 1 }] }],
	}]);
});

test('[MariaDB] Get users with posts + filters / offset without orderBy', async ({ mysqlDbV2: db }) => {
	await db.insert(usersTable).values([
		{ id: 1, name: 'Dan' },
		{ id: 2, name: 'Andrew' },
		{ id: 3, name: 'Alex' },
		{ id: 4, name: 'John' },
	]);
	await db.insert(postsTable).values([
		{ id: 1, ownerId: 1, content: 'Post1' },
		{ id: 2, ownerId: 2, content: 'Message2' },
		{ id: 3, ownerId: 3, content: 'Post3' },
		{ id: 4, ownerId: 4, content: 'Post4' },
	]);

	const names = { 1: 'DAN', 2: 'ANDREW', 3: 'ALEX', 4: 'JOHN' } as Record<number, string>;

	// Filter on table's own columns: table is limited before relations are read
	const filtered = db.query.usersTable.findMany({
		columns: { id: true },
		// extras use columns that aren't selected
		extras: { upper: (t, { sql }) => sql<string>`upper(${t.name})` },
		where: { id: { gt: 1 } },
		limit: 5,
		offset: 1,
		with: { posts: { columns: { id: true } } },
	});

	expect(filtered.toSQL().sql).toMatch(
		/ from \(select `d0`\.\* from `users` as `d0` where `d0`\.`id` > \? limit \? offset \?\) as `d0`$/,
	);
	// no `orderBy`: which rows are skipped is up to the database
	const filteredRows = await filtered;
	expect(filteredRows).toHaveLength(2);
	for (const row of filteredRows) {
		expect(row.id).toBeGreaterThan(1);
		expect(row.upper).toBe(names[row.id]);
		expect(row.posts).toStrictEqual([{ id: row.id }]);
	}

	// Filters on relations and `RAW` filters: query is left as is
	for (
		const where of [
			{ posts: { content: { like: 'Post%' } } },
			{ id: { gt: 0 }, posts: { content: { like: 'Post%' } } },
			{ RAW: (t, { sql }) => sql`${t.id} <> 2` },
		] satisfies NonNullable<Parameters<typeof db.query.usersTable.findMany>[0]>['where'][]
	) {
		const query = db.query.usersTable.findMany({
			columns: { id: true },
			extras: { upper: (t, { sql }) => sql<string>`upper(${t.name})` },
			where,
			limit: 5,
			offset: 1,
			with: { posts: { columns: { id: true } } },
		});

		expect(query.toSQL().sql).toContain(' as `posts` from `users` as `d0` where ');
		const rows = await query;
		expect(rows).toHaveLength(2);
		for (const row of rows) {
			expect(row.id).not.toBe(2);
			expect(row.upper).toBe(names[row.id]);
			expect(row.posts).toStrictEqual([{ id: row.id }]);
		}
	}
});

test('[MariaDB] Order by fields of relations', async ({ mysqlDbV2: db }) => {
	await db.insert(usersTable).values([
		{ id: 1, name: 'Dan' },
		{ id: 2, name: 'Andrew' },
		{ id: 3, name: 'Alex' },
		{ id: 4, name: 'John' },
	]);
	await db.insert(postsTable).values([
		{ id: 1, ownerId: 1, content: 'Post1' },
		{ id: 2, ownerId: 1, content: 'Post2' },
		{ id: 3, ownerId: 2, content: 'Post3' },
		{ id: 4, ownerId: 3, content: 'Post4' },
		{ id: 5, ownerId: 3, content: 'Post5' },
		{ id: 6, ownerId: 3, content: 'Post6' },
	]);
	await db.insert(commentsTable).values([
		{ id: 1, postId: 2, creator: 2, content: 'Comment1' },
		{ id: 2, postId: 5, creator: 1, content: 'Comment2' },
		{ id: 3, postId: 5, creator: 2, content: 'Comment3' },
		{ id: 4, postId: 6, creator: 2, content: 'Comment4' },
	]);
	await db.insert(groupsTable).values([
		{ id: 1, name: 'GroupA' },
		{ id: 2, name: 'GroupB' },
		{ id: 3, name: 'GroupC' },
	]);
	await db.insert(usersToGroupsTable).values([
		{ userId: 1, groupId: 3 },
		{ userId: 2, groupId: 1 },
		{ userId: 2, groupId: 2 },
		{ userId: 3, groupId: 2 },
	]);

	const ids = (rows: { id: number }[]) => rows.map(({ id }) => id);

	// field of a single relation
	expect(ids(
		await db.query.postsTable.findMany({ columns: { id: true }, orderBy: { author: { name: 'asc' }, id: 'desc' } }),
	)).toStrictEqual([6, 5, 4, 3, 2, 1]);

	// nested single relations
	expect(ids(
		await db.query.commentsTable.findMany({
			columns: { id: true },
			orderBy: { post: { author: { name: 'desc' } }, id: 'asc' },
		}),
	)).toStrictEqual([1, 2, 3, 4]);

	// aggregates of a many relation
	expect(ids(
		await db.query.usersTable.findMany({ columns: { id: true }, orderBy: { posts: { id: 'desc(count)' }, id: 'asc' } }),
	)).toStrictEqual([3, 1, 2, 4]);

	// through relation
	expect(ids(
		await db.query.usersTable.findMany({
			columns: { id: true },
			where: { id: { lte: 3 } },
			orderBy: { groups: { name: 'asc(min)' } },
		}),
	)).toStrictEqual([2, 3, 1]);

	// limited and skipped together with selected relations, nested relation ordered by its own relation
	const paginated = db.query.usersTable.findMany({
		columns: { id: true },
		orderBy: { posts: { id: 'desc(count)' }, id: 'asc' },
		limit: 2,
		offset: 1,
		with: {
			posts: {
				columns: { id: true },
				orderBy: { comments: { id: 'desc(count)' }, id: 'asc' },
				with: { comments: { columns: { id: true }, orderBy: { post: { author: { name: 'asc' } }, id: 'desc' } } },
			},
		},
	});

	expect(paginated.toSQL().sql).not.toContain('lateral');
	expect(await paginated).toStrictEqual([
		{ id: 1, posts: [{ id: 2, comments: [{ id: 1 }] }, { id: 1, comments: [] }] },
		{ id: 2, posts: [{ id: 3, comments: [] }] },
	]);
});

test('[MariaDB] Relational query strategy', async ({ mysqlDbV2: db }) => {
	await db.insert(usersTable).values([
		{ id: 1, name: 'Dan' },
		{ id: 2, name: 'Andrew' },
		{ id: 3, name: 'Alex' },
		{ id: 4, name: 'John' },
	]);
	await db.insert(postsTable).values([
		{ id: 1, ownerId: 1, content: 'Post1' },
		{ id: 2, ownerId: 1, content: 'Post2' },
		{ id: 3, ownerId: 2, content: 'Post3' },
		{ id: 4, ownerId: 3, content: 'Post4' },
		{ id: 5, ownerId: 3, content: 'Post5' },
	]);

	const query = (strategy?: 'basic' | 'optimized') =>
		db.query.usersTable.findMany({
			strategy,
			columns: { id: true },
			where: { posts: { content: { like: 'Post%' } } },
			orderBy: { posts: { id: 'desc(count)' }, id: 'desc' },
			limit: 2,
			offset: 1,
			with: {
				posts: {
					columns: { id: true },
					orderBy: { id: 'desc' },
					limit: 1,
					offset: 1,
					with: { author: { columns: { id: true } } },
				},
			},
		});

	const optimized = query();
	const basic = query('basic');

	expect(query('optimized').toSQL()).toStrictEqual(optimized.toSQL());
	// only the root is limited before its relations are read: a relation is limited inside its aggregate
	expect(optimized.toSQL().sql.split('(select `d0`.* from ')).toHaveLength(2);
	expect(optimized.toSQL().sql).not.toContain('(select `d1`.* from ');
	expect(basic.toSQL().sql).not.toContain('.* from ');

	const expected = [
		{ id: 1, posts: [{ id: 1, author: { id: 1 } }] },
		{ id: 2, posts: [] },
	];
	expect(await optimized).toStrictEqual(expected);
	expect(await basic).toStrictEqual(expected);
});
