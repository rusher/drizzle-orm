import { entityKind } from '~/entity.ts';
import { MySqlAsyncInsertBase } from '~/mysql-core/async/insert.ts';
import { applyMixins } from '~/utils.ts';
import type { MariaDbDialect } from '../dialect.ts';
import type { MariaDbPreparedQuery, MariaDbSession } from '../session.ts';
import { orderReturningIds, prepareReturning } from './returning.ts';
import { MariaDbRunnableQuery } from './runnable.ts';

export class MariaDbInsertBase extends MySqlAsyncInsertBase<any, any, any, any, any> {
	static override readonly [entityKind]: string = 'MariaDbInsert';

	declare protected session: MariaDbSession<any, any>;
	declare protected dialect: MariaDbDialect;

	/**
	 * The same ids as MySQL: of the primary key columns that the database or a `$defaultFn` generates. They are read
	 * from a `returning` clause, as the values the server stored
	 */
	override $returningId(): any {
		super.$returningId();
		// Without such a column there is no clause, and no row
		this.config.returning = orderReturningIds(this.config.table, this.dialect);
		return this;
	}

	/** @internal */
	override _prepare(): MariaDbPreparedQuery<any> {
		const { returning } = this.config;
		// Rows are the ones of a `returning` clause: ids are not deduced from the first inserted one
		if (returning?.length) return prepareReturning(this, this.session, this.dialect, returning);

		// `$returningId()` of a table with no id to return has no clause, and no row
		return this.session.prepareQuery(
			this.dialect.sqlToQuery(this.getSQL()),
			'raw',
			returning ? noRows : undefined,
			false,
		);
	}
}

const noRows = (): never[] => [];

applyMixins(MariaDbInsertBase, [MariaDbRunnableQuery]);
