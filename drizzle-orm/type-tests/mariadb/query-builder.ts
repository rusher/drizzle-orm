import type { Equal } from 'type-tests/utils.ts';
import { Expect } from 'type-tests/utils.ts';
import { int, MariaDbDialect, mariadbTable, QueryBuilder, serial, varchar } from '~/mariadb-core/index.ts';
import { drizzle } from '~/mariadb/index.ts';
import { eq } from '~/sql/expressions/index.ts';

const cars = mariadbTable('cars', {
	id: serial('id').primaryKey(),
	brand: varchar('brand', { length: 32 }).notNull(),
	doors: int('doors'),
});

// A query built without a database is one of MariaDB, for the server version of its dialect
{
	const qb = new QueryBuilder();
	const query = qb.select({ id: cars.id, doors: cars.doors }).from(cars).where(eq(cars.id, 1));
	Expect<Equal<{ id: number; doors: number | null }[], typeof query['_']['result']>>;

	new QueryBuilder({ serverVersion: '11.8.2' });
	new QueryBuilder(new MariaDbDialect());
	// @ts-expect-error - not an option of the dialect
	new QueryBuilder({ version: '11.8.2' });
}

// It is what a database runs, and what the callbacks of its builders build with
{
	const db = drizzle('mariadb://localhost/db');
	const rows = await db.select().from(new QueryBuilder().select({ brand: cars.brand }).from(cars).as('brands'));
	Expect<Equal<{ brand: string }[], typeof rows>>;

	await db.insert(cars).select((qb) => qb.select({ id: cars.id, brand: cars.brand, doors: cars.doors }).from(cars));
}
