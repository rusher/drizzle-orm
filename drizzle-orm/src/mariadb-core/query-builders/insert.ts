import { entityKind } from '~/entity.ts';
import { MySqlAsyncInsertBase } from '~/mysql-core/async/insert.ts';
import { applyMixins } from '~/utils.ts';
import type { MariaDbPreparedQuery, MariaDbSession } from '../session.ts';
import { MariaDbRunnableQuery } from './runnable.ts';

export class MariaDbInsertBase extends MySqlAsyncInsertBase<any, any, any, any, any> {
	static override readonly [entityKind]: string = 'MariaDbInsert';

	declare protected session: MariaDbSession<any, any>;

	/** The same ids as MySQL: of the primary key columns that the database or a `$defaultFn` generates */
	override $returningId(): any {
		super.$returningId();
		this.config.returning = this.config.returning!.filter(({ field }) => {
			const column = field as { autoIncrement?: boolean; defaultFn?: unknown };
			return column.autoIncrement || column.defaultFn !== undefined;
		});
		return this;
	}

	/** @internal */
	override _prepare(): MariaDbPreparedQuery<any> {
		const { returning } = this.config;
		// Without ids to return, the mapper of the MySQL builder gives the same empty result
		if (!returning?.length) return super._prepare() as MariaDbPreparedQuery<any>;

		// The ids are the rows of a `returning` clause, not deduced from the first inserted one
		return this.session.prepareQuery(
			this.dialect.sqlToQuery(this.getSQL()),
			'arrays',
			this.dialect.mapperGenerators.rows(returning, undefined),
		);
	}
}

applyMixins(MariaDbInsertBase, [MariaDbRunnableQuery]);
