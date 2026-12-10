import { composeHint, requireEnv, retry } from '@drizzle/test-utils';
import type { AnyRelations } from 'drizzle-orm';
import { drizzle, type MySql2Database } from 'drizzle-orm/mysql2';
import * as mysql from 'mysql2/promise';
import type { FixtureClient } from './fixture-reset';

export interface RqbConnection {
	/** Raw access for `fixtureReset`: `query` resolves to `[rows]`, as mysql2 does */
	client: FixtureClient;
	drizzle: <TRelations extends AnyRelations>(relations: TRelations, logger?: boolean) => MySql2Database<TRelations>;
	close: () => Promise<void>;
}

/**
 * The driver `default/mysql.rqb.test.ts` runs on. Another driver's test file sets `connect` and then imports that
 * file to run the same tests on its own driver.
 */
export const rqbDriver: { connect: () => Promise<RqbConnection>; skip: Set<string> } = {
	/** Names of the tests the driver cannot run as written */
	skip: new Set(),
	connect: async () => {
		const connectionString = requireEnv('MYSQL_CONNECTION_STRING', composeHint('mysql'));

		const client = await retry(async () => {
			const connection = await mysql.createConnection({
				uri: connectionString,
				supportBigNumbers: true,
				bigNumberStrings: true,
			});
			await connection.connect();
			return connection;
		}, { interval: 1000, timeout: 30000 });

		return {
			client,
			drizzle: (relations, logger) => drizzle({ client, relations, logger }),
			close: () => client.end(),
		};
	},
};
