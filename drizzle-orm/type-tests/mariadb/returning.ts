import type { Equal } from 'type-tests/utils.ts';
import { Expect } from 'type-tests/utils.ts';
import { boolean, decimal, int, mariadbTable, oldValue, serial, varchar } from '~/mariadb-core/index.ts';
import { drizzle, type MariaDbRawQueryResult } from '~/mariadb/index.ts';
import { eq } from '~/sql/expressions/index.ts';
import { sql } from '~/sql/sql.ts';

const cars = mariadbTable('cars', {
	id: serial('id').primaryKey(),
	brand: varchar('brand', { length: 32 }).notNull(),
	price: decimal('price', { precision: 10, scale: 2 }),
	sold: boolean('sold').notNull().default(false),
	doors: int('doors'),
});
type Car = typeof cars.$inferSelect;

const db = drizzle('mariadb://localhost/db');

// Without a `returning` clause, the result is the connector's
Expect<Equal<MariaDbRawQueryResult, Awaited<ReturnType<typeof insertRaw>>>>;
const insertRaw = async () => await db.insert(cars).values({ brand: 'BMW' });
Expect<Equal<MariaDbRawQueryResult, Awaited<ReturnType<typeof updateRaw>>>>;
const updateRaw = async () => await db.update(cars).set({ sold: true }).where(eq(cars.id, 1));
Expect<Equal<MariaDbRawQueryResult, Awaited<ReturnType<typeof deleteRaw>>>>;
const deleteRaw = async () => await db.delete(cars).where(eq(cars.id, 1));

// insert
{
	const all = await db.insert(cars).values({ brand: 'BMW' }).returning();
	Expect<Equal<Car[], typeof all>>;

	const partial = await db.insert(cars).values({ brand: 'BMW' }).returning({
		id: cars.id,
		price: cars.price,
		upper: sql<string>`upper(${cars.brand})`,
	});
	Expect<Equal<{ id: number; price: string | null; upper: string }[], typeof partial>>;

	const upserted = await db.insert(cars).values({ brand: 'BMW' }).onDuplicateKeyUpdate({ set: { sold: true } })
		.returning({ id: cars.id });
	Expect<Equal<{ id: number }[], typeof upserted>>;

	const prepared = db.insert(cars).values({ brand: sql.placeholder('brand') }).returning({ id: cars.id }).prepare();
	Expect<Equal<{ id: number }[], Awaited<ReturnType<typeof prepared.execute>>>>;

	// The clause closes the statement wherever `returning()` is called
	const upsertedAfter = await db.insert(cars).values({ brand: 'BMW' }).returning({ id: cars.id })
		.onDuplicateKeyUpdate({ set: { sold: true } });
	Expect<Equal<{ id: number }[], typeof upsertedAfter>>;

	const ids = await db.insert(cars).values({ brand: 'BMW' }).$returningId();
	Expect<Equal<{ id: number }[], typeof ids>>;

	// @ts-expect-error - `$returningId()` is a `returning` clause already
	db.insert(cars).values({ brand: 'BMW' }).$returningId().returning();
	// @ts-expect-error - and stays one
	db.insert(cars).values({ brand: 'BMW' }).$returningId().comment('ids').returning();
	const dynamicIds = await db.insert(cars).values({ brand: 'BMW' }).$dynamic().$returningId();
	Expect<Equal<{ id: number }[], typeof dynamicIds>>;
	// @ts-expect-error - `returning()` is what gives the updated rows
	db.insert(cars).values({ brand: 'BMW' }).$returningId().onDuplicateKeyUpdate({ set: { sold: true } });

	// @ts-expect-error - a query has one `returning` clause
	db.insert(cars).values({ brand: 'BMW' }).returning().returning();
	// @ts-expect-error - `$returningId()` is a `returning` clause already
	db.insert(cars).values({ brand: 'BMW' }).returning().$returningId();

	const dynamic = await db.insert(cars).values({ brand: 'BMW' }).$dynamic().returning({ brand: cars.brand });
	Expect<Equal<{ brand: string }[], typeof dynamic>>;
}

