import { entityKind } from '~/entity.ts';
import { MySqlAsyncSelectBase } from '~/mysql-core/async/select.ts';
import { applyMixins, resolveNullableObjectPaths } from '~/utils.ts';
import { selectsDates } from '../dates.ts';
import type { MariaDbPreparedQuery, MariaDbSession } from '../session.ts';
import { MariaDbRunnableQuery } from './runnable.ts';

export class MariaDbSelectBase extends MySqlAsyncSelectBase<any, any, any, any, any, any, any, any> {
	static override readonly [entityKind]: string = 'MariaDbSelect';

	declare readonly session: MariaDbSession<any, any>;

	/** @internal */
	override _prepare(): MariaDbPreparedQuery<any> {
		// Building the SQL is what flattens the fields
		const query = this.dialect.sqlToQuery(this.getSQL());
		const fields = this.config.fieldsFlat!;
		const mapper = this.config.mapper ??= this.dialect.mapperGenerators.rows(
			fields,
			resolveNullableObjectPaths(fields, this.joinsNotNullableMap),
		);

		return this.session.prepareQuery(query, 'arrays', mapper, selectsDates(fields));
	}
}

applyMixins(MariaDbSelectBase, [MariaDbRunnableQuery]);
