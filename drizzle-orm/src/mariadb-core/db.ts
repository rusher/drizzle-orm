import { entityKind } from '~/entity.ts';
import { mysqlAsyncBuilders, MySqlAsyncDatabase } from '~/mysql-core/async/db.ts';
import { MySqlAsyncTransaction } from '~/mysql-core/async/session.ts';
import type { MySqlDatabaseBuilders } from '~/mysql-core/db.ts';
import type { MySqlQueryResultHKT } from '~/mysql-core/session.ts';
import type { AnyRelations, EmptyRelations } from '~/relations.ts';
import type { MariaDbDialect } from './dialect.ts';
import { MariaDbDeleteBase } from './query-builders/delete.ts';
import { MariaDbInsertBase } from './query-builders/insert.ts';
import { MariaDbRelationalQuery } from './query-builders/query.ts';
import { MariaDbSelectBase } from './query-builders/select.ts';
import { MariaDbUpdateBase } from './query-builders/update.ts';
import type { MariaDbSession } from './session.ts';

/** @internal Builders whose SQL depends on the server version wait for it; `$count` and raw queries don't */
export const mariadbBuilders: MySqlDatabaseBuilders = {
	...mysqlAsyncBuilders,
	select: MariaDbSelectBase as unknown as MySqlDatabaseBuilders['select'],
	insert: MariaDbInsertBase as unknown as MySqlDatabaseBuilders['insert'],
	update: MariaDbUpdateBase as unknown as MySqlDatabaseBuilders['update'],
	delete: MariaDbDeleteBase as unknown as MySqlDatabaseBuilders['delete'],
	relationalQuery: MariaDbRelationalQuery,
};

/** A MariaDB database: a MySQL database to everything that reads MySQL databases */
export class MariaDbDatabase<
	TQueryResult extends MySqlQueryResultHKT,
	TRelations extends AnyRelations = EmptyRelations,
> extends MySqlAsyncDatabase<TQueryResult, TRelations> {
	static override readonly [entityKind]: string = 'MariaDbDatabase';

	/** @internal */
	declare readonly dialect: MariaDbDialect;

	/** @internal */
	declare readonly session: MariaDbSession<any, any>;

	constructor(
		/** @internal */
		dialect: MariaDbDialect,
		/** @internal */
		session: MariaDbSession<any, any>,
		relations: TRelations,
	) {
		super(dialect, session, relations, mariadbBuilders);
	}
}

export abstract class MariaDbTransaction<
	TQueryResult extends MySqlQueryResultHKT,
	TRelations extends AnyRelations = EmptyRelations,
> extends MySqlAsyncTransaction<TQueryResult, TRelations> {
	static override readonly [entityKind]: string = 'MariaDbTransaction';

	/** @internal */
	declare readonly dialect: MariaDbDialect;

	/** @internal */
	declare readonly session: MariaDbSession<any, any>;

	constructor(
		dialect: MariaDbDialect,
		session: MariaDbSession<any, any>,
		relations: TRelations,
		nestedIndex: number,
	) {
		super(dialect, session, relations, nestedIndex, mariadbBuilders);
	}
}
