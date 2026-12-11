import type { Equal } from 'type-tests/utils.ts';
import { Expect } from 'type-tests/utils.ts';
import {
	bit,
	inet4,
	inet6,
	mariadbSchema,
	mariadbSet,
	mariadbTable,
	mariadbTableCreator,
	mysqlTable,
	uuid,
	vector,
	xmltype,
} from '~/mariadb-core/index.ts';

const hosts = mariadbTable('hosts', {
	id: uuid('id').primaryKey(),
	v4: inet4('v4').notNull(),
	v6: inet6('v6'),
	embedding: vector('embedding', { dimensions: 3 }),
	config: xmltype('config'),
});
Expect<
	Equal<
		{ id: string; v4: string; v6: string | null; embedding: number[] | null; config: string | null },
		typeof hosts.$inferSelect
	>
>;
Expect<
	Equal<
		{ id: string; v4: string; v6?: string | null; embedding?: number[] | null; config?: string | null },
		typeof hosts.$inferInsert
	>
>;
Expect<Equal<'string uuid', typeof hosts.id._.dataType>>;
Expect<Equal<'string inet', typeof hosts.v4._.dataType>>;
Expect<Equal<'string inet', typeof hosts.v6._.dataType>>;
Expect<Equal<'array vector', typeof hosts.embedding._.dataType>>;
Expect<Equal<'string', typeof hosts.config._.dataType>>;

// A vector has a number of dimensions
// @ts-expect-error - no config
vector('embedding');

// `bit` is a string of bits, `set` an array of the values it is declared with
{
	const devices = mariadbTable('devices', {
		on: bit('on').notNull(),
		flags: bit('flags', { length: 12 }),
		roles: mariadbSet('roles', ['admin', 'editor', 'viewer']).notNull(),
		tags: mariadbSet(['new', 'sale'] as const),
	});
	Expect<
		Equal<
			{
				on: string;
				flags: string | null;
				roles: ('admin' | 'editor' | 'viewer')[];
				tags: ('new' | 'sale')[] | null;
			},
			typeof devices.$inferSelect
		>
	>;
	Expect<Equal<'string binary', typeof devices.flags._.dataType>>;
	Expect<Equal<'array', typeof devices.roles._.dataType>>;
	Expect<Equal<['admin', 'editor', 'viewer'], typeof devices.roles.enumValues>>;

	// @ts-expect-error - a set has values
	mariadbSet('roles', []);
	// @ts-expect-error - a set has values
	mariadbSet('roles');
}

// The columns callback of a MariaDB table has MariaDB's types next to MySQL's, wherever the table is declared
{
	const fromCallback = mariadbTable('hosts', (t) => ({
		id: t.uuid().primaryKey(),
		v4: t.inet4().notNull(),
		v6: t.inet6(),
		embedding: t.vector({ dimensions: 3 }).notNull(),
		config: t.xmltype(),
		name: t.varchar({ length: 32 }),
	}));
	Expect<
		Equal<
			{ id: string; v4: string; v6: string | null; embedding: number[]; config: string | null; name: string | null },
			typeof fromCallback.$inferSelect
		>
	>;

	const inSchema = mariadbSchema('inventory').table('hosts', (t) => ({ id: t.uuid().primaryKey(), v6: t.inet6() }));
	Expect<Equal<{ id: string; v6: string | null }, typeof inSchema.$inferSelect>>;

	const created = mariadbTableCreator((name) => `app_${name}`)('hosts', (t) => ({
		id: t.uuid(),
		v4: t.inet4(),
		on: t.bit(),
		roles: t.mariadbSet(['admin', 'viewer']),
		kind: t.mariadbEnum(['server', 'router']),
	}));
	Expect<
		Equal<
			{
				id: string | null;
				v4: string | null;
				on: string | null;
				roles: ('admin' | 'viewer')[] | null;
				kind: 'server' | 'router' | null;
			},
			typeof created.$inferSelect
		>
	>;
}

// A MySQL table has none of them
// @ts-expect-error - no `uuid` type in MySQL
mysqlTable('hosts', (t) => ({ id: t.uuid() }));
