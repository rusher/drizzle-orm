import { entityKind } from '~/entity.ts';
import { mysqlAsyncBuilders, MySqlAsyncDatabase } from '~/mysql-core/async/db.ts';
import { MySqlAsyncTransaction } from '~/mysql-core/async/session.ts';
import type { MySqlDatabaseBuilders, MySqlInsertColumns } from '~/mysql-core/db.ts';
import type { MySqlInsertBuilder, MySqlUpdateBuilder } from '~/mysql-core/query-builders/index.ts';
import type { MySqlQueryResultHKT, MySqlTransactionConfig } from '~/mysql-core/session.ts';
import type { MySqlTable } from '~/mysql-core/table.ts';
import type { AnyRelations, EmptyRelations } from '~/relations.ts';
import type { WithSubquery } from '~/subquery.ts';
import type { InferInsertModel, RequiredInsertKeys } from '~/table.ts';
import type { MariaDbDialect } from './dialect.ts';
import { MariaDbDeleteBase } from './query-builders/delete.ts';
import { MariaDbInsertBase, type MariaDbInsertHKT } from './query-builders/insert.ts';
import { MariaDbRelationalQuery } from './query-builders/query.ts';
import { MariaDbSelectBase } from './query-builders/select.ts';
import { MariaDbUpdateBase, type MariaDbUpdateHKT } from './query-builders/update.ts';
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

/** The query builders of {@link MariaDbDatabase.with}: they run with its CTEs */
export type MariaDbWithBuilders<TQueryResult extends MySqlQueryResultHKT> = Pick<
	MariaDbDatabase<TQueryResult, any>,
	'select' | 'selectDistinct' | 'update' | 'delete'
>;

// The builders of MariaDB over the MySQL ones: `insert`, `update` and `delete` have a `returning` clause
export interface MariaDbDatabase<
	TQueryResult extends MySqlQueryResultHKT,
	// oxlint-disable-next-line no-unused-vars
	TRelations extends AnyRelations = EmptyRelations,
> {
	with(...queries: WithSubquery[]): MariaDbWithBuilders<TQueryResult>;

	update<TTable extends MySqlTable>(table: TTable): MySqlUpdateBuilder<TTable, TQueryResult, MariaDbUpdateHKT>;

	insert<
		TTable extends MySqlTable,
		TColumnList extends (keyof InferInsertModel<TTable>)[] = [],
		TRequiredKeys extends string = RequiredInsertKeys<TTable>,
	>(
		table: TTable,
		...columns: MySqlInsertColumns<TColumnList, TRequiredKeys>
	): MySqlInsertBuilder<TTable, TQueryResult, TColumnList extends [] ? 'all' : TColumnList, MariaDbInsertHKT>;

	delete<TTable extends MySqlTable>(table: TTable): MariaDbDeleteBase<TTable, TQueryResult>;

	transaction<T>(
		transaction: (tx: MariaDbTransaction<TQueryResult, TRelations>, config?: MySqlTransactionConfig) => Promise<T>,
		config?: MySqlTransactionConfig,
	): Promise<T>;
}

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

export interface MariaDbTransaction<
	TQueryResult extends MySqlQueryResultHKT,
	// oxlint-disable-next-line no-unused-vars
	TRelations extends AnyRelations = EmptyRelations,
> {
	with: MariaDbDatabase<TQueryResult, TRelations>['with'];
	update: MariaDbDatabase<TQueryResult, TRelations>['update'];
	insert: MariaDbDatabase<TQueryResult, TRelations>['insert'];
	delete: MariaDbDatabase<TQueryResult, TRelations>['delete'];

	/** Nested transactions (aka savepoints) only work with InnoDB engine. */
	transaction<T>(transaction: (tx: MariaDbTransaction<TQueryResult, TRelations>) => Promise<T>): Promise<T>;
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
