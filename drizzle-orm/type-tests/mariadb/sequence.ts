import type { Equal } from 'type-tests/utils.ts';
import { Expect } from 'type-tests/utils.ts';
import {
	bigint,
	lastval,
	mariadbSchema,
	type MariaDbSequence,
	mariadbSequence,
	mariadbTable,
	nextval,
	setval,
	varchar,
} from '~/mariadb-core/index.ts';
import { drizzle } from '~/mariadb/index.ts';
import { type SQL, sql } from '~/sql/sql.ts';

const orderNumbers = mariadbSequence('order_numbers', { startWith: 1000, increment: 10, cache: 50, cycle: false });
Expect<Equal<MariaDbSequence, typeof orderNumbers>>;
Expect<Equal<MariaDbSequence, ReturnType<typeof inSchema>>>;
const inSchema = () => mariadbSchema('shop').sequence('order_numbers', { minValue: 1, maxValue: '9000000000' });

// @ts-expect-error - not an option of a sequence
mariadbSequence('order_numbers', { step: 10 });

Expect<Equal<SQL<number>, ReturnType<typeof next>>>;
const next = () => nextval(orderNumbers);
Expect<Equal<SQL<number | null>, ReturnType<typeof last>>>;
const last = () => lastval(orderNumbers);
Expect<Equal<SQL<number | null>, ReturnType<typeof moved>>>;
const moved = () => setval(orderNumbers, 5000, { isUsed: false });
// A value given as a `bigint` is read as one
Expect<Equal<SQL<bigint | null>, ReturnType<typeof movedFar>>>;
const movedFar = () => setval(orderNumbers, 9007199254740993n);

// The value of `setval` is written in the SQL
// @ts-expect-error - no placeholder
setval(orderNumbers, sql.placeholder('value'));
// @ts-expect-error - a sequence, not its name
nextval('order_numbers');

const orders = mariadbTable('orders', {
	number: bigint('number', { mode: 'number' }).primaryKey(),
	customer: varchar('customer', { length: 32 }).notNull(),
});
const db = drizzle('mariadb://localhost/db');

// A number of the sequence is a value of an insert, and a sequence is its name in `sql`
{
	const inserted = await db.insert(orders).values({ number: nextval(orderNumbers), customer: 'Dan' }).returning();
	Expect<Equal<{ number: number; customer: string }[], typeof inserted>>;

	const taken = await db.select({ number: nextval(orderNumbers), last: lastval(orderNumbers) }).from(sql`dual`);
	Expect<Equal<{ number: number; last: number | null }[], typeof taken>>;

	const big = await db.select({ number: sql<bigint>`next value for ${orderNumbers}`.mapWith(BigInt) }).from(sql`dual`);
	Expect<Equal<{ number: bigint }[], typeof big>>;
}