// delete
{
	const all = await db.delete(cars).where(eq(cars.id, 1)).returning();
	Expect<Equal<Car[], typeof all>>;

	const partial = await db.delete(cars).returning({ id: cars.id, doors: cars.doors }).where(eq(cars.id, 1)).limit(1);
	Expect<Equal<{ id: number; doors: number | null }[], typeof partial>>;

	const prepared = db.delete(cars).where(eq(cars.id, sql.placeholder('id'))).returning({ id: cars.id }).prepare();
	Expect<Equal<{ id: number }[], Awaited<ReturnType<typeof prepared.execute>>>>;

	// @ts-expect-error - a query has one `returning` clause
	db.delete(cars).returning().returning();

	const dynamic = await db.delete(cars).$dynamic().returning({ brand: cars.brand });
	Expect<Equal<{ brand: string }[], typeof dynamic>>;
}

// update
{
	const all = await db.update(cars).set({ sold: true }).where(eq(cars.id, 1)).returning();
	Expect<Equal<Car[], typeof all>>;

	const partial = await db.update(cars).set({ sold: true }).returning({
		id: cars.id,
		before: oldValue(cars.sold),
		after: cars.sold,
		doors: oldValue(cars.doors),
	});
	Expect<Equal<{ id: number; before: boolean; after: boolean; doors: number | null }[], typeof partial>>;

	const prepared = db.update(cars).set({ sold: true }).returning({ id: cars.id }).prepare();
	Expect<Equal<{ id: number }[], Awaited<ReturnType<typeof prepared.execute>>>>;

	// @ts-expect-error - a query has one `returning` clause
	db.update(cars).set({ sold: true }).returning().returning();
}

// Rows of a `returning` clause can be read one by one
{
	for await (const row of db.insert(cars).values({ brand: 'BMW' }).returning({ id: cars.id }).iterator()) {
		Expect<Equal<{ id: number }, typeof row>>;
	}
	for await (const row of db.delete(cars).where(eq(cars.id, 1)).returning().iterator()) {
		Expect<Equal<Car, typeof row>>;
	}
	for await (const row of db.update(cars).set({ sold: true }).returning({ sold: cars.sold }).iterator()) {
		Expect<Equal<{ sold: boolean }, typeof row>>;
	}
	for await (const row of db.delete(cars).returning({ id: cars.id }).prepare().iterator()) {
		Expect<Equal<{ id: number }, typeof row>>;
	}
	// The ids of `$returningId()` are rows of a `returning` clause too
	for await (const row of db.insert(cars).values({ brand: 'BMW' }).$returningId().iterator()) {
		Expect<Equal<{ id: number }, typeof row>>;
	}
	for await (const row of db.insert(cars).values({ brand: 'BMW' }).$returningId().comment('ids').prepare().iterator()) {
		Expect<Equal<{ id: number }, typeof row>>;
	}
	for await (const row of db.insert(cars).values({ brand: 'BMW' }).iterator()) {
		Expect<Equal<never, typeof row>>;
	}

	// Without the clause there is no row
	for await (const row of db.delete(cars).iterator()) {
		Expect<Equal<never, typeof row>>;
	}
}

// `with` and transactions build the same queries
{
	const sold = db.$with('sold').as(db.select({ id: cars.id }).from(cars).where(eq(cars.sold, true)));
	const deleted = await db.with(sold).delete(cars).returning({ id: cars.id });
	Expect<Equal<{ id: number }[], typeof deleted>>;
	const updated = await db.with(sold).update(cars).set({ doors: 4 }).returning({ doors: cars.doors });
	Expect<Equal<{ doors: number | null }[], typeof updated>>;

	await db.transaction(async (tx) => {
		const inserted = await tx.insert(cars).values({ brand: 'BMW' }).returning({ id: cars.id });
		Expect<Equal<{ id: number }[], typeof inserted>>;

		await tx.transaction(async (nested) => {
			const removed = await nested.delete(cars).returning();
			Expect<Equal<Car[], typeof removed>>;
		});
	});
}
